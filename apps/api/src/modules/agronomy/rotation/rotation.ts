/**
 * Wave AG12 innovation F1 — rotation & intercropping advisor.
 *
 * Pure, rule-based agronomy over a plot's real planting history. The
 * rules encode standard Nigerian smallholder rotation practice (cereal →
 * legume nitrogen break, solanaceae disease breaks, tuber soil-mining
 * limits) — they are LITERATURE/PRACTICE rules, not field-calibrated
 * science, and every output carries that provenance so extension staff
 * can review before the advice hardens.
 */

export const ROTATION_PROVENANCE = 'rules_v1_pending_agronomist_review';

export type CropFamily = 'cereal' | 'legume' | 'root_tuber' | 'solanaceae';

/** Family of every crop the platform's FAO-56 table supports. */
export const CROP_FAMILIES: Record<string, CropFamily> = {
  maize: 'cereal',
  sorghum: 'cereal',
  millet: 'cereal',
  rice: 'cereal',
  cowpea: 'legume',
  soybean: 'legume',
  groundnut: 'legume',
  cassava: 'root_tuber',
  yam: 'root_tuber',
  tomato: 'solanaceae'
};

export function familyOf(crop: string): CropFamily | undefined {
  return CROP_FAMILIES[crop.trim().toLowerCase()];
}

/** Traditional Nigerian intercrop pairs with a one-line rationale. */
export const INTERCROP_PAIRS: readonly { crops: [string, string]; rationale: string }[] = [
  {
    crops: ['maize', 'cowpea'],
    rationale: 'Cowpea fixes nitrogen for the maize and shades out weeds between rows.'
  },
  {
    crops: ['maize', 'cassava'],
    rationale: 'Cassava tolerates the light shade of maize in its first year — classic stacking.'
  },
  {
    crops: ['sorghum', 'groundnut'],
    rationale: 'Groundnut fixes nitrogen and matures before the sorghum canopy closes.'
  },
  {
    crops: ['millet', 'cowpea'],
    rationale: 'The standard Sahel strip-intercrop: millet cereal with a nitrogen-fixing legume.'
  },
  {
    crops: ['yam', 'maize'],
    rationale: 'Yam vines climb the maize stalks, saving staking labour.'
  }
];

export interface RotationHistoryEntry {
  crop: string;
  plantedAt: string;
}

export type RotationRisk = 'low' | 'watch' | 'high';

export interface RotationAdvice {
  /** Seasons analysed (most recent first). */
  historyAnalysed: { crop: string; family: CropFamily | 'unknown'; season: string }[];
  consecutiveSameFamily: number;
  lastFamily: CropFamily | 'unknown';
  risk: RotationRisk;
  riskReason: string;
  /** Recommended next-season crops, best first. */
  recommendedNext: { crop: string; reason: string }[];
  /** A traditional intercrop pairing for the recommendation, when one fits. */
  intercrop?: { pair: [string, string]; rationale: string };
  provenance: string;
}

/** Max seasons of the same family before soil-mining/disease risk is 'high'. */
export const HIGH_RISK_CONSECUTIVE = 3;

const FAMILY_REASON: Record<CropFamily, string> = {
  cereal: 'Cereals after legumes use the nitrogen fixed last season.',
  legume: 'Legumes fix nitrogen and break the cereal pest/disease cycle.',
  root_tuber: 'Root crops follow a fertility-building phase.',
  solanaceae: 'A solanaceae break crop interrupts soil-borne disease carryover.'
};

/** What should follow each family (best-first candidate crops). */
const NEXT_AFTER: Record<CropFamily, CropFamily[]> = {
  cereal: ['legume'],
  legume: ['cereal'],
  root_tuber: ['legume', 'cereal'],
  solanaceae: ['cereal', 'legume']
};

function cropsOfFamily(family: CropFamily): string[] {
  return Object.entries(CROP_FAMILIES)
    .filter(([, f]) => f === family)
    .map(([crop]) => crop);
}

/**
 * Compute rotation advice from a plot's planting history (any order —
 * sorted internally, most recent first). Unknown crops are tolerated:
 * they break a consecutive run honestly instead of guessing a family.
 */
export function adviseRotation(history: RotationHistoryEntry[]): RotationAdvice {
  const sorted = [...history].sort((a, b) => b.plantedAt.localeCompare(a.plantedAt)).slice(0, 4);
  const analysed = sorted.map((entry) => ({
    crop: entry.crop,
    family: familyOf(entry.crop) ?? ('unknown' as const),
    season: entry.plantedAt.slice(0, 4)
  }));

  let consecutive = 0;
  let lastFamily: CropFamily | 'unknown' = 'unknown';
  if (analysed.length > 0) {
    lastFamily = analysed[0].family;
    consecutive = 1;
    for (let i = 1; i < analysed.length; i += 1) {
      if (analysed[i].family === lastFamily && lastFamily !== 'unknown') {
        consecutive += 1;
      } else {
        break;
      }
    }
  }

  const risk: RotationRisk =
    lastFamily === 'unknown'
      ? 'low'
      : consecutive >= HIGH_RISK_CONSECUTIVE
        ? 'high'
        : consecutive === 2
          ? 'watch'
          : 'low';

  const riskReason =
    analysed.length === 0
      ? 'No planting history yet — any crop starts the rotation clean.'
      : lastFamily === 'unknown'
        ? 'The last crop is outside the supported catalogue, so rotation risk cannot be judged.'
        : risk === 'high'
          ? `${consecutive} consecutive ${lastFamily} seasons deplete the same nutrients and build up host-specific pests — rotate now.`
          : risk === 'watch'
            ? `Two consecutive ${lastFamily} seasons — plan a family change next season.`
            : 'Rotation pattern looks healthy.';

  const recentCrops = new Set(analysed.map((a) => a.crop));
  const recommendedNext: { crop: string; reason: string }[] = [];
  if (lastFamily !== 'unknown') {
    for (const family of NEXT_AFTER[lastFamily]) {
      for (const crop of cropsOfFamily(family)) {
        if (!recentCrops.has(crop)) {
          recommendedNext.push({ crop, reason: FAMILY_REASON[family] });
        }
      }
    }
  }
  // Never recommend an empty list on a fresh plot: a maize/cowpea start is
  // the standard Nigerian smallholder opening rotation.
  if (recommendedNext.length === 0) {
    recommendedNext.push(
      { crop: 'maize', reason: 'A cereal start builds the rotation baseline.' },
      { crop: 'cowpea', reason: FAMILY_REASON.legume }
    );
  }

  const top = recommendedNext[0]?.crop;
  const previous = analysed[0]?.crop;
  const intercrop = INTERCROP_PAIRS.find(
    (pair) =>
      (pair.crops[0] === top && pair.crops[1] === previous) ||
      (pair.crops[1] === top && pair.crops[0] === previous) ||
      pair.crops.includes(top as string)
  );

  return {
    historyAnalysed: analysed,
    consecutiveSameFamily: consecutive,
    lastFamily,
    risk,
    riskReason,
    recommendedNext: recommendedNext.slice(0, 4),
    intercrop: intercrop
      ? { pair: intercrop.crops, rationale: intercrop.rationale }
      : undefined,
    provenance: ROTATION_PROVENANCE
  };
}
