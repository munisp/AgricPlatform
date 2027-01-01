/**
 * Wave AG12 innovation F2 — plot boundary area audit.
 *
 * Pure geodesy over a plot's GeoJSON boundary: spherical-excess area,
 * haversine perimeter, and structural quality checks. The audit compares
 * the WALKED boundary against the DECLARED size — input-voucher and
 * credit entitlements scale with declared hectares, so an inflated
 * declaration is the classic subsidy-fraud lever. The verdict is a
 * review signal, never an accusation.
 *
 * Math: spherical excess (Chamberlain & Duquette, "Some Algorithms for
 * Polygons on a Sphere", 2007 — the same formula geojson-area uses) on
 * the WGS84 authalic radius; perimeter via haversine. No ported code.
 */

export const EARTH_RADIUS_M = 6_371_008.8; // IUGG mean/authalic radius

export interface LngLat {
  lng: number;
  lat: number;
}

const DEG = Math.PI / 180;

/** Great-circle distance in metres (haversine). */
export function haversineM(a: LngLat, b: LngLat): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLng = (b.lng - a.lng) * DEG;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * Ring area in square metres (spherical excess). The ring may be open or
 * closed; the first vertex is appended when needed.
 */
export function ringAreaM2(ring: LngLat[]): number {
  if (ring.length < 3) {
    return 0;
  }
  const pts =
    ring[0].lng === ring[ring.length - 1].lng && ring[0].lat === ring[ring.length - 1].lat
      ? ring
      : [...ring, ring[0]];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const lng1 = pts[i].lng * DEG;
    const lat1 = pts[i].lat * DEG;
    const lng2 = pts[i + 1].lng * DEG;
    const lat2 = pts[i + 1].lat * DEG;
    total += (lng2 - lng1) * (2 + Math.sin(lat1) + Math.sin(lat2));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

/** Ring perimeter in metres (auto-closes). */
export function ringPerimeterM(ring: LngLat[]): number {
  if (ring.length < 2) {
    return 0;
  }
  const closed =
    ring[0].lng === ring[ring.length - 1].lng && ring[0].lat === ring[ring.length - 1].lat;
  const pts = closed ? ring : [...ring, ring[0]];
  let metres = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    metres += haversineM(pts[i], pts[i + 1]);
  }
  return metres;
}

/** Ray-casting point-in-ring (same doctrine as the geo module's contains). */
export function pointInRing(point: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i].lng;
    const yi = ring[i].lat;
    const xj = ring[j].lng;
    const yj = ring[j].lat;
    const intersects =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

/** Segment intersection (proper crossings only, shared vertices ignored). */
function segmentsCross(a1: LngLat, a2: LngLat, b1: LngLat, b2: LngLat): boolean {
  const orient = (p: LngLat, q: LngLat, r: LngLat) =>
    Math.sign((q.lng - p.lng) * (r.lat - p.lat) - (q.lat - p.lat) * (r.lng - p.lng));
  const o1 = orient(a1, a2, b1);
  const o2 = orient(a1, a2, b2);
  const o3 = orient(b1, b2, a1);
  const o4 = orient(b1, b2, a2);
  return o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0 && o1 !== o2 && o3 !== o4;
}

/** True when the ring self-intersects (O(n²) — plot rings are small). */
export function ringSelfIntersects(ring: LngLat[]): boolean {
  const n = ring.length;
  for (let i = 0; i < n - 1; i += 1) {
    for (let j = i + 2; j < n - 1; j += 1) {
      // Skip the segment pair that shares the ring-closing vertex.
      if (i === 0 && j === n - 2) {
        continue;
      }
      if (segmentsCross(ring[i], ring[i + 1], ring[j], ring[j + 1])) {
        return true;
      }
    }
  }
  return false;
}

/** Extract the outer ring of a GeoJSON Polygon; null for anything else. */
export function outerRingOf(geojson: unknown): LngLat[] | null {
  if (
    geojson === null ||
    typeof geojson !== 'object' ||
    (geojson as { type?: string }).type !== 'Polygon'
  ) {
    return null;
  }
  const coords = (geojson as { coordinates?: unknown }).coordinates;
  if (!Array.isArray(coords) || coords.length === 0 || !Array.isArray(coords[0])) {
    return null;
  }
  const ring: LngLat[] = [];
  for (const vertex of coords[0] as unknown[]) {
    if (!Array.isArray(vertex) || vertex.length < 2) {
      return null;
    }
    const [lng, lat] = vertex as [number, number];
    if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) {
      return null;
    }
    ring.push({ lng, lat });
  }
  return ring.length >= 3 ? ring : null;
}

