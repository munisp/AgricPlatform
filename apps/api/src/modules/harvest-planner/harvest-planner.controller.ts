import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { HarvestPlannerService } from './harvest-planner.service.js';

/**
 * Wave AG6 innovation I5 — harvest window planner. Read-only decision
 * support: a literature-based maturity window plus fail-closed
 * forecast-based harvest-day suggestions.
 */
@ApiTags('harvest-planner')
@Controller('harvest-planner')
@UseGuards(RolesGuard)
export class HarvestPlannerController {
  constructor(private readonly planner: HarvestPlannerService) {}

  @Get('assess')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Maturity window + harvest-day suggestions for a planting. Forecast suggestions are absent (fail-closed) without live weather.'
  })
  async assess(
    @Query('crop') crop: string,
    @Query('plantedAt') plantedAt: string,
    @Query('lat') lat: string,
    @Query('long') long: string
  ) {
    return {
      data: await this.planner.assess({
        crop: crop ?? '',
        plantedAt: plantedAt ?? '',
        latitude: Number(lat),
        longitude: Number(long)
      })
    };
  }
}
