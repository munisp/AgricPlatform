import { Module } from '@nestjs/common';
import { HarvestPlannerController } from './harvest-planner.controller.js';
import { HarvestPlannerService } from './harvest-planner.service.js';

/**
 * Wave AG6 innovation I5 — harvest window planner. Stateless: FAO-56
 * stage lengths (zone-adjusted) + fail-closed forecast refinement.
 */
@Module({
  controllers: [HarvestPlannerController],
  providers: [HarvestPlannerService],
  exports: [HarvestPlannerService]
})
export class HarvestPlannerModule {}
