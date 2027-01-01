import { Module } from '@nestjs/common';
import { LearningModule } from '../learning/learning.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { OnboardingController } from './onboarding.controller.js';
import { OnboardingListener } from './onboarding.listener.js';
import { OnboardingService } from './onboarding.service.js';

/**
 * Wave AG11: stakeholder onboarding. Wires the first-run experience
 * (welcome + essential-consent recording + role-grant notifications, via
 * the domain-event bus) and the role-aware activation checklist endpoint.
 *
 * Cycle check: NotificationsModule and PrivacyModule are leaves relative
 * to this module (neither imports it); repositories resolve through the
 * global DatabaseModule; UsersService/DomainEventsService/EventDedupService
 * are global.
 */
@Module({
  imports: [NotificationsModule, PrivacyModule, LearningModule],
  controllers: [OnboardingController],
  providers: [OnboardingService, OnboardingListener]
})
export class OnboardingModule {}
