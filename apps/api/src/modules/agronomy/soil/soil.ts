/**
 * Soil domain math (wave AG4): texture classification and plant-available
 * water capacity estimates from soil survey properties. Pure functions —
 * no I/O — so the logic is fully unit-testable and deterministic.
 *
 * Texture uses a simplified USDA triangle read (clay/sand/silt percent).
 * AWC values are literature defaults per texture class (Saxton & Rawls
 * 2006 order-of-magnitude), NOT site measurements — responses carry the
 * calibration provenance accordingly.
 */

export type TextureClass =
  | 'sand'
  | 'loamy_sand'
  | 'sandy_loam'
  | 'loam'
  | 'silt_loam'
  | 'clay_loam'
  | 'clay'
  | 'sandy_clay_loam'
  | 'unknown';

/** Simplified USDA texture read from percent composition. */
export function textureClass(clayPct: number, sandPct: number, siltPct: number): TextureClass {
  if (clayPct < 0 || sandPct < 0 || siltPct < 0 || clayPct + sandPct + siltPct < 50) {
    return 'unknown';
  }
  if (clayPct >= 40) return 'clay';
  if (clayPct >= 27 && sandPct >= 20 && sandPct <= 45) return 'clay_loam';
  if (clayPct >= 20 && sandPct >= 45) return 'sandy_clay_loam';
  if (siltPct >= 50) return 'silt_loam';
  if (sandPct >= 85) return 'sand';
  if (sandPct >= 70) return 'loamy_sand';
  if (sandPct >= 52) return 'sandy_loam';
  return 'loam';
}

/**
 * Plant-available water capacity (mm per metre of rooting depth) by
 * texture class — literature defaults, flagged as uncalibrated.
 */
export function availableWaterCapacityMmPerM(texture: TextureClass): number {
  switch (texture) {
    case 'sand':
      return 60;
    case 'loamy_sand':
      return 85;
    case 'sandy_loam':
      return 110;
    case 'sandy_clay_loam':
      return 130;
    case 'loam':
      return 150;
    case 'silt_loam':
      return 170;
    case 'clay_loam':
      return 160;
    case 'clay':
      return 140;
    case 'unknown':
      return 0;
  }
}

/** Nigerian smallholder rooting depth default (m) for annual row crops. */
export const DEFAULT_ROOTING_DEPTH_M = 0.6;

/** Total plant-available water (mm) in the rooting zone. */
export function rootZoneWaterMm(texture: TextureClass, rootingDepthM = DEFAULT_ROOTING_DEPTH_M): number {
  return Math.round(availableWaterCapacityMmPerM(texture) * rootingDepthM * 10) / 10;
}
