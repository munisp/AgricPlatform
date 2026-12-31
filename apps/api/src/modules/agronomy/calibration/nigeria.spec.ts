import { describe, expect, it } from 'vitest';
import {
  computeZonedPlantingWindow,
  NIGERIAN_PEST_EXTENSIONS,
  stageDaysForZone,
  zonedCropRule,
  zoneReport
} from './nigeria.js';
import { seasonWindowsFor, zoneForLatitude, ZONE_INFO } from './zones.js';
import { statusForBasis, NIGERIA_PACK_VERSION } from './provenance.js';
import { CROP_RULES, findCropRule } from '../../advisory/planting-window.js';
import { CROP_COEFFICIENTS } from '../irrigation/eto.js';
import { agronomyMessage, resolveAgronomyLocale } from '../i18n.js';

describe('agro-ecological zones', () => {
  it('classifies Nigerian latitudes into the six zones', () => {
    expect(zoneForLatitude(13.0)).toBe('sahel'); // Sokoto
    expect(zoneForLatitude(12.0)).toBe('sahel');
    expect(zoneForLatitude(11.0)).toBe('sudan'); // Kano
    expect(zoneForLatitude(9.8)).toBe('northern_guinea'); // Zaria
    expect(zoneForLatitude(8.5)).toBe('southern_guinea'); // Makurdi
    expect(zoneForLatitude(6.5)).toBe('derived_savanna'); // Enugu
    expect(zoneForLatitude(5.0)).toBe('rainforest'); // Benin City
  });

  it('has season windows for every zone; only the south is bimodal', () => {
    for (const zone of Object.keys(ZONE_INFO) as (keyof typeof ZONE_INFO)[]) {
      const w = seasonWindowsFor(zone);
      expect(w.wetStartMonth).toBeGreaterThanOrEqual(1);
      expect(w.wetEndMonth).toBeLessThanOrEqual(12);
      if (zone === 'derived_savanna' || zone === 'rainforest') {
        expect(w.monoModal).toBe(false);
        expect(w.secondWetStartMonth).toBeDefined();
      } else {
        expect(w.monoModal).toBe(true);
      }
    }
  });

  it('zone report carries provenance, never field-calibrated', () => {
    const report = zoneReport(11.0);
    expect(report.calibration.status).toBe('literature_informed');
    expect(report.calibration.packVersion).toBe(NIGERIA_PACK_VERSION);
    expect(report.calibration.provenance.reviewStatus).toBe('pending_agronomist_review');
  });
});

