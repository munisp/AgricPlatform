import { Module } from '@nestjs/common';
import { AdvisoryModule } from '../advisory/advisory.module.js';
import { CreditModule } from '../credit/credit.module.js';
import { FarmsModule } from '../farms/farms.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { HarvestPlannerModule } from '../harvest-planner/harvest-planner.module.js';
import { InputVouchersModule } from '../input-vouchers/input-vouchers.module.js';
import { LearningModule } from '../learning/learning.module.js';
import { OpportunitiesModule } from '../opportunities/opportunities.module.js';
import { UssdController } from './ussd.controller.js';
import { UssdService } from './ussd.service.js';

/**
 * USSD channel (wave P5b): feature-phone access to registration, market
 * prices, opportunities and course enrolment via Africa's Talking.
 * Stage 27 (innovation 4) adds the Planting-Window Pulse pull node
 * (AdvisoryModule; no cycle — advisory imports integrations only).
 * Stage 27 (innovation 11) adds the Price Wire pull node (AdvisoryModule;
 * no cycle — advisory imports integrations only).
 * Wave AG6 adds the My-money pull node (wallet balance, redeemable
 * vouchers, savings balance, active loans — all read-only, PIN-gated):
 * FinanceModule (LedgerService), CreditModule (CreditService,
 * CreditSavingsService) and InputVouchersModule (InputVouchersService).
 * Wave AG6 (innovation I5) adds the Harvest-window pull node (menu option
 * 8): FarmsModule (active plantings) + HarvestPlannerModule (FAO-56
 * windows). None of those modules imports the USSD channel, so there is
 * no cycle.
 */
@Module({
  imports: [
    OpportunitiesModule,
    LearningModule,
    AdvisoryModule,
    FinanceModule,
    CreditModule,
    InputVouchersModule,
    FarmsModule,
    HarvestPlannerModule
  ],
  controllers: [UssdController],
  providers: [UssdService],
  exports: [UssdService]
})
export class UssdModule {}
