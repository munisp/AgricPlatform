import { Body, Controller, ForbiddenException, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import type { User } from '@agric-platform/shared';
import { CurrentUser } from '../../common/auth/current-user.decorator.js';
import { Authenticated } from '../../common/auth/roles.decorator.js';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { PestMeshService } from './pest-mesh.service.js';

class ReportSightingDto {
  @IsString()
  @MaxLength(80)
  pestId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  crop?: string;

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

  @IsIn(['low', 'moderate', 'high'])
  severity!: 'low' | 'moderate' | 'high';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/**
 * Wave AG6 innovation I1 — pest outbreak mesh. Sighting writes are
 * authenticated + throttled (crowd data must not be spoofable at scale);
 * reads are open because alert statuses are aggregated, k-anonymised
 * public goods (like weather).
 */
@ApiTags('pest-mesh')
@Controller('pest-mesh')
@UseGuards(RolesGuard)
export class PestMeshController {
  constructor(private readonly pestMesh: PestMeshService) {}

  @Post('reports')
  @Authenticated()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Report a pest sighting. Aggregates into the H3 cell mesh; crossing 10 distinct reporters declares an outbreak (one event per crossing).'
  })
  async report(@Body() dto: ReportSightingDto, @CurrentUser() actor: User | null) {
    if (!actor) {
      throw new ForbiddenException('Sign-in required');
    }
    return { data: await this.pestMesh.reportSighting(actor.id, dto) };
  }

  @Get('status')
  @ApiOperation({
    summary:
      'Pest pressure for the cell containing a point. Reporter counts below 5 are suppressed (k-anonymity).'
  })
  async status(
    @Query('lat') lat: string,
    @Query('long') long: string,
    @Query('pestId') pestId?: string
  ) {
    return {
      data: await this.pestMesh.cellStatus(Number(lat), Number(long), pestId || undefined)
    };
  }

  @Get('alerts')
  @ApiOperation({
    summary: 'Watch/outbreak cells around a point (own cell + first ring).'
  })
  async alerts(@Query('lat') lat: string, @Query('long') long: string) {
    return { data: await this.pestMesh.alertsNear(Number(lat), Number(long)) };
  }
}