export type BoundaryVerdict = 'unverified' | 'unsupported_geometry' | 'consistent' | 'review' | 'mismatch';

export interface BoundaryAudit {
  hasBoundary: boolean;
  verdict: BoundaryVerdict;
  /** Geodesic area of the walked boundary (hectares), when computable. */
  computedHectares?: number;
  perimeterMetres?: number;
  declaredHectares: number;
  /** |computed - declared| / declared × 100, when both exist. */
  mismatchPercent?: number;
  quality: {
    vertexCount: number;
    ringClosed: boolean;
    selfIntersects: boolean;
    centroidInside?: boolean;
  };
  notes: string[];
}

/** Declared-vs-walked tolerance bands. */
export const REVIEW_THRESHOLD_PERCENT = 15;
export const MISMATCH_THRESHOLD_PERCENT = 40;

export function auditBoundary(input: {
  boundaryGeojson: unknown;
  declaredHectares: number;
  centroid?: { lat: number; lng: number };
}): BoundaryAudit {
  const notes: string[] = [];
  if (input.boundaryGeojson === undefined || input.boundaryGeojson === null) {
    return {
      hasBoundary: false,
      verdict: 'unverified',
      declaredHectares: input.declaredHectares,
      quality: { vertexCount: 0, ringClosed: false, selfIntersects: false },
      notes: ['No walked boundary on record — the declared size is unverified.']
    };
  }
  const ring = outerRingOf(input.boundaryGeojson);
  if (!ring) {
    return {
      hasBoundary: true,
      verdict: 'unsupported_geometry',
      declaredHectares: input.declaredHectares,
      quality: { vertexCount: 0, ringClosed: false, selfIntersects: false },
      notes: ['Boundary exists but is not a valid GeoJSON Polygon — audit cannot run.']
    };
  }

  const closed =
    ring[0].lng === ring[ring.length - 1].lng && ring[0].lat === ring[ring.length - 1].lat;
  if (!closed) {
    notes.push('Ring was not explicitly closed; closed automatically for the audit.');
  }
  const selfIntersects = ringSelfIntersects(ring);
  if (selfIntersects) {
    notes.push('Boundary self-intersects — re-walk the plot; the area below is unreliable.');
  }

  const computedHectares = ringAreaM2(ring) / 10_000;
  const perimeterMetres = ringPerimeterM(ring);
  const centroidInside = input.centroid
    ? pointInRing({ lng: input.centroid.lng, lat: input.centroid.lat }, ring)
    : undefined;
  if (centroidInside === false) {
    notes.push('The plot centroid lies OUTSIDE the walked boundary — check the GPS capture.');
  }

  const mismatchPercent =
    input.declaredHectares > 0
      ? (Math.abs(computedHectares - input.declaredHectares) / input.declaredHectares) * 100
      : 0;
  const verdict: BoundaryVerdict = selfIntersects
    ? 'review'
    : mismatchPercent <= REVIEW_THRESHOLD_PERCENT
      ? 'consistent'
      : mismatchPercent <= MISMATCH_THRESHOLD_PERCENT
        ? 'review'
        : 'mismatch';
  if (verdict === 'mismatch') {
    notes.push(
      `Declared ${input.declaredHectares} ha differs from the walked ${computedHectares.toFixed(2)} ha by ${mismatchPercent.toFixed(0)}% — review before size-based entitlements.`
    );
  }

  return {
    hasBoundary: true,
    verdict,
    computedHectares: Math.round(computedHectares * 100) / 100,
    perimeterMetres: Math.round(perimeterMetres),
    declaredHectares: input.declaredHectares,
    mismatchPercent: Math.round(mismatchPercent * 10) / 10,
    quality: {
      vertexCount: ring.length,
      ringClosed: closed,
      selfIntersects,
      centroidInside
    },
    notes
  };
}
