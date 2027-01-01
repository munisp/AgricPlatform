import { describe, expect, it } from 'vitest';
import { runWaterBalance, type WaterBalanceSchedule } from './water-balance.js';

function days(startDate: string, etoMm: number, rainMm: number, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(`${startDate}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), etoMm, rainMm };
  });
}

function asSchedule(r: WaterBalanceSchedule | { error: string }): WaterBalanceSchedule {
  if ('error' in r) throw new Error('unexpected unknown_crop');
  return r;
}

describe('runWaterBalance', () => {
  it('fails closed for an unknown crop', () => {
    const r = runWaterBalance({
      crop: 'quinoa',
      zone: 'rainforest',
      daysSincePlanting: 10,
      days: days('2027-04-01', 5, 0, 7)
    });
    expect('error' in r && r.error).toBe('unknown_crop');
  });

  it('finds the stress-crossing day on a dry horizon (assumed loam)', () => {
    // Maize mid-stage (kc 1.2), ETo 5 mm/day, no rain: ETc 6 mm/day.
    // Assumed loam TAW 90 mm, RAW 45 mm -> stress from day 8 (48 mm).
    const r = asSchedule(
      runWaterBalance({
        crop: 'maize',
        zone: 'rainforest',
        daysSincePlanting: 60,
        days: days('2027-05-01', 5, 0, 10)
      })
    );
    expect(r.texture).toBe('loam');
    expect(r.textureBasis).toBe('assumed_default_texture');
    expect(r.initialDepletionBasis).toBe('assumed_full_profile');
    expect(r.tawMm).toBe(90);
    expect(r.rawMm).toBe(45);
    expect(r.advisory.irrigate).toBe(true);
    expect(r.advisory.irrigateByDate).toBe('2027-05-08');
    expect(r.advisory.recommendedNetMm).toBe(48);
    expect(r.advisory.recommendedLitresPerHectare).toBe(480_000);
    expect(r.stressDays).toBe(3);
    expect(r.days[7].stress).toBe(true);
    expect(r.days[6].stress).toBe(false);
  });

  it('stays stress-free when rain covers ETc', () => {
    const r = asSchedule(
      runWaterBalance({
        crop: 'maize',
        zone: 'rainforest',
        daysSincePlanting: 60,
        days: days('2027-05-01', 5, 10, 7) // 8 mm effective >= 6 mm ETc
      })
    );
    expect(r.advisory.irrigate).toBe(false);
    expect(r.stressDays).toBe(0);
    expect(r.days.every((d) => d.depletionMm === 0)).toBe(true);
  });

  it('uses the measured texture when the soil driver provides one', () => {
    const r = asSchedule(
      runWaterBalance({
        crop: 'maize',
        zone: 'rainforest',
        texture: 'sand', // TAW 36 mm, RAW 18 mm
        daysSincePlanting: 60,
        days: days('2027-05-01', 5, 0, 7)
      })
    );
    expect(r.textureBasis).toBe('measured');
    expect(r.tawMm).toBe(36);
    expect(r.rawMm).toBe(18);
    // Stress from day 4 (24 mm > 18 mm RAW).
    expect(r.advisory.irrigateByDate).toBe('2027-05-04');
  });

  it('honours a reported depletion reading', () => {
    const r = asSchedule(
      runWaterBalance({
        crop: 'maize',
        zone: 'rainforest',
        initialDepletionMm: 40,
        daysSincePlanting: 60,
        days: days('2027-05-01', 5, 0, 7)
      })
    );
    expect(r.initialDepletionBasis).toBe('reported');
    expect(r.initialDepletionMm).toBe(40);
    // Day 1: 40 + 6 = 46 > 45 RAW -> immediate stress.
    expect(r.advisory.irrigateByDate).toBe('2027-05-01');
    expect(r.advisory.recommendedNetMm).toBe(46);
  });

  it('clamps depletion at TAW on a long dry horizon', () => {
    const r = asSchedule(
      runWaterBalance({
        crop: 'maize',
        zone: 'rainforest',
        daysSincePlanting: 60,
        days: days('2027-05-01', 5, 0, 20)
      })
    );
    expect(Math.max(...r.days.map((d) => d.depletionMm))).toBe(90);
  });

  it('shortens cereal stages in the far north (sahel adjustment)', () => {
    const sahel = asSchedule(
      runWaterBalance({
        crop: 'maize',
        zone: 'sahel',
        daysSincePlanting: 19,
        days: days('2027-06-20', 5, 0, 3)
      })
    );
    const south = asSchedule(
      runWaterBalance({
        crop: 'maize',
        zone: 'rainforest',
        daysSincePlanting: 19,
        days: days('2027-06-20', 5, 0, 3)
      })
    );
    // Day 19 is still initial stage in the south (kc 0.3) but already
    // development stage in the sahel (kc > 0.3).
    expect(sahel.days[0].kc).toBeGreaterThan(south.days[0].kc);
  });

  it('surfaces the Kc provenance record', () => {
    const r = asSchedule(
      runWaterBalance({
        crop: 'maize',
        zone: 'rainforest',
        daysSincePlanting: 60,
        days: days('2027-05-01', 5, 0, 7)
      })
    );
    expect(r.provenance.reviewStatus).toBe('pending_agronomist_review');
  });
});
