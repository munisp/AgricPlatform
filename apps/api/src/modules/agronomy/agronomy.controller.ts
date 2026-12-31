import { BadRequestException, Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@agric-platform/shared';
import { CurrentUser } from '../../common/auth/current-user.decorator.js';
import { Authenticated } from '../../common/auth/roles.decorator.js';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { AgronomyService } from './agronomy.service.js';

function parseCoordinate(raw: string | undefined, name: 'lat' | 'long'): number {
  if (raw === undefined || raw === '') {
    throw new BadRequestException(`${name} is required`);
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new BadRequestException(`${name} must be a number`);
  }
  const [min, max] = name === 'lat' ? [-90, 90] : [-180, 180];
  if (value < min || value > max) {
    throw new BadRequestException(`${name} must be between ${min} and ${max}`);
  }
  return value;
}

function parsePositive(raw: string | undefined, name: string, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new BadRequestException(`${name} must be a positive number`);
  }
  return value;
}

@ApiTags('agronomy')
@UseGuards(RolesGuard)
@Controller('agronomy')
export class AgronomyController {
  constructor(private readonly agronomy: AgronomyService) {}

  @Get('weather/forecast')
  @Authenticated()
  @ApiOperation({
    summary:
      'Normalised weather forecast (hourly + daily) for a point. Simulated fixture unless AGRONOMY_WEATHER_DRIVER=open-meteo.'
  })
  async forecast(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('days') days?: string
  ) {
    return {
      data: await this.agronomy.getForecast(
        actor,
        parseCoordinate(lat, 'lat'),
        parseCoordinate(long, 'long'),
        days ? Math.min(Math.max(Number(days) || 5, 1), 7) : undefined
      )
    };
  }

  @Get('weather/thi-alerts')
  @Authenticated()
  @ApiOperation({
    summary: 'Temperature-Humidity Index heat-stress alerts (none/minor/moderate/severe/critical).'
  })
  async thiAlerts(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string
  ) {
    return {
      data: await this.agronomy.getThiAlerts(actor, parseCoordinate(lat, 'lat'), parseCoordinate(long, 'long'))
    };
  }

  @Get('weather/spray-windows')
  @Authenticated()
  @ApiOperation({ summary: 'Per-day spray-condition windows (wind/temp/RH/no-rain daylight hours).' })
  async spray(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string
  ) {
    return {
      data: await this.agronomy.getSprayWindows(actor, parseCoordinate(lat, 'lat'), parseCoordinate(long, 'long'))
    };
  }

  @Get('weather/uav-conditions')
  @Authenticated()
  @ApiOperation({ summary: 'Per-day UAV (spray-drone) flight-condition verdicts.' })
  async uav(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string
  ) {
    return {
      data: await this.agronomy.getUavConditions(actor, parseCoordinate(lat, 'lat'), parseCoordinate(long, 'long'))
    };
  }

  @Get('weather/status')
  @Authenticated()
  @ApiOperation({ summary: 'Honest weather driver status (driver, configured, healthy).' })
  async weatherStatus(@CurrentUser() actor: User | null) {
    return { data: await this.agronomy.weatherStatus(actor) };
  }

  @Get('irrigation/water-need')
  @Authenticated()
  @ApiOperation({
    summary:
      'FAO-56 Penman-Monteith crop water need for a crop + planting date (ETo, Kc, net irrigation).'
  })
  async waterNeed(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('crop') crop?: string,
    @Query('plantedAt') plantedAt?: string,
    @Query('areaHectares') areaHectares?: string
  ) {
    if (!crop) throw new BadRequestException('crop is required');
    if (!plantedAt) throw new BadRequestException('plantedAt is required (ISO date)');
    return {
      data: await this.agronomy.getWaterNeed(
        actor,
        parseCoordinate(lat, 'lat'),
        parseCoordinate(long, 'long'),
        crop,
        plantedAt,
        parsePositive(areaHectares, 'areaHectares', 1)
      )
    };
  }

  @Get('pest/catalogue')
  @Authenticated()
  @ApiOperation({ summary: 'Supported pest models (Nigerian staples; uncalibrated defaults).' })
  async catalogue(@CurrentUser() actor: User | null) {
    return { data: this.agronomy.getPestCatalogue(actor) };
  }

  @Get('pest/risk')
  @Authenticated()
  @ApiOperation({ summary: 'Growing degree-day pest risk assessment for a point.' })
  async pestRisk(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('pest') pest?: string
  ) {
    if (!pest) throw new BadRequestException('pest is required');
    return {
      data: await this.agronomy.getPestRisk(actor, parseCoordinate(lat, 'lat'), parseCoordinate(long, 'long'), pest)
    };
  }

  @Get('ocsm/plots/:plotId')
  @Authenticated()
  @ApiOperation({
    summary: 'OCSM-compatible JSON-LD projection of a farm plot and its plantings (clean-room mapping).'
  })
  async ocsmPlot(@CurrentUser() actor: User | null, @Param('plotId') plotId: string) {
    return { data: await this.agronomy.getOcsmPlot(actor, plotId) };
  }

  @Post('geoid/register')
  @Authenticated()
  @ApiOperation({
    summary:
      'Register a parcel boundary for a GeoID (plotId or raw WKT). Deterministic local ID unless GEOID_DRIVER=agstack.'
  })
  async registerGeoId(
    @CurrentUser() actor: User | null,
    @Body() body: { plotId?: string; wkt?: string }
  ) {
    return { data: await this.agronomy.registerGeoId(actor, body ?? {}) };
  }

  @Get('geoid/status')
  @Authenticated()
  @ApiOperation({ summary: 'Honest GeoID driver status (driver, configured, healthy).' })
  async geoidStatus(@CurrentUser() actor: User | null) {
    return { data: await this.agronomy.geoidStatus(actor) };
  }
}
