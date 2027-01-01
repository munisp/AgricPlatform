import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException
} from '@nestjs/common';
import type { CropPlanting, FarmPlot, TrialObservation, User } from '@agric-platform/shared';
import {
  ProviderConfigError,
  ProviderHttpError,
  ProviderRequestError
} from '../integrations/drivers/http.js';
import { FarmsService } from '../farms/farms.service.js';
import {
  createWeatherDriver,
  type WeatherDriver,
  type WeatherForecast
} from './weather/weather.drivers.js';
import {
  sprayWindows,
  temperatureHumidityIndex,
  thiSeverity,
  uavConditions,
  type SprayWindowDay,
  type ThiSeverity,
  type UavDay
} from './weather/thi.js';
import {
  cropCoefficient,
  dailyEto,
  kcAtGrowthStage,
  mmToLitres,
  netIrrigationMm,
  CROP_COEFFICIENTS,
  type CropCoefficient
} from './irrigation/eto.js';
import {
  accumulateGdd,
  currentStage,
  nextStage,
  pestSeverity,
  pestModel,
  PEST_CATALOGUE,
  type DailyTemp,
  type PestModel
} from './pest/gdd.js';
import {
  createGeoIdDriver,
  geojsonToWkt,
  type GeoIdDriver,
  type GeoIdRegistration
} from './geoid/geoid.drivers.js';
import { toOcsmDocument, type JsonLdDocument } from './ocsm/ocsm.serializer.js';
import {
  calibrationBlock,
  KC_PROVENANCE,
  NIGERIAN_PEST_EXTENSIONS,
  pestProvenance,
  stageDaysForZone,
  zonedCropRule,
  zoneReport,
  type CalibrationBlock,
  type ZoneReport
} from './calibration/nigeria.js';
import { findCropRule, type DailyRainPoint } from '../advisory/planting-window.js';
import { zoneForLatitude, type AgroZone } from './calibration/zones.js';
import {
  agronomyMessage,
  resolveAgronomyLocale,
  AGRONOMY_TRANSLATION_REVIEW,
  type AgronomyMessageLocale
} from './i18n.js';
// Wave AG4: soil profile, seasonal outlook, NDVI crop health, pest image
// diagnosis, credit-readiness scoring and the field-calibration capture
// channel. All external access goes through driver ports with fail-closed
// semantics, same doctrine as weather/geoid.
import { createSoilDriver, type SoilDriver } from './soil/soil.drivers.js';
import { rootZoneWaterMm, type TextureClass } from './soil/soil.js';
import { createSeasonalDriver, type SeasonalDriver } from './weather/seasonal.drivers.js';
import { createNdviDriver, type NdviDriver } from './ndvi/ndvi.drivers.js';
import { assessNdviSeries } from './ndvi/ndvi.js';
import { createDiagnosisDriver, type DiagnosisDriver } from './pest/diagnosis.drivers.js';
import { creditReadinessScore, type CreditReadinessScore } from './score.js';
// Wave AG12 advisory innovations: rotation advisor, planting-window
// advisor, water-balance scheduler and pre-harvest yield forecast. The
// engines are pure; this layer wires drivers + farms access and preserves
// every honesty label (assumptions, provenance, stub/live basis).
import { adviseRotation, type RotationAdvice } from './rotation/rotation.js';
import {
  assessPlantingWindow,
  type PlantingWindowAdvice
} from './planting-window/planting-window.js';
import {
  runWaterBalance,
  type WaterBalanceSchedule
} from './water-balance/water-balance.js';
import { forecastYield, type YieldForecast } from './yield/yield-forecast.js';
import {
  assertValidTrialObservation,
  trialCoverage,
  type CreateTrialObservationInput
} from './calibration/trials.js';
import { newId } from '../../common/async-repository.js';
import { TRIAL_OBSERVATION_REPOSITORY } from '../../database/persistence.tokens.js';
import type { TrialObservationRepository } from '../../database/repositories/trial-observation.repository.js';

function requireUser(actor: User | null): User {
  if (!actor) {
    throw new UnauthorizedException('Authentication required for agronomy services');
  }
  return actor;
}

/** Map provider failures to an honest 503 — never silently serve the stub. */
function asUnavailable(error: unknown, what: string): never {
  if (
    error instanceof ProviderConfigError ||
    error instanceof ProviderHttpError ||
    error instanceof ProviderRequestError
  ) {
    throw new ServiceUnavailableException(
      `${what} is unavailable (driver error: ${error.message}). No substitute data was served.`
    );
  }
  throw error;
}

