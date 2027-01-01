import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@agric-platform/shared';
import { CurrentUser } from '../../common/auth/current-user.decorator.js';
import { assertSelfOrAdmin } from '../../common/auth/ownership.js';
import { Authenticated } from '../../common/auth/roles.decorator.js';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { OnboardingService } from './onboarding.service.js';

/**
 * Wave AG11: onboarding checklist read endpoint. Self or admin only —
 * the checklist reveals account state (verification, KYC tier, consent)
 * that must not leak across members.
 */
@ApiTags('onboarding')
@Controller('onboarding')
@UseGuards(RolesGuard)
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get(':userId/checklist')
  @Authenticated()
  @ApiOperation({
    summary: 'Role-aware onboarding/activation checklist computed from live platform state'
  })
  async checklist(@Param('userId') userId: string, @CurrentUser() actor: User | null) {
    assertSelfOrAdmin(actor, userId);
    return { data: await this.onboarding.checklistFor(userId) };
  }
}
