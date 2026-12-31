/**
 * Growing degree-day (GDD) pest-model engine (wave AG1): OpenAgri
 * PestAndDiseaseManagement behaviour parity, re-implemented in TypeScript.
 * Pure functions over daily min/max temperature series; pest catalogue
 * covers priority West African crop pests with degree-day thresholds from
 * published IPM literature. THRESHOLDS ARE DEFAULTS — they must be
 * calibrated with Nigerian extension/entomology data before advisory
 * rollout (mirrors the caveat recorded in the OpenAgri adoption review).
 */

export interface PestStage {
  stage: string;
  /** Cumulative degree-days (above base) at which this stage completes. */
  cumulativeDd: number;
}

export interface PestModel {
  id: string;
  name: string;
  /** Base (lower developmental threshold) temperature in °C. */
  baseTempC: number;
  /** Optional upper threshold: temperatures above are capped (no acceleration). */
  upperTempC?: number;
  crops: string[];
  stages: PestStage[];
  riskNote: string;
}

/**
 * Priority pest catalogue for Nigerian staples. Degree-day values are
 * literature defaults (base temperatures per published IPM thresholds),
 * NOT field-calibrated for Nigeria.
 */
export const PEST_CATALOGUE: readonly PestModel[] = [
  {
    id: 'fall-armyworm',
    name: 'Fall armyworm (Spodoptera frugiperda)',
    baseTempC: 12.5,
    upperTempC: 38,
    crops: ['maize', 'sorghum', 'millet', 'rice'],
    stages: [
      { stage: 'egg', cumulativeDd: 40 },
      { stage: 'larva', cumulativeDd: 300 },
      { stage: 'pupa', cumulativeDd: 420 },
      { stage: 'adult (full generation)', cumulativeDd: 430 }
    ],
    riskNote:
      'Larval stage is the damaging window; scout whorl-stage maize when larval GDD accumulates.'
  },
  {
    id: 'tuta-absoluta',
    name: 'Tomato leaf miner (Tuta absoluta)',
    baseTempC: 8,
    upperTempC: 35,
    crops: ['tomato'],
    stages: [
      { stage: 'egg', cumulativeDd: 60 },
      { stage: 'larva', cumulativeDd: 280 },
      { stage: 'pupa', cumulativeDd: 380 },
      { stage: 'adult (full generation)', cumulativeDd: 460 }
    ],
    riskNote: 'Monitor pheromone traps; larval window drives leaf/mine and fruit damage.'
  },
  {
    id: 'maize-weevil',
    name: 'Maize weevil (Sitophilus zeamais)',
    baseTempC: 11,
    upperTempC: 36,
    crops: ['maize'],
    stages: [
      { stage: 'egg/larva (in-kernel)', cumulativeDd: 220 },
      { stage: 'pupa', cumulativeDd: 300 },
      { stage: 'adult (full generation)', cumulativeDd: 350 }
    ],
    riskNote: 'Storage pest — generation completion in stored grain signals emergence waves.'
  },
  {
    id: 'cowpea-bruchid',
    name: 'Cowpea bruchid (Callosobruchus maculatus)',
    baseTempC: 12,
    upperTempC: 37,
    crops: ['cowpea'],
    stages: [
      { stage: 'egg/larva (in-seed)', cumulativeDd: 180 },
      { stage: 'pupa', cumulativeDd: 250 },
      { stage: 'adult (full generation)', cumulativeDd: 300 }
    ],
    riskNote: 'Field-to-store carry-over; adult emergence window is the treatment trigger.'
  }
] as const;

export function pestModel(id: string): PestModel | undefined {
  return PEST_CATALOGUE.find((p) => p.id === id);
}

export interface DailyTemp {
  date: string;
  tempMaxC: number;
  tempMinC: number;
}

/**
 * Degree-days for one day. Simple average method with base threshold and
 * optional upper cap on the daily max (upper-threshold clipping is the
 * standard correction when heat above the cap stops development).
 */
export function degreeDaysForDay(
  tempMaxC: number,
  tempMinC: number,
  baseTempC: number,
  upperTempC?: number
): number {
  const cappedMax = upperTempC !== undefined ? Math.min(tempMaxC, upperTempC) : tempMaxC;
  const mean = (cappedMax + tempMinC) / 2;
  return Math.max(0, mean - baseTempC);
}

/** Accumulate degree-days over a daily series. */
export function accumulateGdd(days: DailyTemp[], model: PestModel): number {
  return days.reduce(
    (sum, d) => sum + degreeDaysForDay(d.tempMaxC, d.tempMinC, model.baseTempC, model.upperTempC),
    0
  );
}

export interface PestRiskAssessment {
  pestId: string;
  pestName: string;
  baseTempC: number;
  accumulatedDd: number;
  currentStage: string;
  nextStage?: { stage: string; cumulativeDd: number; ddRemaining: number };
  /** Estimated days to next stage at the forecast mean accumulation rate. */
  etaDaysToNextStage?: number;
  severity: 'low' | 'moderate' | 'high';
  riskNote: string;
  calibrated: false;
}

/** Current stage = last stage whose threshold has been passed (or 'pre-egg'). */
export function currentStage(model: PestModel, accumulatedDd: number): string {
  let stage = 'pre-egg (below first threshold)';
  for (const s of model.stages) {
    if (accumulatedDd >= s.cumulativeDd) stage = s.stage;
  }
  return stage;
}

export function nextStage(model: PestModel, accumulatedDd: number): PestStage | undefined {
  return model.stages.find((s) => accumulatedDd < s.cumulativeDd);
}

/**
 * Severity heuristic: within 20% of a damaging-stage threshold = moderate;
 * inside the larval/in-kernel window = high; otherwise low.
 */
export function pestSeverity(model: PestModel, accumulatedDd: number): 'low' | 'moderate' | 'high' {
  const next = nextStage(model, accumulatedDd);
  if (next && accumulatedDd >= next.cumulativeDd * 0.8) return 'moderate';
  const stage = currentStage(model, accumulatedDd);
  if (stage.includes('larva')) return 'high';
  return 'low';
}