/** AG1 catalogue plus the wave-AG2 Nigerian extensions. */
const ALL_PESTS: readonly PestModel[] = [...PEST_CATALOGUE, ...NIGERIAN_PEST_EXTENSIONS];

function allPestModel(id: string): PestModel | undefined {
  return ALL_PESTS.find((p) => p.id === id) ?? pestModel(id);
}

export interface ThiAlert {
  date: string;
  thi: number;
  severity: ThiSeverity;
  /** Localized farmer advice for the severity (wave AG2). */
  advice: string;
}

export interface WaterNeedResult {
  crop: string;
  zone: AgroZone;
  daysSincePlanting: number;
  kc: number;
  basis: 'live' | 'stub';
  source: string;
  days: {
    date: string;
    etoMm: number;
    kc: number;
    etcMm: number;
    rainMm: number;
    netIrrigationMm: number;
    netIrrigationLitresPerHectare: number;
  }[];
  totals: { etcMm: number; netIrrigationMm: number; netIrrigationLitres: number };
  /**
   * ETo provenance (wave AG3, OpenAgri runtime-conformance fix): the live
   * driver supplies Open-Meteo's et0_fao_evapotranspiration — the same
   * variable OpenAgri IrrigationManagement serves; the stub driver falls
   * back to the locally-computed FAO-56 Penman-Monteith.
   */
  etoSource: 'open-meteo' | 'fao56-pm' | 'mixed';
  /** Localized one-line irrigation advice (wave AG2). */
  advice: string;
  /** Provenance block — replaces the wave-AG1 flat `calibrated: false`. */
  calibration: CalibrationBlock;
}

/**
 * Agronomy service (waves AG1+AG2): the OpenAgri agronomy layer
 * re-implemented natively in this stack — weather/THI/spray/UAV, FAO-56
 * irrigation water need, GDD pest models, OCSM-compatible JSON-LD
 * projection, and the AgStack GeoID registry client. AG2 adds the
 * Nigerian calibration layer (zones, provenance, extended pest catalogue)
 * and localized advisory strings. All provider access goes through driver
 * ports with fail-closed semantics (see weather.drivers / geoid.drivers).
 */
@Injectable()
export class AgronomyService {
  private weatherDriver: WeatherDriver | undefined;
  private geoIdDriver: GeoIdDriver | undefined;
  // Wave AG4 driver ports (lazy, same doctrine as weather/geoid).
  private soilDriver: SoilDriver | undefined;
  private seasonalDriver: SeasonalDriver | undefined;
  private ndviDriver: NdviDriver | undefined;
  private diagnosisDriver: DiagnosisDriver | undefined;

  constructor(
    @Optional() private readonly farms?: FarmsService,
    // Wave AG4: field-calibration capture channel. Optional so bare unit
    // constructions keep working; trial calls fail closed without it.
    @Optional()
    @Inject(TRIAL_OBSERVATION_REPOSITORY)
    private readonly trials?: TrialObservationRepository
  ) {}

  private weather(): WeatherDriver {
    if (!this.weatherDriver) {
      this.weatherDriver = createWeatherDriver();
    }
    return this.weatherDriver;
  }

  private soil(): SoilDriver {
    if (!this.soilDriver) {
      this.soilDriver = createSoilDriver();
    }
    return this.soilDriver;
  }

  private seasonal(): SeasonalDriver {
    if (!this.seasonalDriver) {
      this.seasonalDriver = createSeasonalDriver();
    }
    return this.seasonalDriver;
  }

  private ndvi(): NdviDriver {
    if (!this.ndviDriver) {
      this.ndviDriver = createNdviDriver();
    }
    return this.ndviDriver;
  }

  private diagnosis(): DiagnosisDriver {
    if (!this.diagnosisDriver) {
      this.diagnosisDriver = createDiagnosisDriver();
    }
    return this.diagnosisDriver;
  }

  private trialStore(): TrialObservationRepository {
    if (!this.trials) {
      throw new ServiceUnavailableException(
        'field trial observation store is not configured in this deployment'
      );
    }
    return this.trials;
  }

  private geoid(): GeoIdDriver {
    if (!this.geoIdDriver) {
      this.geoIdDriver = createGeoIdDriver();
    }
    return this.geoIdDriver;
  }

  private async forecast(lat: number, long: number, days = 5): Promise<WeatherForecast> {
    try {
      return await this.weather().forecast(lat, long, days);
    } catch (error) {
      asUnavailable(error, 'Weather forecast');
    }
  }

