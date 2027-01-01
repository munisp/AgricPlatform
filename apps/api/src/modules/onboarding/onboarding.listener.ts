import { Injectable, Logger, NotFoundException, Optional, type OnModuleInit } from '@nestjs/common';
import { SELF_REGISTRATION_ROLES, type UserRole } from '@agric-platform/shared';
import { DomainEventsService } from '../../core/domain-events.service.js';
import { EventDedupService } from '../../core/event-dedup.service.js';
import { createInMemoryProcessedEventRepository } from '../../database/repositories/processed-event.repository.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrivacyService } from '../privacy/privacy.service.js';
import { UsersService } from '../users/users.service.js';
import { onboardingText, roleLabel } from './onboarding-i18n.js';
import { ESSENTIAL_CONSENT_PURPOSE } from './onboarding.service.js';

/**
 * Wave AG11: onboarding listener — the platform's first-run experience.
 *
 * Reactions on the default event path:
 *
 *   identity.user.registered  → record the NDPR essential-service consent
 *                               the signup flow promises, then send the
 *                               welcome notification in the member's own
 *                               language (in-app, so no external
 *                               credentials are needed).
 *   identity.user.roles_updated → when an admin GRANTS privileged roles
 *                               (payload.added, wave AG11), notify the
 *                               member — a role you don't know you have
 *                               is a role you never activate.
 *
 * Dedup doctrine (mirrors the order-status listener, GAP-M09): mark-
 * AFTER-work via EventDedupService, so a sweeper re-drive of an
 * already-handled event is a no-op while a failed reaction stays
 * unrecorded and is re-driven. Skips are fail-closed: a vanished user
 * or a member who disabled in_app notifications is treated as handled
 * (re-driving can never change the outcome) — no fabricated recipient,
 * no silent channel substitution.
 */
@Injectable()
export class OnboardingListener implements OnModuleInit {
  private readonly logger = new Logger(OnboardingListener.name);

  constructor(
    private readonly events: DomainEventsService,
    private readonly notifications: NotificationsService,
    private readonly privacy: PrivacyService,
    private readonly users: UsersService,
    // @Optional: unit specs construct the listener directly; Nest injects
    // the shared EventDedupService (events.processed_events) at runtime.
    @Optional()
    private readonly dedup: EventDedupService = new EventDedupService(
      createInMemoryProcessedEventRepository()
    )
  ) {}

  onModuleInit(): void {
    this.events.on('identity.user.registered', (event) => {
      const payload = event.payload as { userId?: string };
      if (!payload.userId) {
        return;
      }
      const { userId } = payload;
      void this.dedup
        .runOnce('onboarding-welcome', event.id, () => this.welcome(userId))
        .catch((error: unknown) => {
          this.logger.error(
            `onboarding welcome failed for user ${userId} (event ${event.id}): ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        });
    });

    this.events.on('identity.user.roles_updated', (event) => {
      const payload = event.payload as { userId?: string; added?: UserRole[] };
      // Events persisted before wave AG11 carry no `added` delta — we can
      // never know which roles are new, so we honestly skip them.
      if (!payload.userId || !payload.added?.length) {
        return;
      }
      const { userId, added } = payload;
      void this.dedup
        .runOnce('onboarding-role-grant', event.id, () => this.notifyRoleGrants(userId, added))
        .catch((error: unknown) => {
          this.logger.error(
            `role-grant notification failed for user ${userId} (event ${event.id}): ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        });
    });
  }

  /** Exported for direct tests: consent + welcome for one new registration. */
  async welcome(userId: string): Promise<void> {
    let user;
    try {
      user = await this.users.getById(userId);
    } catch (error) {
      if (error instanceof NotFoundException) {
        // The account vanished between event and reaction — SKIP (handled):
        // no re-drive can ever welcome a user that does not exist.
        this.logger.warn(`onboarding welcome skipped: user ${userId} not found`);
        return;
      }
      throw error;
    }

    // The NDPR essential-service record the signup screens promise. It is
    // a legal artefact, independent of notification preferences, and
    // idempotent: a self-healed re-registration must not stack duplicates.
    const consents = await this.privacy.consentsFor(userId);
    const alreadyRecorded = consents.some(
      (consent) =>
        consent.purpose === ESSENTIAL_CONSENT_PURPOSE && consent.granted && !consent.revokedAt
    );
    if (!alreadyRecorded) {
      await this.privacy.grantConsent({
        userId,
        purpose: ESSENTIAL_CONSENT_PURPOSE,
        granted: true,
        source: 'registration'
      });
    }

    const preferences = await this.notifications.preferencesFor(userId);
    const inApp = preferences.find((pref) => pref.channel === 'in_app');
    if (inApp && !inApp.enabled) {
      this.logger.log(
        `onboarding welcome notification skipped: user ${userId} disabled in_app notifications`
      );
      return;
    }
    const lang = user.preferredLanguage;
    await this.notifications.send({
      userId,
      channel: 'in_app',
      title: onboardingText(lang, 'welcome_title', {}),
      body: onboardingText(lang, 'welcome_body', {
        name: user.fullName.split(' ')[0] || user.fullName,
        role: roleLabel(user.roles[0] ?? 'farmer')
      })
    });
  }

  /** Exported for direct tests: notify newly granted privileged roles. */
  async notifyRoleGrants(userId: string, added: UserRole[]): Promise<void> {
    const privileged = added.filter(
      (role) => !(SELF_REGISTRATION_ROLES as readonly UserRole[]).includes(role)
    );
    if (privileged.length === 0) {
      return;
    }
    let user;
    try {
      user = await this.users.getById(userId);
    } catch (error) {
      if (error instanceof NotFoundException) {
        this.logger.warn(`role-grant notification skipped: user ${userId} not found`);
        return;
      }
      throw error;
    }
    const preferences = await this.notifications.preferencesFor(userId);
    const inApp = preferences.find((pref) => pref.channel === 'in_app');
    if (inApp && !inApp.enabled) {
      this.logger.log(
        `role-grant notification skipped: user ${userId} disabled in_app notifications`
      );
      return;
    }
    const lang = user.preferredLanguage;
    await this.notifications.send({
      userId,
      channel: 'in_app',
      title: onboardingText(lang, 'role_granted_title', {}),
      body: onboardingText(lang, 'role_granted_body', {
        roles: privileged.map(roleLabel).join(', ')
      })
    });
  }
}
