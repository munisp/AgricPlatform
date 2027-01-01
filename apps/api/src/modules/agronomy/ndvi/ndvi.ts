/**
 * NDVI crop-health domain math (wave AG4): vegetation-index trend
 * classification. Pure functions — no I/O. Thresholds are remote-sensing
 * literature defaults (NDVI < 0.2 ≈ bare/sparse canopy; a ≥0.15 drop over
 * the window ≈ developing stress); they are NOT field-calibrated for
 * Nigerian smallholdings and carry provenance accordingly.
 */

export type NdviHealthStatus = 'healthy' | 'watch' | 'stress';

export interface NdviPoint {
  date: string;
  ndvi: number;
}

export interface NdviAssessment {
  status: NdviHealthStatus;
  mean: number;
  /** Latest minus earliest value over the window (negative = declining). */
  trend: number;
  latest: number;
}

/** Classify a chronologically-ordered NDVI series (oldest first). */
export function assessNdviSeries(series: readonly NdviPoint[]): NdviAssessment {
  if (series.length === 0) {
    return { status: 'watch', mean: 0, trend: 0, latest: 0 };
  }
  const mean = series.reduce((s, p) => s + p.ndvi, 0) / series.length;
  const latest = series[series.length - 1].ndvi;
  const trend = latest - series[0].ndvi;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  let status: NdviHealthStatus = 'healthy';
  if (latest < 0.2 || mean < 0.25) {
    status = 'stress';
  } else if (trend <= -0.15 || latest < 0.35) {
    status = 'watch';
  }
  return { status, mean: round(mean), trend: round(trend), latest: round(latest) };
}
