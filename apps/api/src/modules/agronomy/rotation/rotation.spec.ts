import { describe, expect, it } from 'vitest';
import { adviseRotation, familyOf, INTERCROP_PAIRS } from './rotation.js';

describe('familyOf', () => {
  it('classifies every supported crop', () => {
    expect(familyOf('maize')).toBe('cereal');
    expect(familyOf('cowpea')).toBe('legume');
    expect(familyOf('cassava')).toBe('root_tuber');
    expect(familyOf('tomato')).toBe('solanaceae');
  });

  it('is case/space tolerant and honest about unknown crops', () => {
    expect(familyOf(' Maize ')).toBe('cereal');
    expect(familyOf('okra')).toBeUndefined();
  });
});

describe('adviseRotation', () => {
  it('recommends a legume after a cereal season', () => {
    const advice = adviseRotation([{ crop: 'maize', plantedAt: '2026-04-10' }]);
    expect(advice.lastFamily).toBe('cereal');
    expect(advice.risk).toBe('low');
    expect(advice.recommendedNext[0].crop).toBe('cowpea');
    expect(advice.recommendedNext[0].reason).toContain('nitrogen');
  });

  it('flags watch at two and high at three consecutive same-family seasons', () => {
    const two = adviseRotation([
      { crop: 'maize', plantedAt: '2026-04-01' },
      { crop: 'sorghum', plantedAt: '2025-04-01' }
    ]);
    expect(two.consecutiveSameFamily).toBe(2);
    expect(two.risk).toBe('watch');

    const three = adviseRotation([
      { crop: 'maize', plantedAt: '2026-04-01' },
      { crop: 'millet', plantedAt: '2025-04-01' },
      { crop: 'maize', plantedAt: '2024-04-01' }
    ]);
    expect(three.consecutiveSameFamily).toBe(3);
    expect(three.risk).toBe('high');
    expect(three.riskReason).toContain('3 consecutive cereal');
  });

  it('breaks the consecutive run honestly on an unknown crop', () => {
    const advice = adviseRotation([
      { crop: 'maize', plantedAt: '2026-04-01' },
      { crop: 'okra', plantedAt: '2025-04-01' },
      { crop: 'maize', plantedAt: '2024-04-01' }
    ]);
    expect(advice.consecutiveSameFamily).toBe(1);
    expect(advice.risk).toBe('low');
  });

  it('recommends a cereal after a legume season', () => {
    const advice = adviseRotation([{ crop: 'cowpea', plantedAt: '2026-05-01' }]);
    expect(advice.recommendedNext.map((r) => r.crop)).toContain('maize');
  });

  it('suggests a traditional intercrop when the pair fits the recommendation', () => {
    const advice = adviseRotation([{ crop: 'maize', plantedAt: '2026-04-10' }]);
    expect(advice.intercrop).toBeDefined();
    expect(advice.intercrop?.pair).toEqual(['maize', 'cowpea']);
    expect(INTERCROP_PAIRS.length).toBeGreaterThanOrEqual(5);
  });

  it('handles an empty history with a standard opening rotation', () => {
    const advice = adviseRotation([]);
    expect(advice.risk).toBe('low');
    expect(advice.recommendedNext.length).toBeGreaterThan(0);
    expect(advice.provenance).toContain('pending_agronomist_review');
  });

  it('sorts unsorted history most-recent-first', () => {
    const advice = adviseRotation([
      { crop: 'cowpea', plantedAt: '2024-03-01' },
      { crop: 'maize', plantedAt: '2026-03-01' },
      { crop: 'sorghum', plantedAt: '2025-03-01' }
    ]);
    expect(advice.historyAnalysed[0].crop).toBe('maize');
    expect(advice.consecutiveSameFamily).toBe(2);
  });
});