describe('Nigerian parameter pack', () => {
  it('extends the pest catalogue with West African priority pests', () => {
    const ids = NIGERIAN_PEST_EXTENSIONS.map((p) => p.id);
    expect(ids).toContain('maruca-pod-borer');
    expect(ids).toContain('cassava-mealybug');
    expect(ids).toContain('larger-grain-borer');
    for (const pest of NIGERIAN_PEST_EXTENSIONS) {
      expect(pest.baseTempC).toBeGreaterThan(0);
      expect(pest.stages.length).toBeGreaterThan(0);
      expect(pest.crops.length).toBeGreaterThan(0);
    }
  });

  it('shortens cereal stage lengths only in the far north', () => {
    const maize = CROP_COEFFICIENTS.find((c) => c.crop === 'maize')!;
    const sahel = stageDaysForZone('maize', 'sahel', maize.stageDays);
    expect(sahel[2]).toBeLessThan(maize.stageDays[2]);
    const south = stageDaysForZone('maize', 'rainforest', maize.stageDays);
    expect(south).toEqual([...maize.stageDays]);
    const cassavaNorth = stageDaysForZone('cassava', 'sahel', [20, 40, 90, 60]);
    expect(cassavaNorth).toEqual([20, 40, 90, 60]); // non-cereal untouched
  });

  it('narrows crop seasons to the mono-modal north window', () => {
    const maize = findCropRule('maize')!;
    const sahel = zonedCropRule(maize, 'sahel')!;
    expect(sahel.seasonStartMonth).toBe(6); // max(v1 Mar, sahel onset Jun)
    expect(sahel.seasonEndMonth).toBe(7); // min(v1 Jul, sahel end Sep)
    const south = zonedCropRule(maize, 'rainforest')!;
    expect(south.seasonStartMonth).toBe(maize.seasonStartMonth); // unchanged
  });

  it('fails closed when a crop has no season in the zone', () => {
    // Yam v1 season is Feb–Apr; the Sahel wet window (Jun–Sep) does not overlap.
    const yam = findCropRule('yam')!;
    expect(zonedCropRule(yam, 'sahel')).toBeUndefined();
  });

  it('computes a zoned planting window with the pack version stamp', () => {
    const daily = [
      { date: '2026-06-01', precipitationMm: 2 },
      { date: '2026-06-02', precipitationMm: 8 },
      { date: '2026-06-03', precipitationMm: 12 }
    ];
    const res = computeZonedPlantingWindow({
      crop: 'maize',
      zone: 'sudan',
      daily,
      referenceDate: '2026-05-30'
    });
    expect(res.kind).toBe('window');
    if (res.kind === 'window') {
      expect(res.onsetDate).toBe('2026-06-01');
      expect(res.ruleVersion).toBe(NIGERIA_PACK_VERSION);
    }
  });

  it('advises waiting when the zoned season excludes the onset', () => {
    const daily = [
      { date: '2026-04-01', precipitationMm: 10 },
      { date: '2026-04-02', precipitationMm: 8 },
      { date: '2026-04-03', precipitationMm: 7 }
    ];
    const res = computeZonedPlantingWindow({
      crop: 'maize',
      zone: 'sahel', // season narrowed to Jun–Jul; April onset is out of season
      daily,
      referenceDate: '2026-03-30'
    });
    expect(res.kind).toBe('wait');
    if (res.kind === 'wait') expect(res.reason).toBe('outside_season');
  });

  it('every v1 crop rule still resolves', () => {
    for (const rule of CROP_RULES) {
      expect(findCropRule(rule.crop)).toBeDefined();
    }
  });
});

describe('provenance ladder', () => {
  it('maps basis to response status strictly', () => {
    expect(statusForBasis('fao56_default')).toBe('uncalibrated_defaults');
    expect(statusForBasis('published_literature')).toBe('literature_informed');
    expect(statusForBasis('nigerian_field_data')).toBe('field_calibrated');
  });
});

describe('agronomy message catalogs', () => {
  it('resolves supported locales and falls back to en', () => {
    expect(resolveAgronomyLocale('pcm')).toBe('pcm');
    expect(resolveAgronomyLocale('HA')).toBe('ha');
    expect(resolveAgronomyLocale('fr')).toBe('en');
    expect(resolveAgronomyLocale(undefined)).toBe('en');
  });

  it('serves every severity message in all five locales', () => {
    for (const locale of ['en', 'ha', 'yo', 'ig', 'pcm'] as const) {
      for (const sev of ['none', 'minor', 'moderate', 'severe', 'critical'] as const) {
        const msg = agronomyMessage(locale, `thi.${sev}`);
        expect(msg.length).toBeGreaterThan(0);
      }
      expect(agronomyMessage(locale, 'pest.high').length).toBeGreaterThan(0);
      expect(agronomyMessage(locale, 'spray.good').length).toBeGreaterThan(0);
      expect(agronomyMessage(locale, 'uav.no-fly').length).toBeGreaterThan(0);
    }
  });

  it('interpolates variables and keeps pidgin distinct from english', () => {
    const en = agronomyMessage('en', 'irrigation.needed', { litres: 12000 });
    const pcm = agronomyMessage('pcm', 'irrigation.needed', { litres: 12000 });
    expect(en).toContain('12000');
    expect(pcm).toContain('12000');
    expect(pcm).not.toBe(en);
  });
});
