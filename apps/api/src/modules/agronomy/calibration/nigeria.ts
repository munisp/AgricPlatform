/**
 * Nigerian agronomic parameter pack v1 (wave AG2). Literature-informed
 * parameters for Nigerian staples and pests, each with a provenance record
 * on the ladder defined in provenance.ts. NOTHING here is field-calibrated
 * — the pack upgrades flat "uncalibrated" flags into honest, citable
 * provenance, and narrows generic defaults to Nigerian zones where
 * extension literature supports it.
 *
 * Pest degree-day values are conservative mid-ranges from published IPM
 * studies on West African populations; they remain
 * pending_agronomist_review until an extension partner validates them.
 */
import {
  CROP_RULES,
  addDays,
  daysBetween,
  findCropRule,
  type CropRule,
  type DailyRainPoint,
  type PlantingWindowResult
} from '../../advisory/planting-window.js';
import type { PestModel } from '../pest/gdd.js';
import {
  NIGERIA_PACK_VERSION,
  type CalibrationStatus,
  type ParameterProvenance,
  statusForBasis
} from './provenance.js';
import {
  SEASON_WINDOWS,
  ZONE_INFO,
  zoneForLatitude,
  ZONE_PROVENANCE,
  type AgroZone,
  type SeasonWindows,
  type ZoneInfo
} from './zones.js';

export { NIGERIA_PACK_VERSION };

/* ------------------------------------------------------------------ */
/* Pest catalogue extensions                                           */
/* ------------------------------------------------------------------ */

/** Provenance shared by every pest entry in the pack (and the AG1 four). */
export const PEST_LITERATURE_PROVENANCE: ParameterProvenance = {
  basis: 'published_literature',
  citation:
    'Degree-day thresholds from published IPM literature on West African pest populations; not yet validated against Nigerian field observations',
  reviewStatus: 'pending_agronomist_review'
};

/**
 * Additional priority pests for Nigerian staples, merged with the AG1
 * catalogue at the service layer. Thresholds are literature mid-ranges —
 * see PEST_LITERATURE_PROVENANCE.
 */
export const NIGERIAN_PEST_EXTENSIONS: readonly PestModel[] = [
  {
    id: 'maruca-pod-borer',
    name: 'Cowpea pod borer (Maruca vitrata)',
    baseTempC: 12,
    upperTempC: 35,
    crops: ['cowpea'],
    stages: [
      { stage: 'egg', cumulativeDd: 50 },
      { stage: 'larva', cumulativeDd: 250 },
      { stage: 'pupa', cumulativeDd: 380 },
      { stage: 'adult (full generation)', cumulativeDd: 410 }
    ],
    riskNote:
      'Larval window attacks flowers and pods; scout cowpea at budding when larval GDD accumulates.'
  },
  {
    id: 'cassava-mealybug',
    name: 'Cassava mealybug (Phenacoccus manihoti)',
    baseTempC: 13,
    upperTempC: 34,
    crops: ['cassava'],
    stages: [
      { stage: 'crawler/nymph', cumulativeDd: 250 },
      { stage: 'adult (full generation)', cumulativeDd: 450 }
    ],
    riskNote:
      'Nymph build-up on shoot tips causes leaf curl and stem distortion; check young cassava growth.'
  },
  {
    id: 'larger-grain-borer',
    name: 'Larger grain borer (Prostephanus truncatus)',
    baseTempC: 15,
    upperTempC: 38,
    crops: ['maize', 'cassava'],
    stages: [
      { stage: 'egg/larva (in-kernel)', cumulativeDd: 300 },
      { stage: 'pupa', cumulativeDd: 420 },
      { stage: 'adult (full generation)', cumulativeDd: 470 }
    ],
    riskNote:
      'Storage pest of maize and dried cassava chips; adult emergence waves signal treatment windows.'
  }
] as const;

/** Provenance lookup for any pest id (AG1 four share the same basis). */
export function pestProvenance(_pestId: string): ParameterProvenance {
  return PEST_LITERATURE_PROVENANCE;
}

/* ------------------------------------------------------------------ */
/* Kc stage-day zone adjustments                                       */
/* ------------------------------------------------------------------ */

export const KC_PROVENANCE: ParameterProvenance = {
  basis: 'fao56_default',
  citation:
    'FAO-56 Table 11/12 single-cropping coefficients; stage lengths shortened ~10% for cereals in Sahel/Sudan zones per Nigerian extension guidance on short-season varieties',
  reviewStatus: 'pending_agronomist_review'
};

/** Cereals whose stage lengths compress in the short-season far north. */
const SHORT_SEASON_CEREALS = new Set(['maize', 'sorghum', 'millet']);

/**
 * Zone-adjusted FAO-56 stage lengths. Only the adjustment extension
 * literature clearly supports is applied: short-season cereal varieties
 * in the Sahel/Sudan belt run ~10% shorter stage lengths. Every other
 * crop/zone pair returns the FAO default unchanged — no invented
 * precision.
 */