  private locale(raw?: string): AgronomyMessageLocale {
    return resolveAgronomyLocale(raw);
  }

  async getForecast(actor: User | null, lat: number, long: number, days?: number) {
    requireUser(actor);
    const fc = await this.forecast(lat, long, days ?? 5);
    return {
      latitude: fc.latitude,
      longitude: fc.longitude,
      elevationM: fc.elevationM,
      timezone: fc.timezone,
      basis: fc.basis,
      source: fc.source,
      fetchedAt: fc.fetchedAt,
      days: fc.days,
      hours: fc.hours
    };
  }

  async getThiAlerts(actor: User | null, lat: number, long: number, localeRaw?: string) {
    requireUser(actor);
    const locale = this.locale(localeRaw);
    const fc = await this.forecast(lat, long, 5);
    const alerts: ThiAlert[] = fc.days.map((d) => {
      // Worst-case daily THI uses the hot/dry extreme of the day.
      const thi = temperatureHumidityIndex(d.tempMaxC, d.rhMeanPercent);
      const severity = thiSeverity(thi);
      return {
        date: d.date,
        thi: Math.round(thi * 10) / 10,
        severity,
        advice: agronomyMessage(locale, `thi.${severity}` as const)
      };
    });
    return {
      basis: fc.basis,
      source: fc.source,
      locale,
      translationReview: locale === 'en' ? undefined : AGRONOMY_TRANSLATION_REVIEW,
      thresholds: { minor: 72, moderate: 79, severe: 84, critical: 89 },
      alerts
    };
  }

  async getSprayWindows(
    actor: User | null,
    lat: number,
    long: number,
    localeRaw?: string
  ): Promise<{
    basis: 'live' | 'stub';
    source: string;
    locale: AgronomyMessageLocale;
    days: (SprayWindowDay & { advice: string })[];
  }> {
    requireUser(actor);
    const locale = this.locale(localeRaw);
    const fc = await this.forecast(lat, long, 5);
    return {
      basis: fc.basis,
      source: fc.source,
      locale,
      days: sprayWindows(fc.hours).map((d) => ({
        ...d,
        advice: agronomyMessage(locale, `spray.${d.verdict}` as const)
      }))
    };
  }

  async getUavConditions(
    actor: User | null,
    lat: number,
    long: number,
    localeRaw?: string
  ): Promise<{
    basis: 'live' | 'stub';
    source: string;
    locale: AgronomyMessageLocale;
    days: (UavDay & { advice: string })[];
  }> {
    requireUser(actor);
    const locale = this.locale(localeRaw);
    const fc = await this.forecast(lat, long, 5);
    return {
      basis: fc.basis,
      source: fc.source,
      locale,
      days: uavConditions(fc.hours).map((d) => ({
        ...d,
        advice: agronomyMessage(locale, `uav.${d.verdict}` as const)
      }))
    };
  }

