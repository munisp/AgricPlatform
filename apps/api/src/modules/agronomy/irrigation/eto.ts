/**
 * FAO-56 Penman-Monteith reference evapotranspiration (ETo) and crop water
 * need (wave AG1). Pure functions implementing FAO Irrigation and Drainage
 * Paper 56 equations 6 (PM), 3/4/5 (vapour pressure), 7 (atmospheric
 * pressure), 11 (slope of saturation curve), 13 (u2 wind conversion),
 * 21-24 (extraterrestrial radiation), 37-40 (net radiation). Re-implemented
 * in TypeScript from the published equations (OpenAgri IrrigationManagement
 * behaviour parity; no ported code). Crop coefficients follow FAO-56
 * Table 12 mid/initial/end values for Nigerian staple crops — defaults to
 * be calibrated with local extension data.
 */

/** Saturation vapour pressure (kPa) at air temperature t (°C) — FAO-56 eq. 11 base. */
export function saturationVapourPressure(tempC: number): number {
  return 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3));
}

/** Slope of the saturation vapour pressure curve Δ (kPa/°C) — FAO-56 eq. 13. */
export function slopeVapourPressureCurve(meanTempC: number): number {
  const es = saturationVapourPressure(meanTempC);
  return (4098 * es) / (meanTempC + 237.3) ** 2;
}

/** Atmospheric pressure (kPa) at elevation z (m) — FAO-56 eq. 7. */
export function atmosphericPressure(elevationM: number): number {
  return 101.3 * ((293 - 0.0065 * elevationM) / 293) ** 5.26;
}

/** Psychrometric constant γ (kPa/°C) — FAO-56 eq. 8. */
export function psychrometricConstant(elevationM: number): number {
  return 0.665e-3 * atmosphericPressure(elevationM);
}

/** Wind speed at 2 m from a 10 m measurement (m/s) — FAO-56 eq. 47. */
export function windAt2m(windAt10mMs: number): number {
  return windAt10mMs * 0.748;
}

/**
 * Extraterrestrial radiation Ra (MJ/m²/day) for latitude (degrees) and
 * Julian day — FAO-56 eq. 21-24.
 */
export function extraterrestrialRadiation(latitudeDeg: number, julianDay: number): number {
  const phi = (latitudeDeg * Math.PI) / 180;
  const dr = 1 + 0.033 * Math.cos((2 * Math.PI * julianDay) / 365);
  const delta = 0.409 * Math.sin((2 * Math.PI * julianDay) / 365 - 1.39);
  const omegaS = Math.acos(-Math.tan(phi) * Math.tan(delta));
  const gsc = 0.082; // solar constant MJ m^-2 min^-1
  return (
    ((24 * 60) / Math.PI) *
    gsc *
    dr *
    (omegaS * Math.sin(phi) * Math.sin(delta) +
      Math.cos(phi) * Math.cos(delta) * Math.sin(omegaS))
  );
}

export interface EtoInput {
  latitudeDeg: number;
  /** 1-365 */
  julianDay: number;
  elevationM: number;
  tempMaxC: number;
  tempMinC: number;
  /** Mean relative humidity (0-100). */
  rhMeanPercent: number;
  /** Wind speed at 10 m (m/s). */
  wind10mMs: number;
  /** Incoming shortwave radiation Rs (MJ/m²/day). */
  shortwaveMjM2Day: number;
}

/**
 * Daily grass-reference ETo (mm/day) via FAO-56 Penman-Monteith (eq. 6),
 * with net radiation from eq. 37-40 (albedo 0.23, clear-sky Rso from eq. 37)
 * and actual vapour pressure from mean relative humidity (eq. 17
 * approximation). Soil heat flux G is taken as ~0 at the daily step.
 */
export function dailyEto(input: EtoInput): number {
  const tMean = (input.tempMaxC + input.tempMinC) / 2;
  const es =
    (saturationVapourPressure(input.tempMaxC) + saturationVapourPressure(input.tempMinC)) / 2;
  const ea = (input.rhMeanPercent / 100) * es;
  const delta = slopeVapourPressureCurve(tMean);
  const gamma = psychrometricConstant(input.elevationM);
  const u2 = windAt2m(input.wind10mMs);

  const ra = extraterrestrialRadiation(input.latitudeDeg, input.julianDay);
  const rso = (0.75 + 2e-5 * input.elevationM) * ra;
  const rns = (1 - 0.23) * input.shortwaveMjM2Day;
  const sigma = 4.903e-9; // Stefan-Boltzmann MJ K^-4 m^-2 day^-1
  const tMaxK = input.tempMaxC + 273.16;
  const tMinK = input.tempMinC + 273.16;
  const rnl =
    sigma *
    ((tMaxK ** 4 + tMinK ** 4) / 2) *
    (0.34 - 0.14 * Math.sqrt(ea)) *
    (1.35 * (rso > 0 ? input.shortwaveMjM2Day / rso : 1) - 0.35);
  const rn = rns - rnl;

  const numerator =
    0.408 * delta * rn +
    gamma * (900 / (tMean + 273.16)) * u2 * (es - ea);
  const denominator = delta + gamma * (1 + 0.34 * u2);
  return numerator / denominator;
}

