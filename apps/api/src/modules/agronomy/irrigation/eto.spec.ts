import { describe, expect, it } from 'vitest';
import {
  CROP_COEFFICIENTS,
  cropCoefficient,
  dailyEto,
  extraterrestrialRadiation,
  kcAtGrowthStage,
  mmToLitres,
  netIrrigationMm,
  windAt2m,
  type EtoInput
} from './eto.js';

const lagosJanuary: EtoInput = {
  latitudeDeg: 6.5244,
  julianDay: 15,
  elevationM: 40,
  tempMaxC: 33,
  tempMinC: 22,
  rhMeanPercent: 55,
  wind10mMs: 3.0,
  shortwaveMjM2Day: 20.0
};

describe('dailyEto (FAO-56 Penman-Monteith)', () => {
  it('matches the independently computed reference value', () => {
    // Reference computed from the same published FAO-56 equations
    // (eq. 6/7/8/13/21-24/37-40) during implementation review.
    expect(dailyEto(lagosJanuary)).toBeCloseTo(5.3422540291665115, 9);
  });

  it('yields plausible Nigerian-season values (2-8 mm/day)', () => {
    expect(dailyEto(lagosJanuary)).toBeGreaterThan(2);
    expect(dailyEto(lagosJanuary)).toBeLessThan(8);
    const july = dailyEto({
      ...lagosJanuary,
      julianDay: 200,
      tempMaxC: 30,
      tempMinC: 23,
      rhMeanPercent: 85,
      wind10mMs: 2.0,
      shortwaveMjM2Day: 15.0
    });
    expect(july).toBeGreaterThan(1);
    expect(july).toBeLessThan(8);
    // Hot dry windy harmattan evaporates more than cool humid rainy season.
    expect(dailyEto(lagosJanuary)).toBeGreaterThan(july);
  });

  it('rises with wind and radiation, falls with humidity', () => {
    const base = dailyEto(lagosJanuary);
    expect(dailyEto({ ...lagosJanuary, wind10mMs: 6 })).toBeGreaterThan(base);
    expect(dailyEto({ ...lagosJanuary, shortwaveMjM2Day: 26 })).toBeGreaterThan(base);
    expect(dailyEto({ ...lagosJanuary, rhMeanPercent: 95 })).toBeLessThan(base);
  });
});

describe('supporting equations', () => {
  it('wind profile converts 10 m to 2 m (FAO factor 0.748)', () => {
    expect(windAt2m(3)).toBeCloseTo(2.244, 3);
  });

  it('extraterrestrial radiation is positive and seasonal', () => {
    const jan = extraterrestrialRadiation(6.5244, 15);
    const jun = extraterrestrialRadiation(6.5244, 172);
    expect(jan).toBeGreaterThan(20);
    expect(jan).not.toBe(jun);
  });
});

describe('crop coefficients', () => {
  it('covers the Nigerian staples', () => {
    for (const crop of ['maize', 'cassava', 'cowpea', 'rice', 'sorghum', 'yam']) {
      expect(cropCoefficient(crop), crop).toBeDefined();
    }
    expect(CROP_COEFFICIENTS.length).toBeGreaterThanOrEqual(10);
  });

  it('walks the FAO stage curve ini → mid → end', () => {
    const maize = cropCoefficient('maize')!;
    expect(kcAtGrowthStage(maize, 0)).toBe(maize.kcIni);
    expect(kcAtGrowthStage(maize, 20 + 35 + 1)).toBeCloseTo(maize.kcMid, 5);
    expect(kcAtGrowthStage(maize, 20 + 35 + 40 + 30 + 10)).toBe(maize.kcEnd);
    // Development stage interpolates between ini and mid.
    const dev = kcAtGrowthStage(maize, 20 + 17);
    expect(dev).toBeGreaterThan(maize.kcIni);
    expect(dev).toBeLessThan(maize.kcMid);
  });
});

describe('water-balance helpers', () => {
  it('nets effective rainfall against crop demand', () => {
    expect(netIrrigationMm(6, 5)).toBeCloseTo(6 - 4, 6); // 0.8 effective factor
    expect(netIrrigationMm(3, 10)).toBe(0); // never negative
  });

  it('converts mm over hectares to litres (1 mm·ha = 10,000 L)', () => {
    expect(mmToLitres(5, 2)).toBe(100_000);
  });
});
