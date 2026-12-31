import {
  BadRequestException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException
} from '@nestjs/common';
import type { CropPlanting, FarmPlot, User } from '@agric-platform/shared';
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
  zoneReport,
  type CalibrationBlock,
  type ZoneReport
} from './calibration/nigeria.js';
import { zoneForLatitude, type AgroZone } from './calibration/zones.js';
import {
  agronomyMessage,
  resolveAgronomyLocale,
  AGRONOMY_TRANSLATION_REVIEW,
  type AgronomyMessageLocale
} from './i18n.js';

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

  constructor(@Optional() private readonly farms?: FarmsService) {}

  private weather(): WeatherDriver {
    if (!this.weatherDriver) {
      this.weatherDriver = createWeatherDriver();
    }
    return this.weatherDriver;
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