  async getWaterNeed(
    actor: User | null,
    lat: number,
    long: number,
    crop: string,
    plantedAt: string,
    areaHectares = 1,
    localeRaw?: string
  ): Promise<WaterNeedResult> {
    requireUser(actor);
    const locale = this.locale(localeRaw);
    const base = cropCoefficient(crop);
    if (!base) {
      throw new BadRequestException(
        `unsupported crop '${crop}' — supported: ${CROP_COEFFICIENTS.map((c) => c.crop).join(', ')}`
      );
    }
    const plantedMs = Date.parse(plantedAt);
    if (!Number.isFinite(plantedMs)) {
      throw new BadRequestException('plantedAt must be an ISO date');
    }
    // Wave AG2: zone-adjusted stage lengths (short-season cereals in the
    // far north run ~10% shorter); zone derived from latitude.
    const zone = zoneForLatitude(lat);
    const cc: CropCoefficient = { ...base, stageDays: stageDaysForZone(base.crop, zone, base.stageDays) };
    const fc = await this.forecast(lat, long, 7);
    const daysSincePlanting = Math.max(
      0,
      Math.floor((Date.parse(fc.days[0]?.date ?? plantedAt) - plantedMs) / 86_400_000)
    );
    const days = fc.days.map((d, i) => {
      // Wave AG3: prefer the provider's FAO-56 ETo (OpenAgri parity —
      // running both stacks side-by-side showed a systematic +0.5 mm/day
      // bias in the locally-computed PM against Open-Meteo's et0); the
      // local PM remains the fallback for drivers that don't supply it.
      const eto =
        d.etoMm ??
        dailyEto({
          latitudeDeg: fc.latitude,
          julianDay: julianDay(d.date),
          elevationM: fc.elevationM,
          tempMaxC: d.tempMaxC,
          tempMinC: d.tempMinC,
          rhMeanPercent: d.rhMeanPercent,
          wind10mMs: d.windMaxKmh / 3.6,
          shortwaveMjM2Day: d.shortwaveMjM2Day
        });
      const kc = kcAtGrowthStage(cc, daysSincePlanting + i);
      const etc = eto * kc;
      const net = netIrrigationMm(etc, d.precipitationMm);
      return {
        date: d.date,
        etoMm: round2(eto),
        kc: round2(kc),
        etcMm: round2(etc),
        rainMm: round2(d.precipitationMm),
        netIrrigationMm: round2(net),
        netIrrigationLitresPerHectare: Math.round(mmToLitres(net, 1))
      };
    });
    const totalEtc = days.reduce((s, d) => s + d.etcMm, 0);
    const totalNet = days.reduce((s, d) => s + d.netIrrigationMm, 0);
    const totalLitres = Math.round(mmToLitres(totalNet, areaHectares));
    const providerDays = fc.days.filter((d) => d.etoMm !== undefined).length;
    const etoSource: WaterNeedResult['etoSource'] =
      providerDays === fc.days.length ? 'open-meteo' : providerDays === 0 ? 'fao56-pm' : 'mixed';
    return {
      crop: cc.crop,
      zone,
      daysSincePlanting,
      kc: round2(kcAtGrowthStage(cc, daysSincePlanting)),
      basis: fc.basis,
      source: fc.source,
      days,
      totals: {
        etcMm: round2(totalEtc),
        netIrrigationMm: round2(totalNet),
        netIrrigationLitres: totalLitres
      },
      etoSource,
      advice:
        totalNet > 0
          ? agronomyMessage(locale, 'irrigation.needed', { litres: totalLitres })
          : agronomyMessage(locale, 'irrigation.notNeeded'),
      calibration: calibrationBlock(KC_PROVENANCE)
    };
  }

  async getPestRisk(actor: User | null, lat: number, long: number, pestId: string, localeRaw?: string) {
    requireUser(actor);
    const locale = this.locale(localeRaw);
    const model = allPestModel(pestId);
    if (!model) {
      throw new BadRequestException(
        `unknown pest '${pestId}' — catalogue: ${ALL_PESTS.map((p) => p.id).join(', ')}`
      );
    }
    const fc = await this.forecast(lat, long, 7);
    const temps: DailyTemp[] = fc.days.map((d) => ({
      date: d.date,
      tempMaxC: d.tempMaxC,
      tempMinC: d.tempMinC
    }));
    const accumulated = accumulateGdd(temps, model);
    const stage = currentStage(model, accumulated);
    const next = nextStage(model, accumulated);
    const meanDailyDd = temps.length > 0 ? accumulated / temps.length : 0;
    const severity = pestSeverity(model, accumulated);
    return {
      pestId: model.id,
      pestName: model.name,
      baseTempC: model.baseTempC,
      window: { from: temps[0]?.date, to: temps[temps.length - 1]?.date },
      accumulatedDd: round2(accumulated),
      currentStage: stage,
      nextStage: next
        ? {
            stage: next.stage,
            cumulativeDd: next.cumulativeDd,
            ddRemaining: round2(next.cumulativeDd - accumulated),
            etaDays: meanDailyDd > 0 ? Math.ceil((next.cumulativeDd - accumulated) / meanDailyDd) : undefined
          }
        : undefined,
      severity,
      severityAdvice: agronomyMessage(locale, `pest.${severity}` as const),
      riskNote: model.riskNote,
      basis: fc.basis,
      source: fc.source,
      locale,
      calibration: calibrationBlock(pestProvenance(model.id))
    };
  }

  getPestCatalogue(actor: User | null) {
    requireUser(actor);
    return ALL_PESTS.map((p) => ({
      id: p.id,
      name: p.name,
      baseTempC: p.baseTempC,
      crops: p.crops,
      stages: p.stages,
      calibration: calibrationBlock(pestProvenance(p.id))
    }));
  }

  /** Wave AG2: zone classification + season windows for a latitude. */
  getZoneReport(actor: User | null, lat: number): ZoneReport {
    requireUser(actor);
    return zoneReport(lat);
  }