export interface CropCoefficient {
  crop: string;
  kcIni: number;
  kcMid: number;
  kcEnd: number;
  /** FAO-56 stage lengths (days): initial, development, mid, late. */
  stageDays: [number, number, number, number];
}

/**
 * Crop coefficients for Nigerian staples (FAO-56 Table 11/12 defaults).
 * Values are generic-single-cropping defaults; local calibration required.
 */
export const CROP_COEFFICIENTS: readonly CropCoefficient[] = [
  { crop: 'maize', kcIni: 0.3, kcMid: 1.2, kcEnd: 0.6, stageDays: [20, 35, 40, 30] },
  { crop: 'cassava', kcIni: 0.3, kcMid: 1.1, kcEnd: 0.45, stageDays: [20, 40, 90, 60] },
  { crop: 'cowpea', kcIni: 0.4, kcMid: 1.05, kcEnd: 0.35, stageDays: [15, 25, 30, 20] },
  { crop: 'rice', kcIni: 1.05, kcMid: 1.2, kcEnd: 0.9, stageDays: [30, 30, 60, 30] },
  { crop: 'sorghum', kcIni: 0.3, kcMid: 1.05, kcEnd: 0.55, stageDays: [20, 35, 40, 30] },
  { crop: 'millet', kcIni: 0.3, kcMid: 1.0, kcEnd: 0.3, stageDays: [15, 25, 40, 25] },
  { crop: 'groundnut', kcIni: 0.4, kcMid: 1.15, kcEnd: 0.6, stageDays: [25, 35, 45, 25] },
  { crop: 'soybean', kcIni: 0.4, kcMid: 1.15, kcEnd: 0.5, stageDays: [15, 35, 60, 30] },
  { crop: 'yam', kcIni: 0.3, kcMid: 1.1, kcEnd: 0.8, stageDays: [30, 45, 60, 45] },
  { crop: 'tomato', kcIni: 0.6, kcMid: 1.15, kcEnd: 0.8, stageDays: [30, 40, 45, 30] }
] as const;

export function cropCoefficient(crop: string): CropCoefficient | undefined {
  return CROP_COEFFICIENTS.find((c) => c.crop === crop.toLowerCase());
}

/** Stage-adjusted Kc at `daysSincePlanting` (piecewise-linear FAO curve). */
export function kcAtGrowthStage(cc: CropCoefficient, daysSincePlanting: number): number {
  const [ini, dev, mid, late] = cc.stageDays;
  const d = Math.max(0, daysSincePlanting);
  if (d <= ini) return cc.kcIni;
  if (d <= ini + dev) {
    const f = (d - ini) / dev;
    return cc.kcIni + (cc.kcMid - cc.kcIni) * f;
  }
  if (d <= ini + dev + mid) return cc.kcMid;
  if (d <= ini + dev + mid + late) {
    const f = (d - ini - dev - mid) / late;
    return cc.kcMid + (cc.kcEnd - cc.kcMid) * f;
  }
  return cc.kcEnd;
}

export interface WaterNeedDay {
  date: string;
  etoMm: number;
  kc: number;
  etcMm: number;
  effectiveRainMm: number;
  /** Net irrigation requirement (mm) after effective rainfall. */
  netIrrigationMm: number;
}

/** Fraction of forecast rainfall counted as effective (FAO rule of thumb). */
export const EFFECTIVE_RAIN_FACTOR = 0.8;

export function netIrrigationMm(etcMm: number, rainMm: number): number {
  return Math.max(0, etcMm - rainMm * EFFECTIVE_RAIN_FACTOR);
}

/** 1 mm over 1 ha = 10 m³ = 10,000 litres. */
export function mmToLitres(mm: number, areaHectares: number): number {
  return mm * areaHectares * 10_000;
}
