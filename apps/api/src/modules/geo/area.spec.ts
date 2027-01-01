import { describe, expect, it } from 'vitest';
import {
  auditBoundary,
  haversineM,
  outerRingOf,
  pointInRing,
  ringAreaM2,
  ringPerimeterM,
  ringSelfIntersects,
  EARTH_RADIUS_M,
  type LngLat
} from './area.js';

/* ------------------------------- fixtures ------------------------------- */

// ~1 ha square (100 m x 100 m) near Lagos (lat ~6.5).
const BASE: LngLat = { lng: 3.35, lat: 6.5 };
const D_LAT = 100 / 111_195; // metres per degree latitude
const D_LNG = 100 / (111_195 * Math.cos((BASE.lat * Math.PI) / 180));

const squareOpen: LngLat[] = [
  BASE,
  { lng: BASE.lng + D_LNG, lat: BASE.lat },
  { lng: BASE.lng + D_LNG, lat: BASE.lat + D_LAT },
  { lng: BASE.lng, lat: BASE.lat + D_LAT }
];
const squareClosed: LngLat[] = [...squareOpen, squareOpen[0]];

const squareGeojson = {
  type: 'Polygon',
  coordinates: [squareClosed.map((p) => [p.lng, p.lat])]
};

// Bowtie: vertices 0-1-2-3 cross in the middle.
const bowtie: LngLat[] = [
  { lng: 3.35, lat: 6.5 },
  { lng: 3.36, lat: 6.51 },
  { lng: 3.35, lat: 6.51 },
  { lng: 3.36, lat: 6.5 },
  { lng: 3.35, lat: 6.5 }
];

/* --------------------------------- tests -------------------------------- */

describe('haversineM', () => {
  it('computes one degree of latitude on the authalic radius', () => {
    const metres = haversineM({ lng: 3, lat: 6 }, { lng: 3, lat: 7 });
    expect(metres).toBeCloseTo((EARTH_RADIUS_M * Math.PI) / 180, 0);
  });

  it('computes one degree of longitude at the equator', () => {
    const metres = haversineM({ lng: 3, lat: 0 }, { lng: 4, lat: 0 });
    expect(metres).toBeCloseTo((EARTH_RADIUS_M * Math.PI) / 180, 0);
  });

  it('returns zero for identical points', () => {
    expect(haversineM(BASE, BASE)).toBe(0);
  });
});

describe('ringAreaM2', () => {
  it('measures a ~100 m square within 2%', () => {
    const area = ringAreaM2(squareClosed);
    expect(area).toBeGreaterThan(9_800);
    expect(area).toBeLessThan(10_200);
  });

  it('auto-closes an open ring to the same area', () => {
    expect(ringAreaM2(squareOpen)).toBeCloseTo(ringAreaM2(squareClosed), 6);
  });

  it('returns zero for degenerate rings', () => {
    expect(ringAreaM2([BASE, BASE])).toBe(0);
  });
});

describe('ringPerimeterM', () => {
  it('measures the ~100 m square as ~400 m', () => {
    const perimeter = ringPerimeterM(squareClosed);
    expect(perimeter).toBeGreaterThan(390);
    expect(perimeter).toBeLessThan(410);
  });

  it('auto-closes an open ring', () => {
    expect(ringPerimeterM(squareOpen)).toBeCloseTo(ringPerimeterM(squareClosed), 6);
  });
});

describe('pointInRing', () => {
  it('detects an interior point', () => {
    expect(
      pointInRing({ lng: BASE.lng + D_LNG / 2, lat: BASE.lat + D_LAT / 2 }, squareClosed)
    ).toBe(true);
  });

  it('rejects an exterior point', () => {
    expect(pointInRing({ lng: BASE.lng - 0.01, lat: BASE.lat }, squareClosed)).toBe(false);
  });
});

describe('ringSelfIntersects', () => {
  it('flags a bowtie ring', () => {
    expect(ringSelfIntersects(bowtie)).toBe(true);
  });

  it('passes a simple square', () => {
    expect(ringSelfIntersects(squareClosed)).toBe(false);
  });
});

describe('outerRingOf', () => {
  it('extracts the outer ring of a Polygon', () => {
    expect(outerRingOf(squareGeojson)).toHaveLength(5);
  });

  it('rejects non-Polygon geometry', () => {
    expect(outerRingOf({ type: 'MultiPolygon', coordinates: [[[]]] })).toBeNull();
    expect(outerRingOf(null)).toBeNull();
    expect(outerRingOf('not-geojson')).toBeNull();
  });

  it('rejects malformed vertices', () => {
    expect(outerRingOf({ type: 'Polygon', coordinates: [[['a', 1], [2, 3], [4, 5]]] })).toBeNull();
    expect(outerRingOf({ type: 'Polygon', coordinates: [[[1, 2], [3, 4]]] })).toBeNull();
  });
});

describe('auditBoundary', () => {
  it('returns unverified when no boundary exists', () => {
    const audit = auditBoundary({ boundaryGeojson: null, declaredHectares: 2 });
    expect(audit.verdict).toBe('unverified');
    expect(audit.hasBoundary).toBe(false);
  });

  it('returns unsupported_geometry for a non-Polygon boundary', () => {
    const audit = auditBoundary({
      boundaryGeojson: { type: 'MultiPolygon', coordinates: [] },
      declaredHectares: 2
    });
    expect(audit.verdict).toBe('unsupported_geometry');
  });

  it('returns consistent when declared matches walked within 15%', () => {
    const audit = auditBoundary({ boundaryGeojson: squareGeojson, declaredHectares: 1.05 });
    expect(audit.verdict).toBe('consistent');
    expect(audit.computedHectares).toBeGreaterThan(0.95);
    expect(audit.computedHectares).toBeLessThan(1.05);
    expect(audit.mismatchPercent).toBeLessThanOrEqual(15);
  });

  it('returns review in the 15-40% band', () => {
    // Computed ~1 ha, declared 1.25 ha -> ~20% mismatch.
    const audit = auditBoundary({ boundaryGeojson: squareGeojson, declaredHectares: 1.25 });
    expect(audit.verdict).toBe('review');
  });

  it('returns mismatch beyond 40%', () => {
    const audit = auditBoundary({ boundaryGeojson: squareGeojson, declaredHectares: 2 });
    expect(audit.verdict).toBe('mismatch');
    expect(audit.notes.some((n) => n.includes('entitlements'))).toBe(true);
  });

  it('forces review on a self-intersecting boundary', () => {
    const audit = auditBoundary({
      boundaryGeojson: { type: 'Polygon', coordinates: [bowtie.map((p) => [p.lng, p.lat])] },
      declaredHectares: 1
    });
    expect(audit.verdict).toBe('review');
    expect(audit.quality.selfIntersects).toBe(true);
  });

  it('notes a centroid outside the walked boundary', () => {
    const audit = auditBoundary({
      boundaryGeojson: squareGeojson,
      declaredHectares: 1,
      centroid: { lat: BASE.lat - 0.05, lng: BASE.lng }
    });
    expect(audit.quality.centroidInside).toBe(false);
    expect(audit.notes.some((n) => n.includes('OUTSIDE'))).toBe(true);
  });

  it('notes auto-closure of an open ring', () => {
    const audit = auditBoundary({
      boundaryGeojson: { type: 'Polygon', coordinates: [squareOpen.map((p) => [p.lng, p.lat])] },
      declaredHectares: 1
    });
    expect(audit.quality.ringClosed).toBe(false);
    expect(audit.notes.some((n) => n.includes('closed automatically'))).toBe(true);
  });
});