  async getOcsmPlot(actor: User | null, plotId: string): Promise<JsonLdDocument> {
    const user = requireUser(actor);
    if (!this.farms) {
      throw new ServiceUnavailableException('farms service unavailable in this deployment');
    }
    const plot: FarmPlot = await this.farms.getPlot(user, plotId);
    const plantings: CropPlanting[] = await this.farms.listPlantings(user, plotId);
    return toOcsmDocument(plot, plantings);
  }

  async registerGeoId(
    actor: User | null,
    input: { plotId?: string; wkt?: string }
  ): Promise<GeoIdRegistration & { plotId?: string }> {
    const user = requireUser(actor);
    let wkt = input.wkt;
    const plotId = input.plotId;
    if (!wkt) {
      if (!plotId) {
        throw new BadRequestException('provide plotId or wkt');
      }
      if (!this.farms) {
        throw new ServiceUnavailableException('farms service unavailable in this deployment');
      }
      const plot = await this.farms.getPlot(user, plotId);
      if (!plot.boundaryGeojson) {
        throw new BadRequestException(
          `plot '${plotId}' has no captured boundary; walk the perimeter in the mobile app first`
        );
      }
      wkt = geojsonToWkt(plot.boundaryGeojson);
    }
    try {
      const registration = await this.geoid().register(wkt);
      return { ...registration, ...(plotId ? { plotId } : {}) };
    } catch (error) {
      asUnavailable(error, 'GeoID registry');
    }
  }

  async weatherStatus(actor: User | null) {
    requireUser(actor);
    let driver: WeatherDriver;
    try {
      driver = this.weather();
    } catch (error) {
      return { driver: 'open-meteo', configured: false, healthy: false, detail: String(error) };
    }
    return { driver: driver.name, ...(await driver.status()) };
  }

  /* --------------------- wave AG4: soil / seasonal / NDVI --------------- */

  /** Soil profile for a point (live SoilGrids by default, CC-BY). */
  async getSoilProfile(actor: User | null, lat: number, long: number) {
    requireUser(actor);
    try {
      const profile = await this.soil().profile(lat, long);
      return {
        ...profile,
        rootZoneWaterMm: rootZoneWaterMm(profile.texture),
        calibration: {
          status: 'uncalibrated_defaults' as const,
          note: 'Texture-class literature defaults (Saxton & Rawls order-of-magnitude), not site measurements. Nigerian field calibration pending.'
        }
      };
    } catch (error) {
      asUnavailable(error, 'Soil profile');
    }
  }

  /**
   * Seasonal outlook (1-6 months). Honest low-skill labelling: tropical
   * seasonal forecasts are planning hints, never promises.
   */
  async getSeasonalOutlook(actor: User | null, lat: number, long: number, months = 6) {
    requireUser(actor);
    try {
      return await this.seasonal().outlook(lat, long, months);
    } catch (error) {
      asUnavailable(error, 'Seasonal outlook');
    }
  }

  /** NDVI crop-health assessment for a point (stub driver by default). */
  async getNdviHealth(actor: User | null, lat: number, long: number, days = 60) {
    requireUser(actor);
    try {
      const series = await this.ndvi().series(lat, long, days);
      return {
        basis: series.basis,
        source: series.source,
        fetchedAt: series.fetchedAt,
        points: series.points,
        assessment: assessNdviSeries(series.points),
        calibration: {
          status: 'uncalibrated_defaults' as const,
          note: 'Remote-sensing literature thresholds, not field-calibrated for Nigerian smallholdings.'
        }
      };
    } catch (error) {
      asUnavailable(error, 'NDVI crop health');
    }
  }

  /**
   * Pest image diagnosis. The stub driver returns an honest NON-diagnosis
   * (no candidates, zero confidence) — the pipeline is real, the eyes are
   * not, until a live vision provider is configured.
   */
  async diagnosePestImage(
    actor: User | null,
    input: { imageRef?: string; imageBase64?: string; crop?: string }
  ) {
    requireUser(actor);
    if (!input.imageRef && !input.imageBase64) {
      throw new BadRequestException('provide imageRef or imageBase64');
    }
    try {
      return await this.diagnosis().diagnose(input);
    } catch (error) {
      asUnavailable(error, 'Pest image diagnosis');
    }
  }

  /* -------------------- wave AG4: credit-readiness score ---------------- */

