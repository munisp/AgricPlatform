import { BadRequestException, Inject, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import type { NotificationChannel, NotificationMessage, NotificationPreference } from '@agric-platform/shared';
import { newId } from '../../common/async-repository.js';
import { hashIdempotencyPayload } from '../../common/idempotency/payload-hash.js';
import { MAX_PAGE_SIZE } from '../../common/pagination.js';
import {
  DELIVERY_LOG_REPOSITORY,
  NOTIFICATION_PREFERENCE_REPOSITORY,
  NOTIFICATION_REPOSITORY,
  PUSH_DEVICE_REPOSITORY
} from '../../database/persistence.tokens.js';
import type {
  DeliveryLogEntry,
  DeliveryLogRepository
} from '../../database/repositories/delivery-log.repository.js';
import type { NotificationPreferenceRepository } from '../../database/repositories/notification-preference.repository.js';
import type { NotificationRepository } from '../../database/repositories/notification.repository.js';
import type {
  PushDevice,
  PushDeviceRepository,
  PushPlatform
} from '../../database/repositories/push-device.repository.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import type { DeliveryResult } from '../integrations/adapters.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { SYNC_ENTITY_NOTIFICATION } from '../sync/sync-proof-entities.js';
import type { SyncVersioningService } from '../sync/sync-versioning.service.js';
import { DELIVERY_RETRY_BASE_MS } from './delivery-retry.service.js';
import { EXPO_PUSH_TOKEN, type ExpoPushDriver } from './push.driver.js';

export type { DeliveryLogEntry };

export interface SendNotificationInput {
  userId: string;
  channel: NotificationChannel;
  title: string;
  body: string;
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly events: DomainEventsService,
    private readonly integrations: IntegrationsService,
    @Inject(NOTIFICATION_REPOSITORY) private readonly messages: NotificationRepository,
    @Inject(NOTIFICATION_PREFERENCE_REPOSITORY)
    private readonly preferences: NotificationPreferenceRepository,
    @Inject(DELIVERY_LOG_REPOSITORY) private readonly deliveryLog: DeliveryLogRepository,
    // Wave SYNCSRV: sync version bumps on message writes (optional so bare
    // service constructions in tests keep working; additive + non-fatal).
    @Optional() private readonly syncVersioning?: SyncVersioningService,
    // Wave AG6: device push fan-out. Optional so bare constructions in
    // pre-existing tests keep working; when either piece is unwired the
    // 'push' channel keeps the pre-AG6 integrations path.
    @Optional() @Inject(PUSH_DEVICE_REPOSITORY) private readonly pushDevices?: PushDeviceRepository,
    @Optional() @Inject(EXPO_PUSH_TOKEN) private readonly expoPush?: ExpoPushDriver
  ) {}

  async list(filter: {
    userId?: string;
    status?: NotificationMessage['status'];
  }): Promise<NotificationMessage[]> {
    // V-72: a user's all-time notification history is unbounded — cap the
    // read at one max-size page (SQL LIMIT on the pg driver) so the
    // endpoint stays O(page), not O(table). The array contract is kept.
    const page = await this.messages.searchPage(
      { userId: filter.userId, status: filter.status },
      1,
      MAX_PAGE_SIZE
    );
    return page.data;
  }

  async unreadCount(userId: string): Promise<number> {
    return this.messages.countUnread(userId);
  }

  /** Orchestrated send: honours preferences, routes via provider adapters. */
  async send(input: SendNotificationInput): Promise<NotificationMessage> {
    const preference = await this.preferences.find(input.userId, input.channel);
    if (preference && !preference.enabled) {
      throw new BadRequestException(
        `Channel '${input.channel}' is disabled in this user's notification preferences`
      );
    }
    const message: NotificationMessage = {
      id: newId('notification'),
      userId: input.userId,
      channel: input.channel,
      title: input.title,
      body: input.body,
      // Deterministic dedupe key derived from the message fields: a retried
      // identical send collides with the schema-level UNIQUE guard
      // (notifications.notifications.idempotency_key) instead of duplicating
      // the notification and its provider delivery.
      idempotencyKey: hashIdempotencyPayload({
        userId: input.userId,
        channel: input.channel,
        title: input.title,
        body: input.body
      }),
      status: 'queued',
      createdAt: new Date().toISOString()
    };
    await this.messages.create(message);
    await this.events.publish(
      'notification.delivery.requested',
      { notificationId: message.id, channel: input.channel },
      input.userId
    );

    // Wave AG6: 'push' fans out to the user's registered devices through
    // the Expo push driver (stub default — delivered:false honestly, so the
    // row lands in the retry pipeline). When the device registry or driver
    // is unwired (bare constructions) the pre-AG6 integrations path stays.
    const result =
      input.channel === 'push' && this.pushDevices && this.expoPush
        ? await this.deliverToDevices(input.userId, input.title, input.body)
        : await this.integrations.deliver(input.channel, {
            to: input.userId,
            text: input.body,
            subject: input.title
          });
    // Delivery log + status flip commit as one unit. Failures (including
    // honest stub simulations, which are NOT deliveries) schedule the first
    // retry (Wave P backoff); the sweeper picks them up when due.
    const at = new Date();
    const recorded = await this.messages.recordDelivery(
      message.id,
      result.delivered ? 'sent' : 'failed',
      {
        notificationId: message.id,
        result,
        at: at.toISOString(),
        attempt: 1,
        ...(result.delivered
          ? {}
          : { nextRetryAt: new Date(at.getTime() + DELIVERY_RETRY_BASE_MS).toISOString() })
      }
    );
    await this.syncVersioning?.recordChange({
      entity: SYNC_ENTITY_NOTIFICATION,
      entityId: recorded.id,
      ownerId: recorded.userId,
      actorId: input.userId
    });
    return recorded;
  }

  /** Single message (used for ownership checks before state changes). */
  async getMessage(id: string): Promise<NotificationMessage> {
    return this.messages.getById(id);
  }

  async markRead(id: string): Promise<NotificationMessage> {
    const updated = await this.messages.update(id, {
      status: 'read',
      readAt: new Date().toISOString()
    });
    await this.syncVersioning?.recordChange({
      entity: SYNC_ENTITY_NOTIFICATION,
      entityId: updated.id,
      ownerId: updated.userId,
      actorId: updated.userId
    });
    return updated;
  }

  async preferencesFor(userId: string): Promise<NotificationPreference[]> {
    return this.preferences.listForUser(userId);
  }

  async setPreferences(
    userId: string,
    prefs: NotificationPreference[]
  ): Promise<NotificationPreference[]> {
    for (const pref of prefs) {
      await this.preferences.upsert({ ...pref, userId });
    }
    await this.events.publish(
      'notification.preferences.updated',
      { userId, channels: prefs.map((p) => `${p.channel}:${p.enabled}`) },
      userId
    );
    return this.preferencesFor(userId);
  }

  async deliveries(): Promise<DeliveryLogEntry[]> {
    return this.deliveryLog.list();
  }

  /* ------------------------- wave AG6: push devices --------------------- */

  /**
   * Registers (or refreshes) a device's push token for a user. Upsert keyed
   * (userId, pushToken) — reinstalls and token rotations never duplicate.
   */
  async registerPushDevice(
    userId: string,
    input: { platform: PushPlatform; pushToken: string; appVersion?: string }
  ): Promise<PushDevice> {
    if (!this.pushDevices) {
      throw new ServiceUnavailableException('Push device registry is not available');
    }
    const now = new Date().toISOString();
    const device: PushDevice = {
      id: newId('push-device'),
      userId,
      platform: input.platform,
      pushToken: input.pushToken,
      ...(input.appVersion ? { appVersion: input.appVersion } : {}),
      createdAt: now,
      updatedAt: now
    };
    return this.pushDevices.upsert(device);
  }

  async listPushDevices(userId: string): Promise<PushDevice[]> {
    if (!this.pushDevices) {
      throw new ServiceUnavailableException('Push device registry is not available');
    }
    return this.pushDevices.listForUser(userId);
  }

  async unregisterPushDevice(userId: string, pushToken: string): Promise<{ removed: boolean }> {
    if (!this.pushDevices) {
      throw new ServiceUnavailableException('Push device registry is not available');
    }
    return { removed: await this.pushDevices.remove(userId, pushToken) };
  }

  /**
   * Push delivery to every registered device of the user. Honest outcomes:
   * no devices → delivered:false 'no_devices'; stub driver → delivered:false
   * 'stub'; a provider error → delivered:false with the driver reason.
   */
  private async deliverToDevices(
    userId: string,
    title: string,
    body: string
  ): Promise<DeliveryResult> {
    const devices = (await this.pushDevices?.listForUser(userId)) ?? [];
    const driver = this.expoPush;
    if (!driver) {
      // Unreachable (the caller guards on both pieces) — defensive honesty.
      return { delivered: false, provider: 'expo-push', driver: 'stub', providerRef: '', note: 'unwired' };
    }
    // DeliveryResult.driver uses the platform 'stub'|'sandbox'|'production'
    // vocabulary; the Expo driver 'live' maps to 'production'.
    const driverMode = driver.mode === 'live' ? ('production' as const) : ('stub' as const);
    if (devices.length === 0) {
      return {
        delivered: false,
        provider: 'expo-push',
        driver: driverMode,
        providerRef: '',
        note: 'no_devices'
      };
    }
    const result = await driver.send(
      devices.map((device) => ({ to: device.pushToken, title, body }))
    );
    return {
      delivered: result.delivered,
      provider: 'expo-push',
      driver: driverMode,
      providerRef: '',
      note: result.reason ?? (result.delivered ? 'delivered' : 'unknown')
    };
  }
}
