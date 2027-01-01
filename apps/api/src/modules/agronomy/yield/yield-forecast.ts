/**
 * Wave AG12 innovation F5 — pre-harvest yield forecast.
 *
 * Literature base yield for the crop (Nigerian smallholder averages),
 * scaled by the agro-zone multiplier, then adjusted by bounded, explainable
 * factors: late planting, forecast water stress, and (only when a live
 * NDVI driver supplies it) canopy vigour. Output is a low/mid/high band
 * with confidence 'low' and notAContract — this is planning guidance for
 * aggregation and credit conversations, NEVER a purchase commitment.
 *
 * Every factor is individually listed so the farmer/officer can see WHY
 * the number moved. Nothing is field-calibrated; provenance is honest.
 */
import type { AgroZone } from '../calibration/zones.js';
import type { ParameterProvenance } from '../calibration/provenance.js';

export const YIELD_PROVENANCE: ParameterProvenance = {
  basis: 'published_literature',
  citation:
    'Nigerian smallholder average yields (FAOSTAT / extension literature mid-ranges) with zone scaling and bounded agronomic adjustments; not field-calibrated',
  reviewStatus: 'pending_agronomist_review'
};

/** Base yields (t/ha) — Nigerian smallholder literature mid-ranges. */
export const BASE_YIELD_T_HA: Record<string, number> = {
  maize: 2.0,
  rice: 2.2,
  cassava: 10,
  cowpea: 0.8,
  yam: 12,
  groundnut: 1.2,
  soybean: 1.5,
  millet: 0.9,
  sorghum: 1.2,
  tomato: 8
};

/** Zone scaling vs the national smallholder average. */
export const ZONE_YIELD_MULTIPLIER: Record<AgroZone, number> = {
  rainforest: 1.0,
  derived_savanna: 1.0,
  southern_guinea: 1.05,
  northern_guinea: 1.05,
  sudan: 0.85,
  sahel: 0.7
};

export const LATE_PLANTING_PENALTY_PER_DAY = 0.015;
export const LATE_PLANTING_CAP = 0.3;
export const WATER_STRESS_PENALTY_PER_DAY = 0.03;
export const WATER_STRESS_CAP = 0.12;
export const NDVI_SWING_CAP = 0.1;
/** Low/high band around the mid estimate. */
export const BAND_PERCENT = 0.3;

export interface YieldFactor {
  factor: 'base' | 'zone' | 'late_planting' | 'water_stress' | 'ndvi';
  detail: string;
  /** Multiplicative adjustment contributed (1 = neutral). */
  adjustment: number;
}

export interface YieldForecast {
  crop: string;
  zone: AgroZone;
  baseYieldTHa: number;
  zoneMultiplier: number;
  midTHa: number;
  lowTHa: number;
  highTHa: number;
  confidence: 'low';
  notAContract: true;
  factors: YieldFactor[];
  provenance: typeof YIELD_PROVENANCE;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function forecastYield(input: {
  crop: string;
  zone: AgroZone;
  /** Days planted after the zone season window end (0 = on time). */
  latePlantingDays?: number;
  /** Forecast stress days from the water-balance schedule. */
  waterStressDays?: number;
  /**
   * Observed/expected canopy vigour ratio from a LIVE NDVI driver only —
   * omitted entirely (not neutralised) when no live signal exists.
   */
  ndviRatio?: number;
}): YieldForecast | { error: 'unknown_crop'; supported: string[] } {
  const base = BASE_YIELD_T_HA[input.crop.toLowerCase()];
  if (base === undefined) {
    return { error: 'unknown_crop', supported: Object.keys(BASE_YIELD_T_HA) };
  }
  const zoneMult = ZONE_YIELD_MULTIPLIER[input.zone];

  const factors: YieldFactor[] = [
    {
      factor: 'base',
      detail: `Nigerian smallholder average for ${input.crop.toLowerCase()} (literature mid-range)`,
      adjustment: 1
    },
    {
      factor: 'zone',
      detail: `${input.zone} zone scales the national average by ${zoneMult}`,
      adjustment: zoneMult
    }
  ];

  let adjustment = zoneMult;

  const lateDays = Math.max(0, input.latePlantingDays ?? 0);
  if (lateDays > 0) {
    const penalty = Math.min(lateDays * LATE_PLANTING_PENALTY_PER_DAY, LATE_PLANTING_CAP);
    adjustment *= 1 - penalty;
    factors.push({
      factor: 'late_planting',
      detail: `Planted ${lateDays} day(s) after the season window — -${Math.round(penalty * 100)}% (capped at ${LATE_PLANTING_CAP * 100}%)`,
      adjustment: round2(1 - penalty)
    });
  }

  const stressDays = Math.max(0, input.waterStressDays ?? 0);
  if (stressDays > 0) {
    const penalty = Math.min(stressDays * WATER_STRESS_PENALTY_PER_DAY, WATER_STRESS_CAP);
    adjustment *= 1 - penalty;
    factors.push({
      factor: 'water_stress',
      detail: `${stressDays} forecast water-stress day(s) — -${Math.round(penalty * 100)}% (capped at ${WATER_STRESS_CAP * 100}%)`,
      adjustment: round2(1 - penalty)
    });
  }

  if (input.ndviRatio !== undefined) {
    const swing = Math.max(-NDVI_SWING_CAP, Math.min(NDVI_SWING_CAP, input.ndviRatio - 1));
    adjustment *= 1 + swing;
    factors.push({
      factor: 'ndvi',
      detail: `Live canopy vigour ${input.ndviRatio >= 1 ? 'above' : 'below'} seasonal norm — ${swing >= 0 ? '+' : ''}${Math.round(swing * 100)}%`,
      adjustment: round2(1 + swing)
    });
  }

  const mid = base * adjustment;
  return {
    crop: input.crop.toLowerCase(),
    zone: input.zone,
    baseYieldTHa: base,
    zoneMultiplier: zoneMult,
    midTHa: round2(mid),
    lowTHa: round2(mid * (1 - BAND_PERCENT)),
    highTHa: round2(mid * (1 + BAND_PERCENT)),
    confidence: 'low',
    notAContract: true,
    factors,
    provenance: YIELD_PROVENANCE
  };
}