  /**
   * Agronomy telemetry → credit-readiness score (advisory signal for the
   * farmer and human credit officers — NEVER an automated lending
   * decision; the provenance field says so).
   */
  async getCreditReadiness(actor: User | null, plotId: string): Promise<CreditReadinessScore & {
    plotId: string;
    windowDays: number;
  }> {
    const user = requireUser(actor);
    if (!this.farms) {
      throw new ServiceUnavailableException('farms service unavailable in this deployment');
    }
    const plot = await this.farms.getPlot(user, plotId);
    const plantings = await this.farms.listPlantings(user, plotId);
    const activities = await this.farms.listActivities(user, plotId);
    const cutoff = Date.now() - 90 * 86_400_000;
    const recent = activities.filter((a) => Date.parse(a.activityDate) >= cutoff);
    let harvestRecords = 0;
    for (const planting of plantings) {
      harvestRecords += (await this.farms.listHarvests(user, planting.id)).length;
    }
    const score = creditReadinessScore({
      plotSizeHectares: plot.sizeHectares,
      distinctActivityTypes90d: new Set(recent.map((a) => a.type)).size,
      activityCount90d: recent.length,
      activePlantings: plantings.filter(
        (p) => p.status === 'growing' || p.status === 'partially_harvested'
      ).length,
      harvestRecords
    });
    return { ...score, plotId, windowDays: 90 };
  }

  /* ------------------ wave AG12: advisory innovations ------------------ */

  /**
   * F1 — rotation & intercropping advice computed from the plot's planting
   * history (rules_v1, pending agronomist review — the engine's provenance
   * record says so on every response).
   */
  async getRotationAdvice(
    actor: User | null,
    plotId: string
  ): Promise<RotationAdvice & { plotId: string }> {
    const user = requireUser(actor);
    if (!this.farms) {
      throw new ServiceUnavailableException('farms service unavailable in this deployment');
    }
    await this.farms.getPlot(user, plotId); // ownership/visibility check
    const plantings = await this.farms.listPlantings(user, plotId);
    const advice = adviseRotation(
      plantings.map((p) => ({ crop: p.crop, plantedAt: p.plantedAt }))
    );
    return { ...advice, plotId };
  }

  /**
   * F3 — planting-window advisor: rainfall-onset detection over the 7-day
   * forecast wrapped in the zone's wet-season calendar. Onset comes only
   * from the forecast horizon; on the stub driver the calendar is served
   * with an explicit UNVERIFIED note.
   */
  async getPlantingWindowAdvice(
    actor: User | null,
    lat: number,
    long: number,
    crop: string
  ): Promise<PlantingWindowAdvice & { basis: 'live' | 'stub'; source: string }> {
    requireUser(actor);
    const zone = zoneForLatitude(lat);
    const fc = await this.forecast(lat, long, 7);
    const daily: DailyRainPoint[] = fc.days.map((d) => ({
      date: d.date,
      precipitationMm: d.precipitationMm
    }));
    const referenceDate = fc.days[0]?.date ?? new Date().toISOString().slice(0, 10);
    const advice = assessPlantingWindow({
      crop,
      zone,
      daily,
      referenceDate,
      forecastBasis: fc.basis
    });
    if (advice.status === 'unavailable' && advice.reason === 'unknown_crop') {
      throw new BadRequestException(advice.notes[0] ?? `unsupported crop '${crop}'`);
    }
    return { ...advice, basis: fc.basis, source: fc.source };
  }

