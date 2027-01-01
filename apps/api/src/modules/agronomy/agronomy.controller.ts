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
      'Normalised weather forecast (hourly + daily) for a point. Live Open-Meteo by default; AGRONOMY_WEATHER_DRIVER=stub selects the simulated fixture.'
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
    summary: 'Temperature-Humidity Index heat-stress alerts (none/minor/moderate/severe/critical). Localized advice via ?locale=en|ha|yo|ig|pcm.'
  })
  async thiAlerts(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('locale') locale?: string
  ) {
    return {
      data: await this.agronomy.getThiAlerts(actor, parseCoordinate(lat, 'lat'), parseCoordinate(long, 'long'), locale)
    };
  }

  @Get('weather/spray-windows')
  @Authenticated()
  @ApiOperation({ summary: 'Per-day spray-condition windows (wind/temp/RH/no-rain daylight hours). Localized advice via ?locale.' })
  async spray(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('locale') locale?: string
  ) {
    return {
      data: await this.agronomy.getSprayWindows(actor, parseCoordinate(lat, 'lat'), parseCoordinate(long, 'long'), locale)
    };
  }

  @Get('weather/uav-conditions')
  @Authenticated()
  @ApiOperation({ summary: 'Per-day UAV (spray-drone) flight-condition verdicts. Localized advice via ?locale.' })
  async uav(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('locale') locale?: string
  ) {
    return {
      data: await this.agronomy.getUavConditions(actor, parseCoordinate(lat, 'lat'), parseCoordinate(long, 'long'), locale)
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
      'FAO-56 Penman-Monteith crop water need for a crop + planting date (ETo, Kc, net irrigation). Zone-adjusted stage lengths; localized advice via ?locale.'
  })
  async waterNeed(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('crop') crop?: string,
    @Query('plantedAt') plantedAt?: string,
    @Query('areaHectares') areaHectares?: string,
    @Query('locale') locale?: string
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
        parsePositive(areaHectares, 'areaHectares', 1),
        locale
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
  @ApiOperation({ summary: 'Growing degree-day pest risk assessment for a point. Localized severity advice via ?locale.' })
  async pestRisk(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('pest') pest?: string,
    @Query('locale') locale?: string
  ) {
    if (!pest) throw new BadRequestException('pest is required');
    return {
      data: await this.agronomy.getPestRisk(actor, parseCoordinate(lat, 'lat'), parseCoordinate(long, 'long'), pest, locale)
    };
  }

  @Get('zones')
  @Authenticated()
  @ApiOperation({
    summary:
      'Nigerian agro-ecological zone classification + wet-season windows for a latitude (wave AG2 calibration layer).'
  })
  async zones(@CurrentUser() actor: User | null, @Query('lat') lat?: string) {
    return { data: this.agronomy.getZoneReport(actor, parseCoordinate(lat, 'lat')) };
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

  /* --------------------------- wave AG4 -------------------------------- */

  @Get('soil/profile')
  @Authenticated()
  @ApiOperation({
    summary:
      'Soil profile (texture, pH, organic carbon, water capacity) for a point. Live ISRIC SoilGrids by default; AGRONOMY_SOIL_DRIVER=stub selects the simulated fixture.'
  })
  async soilProfile(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string
  ) {
    return {
      data: await this.agronomy.getSoilProfile(
        actor,
        parseCoordinate(lat, 'lat'),
        parseCoordinate(long, 'long')
      )
    };
  }

  @Get('weather/seasonal-outlook')
  @Authenticated()
  @ApiOperation({
    summary:
      'Multi-month seasonal outlook (Open-Meteo ECMWF SEAS5). Honest low-skill labelling — planning hints, not forecasts.'
  })
  async seasonalOutlook(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('months') months?: string
  ) {
    return {
      data: await this.agronomy.getSeasonalOutlook(
        actor,
        parseCoordinate(lat, 'lat'),
        parseCoordinate(long, 'long'),
        months ? Math.min(Math.max(Number(months) || 6, 1), 6) : 6
      )
    };
  }

  @Get('ndvi/plot-health')
  @Authenticated()
  @ApiOperation({
    summary:
      'NDVI vegetation-index series + crop-health assessment. Stub driver by default (no keyless live NDVI source); configure AGRONOMY_NDVI_* for live satellite data.'
  })
  async ndviHealth(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('days') days?: string
  ) {
    return {
      data: await this.agronomy.getNdviHealth(
        actor,
        parseCoordinate(lat, 'lat'),
        parseCoordinate(long, 'long'),
        days ? Math.min(Math.max(Number(days) || 60, 10), 180) : 60
      )
    };
  }

  @Post('pest/diagnose')
  @Authenticated()
  @ApiOperation({
    summary:
      'Pest image diagnosis (advisory, never authoritative). Stub driver returns an honest non-diagnosis until a live vision provider is configured.'
  })
  async diagnosePest(
    @CurrentUser() actor: User | null,
    @Body() body: { imageRef?: string; imageBase64?: string; crop?: string }
  ) {
    return { data: await this.agronomy.diagnosePestImage(actor, body ?? {}) };
  }

  @Get('credit-readiness')
  @Authenticated()
  @ApiOperation({
    summary:
      'Agronomy telemetry credit-readiness score for a plot (0-100 with factor breakdown). Advisory signal only — never an automated lending decision.'
  })
  async creditReadiness(@CurrentUser() actor: User | null, @Query('plotId') plotId?: string) {
    if (!plotId) {
      throw new BadRequestException('plotId is required');
    }
    return { data: await this.agronomy.getCreditReadiness(actor, plotId) };
  }

  @Get('rotation/:plotId')
  @Authenticated()
  @ApiOperation({
    summary:
      'Rotation & intercropping advice from the plot\'s planting history (crop-family rotation risk, next-family crops, Nigerian intercrop pairs). Rules v1, pending agronomist review.'
  })
  async rotationAdvice(@Param('plotId') plotId: string, @CurrentUser() actor: User | null) {
    return { data: await this.agronomy.getRotationAdvice(actor, plotId) };
  }

  @Get('planting-window')
  @Authenticated()
  @ApiOperation({
    summary:
      'Planting-window advisor: rainfall-onset detection over the 7-day forecast inside the zone wet-season calendar (upcoming/open/closing/closed). Onset unverified on the stub driver — labelled.'
  })
  async plantingWindow(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('crop') crop?: string
  ) {
    if (!crop) throw new BadRequestException('crop is required');
    return {
      data: await this.agronomy.getPlantingWindowAdvice(
        actor,
        parseCoordinate(lat, 'lat'),
        parseCoordinate(long, 'long'),
        crop
      )
    };
  }

  @Get('water-balance')
  @Authenticated()
  @ApiOperation({
    summary:
      'Daily soil water-balance irrigation schedule (FAO-56 bucket: TAW/RAW, stress days, irrigate-by date + net depth). Assumed texture/depletion are labelled.'
  })
  async waterBalance(
    @CurrentUser() actor: User | null,
    @Query('lat') lat?: string,
    @Query('long') long?: string,
    @Query('crop') crop?: string,
    @Query('plantedAt') plantedAt?: string,
    @Query('currentDepletionMm') currentDepletionMm?: string
  ) {
    if (!crop) throw new BadRequestException('crop is required');
    if (!plantedAt) throw new BadRequestException('plantedAt is required (ISO date)');
    const depletion =
      currentDepletionMm === undefined || currentDepletionMm === ''
        ? undefined
        : Number(currentDepletionMm);
    if (depletion !== undefined && (!Number.isFinite(depletion) || depletion < 0)) {
      throw new BadRequestException('currentDepletionMm must be a non-negative number');
    }
    return {
      data: await this.agronomy.getWaterBalanceSchedule(
        actor,
        parseCoordinate(lat, 'lat'),
        parseCoordinate(long, 'long'),
        crop,
        plantedAt,
        depletion
      )
    };
  }

  @Get('yield-forecast/:plotId')
  @Authenticated()
  @ApiOperation({
    summary:
      'Pre-harvest yield forecast for the plot\'s most recent active planting (literature base × zone × bounded late-planting/water-stress/live-NDVI factors). Low confidence, not a contract.'
  })
  async yieldForecast(@Param('plotId') plotId: string, @CurrentUser() actor: User | null) {
    return { data: await this.agronomy.getYieldForecast(actor, plotId) };
  }

  @Post('calibration/observations')
  @Authenticated()
  @ApiOperation({
    summary:
      'Record a field trial observation (Nigerian calibration programme). Idempotent on a client-supplied id. Observations are evidence; calibration advances only via human review.'
  })
  async recordTrialObservation(
    @CurrentUser() actor: User | null,
    @Body() body: Record<string, unknown>
  ) {
    return {
      data: await this.agronomy.recordTrialObservation(actor, (body ?? {}) as never)
    };
  }

  @Get('calibration/observations')
  @Authenticated()
  @ApiOperation({ summary: "List the caller's own field trial observations." })
  async listTrialObservations(
    @CurrentUser() actor: User | null,
    @Query('crop') crop?: string,
    @Query('measurement') measurement?: string,
    @Query('state') state?: string
  ) {
    return {
      data: await this.agronomy.listTrialObservations(actor, {
        ...(crop ? { crop } : {}),
        ...(measurement ? { measurement: measurement as never } : {}),
        ...(state ? { state } : {})
      })
    };
  }

  @Get('calibration/coverage')
  @Authenticated()
  @ApiOperation({
    summary: 'Calibration evidence coverage matrix (observations by crop+measurement).'
  })
  async trialCoverage(@CurrentUser() actor: User | null) {
    return { data: await this.agronomy.getTrialCoverage(actor) };
  }

  @Get('integrations/status')
  @Authenticated()
  @ApiOperation({
    summary: 'Consolidated honest status of every agronomy driver port (weather, geoid, soil, seasonal, NDVI, pest diagnosis).'
  })
  async integrationsStatus(@CurrentUser() actor: User | null) {
    return { data: await this.agronomy.integrationsStatus(actor) };
  }
}
