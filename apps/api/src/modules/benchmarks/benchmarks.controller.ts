import { Body, Controller, ForbiddenException, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsNumber, IsPositive, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import type { User } from '@agric-platform/shared';
import { CurrentUser } from '../../common/auth/current-user.decorator.js';
import { Authenticated, Roles } from '../../common/auth/roles.decorator.js';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { BenchmarksService } from './benchmarks.service.js';

class ContributeHarvestDto {
  @IsString()
  @MaxLength(60)
  crop!: string;

  /** Season label, e.g. '2027-wet' — caller-assigned, never guessed. */
  @IsString()
  @Matches(/^\d{4}-(wet|dry)$/, { message: 'season must look like 2027-wet or 2027-dry' })
  season!: string;

  @IsNumber()
  @Min(-90)
  @Max(90)
  @Type(() => Number)
  latitude!: number;

  @IsNumber()
  @Min(-180)
  @Max(180)
  @Type(() => Number)
  longitude!: number;

  @IsNumber()
  @IsPositive()
  @Type(() => Number)
  yieldKgPerHa!: number;
}

/**
 * Wave AG6 innovation I3 — village benchmark. Contributions are
 * authenticated + throttled; comparisons are aggregated public goods;
 * rebuilds are restricted to admin/partner operators.
 */
@ApiTags('benchmarks')
@Controller('benchmarks')
@UseGuards(RolesGuard)
export class BenchmarksController {
  constructor(private readonly benchmarks: BenchmarksService) {}

  @Post('harvests')
  @Authenticated()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Contribute a harvest yield to the village benchmark. Snapshots publish only at >=10 distinct farmers per cell.'
  })
  async contribute(@Body() dto: ContributeHarvestDto, @CurrentUser() actor: User | null) {
    if (!actor) {
      throw new ForbiddenException('Sign-in required');
    }
    return { data: await this.benchmarks.contribute(actor.id, dto) };
  }

  @Post('rebuild')
  @Roles('admin', 'partner')
  @ApiOperation({
    summary:
      'Rebuild all percentile snapshots from contributed harvests (k>=10 enforced; stale sub-threshold snapshots are deleted).'
  })
  async rebuild(@CurrentUser() actor: User | null) {
    if (!actor) {
      throw new ForbiddenException('Sign-in required');
    }
    return { data: await this.benchmarks.rebuild(actor.id) };
  }

  @Get('compare')
  @ApiOperation({
    summary:
      'Compare a yield against the cell benchmark (p25/p50/p75). Unavailable when the cell has fewer than 10 contributors.'
  })
  async compare(
    @Query('crop') crop: string,
    @Query('season') season: string,
    @Query('lat') lat: string,
    @Query('long') long: string,
    @Query('yieldKgPerHa') yieldKgPerHa?: string
  ) {
    return {
      data: await this.benchmarks.compare({
        crop: crop ?? '',
        season: season ?? '',
        latitude: Number(lat),
        longitude: Number(long),
        ...(yieldKgPerHa !== undefined ? { yieldKgPerHa: Number(yieldKgPerHa) } : {})
      })
    };
  }
}
