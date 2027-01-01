import { ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInMemoryDeliveryLogRepository } from '../../database/repositories/delivery-log.repository.js';
import { createInMemoryNotificationPreferenceRepository } from '../../database/repositories/notification-preference.repository.js';
import { InMemoryNotificationRepository } from '../../database/repositories/notification.repository.js';
import { createInMemoryOutboxRepository } from '../../database/repositories/outbox.repository.js';
import { createInMemoryPushDeviceRepository } from '../../database/repositories/push-device.repository.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { NotificationsService } from './notifications.service.js';
import {
  createExpoPushDriver,
  EXPO_PUSH_API_URL,
  type ExpoPushDriver
} from './push.driver.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function build(integrations: IntegrationsService) {
  const deliveryLog = createInMemoryDeliveryLogRepository();
  const messages = new InMemoryNotificationRepository([], deliveryLog);
  const events = new DomainEventsService(createInMemoryOutboxRepository());
  const service = new NotificationsService(
    events,
    integrations,
    messages,
    createInMemoryNotificationPreferenceRepository(),
    deliveryLog
  );
  return { service, messages, deliveryLog, integrations };
}

describe('NotificationsService delivery honesty (wave: stub never fabricates sent)', () => {
  it('stub driver: a sent request is NOT marked sent and is scheduled for retry', async () => {
    const { service, deliveryLog } = build(new IntegrationsService());
    const message = await service.send({
      userId: 'user-aisha',
      channel: 'sms',
      title: 'Alert',
      body: 'Body'
    });
    expect(message.status).not.toBe('sent');
    expect(message.status).toBe('failed');
    const entries = await deliveryLog.list({ notificationId: message.id });
    expect(entries).toHaveLength(1);
    expect(entries[0].result.delivered).toBe(false);
    expect(entries[0].result.driver).toBe('stub');
    expect(entries[0].nextRetryAt).toBeTruthy();
  });

  it('in_app channel: the persisted inbox record is an honest delivery', async () => {
    const { service } = build(new IntegrationsService());
    const message = await service.send({
      userId: 'user-aisha',
      channel: 'in_app',
      title: 'Welcome',
      body: 'Hello'
    });
    expect(message.status).toBe('sent');
  });

  it('configured-live driver: the provider is invoked and delivery is marked sent', async () => {
    vi.stubEnv('SMS_DRIVER', 'production');
    vi.stubEnv('TERMII_API_KEY', 'key');
    vi.stubEnv('TERMII_SENDER_ID', 'AgricNG');
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ message_id: 'live-9' }));
    vi.stubGlobal('fetch', fetchMock);
    const { service } = build(new IntegrationsService());
    const message = await service.send({
      userId: 'user-aisha',
      channel: 'sms',
      title: 'Alert',
      body: 'Body'
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(message.status).toBe('sent');
  });

  it('configured-live driver failure: the message is never marked sent', async () => {
    vi.stubEnv('SMS_DRIVER', 'production');
    vi.stubEnv('TERMII_API_KEY', 'key');
    vi.stubEnv('TERMII_SENDER_ID', 'AgricNG');
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    vi.stubGlobal('fetch', fetchMock);
    const { service, messages } = build(new IntegrationsService());
    await expect(
      service.send({ userId: 'user-aisha', channel: 'sms', title: 'Alert', body: 'Body' })
    ).rejects.toThrow();
    const stored = await messages.find({ userId: 'user-aisha' });
    expect(stored).toHaveLength(1);
    expect(stored[0].status).not.toBe('sent');
  });
});

