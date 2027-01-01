import { describe, expect, it } from 'vitest';
import { forecastYield, type YieldForecast } from './yield-forecast.js';

function asForecast(r: YieldForecast | { error: string }): YieldForecast {
  if ('error' in r) throw new Error('unexpected unknown_crop');
  return r;
}

describe('forecastYield', () => {
  it('fails closed for an unknown crop', () => {
    const r = forecastYield({ crop: 'quinoa', zone: 'rainforest' });
    expect('error' in r && r.error).toBe('unknown_crop');
  });

  it('returns the base yield with the zone multiplier and a band', () => {
    const r = asForecast(forecastYield({ crop: 'maize', zone: 'rainforest' }));
    expect(r.baseYieldTHa).toBe(2.0);
    expect(r.zoneMultiplier).toBe(1.0);
    expect(r.midTHa).toBe(2.0);
    expect(r.lowTHa).toBe(1.4);
    expect(r.highTHa).toBe(2.6);
    expect(r.confidence).toBe('low');
    expect(r.notAContract).toBe(true);
    expect(r.factors.map((f) => f.factor)).toEqual(['base', 'zone']);
  });

  it('scales up in the guinea savanna and down in the sahel', () => {
    const guinea = asForecast(forecastYield({ crop: 'maize', zone: 'northern_guinea' }));
    const sahel = asForecast(forecastYield({ crop: 'maize', zone: 'sahel' }));
    expect(guinea.midTHa).toBe(2.1);
    expect(sahel.midTHa).toBe(1.4);
  });

  it('penalises late planting at 1.5%/day', () => {
    const r = asForecast(
      forecastYield({ crop: 'maize', zone: 'rainforest', latePlantingDays: 10 })
    );
    expect(r.midTHa).toBe(1.7); // 2.0 x 0.85
    expect(r.factors.some((f) => f.factor === 'late_planting')).toBe(true);
  });

  it('caps the late-planting penalty at 30%', () => {
    const r = asForecast(
      forecastYield({ crop: 'maize', zone: 'rainforest', latePlantingDays: 60 })
    );
    expect(r.midTHa).toBe(1.4); // 2.0 x 0.70
  });

  it('penalises water stress at 3%/day capped at 12%', () => {
    const some = asForecast(
      forecastYield({ crop: 'maize', zone: 'rainforest', waterStressDays: 2 })
    );
    expect(some.midTHa).toBe(1.88); // 2.0 x 0.94
    const capped = asForecast(
      forecastYield({ crop: 'maize', zone: 'rainforest', waterStressDays: 10 })
    );
    expect(capped.midTHa).toBe(1.76); // 2.0 x 0.88
  });

  it('combines factors multiplicatively', () => {
    const r = asForecast(
      forecastYield({
        crop: 'maize',
        zone: 'sahel', // x0.7
        latePlantingDays: 10, // x0.85
        waterStressDays: 2 // x0.94
      })
    );
    expect(r.midTHa).toBe(1.12); // 2.0 x 0.7 x 0.85 x 0.94 = 1.1186
  });

  it('applies NDVI only when a live ratio is supplied, capped at ±10%', () => {
    const boosted = asForecast(
      forecastYield({ crop: 'maize', zone: 'rainforest', ndviRatio: 1.25 })
    );
    expect(boosted.midTHa).toBe(2.2); // 2.0 x 1.1 (capped)
    const weak = asForecast(
      forecastYield({ crop: 'maize', zone: 'rainforest', ndviRatio: 0.7 })
    );
    expect(weak.midTHa).toBe(1.8); // 2.0 x 0.9 (capped)
    const none = asForecast(forecastYield({ crop: 'maize', zone: 'rainforest' }));
    expect(none.factors.some((f) => f.factor === 'ndvi')).toBe(false);
  });

  it('treats negative late/stress inputs as on-time', () => {
    const r = asForecast(
      forecastYield({ crop: 'maize', zone: 'rainforest', latePlantingDays: -5, waterStressDays: -2 })
    );
    expect(r.midTHa).toBe(2.0);
  });

  it('surfaces the literature provenance', () => {
    const r = asForecast(forecastYield({ crop: 'maize', zone: 'rainforest' }));
    expect(r.provenance.basis).toBe('published_literature');
    expect(r.provenance.reviewStatus).toBe('pending_agronomist_review');
  });
});
