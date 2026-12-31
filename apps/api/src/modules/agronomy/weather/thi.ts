/**
 * Agronomy weather domain math (waves AG1+AG3): Temperature-Humidity Index
 * (THI) heat-stress scoring, spray-condition windows and UAV
 * flight-condition verdicts. Pure functions — no I/O — so the logic is
 * fully unit-testable and deterministic. THI and (since AG3) the spray
 * five-factor model are aligned with the OpenAgri WeatherService behaviour
 * (re-implemented in TypeScript, not ported code; alignment verified by
 * executing their runtime against this code) and MUST be calibrated with
 * Nigerian extension data before advisory rollout.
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
  /** Count of daylight hours (06:00-18:00) rated optimal for spraying. */
  suitableHours: number;
  /** First and last optimal hour (local), when any. */
  windowStart?: string;
  windowEnd?: string;
  reasons: string[];
}

/* ------------------------------------------------------------------ */
/* Spray conditions — wave AG3: aligned 1:1 with the OpenAgri            */
/* WeatherService five-factor model (verified by running their code      */
/* against this implementation on a 288-point grid). Each factor is      */
/* rated optimal/marginal/unsuitable; the hour takes the worst rating.   */
/* ------------------------------------------------------------------ */

export type SprayFactorStatus = 'optimal' | 'marginal' | 'unsuitable';

/**
 * Wet-bulb temperature (°C) via Stull's empirical formula (as used by the
 * OpenAgri WeatherService). Valid for RH 5-99% and T −20…50 °C.
 */
export function wetBulbC(tempC: number, rhPercent: number): number {
  return (
    tempC * Math.atan(0.151977 * Math.sqrt(rhPercent + 8.313659)) +
    Math.atan(tempC + rhPercent) -
    Math.atan(rhPercent - 1.676331) +
    0.00391838 * rhPercent ** 1.5 * Math.atan(0.023101 * rhPercent) -
    4.686035
  );
}

/** Below 4 °C sprays barely work on cold plants; 8-18 °C is the best
 *  range; above 25 °C droplets evaporate quickly (OpenAgri model). */
export function sprayTemperatureStatus(tempC: number): SprayFactorStatus {
  if (tempC < 4) return 'unsuitable';
  if (tempC < 8) return 'marginal';
  if (tempC < 18) return 'optimal';
  if (tempC <= 25) return 'marginal';
  return 'unsuitable';
}

/** Drift control: calm to moderate wind is optimal (OpenAgri model). */
export function sprayWindStatus(windKmh: number): SprayFactorStatus {
  if (windKmh < 15) return 'optimal';
  if (windKmh <= 25) return 'marginal';
  return 'unsuitable';
}

export function sprayPrecipitationStatus(precipitationMm: number): SprayFactorStatus {
  if (precipitationMm === 0) return 'optimal';
  if (precipitationMm <= 0.1) return 'marginal';
  return 'unsuitable';
}

/** Droplet survival: 60-85% RH is optimal (OpenAgri model). */
export function sprayHumidityStatus(rhPercent: number): SprayFactorStatus {
  if (rhPercent >= 60 && rhPercent <= 85) return 'optimal';
  if ((rhPercent >= 45 && rhPercent < 60) || (rhPercent > 85 && rhPercent <= 95)) return 'marginal';
  return 'unsuitable';
}

/** Delta-T (dry minus wet-bulb): 2-8 °C optimal (OpenAgri model). */
export function sprayDeltaTStatus(deltaTC: number): SprayFactorStatus {
  if (deltaTC >= 2 && deltaTC <= 8) return 'optimal';
  if ((deltaTC >= 0 && deltaTC < 2) || (deltaTC > 8 && deltaTC <= 10)) return 'marginal';
  return 'unsuitable';
}

export interface SprayHourAssessment {
  /** Worst of the five factor ratings (OpenAgri worst-of rule). */
  status: SprayFactorStatus;
  factors: {
    temperature: SprayFactorStatus;
    wind: SprayFactorStatus;
    precipitation: SprayFactorStatus;
    humidity: SprayFactorStatus;
    deltaT: SprayFactorStatus;
  };
}

/** Rate one hour for spraying on the OpenAgri five-factor model. */
export function sprayHourStatus(h: HourPoint): SprayHourAssessment {
  const factors = {
    temperature: sprayTemperatureStatus(h.tempC),
    wind: sprayWindStatus(h.windKmh),
    precipitation: sprayPrecipitationStatus(h.precipitationMm),
    humidity: sprayHumidityStatus(h.rhPercent),
    deltaT: sprayDeltaTStatus(h.tempC - wetBulbC(h.tempC, h.rhPercent))
  };
  const values = Object.values(factors);
  const status: SprayFactorStatus = values.includes('unsuitable')
    ? 'unsuitable'
    : values.includes('marginal')
      ? 'marginal'
      : 'optimal';
  return { status, factors };
}

/**
 * Group hourly points into per-day spray-window verdicts (daylight
 * hours). 'good' needs at least 6 optimal hours; 'marginal' at least 3
 * optimal-or-marginal hours; otherwise 'poor'.
 */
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
    const rated = daylight.map((p) => ({ point: p, assessment: sprayHourStatus(p) }));
    const optimal = rated.filter((r) => r.assessment.status === 'optimal');
    const sprayable = rated.filter((r) => r.assessment.status !== 'unsuitable');
    const reasons: string[] = [];
    if (rated.some((r) => r.assessment.factors.precipitation !== 'optimal'))
      reasons.push('precipitation in window');
    if (rated.some((r) => r.assessment.factors.wind === 'unsuitable'))
      reasons.push('wind above drift limit');
    if (rated.some((r) => r.assessment.factors.temperature === 'unsuitable'))
      reasons.push('temperature outside efficacy band');
    if (rated.some((r) => r.assessment.factors.humidity === 'unsuitable'))
      reasons.push('humidity outside efficacy band');
    if (rated.some((r) => r.assessment.factors.deltaT === 'unsuitable'))
      reasons.push('delta-T outside efficacy band');
    out.push({
      date,
      verdict: optimal.length >= 6 ? 'good' : sprayable.length >= 3 ? 'marginal' : 'poor',
      suitableHours: optimal.length,
      windowStart: optimal[0]?.point.time,
      windowEnd: optimal[optimal.length - 1]?.point.time,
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
