import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { stageDaysForZone } from '../agronomy/calibration/nigeria.js';
import { zoneForLatitude } from '../agronomy/calibration/zones.js';
import { cropCoefficient } from '../agronomy/irrigation/eto.js';
import {
  createWeatherDriver,
  type WeatherDriver
} from '../agronomy/weather/weather.drivers.js';

/**
 * Wave AG6 innovation I5 — harvest window planner.
 * Answers: when is my crop ready, and which upcoming days are good to
 * harvest? The maturity window comes from FAO-56 crop stage lengths
 * (zone-adjusted for Nigeria — the same calibrated table the irrigation
 * advisor uses), so it works even with no weather feed. The daily
 * harvest-day suggestions come from the 7-day forecast and are FAIL-CLOSED:
 * on a stub/unavailable weather driver they are simply absent, with an
 * explicit reason — never derived from demo data.
 */

/** Rain threshold (mm/day) above which harvest + drying is a bad idea. */
export const HARVEST_MAX_RAIN_MM = 5;
/** Days before the window opens when the crop is 'nearly ready'. */
export const NEARLY_READY_DAYS = 7;
/** Days after the window closes when overstay risk is called out. */
export const OVERDUE_GRACE_DAYS = 14;

export type HarvestReadiness = 'growing' | 'nearly_ready' | 'ready' | 'overdue_risk';

export interface HarvestWindowAssessment {
  available: boolean;
  crop: string;
  plantedAt: string;
  /** Literature-based maturity window (zone-adjusted FAO-56). */
  window: { earliest: string; latest: string };
  readiness: HarvestReadiness;
  daysToWindowStart: number;
  /** Forecast-based good harvest days — null on stub weather (fail-closed). */
  suggestedHarvestDays: string[] | null;
  forecastNote: string | null;
  provenance: string;
}

export interface HarvestPlannerInput {
  crop: string;
  plantedAt: string;
  latitude: number;
  longitude: number;
}

const DAY_MS = 86_400_000;

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

@Injectable()
export class HarvestPlannerService {
  private weatherDriver?: WeatherDriver;

  constructor(@Optional() private readonly injectedWeather?: WeatherDriver) {}

  private weather(): WeatherDriver {
    if (!this.weatherDriver) {
      this.weatherDriver = this.injectedWeather ?? createWeatherDriver();
    }
    return this.weatherDriver;
  }

  async assess(input: HarvestPlannerInput, now: Date = new Date()): Promise<HarvestWindowAssessment> {
    const crop = input.crop.trim().toLowerCase();
    const coefficient = cropCoefficient(crop);
    if (!coefficient) {
      throw new BadRequestException(`unsupported crop '${crop}'`);
    }
    const plantedMs = Date.parse(input.plantedAt);
    if (!Number.isFinite(plantedMs)) {
      throw new BadRequestException('plantedAt must be an ISO date');
    }
    if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90) {
      throw new BadRequestException('latitude must be between -90 and 90');
    }
    if (!Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) {
      throw new BadRequestException('longitude must be between -180 and 180');
    }

    const zone = zoneForLatitude(input.latitude);
    const stageDays = stageDaysForZone(crop, zone, coefficient.stageDays);
    const maturityDays = stageDays.reduce((sum, days) => sum + days, 0);
    // Window spread: ±10% of the cycle, at least ±5 days — varieties and
    // micro-climates shift maturity; a single date would be a false
    // precision claim.
    const spreadDays = Math.max(5, Math.round(maturityDays * 0.1));
    const windowStartMs = plantedMs + (maturityDays - spreadDays) * DAY_MS;
    const windowEndMs = plantedMs + (maturityDays + spreadDays) * DAY_MS;

    const nowMs = now.getTime();
    const daysToWindowStart = Math.ceil((windowStartMs - nowMs) / DAY_MS);
    const readiness: HarvestReadiness =
      nowMs < windowStartMs - NEARLY_READY_DAYS * DAY_MS
        ? 'growing'
        : nowMs < windowStartMs
          ? 'nearly_ready'
          : nowMs <= windowEndMs
            ? 'ready'
            : nowMs <= windowEndMs + OVERDUE_GRACE_DAYS * DAY_MS
              ? 'ready' // inside grace — still harvestable, call it out via daysToWindowStart <= 0
              : 'overdue_risk';

    // Forecast refinement — fail-closed on stub/unavailable weather.
    let suggestedHarvestDays: string[] | null = null;
    // Every branch below assigns this (live, stub, and thrown), so no initializer.
    let forecastNote: string | null;
    try {
      const forecast = await this.weather().forecast(input.latitude, input.longitude, 7);
      if (forecast.basis !== 'live') {
        forecastNote = 'forecast_unavailable_window_is_literature_based';
      } else {
        suggestedHarvestDays = forecast.days
          .filter((day) => day.precipitationMm < HARVEST_MAX_RAIN_MM)
          .slice(0, 3)
          .map((day) => day.date);
        forecastNote =
          suggestedHarvestDays.length > 0
            ? null
            : 'rain_expected_all_week_consider_drying_cover';
      }
    } catch {
      forecastNote = 'forecast_unavailable_window_is_literature_based';
    }

    return {
      available: true,
      crop,
      plantedAt: input.plantedAt,
      window: { earliest: isoDay(windowStartMs), latest: isoDay(windowEndMs) },
      readiness,
      daysToWindowStart,
      suggestedHarvestDays,
      forecastNote,
      provenance:
        'FAO-56 crop stage lengths, zone-adjusted for Nigeria (literature defaults — Nigerian field calibration pending). Forecast suggestions require live weather; absent otherwise.'
    };
  }
}
