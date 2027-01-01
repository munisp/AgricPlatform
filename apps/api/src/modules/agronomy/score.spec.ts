import { describe, expect, it } from 'vitest';
import { creditReadinessScore } from './score.js';

describe('creditReadinessScore', () => {
  it('scores an empty record as nascent with honest provenance', () => {
    const s = creditReadinessScore({
      plotSizeHectares: 0.3,
      distinctActivityTypes90d: 0,
      activityCount90d: 0,
      activePlantings: 0,
      harvestRecords: 0
    });
    expect(s.score).toBe(3); // scale points only
    expect(s.band).toBe('nascent');
    expect(s.provenance).toBe('advisory_only_not_a_credit_decision');
  });

  it('rewards record-keeping discipline most', () => {
    const s = creditReadinessScore({
      plotSizeHectares: 2.5,
      distinctActivityTypes90d: 5,
      activityCount90d: 22,
      activePlantings: 2,
      harvestRecords: 6
    });
    expect(s.score).toBe(100); // 30 + 20 + 20 + 20 + 10
    expect(s.band).toBe('strong');
  });

  it('bands the middle honestly', () => {
    const s = creditReadinessScore({
      plotSizeHectares: 1,
      distinctActivityTypes90d: 3,
      activityCount90d: 8,
      activePlantings: 1,
      harvestRecords: 1
    });
    // 18 + 8 + 4 + 10 + 6 = 46 → emerging
    expect(s.score).toBe(46);
    expect(s.band).toBe('emerging');
    expect(s.factors).toHaveLength(5);
    expect(s.factors.every((f) => f.points <= f.maxPoints)).toBe(true);
  });
});
