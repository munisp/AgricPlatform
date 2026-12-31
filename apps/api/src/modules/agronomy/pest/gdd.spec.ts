import { describe, expect, it } from 'vitest';
import {
  accumulateGdd,
  currentStage,
  degreeDaysForDay,
  nextStage,
  PEST_CATALOGUE,
  pestModel,
  pestSeverity
} from './gdd.js';

describe('degreeDaysForDay', () => {
  it('accumulates mean temperature above the base', () => {
    expect(degreeDaysForDay(30, 20, 12)).toBeCloseTo(13, 6); // mean 25 − base 12
  });

  it('never goes negative below the base', () => {
    expect(degreeDaysForDay(14, 10, 12)).toBe(0);
  });

  it('caps the daily max at the upper threshold', () => {
    // Upper cap 38: (38+20)/2 − 12 = 17 (not (42+20)/2 − 12 = 19)
    expect(degreeDaysForDay(42, 20, 12, 38)).toBeCloseTo(17, 6);
  });
});

describe('pest catalogue', () => {
  it('covers priority Nigerian crop pests', () => {
    const ids = PEST_CATALOGUE.map((p) => p.id);
    expect(ids).toEqual(
      expect.arrayContaining(['fall-armyworm', 'tuta-absoluta', 'maize-weevil', 'cowpea-bruchid'])
    );
  });

  it('stages are strictly ordered by cumulative degree-days', () => {
    for (const p of PEST_CATALOGUE) {
      const dds = p.stages.map((s) => s.cumulativeDd);
      expect([...dds].sort((a, b) => a - b)).toEqual(dds);
    }
  });
});

describe('accumulation and staging', () => {
  const faw = pestModel('fall-armyworm')!;
  const week = Array.from({ length: 7 }, (_, i) => ({
    date: `2026-01-0${i + 1}`,
    tempMaxC: 32,
    tempMinC: 22
  }));

  it('accumulates across the series', () => {
    // mean 27 − base 12.5 = 14.5 DD/day → 101.5 over 7 days
    expect(accumulateGdd(week, faw)).toBeCloseTo(101.5, 6);
  });

  it('reports the current and next stage honestly', () => {
    expect(currentStage(faw, 0)).toContain('pre-egg');
    expect(currentStage(faw, 50)).toBe('egg');
    expect(currentStage(faw, 305)).toBe('larva');
    expect(nextStage(faw, 50)?.stage).toBe('larva');
    expect(nextStage(faw, 9999)).toBeUndefined();
  });

  it('flags the larval window as high severity', () => {
    expect(pestSeverity(faw, 305)).toBe('high');
    expect(pestSeverity(faw, 0)).toBe('low');
    // Within 20% of the larval threshold (240-300) → moderate.
    expect(pestSeverity(faw, 250)).toBe('moderate');
  });
});