export function stageDaysForZone(
  crop: string,
  zone: AgroZone,
  faoStageDays: readonly [number, number, number, number]
): [number, number, number, number] {
  if ((zone === 'sahel' || zone === 'sudan') && SHORT_SEASON_CEREALS.has(crop)) {
    return faoStageDays.map((d) => Math.max(1, Math.round(d * 0.9))) as [
      number,
      number,
      number,
      number
    ];
  }
  return [...faoStageDays] as [number, number, number, number];
}

/* ------------------------------------------------------------------ */
/* Zone-aware planting rules (extends advisory CROP_RULES)             */
/* ------------------------------------------------------------------ */

export const PLANTING_ZONE_PROVENANCE: ParameterProvenance = {
  basis: 'published_literature',
  citation:
    'Crop season bounds intersected with zone wet-season windows per standard Nigerian extension guidance; onset thresholds unchanged from planting-rules-v1',
  reviewStatus: 'pending_agronomist_review'
};

/**
 * Narrow a v1 crop rule's season bounds to the zone's wet-season window.
 * Northern (mono-modal) zones can only plant inside the single wet season;
 * southern (bimodal) zones keep the v1 bounds, which already reflect the
 * main season. Returns undefined when the crop has no viable season in the
 * zone — fail-closed, matching the v1 'outside_season' posture.
 */
export function zonedCropRule(rule: CropRule, zone: AgroZone): CropRule | undefined {
  const window = SEASON_WINDOWS[zone];
  if (!window.monoModal) return rule;
  const start = Math.max(rule.seasonStartMonth, window.wetStartMonth);
  const end = Math.min(rule.seasonEndMonth, window.wetEndMonth);
  if (start > end) return undefined;
  return { ...rule, seasonStartMonth: start, seasonEndMonth: end };
}

export interface ZonedPlantingWindowInput {
  crop: string;
  zone: AgroZone;
  daily: readonly DailyRainPoint[];
  referenceDate: string;
}

/**
 * Zone-aware planting window. Same deterministic onset model as the v1
 * pulse; the only change is the zone-narrowed season bounds and the
 * calibration version stamp.
 */
export function computeZonedPlantingWindow(
  input: ZonedPlantingWindowInput
): (PlantingWindowResult & { kind: 'window' | 'wait' }) | { kind: 'unknown_crop'; crop: string } {
  const rule = findCropRule(input.crop);
  if (!rule) return { kind: 'unknown_crop', crop: input.crop };
  const zoned = zonedCropRule(rule, input.zone);
  if (!zoned) {
    return {
      kind: 'wait',
      crop: rule.crop,
      reason: 'outside_season',
      onsetRainMm: 0,
      ruleVersion: NIGERIA_PACK_VERSION
    };
  }
  for (let i = 0; i + 3 <= input.daily.length; i += 1) {
    const rainMm = input.daily.slice(i, i + 3).reduce((sum, p) => sum + p.precipitationMm, 0);
    if (rainMm < zoned.onsetRainMm) continue;
    const onsetDate = input.daily[i].date;
    const onsetMonth = Number.parseInt(onsetDate.slice(5, 7), 10);
    if (onsetMonth < zoned.seasonStartMonth || onsetMonth > zoned.seasonEndMonth) {
      return {
        kind: 'wait',
        crop: rule.crop,
        reason: 'outside_season',
        onsetRainMm: Math.round(rainMm * 10) / 10,
        ruleVersion: NIGERIA_PACK_VERSION
      };
    }
    return {
      kind: 'window',
      crop: rule.crop,
      windowStart: onsetDate,
      windowEnd: addDays(onsetDate, zoned.windowDays),
      onsetDate,
      onsetRainMm: Math.round(rainMm * 10) / 10,
      daysUntilOnset: daysBetween(input.referenceDate, onsetDate),
      confidence: rainMm >= zoned.onsetRainMm * 1.5 ? 'high' : 'medium',
      ruleVersion: NIGERIA_PACK_VERSION
    };
  }
  return {
    kind: 'wait',
    crop: rule.crop,
    reason: 'no_onset_in_horizon',
    onsetRainMm: 0,
    ruleVersion: NIGERIA_PACK_VERSION
  };
}

/* ------------------------------------------------------------------ */
/* Response helpers                                                    */
/* ------------------------------------------------------------------ */

export interface CalibrationBlock {
  status: CalibrationStatus;
  packVersion: string;
  provenance: ParameterProvenance;
}

export function calibrationBlock(provenance: ParameterProvenance): CalibrationBlock {
  return {
    status: statusForBasis(provenance.basis),
    packVersion: NIGERIA_PACK_VERSION,
    provenance
  };
}

export interface ZoneReport {
  zone: AgroZone;
  info: ZoneInfo;
  seasonWindows: SeasonWindows;
  calibration: CalibrationBlock;
}

/** Zone classification + season windows + provenance for a latitude. */
export function zoneReport(latitudeDeg: number): ZoneReport {
  const zone = zoneForLatitude(latitudeDeg);
  return {
    zone,
    info: ZONE_INFO[zone],
    seasonWindows: SEASON_WINDOWS[zone],
    calibration: calibrationBlock(ZONE_PROVENANCE)
  };
}