describe('NotificationsService persistence stamps (GAP-M17)', () => {
  it('populates a deterministic idempotency_key from the message fields', async () => {
    const { service } = build(new IntegrationsService());
    const first = await service.send({
      userId: 'user-aisha',
      channel: 'in_app',
      title: 'Welcome',
      body: 'Hello'
    });
    const second = await service.send({
      userId: 'user-aisha',
      channel: 'in_app',
      title: 'Welcome',
      body: 'Hello'
    });
    expect(first.idempotencyKey).toBeTruthy();
    expect(first.idempotencyKey).toBe(second.idempotencyKey);
    const different = await service.send({
      userId: 'user-aisha',
      channel: 'in_app',
      title: 'Welcome',
      body: 'Different body'
    });
    expect(different.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it('stamps sent_at when the delivery records status sent', async () => {
    const { service, messages } = build(new IntegrationsService());
    const message = await service.send({
      userId: 'user-aisha',
      channel: 'in_app',
      title: 'Welcome',
      body: 'Hello'
    });
    expect(message.sentAt).toBeTruthy();
    const stored = await messages.getById(message.id);
    expect(stored.sentAt).toBe(message.sentAt);
  });

  it('does not stamp sent_at when the delivery is not honest (stub failure)', async () => {
    const { service } = build(new IntegrationsService());
    const message = await service.send({
      userId: 'user-aisha',
      channel: 'sms',
      title: 'Alert',
      body: 'Body'
    });
    expect(message.status).toBe('failed');
    expect(message.sentAt).toBeUndefined();
  });

  it('stamps read_at on mark-read', async () => {
    const { service } = build(new IntegrationsService());
    const message = await service.send({
      userId: 'user-aisha',
      channel: 'in_app',
      title: 'Welcome',
      body: 'Hello'
    });
    expect(message.readAt).toBeUndefined();
    const read = await service.markRead(message.id);
    expect(read.status).toBe('read');
    expect(read.readAt).toBeTruthy();
  });
});

describe('NotificationsService push devices (wave AG6)', () => {
  function buildPush(driver: ExpoPushDriver, withRegistry = true) {
    const deliveryLog = createInMemoryDeliveryLogRepository();
    const messages = new InMemoryNotificationRepository([], deliveryLog);
    const events = new DomainEventsService(createInMemoryOutboxRepository());
    const pushDevices = createInMemoryPushDeviceRepository();
    const service = new NotificationsService(
      events,
      new IntegrationsService(),
      messages,
      createInMemoryNotificationPreferenceRepository(),
      deliveryLog,
      undefined,
      withRegistry ? pushDevices : undefined,
      driver
    );
    return { service, messages, deliveryLog, pushDevices };
  }

  const stubDriver = (): ExpoPushDriver => createExpoPushDriver({});

  it('registerPushDevice upserts on (userId, pushToken) — reinstalls never duplicate', async () => {
    const { service } = buildPush(stubDriver());
    await service.registerPushDevice('user-aisha', {
      platform: 'android',
      pushToken: 'ExponentPushToken[aaa]',
      appVersion: '1.0.0'
    });
    await service.registerPushDevice('user-aisha', {
      platform: 'android',
      pushToken: 'ExponentPushToken[aaa]',
      appVersion: '1.1.0'
    });
    const devices = await service.listPushDevices('user-aisha');
    expect(devices).toHaveLength(1);
    expect(devices[0].appVersion).toBe('1.1.0');
    // A distinct token for the same user is a second device.
    await service.registerPushDevice('user-aisha', {
      platform: 'ios',
      pushToken: 'ExponentPushToken[bbb]'
    });
    expect(await service.listPushDevices('user-aisha')).toHaveLength(2);
  });

  it('unregisterPushDevice removes exactly the matching token', async () => {
    const { service } = buildPush(stubDriver());
    await service.registerPushDevice('user-aisha', {
      platform: 'android',
      pushToken: 'ExponentPushToken[aaa]'
    });
    const gone = await service.unregisterPushDevice('user-aisha', 'ExponentPushToken[aaa]');
    expect(gone.removed).toBe(true);
    expect(await service.listPushDevices('user-aisha')).toHaveLength(0);
    const again = await service.unregisterPushDevice('user-aisha', 'ExponentPushToken[aaa]');
    expect(again.removed).toBe(false);
  });

  it('push endpoints fail closed when the registry is unwired', async () => {
    const { service } = buildPush(stubDriver(), false);
    await expect(
      service.registerPushDevice('user-aisha', {
        platform: 'android',
        pushToken: 'ExponentPushToken[aaa]'
      })
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.listPushDevices('user-aisha')).rejects.toBeInstanceOf(
      ServiceUnavailableException
    );
  });

  it('stub driver: push to a registered device is honestly NOT sent and retried', async () => {
    const { service, deliveryLog } = buildPush(stubDriver());
    await service.registerPushDevice('user-aisha', {
      platform: 'android',
      pushToken: 'ExponentPushToken[aaa]'
    });
    const message = await service.send({
      userId: 'user-aisha',
      channel: 'push',
      title: 'Rain alert',
      body: 'Rain expected tomorrow'
    });
    expect(message.status).toBe('failed');
    expect(message.sentAt).toBeUndefined();
    const entries = await deliveryLog.list({ notificationId: message.id });
    expect(entries).toHaveLength(1);
    expect(entries[0].result.delivered).toBe(false);
    expect(entries[0].result.driver).toBe('stub');
    expect(entries[0].result.note).toBe('stub');
    expect(entries[0].nextRetryAt).toBeTruthy();
  });

  it('no registered devices: honest no_devices failure, provider never called', async () => {
    const sendSpy = vi.fn().mockResolvedValue({ delivered: true });
    const driver: ExpoPushDriver = { mode: 'stub', send: sendSpy };
    const { service, deliveryLog } = buildPush(driver);
    const message = await service.send({
      userId: 'user-aisha',
      channel: 'push',
      title: 'Rain alert',
      body: 'Rain expected tomorrow'
    });
    expect(message.status).toBe('failed');
    expect(sendSpy).not.toHaveBeenCalled();
    const entries = await deliveryLog.list({ notificationId: message.id });
    expect(entries[0].result.note).toBe('no_devices');
  });

  it('live driver: fans out to every registered device and marks sent on ok tickets', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ data: [{ status: 'ok' }, { status: 'ok' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const driver = createExpoPushDriver({
      EXPO_PUSH_DRIVER: 'live',
      EXPO_PUSH_ACCESS_TOKEN: 'expo-token'
    } as NodeJS.ProcessEnv);
    const { service } = buildPush(driver);
    await service.registerPushDevice('user-aisha', {
      platform: 'android',
      pushToken: 'ExponentPushToken[aaa]'
    });
    await service.registerPushDevice('user-aisha', {
      platform: 'ios',
      pushToken: 'ExponentPushToken[bbb]'
    });
    const message = await service.send({
      userId: 'user-aisha',
      channel: 'push',
      title: 'Rain alert',
      body: 'Rain expected tomorrow'
    });
    expect(message.status).toBe('sent');
    expect(message.sentAt).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(EXPO_PUSH_API_URL);
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer expo-token');
    const payload = JSON.parse(String(init.body)) as Array<{ to: string }>;
    expect(payload.map((entry) => entry.to).sort()).toEqual([
      'ExponentPushToken[aaa]',
      'ExponentPushToken[bbb]'
    ]);
  });

  it('live driver: an error ticket is NOT a delivery (honest failure, retry scheduled)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        data: [{ status: 'ok' }, { status: 'error', message: 'DeviceNotRegistered' }]
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    const driver = createExpoPushDriver({
      EXPO_PUSH_DRIVER: 'live',
      EXPO_PUSH_ACCESS_TOKEN: 'expo-token'
    } as NodeJS.ProcessEnv);
    const { service, deliveryLog } = buildPush(driver);
    await service.registerPushDevice('user-aisha', {
      platform: 'android',
      pushToken: 'ExponentPushToken[aaa]'
    });
    const message = await service.send({
      userId: 'user-aisha',
      channel: 'push',
      title: 'Rain alert',
      body: 'Rain expected tomorrow'
    });
    expect(message.status).toBe('failed');
    expect(message.sentAt).toBeUndefined();
    const entries = await deliveryLog.list({ notificationId: message.id });
    expect(entries[0].result.note).toBe('ticket:DeviceNotRegistered');
    expect(entries[0].nextRetryAt).toBeTruthy();
  });

  it('live driver: production boot without access token fails closed at config time', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => createExpoPushDriver({ EXPO_PUSH_DRIVER: 'live' } as NodeJS.ProcessEnv)).toThrow(
      /EXPO_PUSH_ACCESS_TOKEN/
    );
  });
});