  /**
   * F4 — daily soil water-balance irrigation schedule (FAO-56 bucket
   * model). ETc per day from the forecast (provider ETo preferred, local
   * PM fallback); soil texture comes from the soil driver when available —
   * otherwise loam is ASSUMED and labelled `assumed_default_texture`; a
   * missing depletion reading is labelled `assumed_full_profile`.
   */
  async getWaterBalanceSchedule(
    actor: User | null,
    lat: number,
    long: number,
    crop: string,
    plantedAt: string,
    currentDepletionMm?: number
  ): Promise<
    WaterBalanceSchedule & {
      basis: 'live' | 'stub';
      source: string;
      etoSource: 'open-meteo' | 'fao56-pm' | 'mixed';
    }
  > {
    requireUser(actor);
    if (!cropCoefficient(crop)) {
      throw new BadRequestException(
        `unsupported crop '${crop}' — supported: ${CROP_COEFFICIENTS.map((c) => c.crop).join(', ')}`
      );
    }
    const plantedMs = Date.parse(plantedAt);
    if (!Number.isFinite(plantedMs)) {
      throw new BadRequestException('plantedAt must be an ISO date');
    }
    const zone = zoneForLatitude(lat);
    const fc = await this.forecast(lat, long, 7);
    const daysSincePlanting = Math.max(
      0,
      Math.floor((Date.parse(fc.days[0]?.date ?? plantedAt) - plantedMs) / 86_400_000)
    );
    // Texture is an enhancement, not a gate: on any soil-driver failure
    // the engine assumes loam and LABELS the assumption.
    let texture: TextureClass | undefined;
    try {
      const profile = await this.soil().profile(lat, long);
      texture = profile.texture === 'unknown' ? undefined : profile.texture;
    } catch {
      texture = undefined;
    }
    const schedule = runWaterBalance({
      crop,
      zone,
      texture,
      initialDepletionMm: currentDepletionMm,
      daysSincePlanting,
      days: fc.days.map((d) => ({
        date: d.date,
        etoMm:
          d.etoMm ??
          dailyEto({
            latitudeDeg: fc.latitude,
            julianDay: julianDay(d.date),
            elevationM: fc.elevationM,
            tempMaxC: d.tempMaxC,
            tempMinC: d.tempMinC,
            rhMeanPercent: d.rhMeanPercent,
            wind10mMs: d.windMaxKmh / 3.6,
            shortwaveMjM2Day: d.shortwaveMjM2Day
          }),
        rainMm: d.precipitationMm
      }))
    });
    if ('error' in schedule) {
      throw new BadRequestException(
        `unsupported crop '${crop}' — supported: ${schedule.supported.join(', ')}`
      );
    }
    const providerDays = fc.days.filter((d) => d.etoMm !== undefined).length;
    const etoSource =
      providerDays === fc.days.length
        ? ('open-meteo' as const)
        : providerDays === 0
          ? ('fao56-pm' as const)
          : ('mixed' as const);
    return { ...schedule, basis: fc.basis, source: fc.source, etoSource };
  }

  /**
   * F5 — pre-harvest yield forecast for the plot's most recent active
   * planting: literature base × zone multiplier × bounded, explainable
   * late-planting / water-stress / live-NDVI factors. Confidence is LOW
   * and notAContract — planning guidance for the farmer and aggregation
   * conversations, never a purchase commitment.
   */
  async getYieldForecast(
    actor: User | null,
    plotId: string
  ): Promise<
    YieldForecast & {
      plotId: string;
      plantingId: string;
      plantedAt: string;
      plotSizeHectares: number;
      plotEstimateTonnes: { low: number; mid: number; high: number };
    }
  > {
    const user = requireUser(actor);
    if (!this.farms) {
      throw new ServiceUnavailableException('farms service unavailable in this deployment');
    }
    const plot = await this.farms.getPlot(user, plotId);
    const plantings = await this.farms.listPlantings(user, plotId);
    const planting = plantings
      .filter((p) => p.status === 'growing' || p.status === 'partially_harvested')
      .sort((a, b) => b.plantedAt.localeCompare(a.plantedAt))[0];
    if (!planting) {
      throw new BadRequestException(
        'no active (growing) planting on this plot — a yield forecast needs a growing crop'
      );
    }
    const zone = zoneForLatitude(plot.centroidLat);

    // Late planting vs the zone-narrowed season window (AG2 calendar).
    let latePlantingDays = 0;
    const rule = findCropRule(planting.crop);
    const zoned = rule ? zonedCropRule(rule, zone) : undefined;
    if (zoned) {
      const plantedMs = Date.parse(planting.plantedAt);
      const seasonEndMs = Date.UTC(new Date(plantedMs).getUTCFullYear(), zoned.seasonEndMonth, 0);
      latePlantingDays = Math.max(0, Math.floor((plantedMs - seasonEndMs) / 86_400_000));
    }

    // Water stress days from the F4 schedule (same ETc bucket model). On
    // any forecast failure the factor is simply omitted (0 stress days).
    let waterStressDays: number;
    try {
      const schedule = await this.getWaterBalanceSchedule(
        user,
        plot.centroidLat,
        plot.centroidLong,
        planting.crop,
        planting.plantedAt
      );
      waterStressDays = schedule.stressDays;
    } catch {
      waterStressDays = 0;
    }

    // NDVI ratio only from a LIVE driver — omitted entirely on the stub.
    let ndviRatio: number | undefined;
    try {
      const series = await this.ndvi().series(plot.centroidLat, plot.centroidLong, 60);
      if (series.basis === 'live' && series.points.length >= 4) {
        const recent = series.points.slice(-3);
        const baseline = series.points.slice(0, -3);
        const recentMean = recent.reduce((s, p) => s + p.ndvi, 0) / recent.length;
        const baselineMean = baseline.reduce((s, p) => s + p.ndvi, 0) / baseline.length;
        if (baselineMean > 0) {
          ndviRatio = recentMean / baselineMean;
        }
      }
    } catch {
      ndviRatio = undefined;
    }

    const forecast = forecastYield({
      crop: planting.crop,
      zone,
      latePlantingDays,
      waterStressDays,
      ndviRatio
    });
    if ('error' in forecast) {
      throw new BadRequestException(
        `no yield model for '${planting.crop}' — supported: ${forecast.supported.join(', ')}`
      );
    }
    return {
      ...forecast,
      plotId,
      plantingId: planting.id,
      plantedAt: planting.plantedAt,
      plotSizeHectares: plot.sizeHectares,
      plotEstimateTonnes: {
        low: round2(forecast.lowTHa * plot.sizeHectares),
        mid: round2(forecast.midTHa * plot.sizeHectares),
        high: round2(forecast.highTHa * plot.sizeHectares)
      }
    };
  }

