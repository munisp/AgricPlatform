/**
 * Calibration provenance model (wave AG2). Every agronomic parameter the
 * platform serves carries one of these records so no consumer can mistake
 * a literature default for a field-calibrated value. The ladder is strict:
 *
 *   fao56_default          — generic FAO-56 / textbook default, no Nigerian
 *                            specificity. Advisory use allowed with a
 *                            visible caveat.
 *   published_literature   — value taken from published West African /
 *                            Nigerian agronomic or IPM literature, but not
 *                            validated on-platform. Advisory use allowed
 *                            with the citation attached.
 *   nigerian_field_data    — calibrated against Nigerian field/trial data
 *                            supplied by an extension partner. THE ONLY
 *                            level that may be presented as "calibrated".
 *
 * Nothing in this wave claims nigerian_field_data: we have no field trial
 * dataset yet. reviewStatus records where each record stands with a human
 * agronomist.
 */

export type CalibrationBasis = 'fao56_default' | 'published_literature' | 'nigerian_field_data';

export type ReviewStatus = 'pending_agronomist_review' | 'extension_reviewed';

export interface ParameterProvenance {
  basis: CalibrationBasis;
  /** Human-readable source; never a fabricated paper title or DOI. */
  citation: string;
  reviewStatus: ReviewStatus;
  notes?: string;
}

/** Roll-up status reported on API responses (replaces the old flat flag). */
export type CalibrationStatus =
  | 'uncalibrated_defaults'
  | 'literature_informed'
  | 'field_calibrated';

export function statusForBasis(basis: CalibrationBasis): CalibrationStatus {
  if (basis === 'nigerian_field_data') return 'field_calibrated';
  if (basis === 'published_literature') return 'literature_informed';
  return 'uncalibrated_defaults';
}

/** Version stamped on every response that uses the Nigerian parameter pack. */
export const NIGERIA_PACK_VERSION = 'ng-calibration-v1';
