/**
 * Agronomy weather domain math (wave AG1): Temperature-Humidity Index (THI)
 * heat-stress scoring, spray-condition windows and UAV flight-condition
 * verdicts. Pure functions — no I/O — so the logic is fully unit-testable
 * and deterministic. Thresholds are agronomy defaults aligned with the
 * OpenAgri WeatherService behaviour (re-implemented in TypeScript, not
 * ported code) and MUST be calibrated with Nigerian extension data before
 * advisory rollout.
 */

export type ThiSeverity = 'none' | 'minor' | 'moderate' | 'severe' | 'critical';

/**
 * Temperature-Humidity Index for livestock heat stress (cattle reference
 * formula, also used as a general heat-stress proxy):
 *   THI = (1.8·T + 32) − (0.55 − 0.0055·RH)·(1.8·T − 26)
 * with T in °C and RH in percent (0-100).
 */
export function temperatureHumidityIndex(tempC: number, rhPercent: number): number {
  const t = 1.8 * tempC + 32;
  return t - (0.55 - 0.0055 * rhPercent) * (1.8 * tempC - 26);
}

/** Severity bands used by the OpenAgri THI alert contract. */
export function thiSeverity(thi: number): ThiSeverity {
  if (thi >= 89) return 'critical';
  if (thi >= 84) return 'severe';
  if (thi >= 79) return 'moderate';
  if (thi >= 72) return 'minor';
  return 'none';
}

export interface HourPoint {
  /** ISO timestamp (provider local timezone). */
  time: string;
  tempC: number;
  rhPercent: number;
  precipitationMm: number;
  windKmh: number;
  gustKmh: number;
}

export interface SprayWindowDay {
  date: string;
  verdict: 'good' | 'marginal' | 'poor';
  /** Count of daylight hours (06:00-18:00) meeting all spray conditions. */
  suitableHours: number;
  /** First and last suitable hour (local), when any. */
  windowStart?: string;
  windowEnd?: string;
  reasons: string[];
}

/** Spray-condition thresholds (drift + efficacy). */
export const SPRAY_MIN_WIND_KMH = 3;
export const SPRAY_MAX_WIND_KMH = 11;
export const SPRAY_MAX_TEMP_C = 28;
export const SPRAY_MIN_RH_PERCENT = 40;

function isSprayableHour(h: HourPoint): boolean {
  return (
    h.windKmh >= SPRAY_MIN_WIND_KMH &&
    h.windKmh <= SPRAY_MAX_WIND_KMH &&
    h.tempC <= SPRAY_MAX_TEMP_C &&
    h.rhPercent >= SPRAY_MIN_RH_PERCENT &&
    h.precipitationMm === 0
  );
}

/** Group hourly points into per-day spray-window verdicts (daylight hours). */
export function sprayWindows(hours: HourPoint[]): SprayWindowDay[] {
  const byDay = new Map<string, HourPoint[]>();
  for (const h of hours) {
    const day = h.time.slice(0, 10);
    const list = byDay.get(day) ?? [];
    list.push(h);
    byDay.set(day, list);
  }
  const out: SprayWindowDay[] = [];
  for (const [date, points] of [...byDay.entries()].sort()) {
    const daylight = points.filter((p) => {
      const hour = Number(p.time.slice(11, 13));
      return hour >= 6 && hour <= 18;
    });
    const suitable = daylight.filter(isSprayableHour);
    const reasons: string[] = [];
    if (daylight.some((p) => p.precipitationMm > 0)) reasons.push('precipitation in window');
    if (daylight.some((p) => p.windKmh > SPRAY_MAX_WIND_KMH)) reasons.push('wind above drift limit');
    if (daylight.some((p) => p.tempC > SPRAY_MAX_TEMP_C)) reasons.push('temperature above efficacy limit');
    out.push({
      date,
      verdict: suitable.length >= 6 ? 'good' : suitable.length >= 3 ? 'marginal' : 'poor',
      suitableHours: suitable.length,
      windowStart: suitable[0]?.time,
      windowEnd: suitable[suitable.length - 1]?.time,
      reasons
    });
  }
  return out;
}

export interface UavDay {
  date: string;
  verdict: 'fly' | 'marginal' | 'no-fly';
  flyableHours: number;
  reasons: string[];
}

/** UAV (spray-drone class) flight limits. */
export const UAV_MAX_WIND_KMH = 22;
export const UAV_MAX_GUST_KMH = 30;
export const UAV_MIN_TEMP_C = 0;
export const UAV_MAX_TEMP_C = 40;

function isFlyableHour(h: HourPoint): boolean {
  return (
    h.windKmh <= UAV_MAX_WIND_KMH &&
    h.gustKmh <= UAV_MAX_GUST_KMH &&
    h.precipitationMm === 0 &&
    h.tempC >= UAV_MIN_TEMP_C &&
    h.tempC <= UAV_MAX_TEMP_C
  );
}

/** Per-day UAV flight-condition verdicts across all forecast hours. */
export function uavConditions(hours: HourPoint[]): UavDay[] {
  const byDay = new Map<string, HourPoint[]>();
  for (const h of hours) {
    const day = h.time.slice(0, 10);
    const list = byDay.get(day) ?? [];
    list.push(h);
    byDay.set(day, list);
  }
  const out: UavDay[] = [];
  for (const [date, points] of [...byDay.entries()].sort()) {
    const flyable = points.filter(isFlyableHour);
    const reasons: string[] = [];
    if (points.some((p) => p.precipitationMm > 0)) reasons.push('precipitation');
    if (points.some((p) => p.gustKmh > UAV_MAX_GUST_KMH)) reasons.push('gusts above limit');
    if (points.some((p) => p.windKmh > UAV_MAX_WIND_KMH)) reasons.push('sustained wind above limit');
    out.push({
      date,
      verdict: flyable.length >= 12 ? 'fly' : flyable.length >= 6 ? 'marginal' : 'no-fly',
      flyableHours: flyable.length,
      reasons
    });
  }
  return out;
}