  /* ----------------- wave AG4: field-calibration capture ---------------- */

  /**
   * Record a field trial observation. Idempotent on a client-supplied id
   * (offline-queue replay returns the original). Observations are
   * EVIDENCE — the provenance ladder advances only via human review.
   */
  async recordTrialObservation(
    actor: User | null,
    input: CreateTrialObservationInput
  ): Promise<{ observation: TrialObservation; replayed: boolean }> {
    const user = requireUser(actor);
    const store = this.trialStore();
    assertValidTrialObservation(input);
    if (input.id) {
      const existing = await store.findById(input.id);
      if (existing) {
        if (existing.observerUserId !== user.id) {
          throw new ConflictException(
            `observation id '${input.id}' already exists for a different observer`
          );
        }
        return { observation: existing, replayed: true };
      }
    }
    const observation: TrialObservation = {
      id: input.id ?? newId('obs'),
      observerUserId: user.id,
      plotId: input.plotId,
      state: input.state,
      latitude: input.latitude,
      longitude: input.longitude,
      crop: input.crop,
      measurement: input.measurement,
      value: input.value,
      observedAt: new Date(input.observedAt).toISOString(),
      notes: input.notes,
      createdAt: new Date().toISOString()
    };
    return { observation: await store.create(observation), replayed: false };
  }

  /** List the caller's own observations (admins see all via filter). */
  async listTrialObservations(
    actor: User | null,
    filter: { crop?: string; measurement?: TrialObservation['measurement']; state?: string } = {}
  ): Promise<TrialObservation[]> {
    const user = requireUser(actor);
    const rows = await this.trialStore().find({ observerUserId: user.id, ...filter });
    return rows.sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  }

  /**
   * Calibration coverage matrix: observation counts by crop+measurement
   * across the programme. The note states the honesty contract — counts
   * are evidence volume, never auto-calibration.
   */
  async getTrialCoverage(actor: User | null) {
    const user = requireUser(actor);
    const rows = await this.trialStore().find({ observerUserId: user.id });
    return {
      coverage: trialCoverage(rows),
      totalObservations: rows.length,
      note: 'Observations are evidence for the Nigerian calibration programme; the provenance ladder advances only through human agronomist review, never automatically.'
    };
  }

  /** Consolidated wave-AG4 integration status across all driver ports. */
  async integrationsStatus(actor: User | null) {
    requireUser(actor);
    const safe = async (
      name: string,
      make: () => { name: string; status(): Promise<{ configured: boolean; healthy: boolean; detail: string }> }
    ) => {
      try {
        const driver = make();
        return { driver: driver.name, ...(await driver.status()) };
      } catch (error) {
        return { driver: name, configured: false, healthy: false, detail: String(error) };
      }
    };
    return {
      weather: await safe('open-meteo', () => this.weather()),
      geoid: await safe('agstack', () => this.geoid()),
      soil: await safe('soilgrids', () => this.soil()),
      seasonal: await safe('open-meteo-seasonal', () => this.seasonal()),
      ndvi: await safe('stub', () => this.ndvi()),
      pestDiagnosis: await safe('stub', () => this.diagnosis())
    };
  }

  async geoidStatus(actor: User | null) {
    requireUser(actor);
    let driver: GeoIdDriver;
    try {
      driver = this.geoid();
    } catch (error) {
      return { driver: 'agstack', configured: false, healthy: false, detail: String(error) };
    }
    return { driver: driver.name, ...(await driver.status()) };
  }
}

function julianDay(isoDate: string): number {
  const d = new Date(`${isoDate}T00:00:00Z`);
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  return Math.floor((d.getTime() - start) / 86_400_000);
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
