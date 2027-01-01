/**
 * Agronomy credit-readiness score (wave AG4): converts farm telemetry
 * (plot registry, activity-log discipline, production records) into a
 * 0-100 advisory score with an explicit factor breakdown. Pure functions.
 *
 * HONESTY CONTRACT: this is an ADVISORY signal for the farmer and for
 * human credit officers — it is NOT a credit decision, NOT a guarantee,
 * and must never be presented as one. The provenance field says so on
 * every response.
 */

export type CreditReadinessBand = 'nascent' | 'emerging' | 'established' | 'strong';

export interface CreditReadinessInput {
  /** Registered plot size (hectares). */
  plotSizeHectares: number;
  /** Distinct activity types logged in the trailing 90 days. */
  distinctActivityTypes90d: number;
  /** Total activities logged in the trailing 90 days. */
  activityCount90d: number;
  /** Active (growing/partially harvested) plantings on the plot. */
  activePlantings: number;
  /** Completed harvest records across the plot's plantings. */
  harvestRecords: number;
}

export interface CreditReadinessFactor {
  factor: string;
  /** Points contributed (can be 0). */
  points: number;
  maxPoints: number;
  note: string;
}

export interface CreditReadinessScore {
  score: number;
  band: CreditReadinessBand;
  factors: CreditReadinessFactor[];
  /** Advisory-signal honesty label — never a lending decision. */
  provenance: 'advisory_only_not_a_credit_decision';
}

/**
 * Factor weights (sum 100): record-keeping discipline dominates — it is
 * the strongest cheap signal that a farmer will report accurately to a
 * lender. Production evidence and scale support it.
 */
export function creditReadinessScore(input: CreditReadinessInput): CreditReadinessScore {
  const factors: CreditReadinessFactor[] = [];

  const activityTypes = Math.min(input.distinctActivityTypes90d, 5);
  factors.push({
    factor: 'activity_log_breadth',
    points: activityTypes * 6,
    maxPoints: 30,
    note: `${input.distinctActivityTypes90d} distinct activity types logged in 90 days`
  });

  const activityCount = Math.min(input.activityCount90d, 20);
  factors.push({
    factor: 'activity_log_frequency',
    points: activityCount,
    maxPoints: 20,
    note: `${input.activityCount90d} activities logged in 90 days`
  });

  const harvestPoints = Math.min(input.harvestRecords, 5) * 4;
  factors.push({
    factor: 'production_evidence',
    points: harvestPoints,
    maxPoints: 20,
    note: `${input.harvestRecords} harvest records on file`
  });

  const plantingPoints = Math.min(input.activePlantings, 2) * 10;
  factors.push({
    factor: 'active_production',
    points: plantingPoints,
    maxPoints: 20,
    note: `${input.activePlantings} active plantings`
  });

  const scalePoints = input.plotSizeHectares >= 2 ? 10 : input.plotSizeHectares >= 0.5 ? 6 : 3;
  factors.push({
    factor: 'registered_scale',
    points: scalePoints,
    maxPoints: 10,
    note: `${input.plotSizeHectares} ha registered with boundary`
  });

  const score = factors.reduce((s, f) => s + f.points, 0);
  const band: CreditReadinessBand =
    score >= 75 ? 'strong' : score >= 50 ? 'established' : score >= 25 ? 'emerging' : 'nascent';
  return { score, band, factors, provenance: 'advisory_only_not_a_credit_decision' };
}
