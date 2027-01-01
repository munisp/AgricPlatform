/**
 * Wave AG12 innovation F4 — plot water-balance irrigation scheduler.
 *
 * Classic FAO-56 daily soil-water bucket over the forecast horizon:
 * depletion accumulates crop evapotranspiration (ETc = ETo x Kc, Kc from
 * the zone-adjusted growth stage) and is drawn down by effective rain,
 * clamped to total available water (TAW) in the root zone. When depletion
 * crosses readily-available water (RAW = 50% of TAW) the crop enters
 * stress — that crossing day is the irrigation trigger.
 *
 * Honesty rules (fail-closed):
 *  - unknown crop           -> error, no guesswork
 *  - no soil measurement    -> loam assumed, LABELLED assumed_default_texture
 *  - no depletion reading   -> profile assumed full, LABELLED assumed_full_profile
 * All parameters reuse the AG1/AG2 packs (Kc, stage days, effective-rain
 * factor, soil texture water capacities) — nothing new is invented here.
 */
import {
  CROP_COEFFICIENTS,
  cropCoefficient,
  EFFECTIVE_RAIN_FACTOR,
  kcAtGrowthStage,
  mmToLitres,
  type CropCoefficient
} from '../irrigation/eto.js';
import { stageDaysForZone, KC_PROVENANCE } from '../calibration/nigeria.js';
import {
  rootZoneWaterMm,
  type TextureClass
} from '../soil/soil.js';
import type { AgroZone } from '../calibration/zones.js';

/** Readily-available water as a fraction of TAW (FAO-56 default for most crops). */
export const RAW_FRACTION = 0.5;
/** Texture assumed when the soil driver has no profile for the plot. */
export const ASSUMED_TEXTURE: TextureClass = 'loam';

export interface WaterBalanceDayInput {
  date: string;
  /** ETo for the day (provider FAO-56 or locally computed PM — caller's choice). */
  etoMm: number;
  rainMm: number;
}

export interface WaterBalanceDay {
  date: string;
  kc: number;
  etcMm: number;
  effectiveRainMm: number;
  /** Root-zone depletion at end of day (mm below field capacity). */
  depletionMm: number;
  stress: boolean;
}

export interface WaterBalanceSchedule {
  crop: string;
  zone: AgroZone;
  tawMm: number;
  rawMm: number;
  texture: TextureClass;
  textureBasis: 'measured' | 'assumed_default_texture';
  initialDepletionMm: number;
  initialDepletionBasis: 'reported' | 'assumed_full_profile';
  days: WaterBalanceDay[];
  stressDays: number;
  advisory: {
    irrigate: boolean;
    /** First forecast day the crop enters stress without irrigation. */
    irrigateByDate?: string;
    /** Net depth to refill the root zone on the trigger day (mm). */
    recommendedNetMm?: number;
    recommendedLitresPerHectare?: number;
    message: string;
  };
  provenance: typeof KC_PROVENANCE;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function runWaterBalance(input: {
  crop: string;
  zone: AgroZone;
  /** Measured texture from the soil driver; omit to assume loam (labelled). */
  texture?: TextureClass;
  /** Current depletion if the farmer/field officer reported one (mm). */
  initialDepletionMm?: number;
  daysSincePlanting: number;
  days: readonly WaterBalanceDayInput[];
}): WaterBalanceSchedule | { error: 'unknown_crop'; supported: string[] } {
  const base = cropCoefficient(input.crop);
  if (!base) {
    return { error: 'unknown_crop', supported: CROP_COEFFICIENTS.map((c) => c.crop) };
  }
  const cc: CropCoefficient = {
    ...base,
    stageDays: stageDaysForZone(base.crop, input.zone, base.stageDays)
  };

  const texture = input.texture ?? ASSUMED_TEXTURE;
  const tawMm = rootZoneWaterMm(texture);
  const rawMm = tawMm * RAW_FRACTION;
  let depletion = Math.min(Math.max(input.initialDepletionMm ?? 0, 0), tawMm);

  let firstStress: { date: string; depletionMm: number } | undefined;
  const days: WaterBalanceDay[] = input.days.map((d, i) => {
    const kc = kcAtGrowthStage(cc, input.daysSincePlanting + i);
    const etc = d.etoMm * kc;
    const effectiveRain = d.rainMm * EFFECTIVE_RAIN_FACTOR;
    depletion = Math.min(Math.max(depletion + etc - effectiveRain, 0), tawMm);
    const stress = depletion > rawMm;
    if (stress && !firstStress) {
      firstStress = { date: d.date, depletionMm: depletion };
    }
    return {
      date: d.date,
      kc: round2(kc),
      etcMm: round2(etc),
      effectiveRainMm: round2(effectiveRain),
      depletionMm: round2(depletion),
      stress
    };
  });

  const stressDays = days.filter((d) => d.stress).length;
  const advisory: WaterBalanceSchedule['advisory'] = firstStress
    ? {
        irrigate: true,
        irrigateByDate: firstStress.date,
        recommendedNetMm: round1(firstStress.depletionMm),
        recommendedLitresPerHectare: Math.round(mmToLitres(firstStress.depletionMm, 1)),
        message: `Irrigate by ${firstStress.date}: about ${round1(firstStress.depletionMm)} mm net to refill the root zone before stress.`
      }
    : {
        irrigate: false,
        message: 'No irrigation needed in the forecast horizon — rainfall keeps the root zone above the stress line.'
      };

  return {
    crop: cc.crop,
    zone: input.zone,
    tawMm: round1(tawMm),
    rawMm: round1(rawMm),
    texture,
    textureBasis: input.texture ? 'measured' : 'assumed_default_texture',
    initialDepletionMm: round1(input.initialDepletionMm ?? 0),
    initialDepletionBasis: input.initialDepletionMm !== undefined ? 'reported' : 'assumed_full_profile',
    days,
    stressDays,
    advisory,
    provenance: KC_PROVENANCE
  };
}
