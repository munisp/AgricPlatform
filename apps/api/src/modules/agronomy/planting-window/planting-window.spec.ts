import { describe, expect, it } from 'vitest';
import type { DailyRainPoint } from '../../advisory/planting-window.js';
import { assessPlantingWindow, CLOSING_SOON_DAYS } from './planting-window.js';

function rain(startDate: string, mm: number[]): DailyRainPoint[] {
  return mm.map((precipitationMm, i) => {
    const d = new Date(`${startDate}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), precipitationMm };
  });
}

const DRY_WEEK = rain('2027-03-10', [0, 0, 0, 0, 0, 0, 0]);
// Onset on day 3: 8+8+8 = 24 mm over 2027-03-12..14 (>= maize's 20 mm).
const ONSET_WEEK = rain('2027-03-10', [0, 0, 8, 8, 8, 2, 0]);

describe('assessPlantingWindow', () => {
  it('fails closed for an unknown crop', () => {
    const advice = assessPlantingWindow({
      crop: 'quinoa',
      zone: 'rainforest',
      daily: DRY_WEEK,
      referenceDate: '2027-03-10',
      forecastBasis: 'live'
    });
    expect(advice.status).toBe('unavailable');
    expect(advice.reason).toBe('unknown_crop');
    expect(advice.onset.detected).toBe(false);
  });

  it('fails closed when the crop has no viable season in the zone', () => {
    // Yam's season (Feb-Apr) does not intersect the sahel rains (Jun-Sep).
    const advice = assessPlantingWindow({
      crop: 'yam',
      zone: 'sahel',
      daily: DRY_WEEK,
      referenceDate: '2027-06-10',
      forecastBasis: 'live'
    });
    expect(advice.status).toBe('unavailable');
    expect(advice.reason).toBe('no_viable_season_in_zone');
  });

  it('reports upcoming before the season opens', () => {
    const advice = assessPlantingWindow({
      crop: 'maize',
      zone: 'rainforest', // main season Mar 1 - Jul 31
      daily: rain('2027-02-10', [0, 0, 0]),
      referenceDate: '2027-02-10',
      forecastBasis: 'live'
    });
    expect(advice.status).toBe('upcoming');
    expect(advice.daysUntilOpen).toBe(19);
    expect(advice.season?.startDate).toBe('2027-03-01');
    expect(advice.season?.endDate).toBe('2027-07-31');
  });

  it('reports open with a detected onset and recommended window', () => {
    const advice = assessPlantingWindow({
      crop: 'maize',
      zone: 'rainforest',
      daily: ONSET_WEEK,
      referenceDate: '2027-03-10',
      forecastBasis: 'live'
    });
    expect(advice.status).toBe('open');
    expect(advice.onset.detected).toBe(true);
    expect(advice.onset.date).toBe('2027-03-12');
    expect(advice.onset.threeDayRainMm).toBe(24);
    expect(advice.onset.windowStart).toBe('2027-03-12');
    expect(advice.onset.windowEnd).toBe('2027-03-26'); // onset + 14 windowDays
    expect(advice.onset.daysUntilOnset).toBe(2);
    expect(advice.onset.confidence).toBe('medium');
  });

  it('flags the window as closing in the last days of the season', () => {
    const advice = assessPlantingWindow({
      crop: 'maize',
      zone: 'rainforest',
      daily: rain('2027-07-25', [0, 0, 0]),
      referenceDate: '2027-07-25',
      forecastBasis: 'live'
    });
    expect(advice.status).toBe('closing');
    expect(advice.daysRemaining).toBe(6);
    expect(advice.daysRemaining).toBeLessThanOrEqual(CLOSING_SOON_DAYS);
    expect(advice.notes.some((n) => n.includes('late planting'))).toBe(true);
  });

  it('reports closed with the next season start once all seasons pass', () => {
    const advice = assessPlantingWindow({
      crop: 'maize',
      zone: 'rainforest', // main ends Jul 31, second ends Nov 30
      daily: rain('2027-12-05', [0, 0, 0]),
      referenceDate: '2027-12-05',
      forecastBasis: 'live'
    });
    expect(advice.status).toBe('closed');
    expect(advice.season?.label).toBe('main');
    expect(advice.season?.startDate).toBe('2028-03-01');
    expect(advice.nextSeasonStartDate).toBe('2028-03-01');
  });

  it('recognises the bimodal second season and labels the caveat', () => {
    const advice = assessPlantingWindow({
      crop: 'maize',
      zone: 'derived_savanna', // main Mar-Jul, second Sep-Nov
      daily: rain('2027-09-20', [0, 0, 0]),
      referenceDate: '2027-09-20',
      forecastBasis: 'live'
    });
    expect(advice.status).toBe('open');
    expect(advice.season?.label).toBe('second');
    expect(advice.notes.some((n) => n.includes('second season'))).toBe(true);
  });

  it('labels onset as unverified on the stub forecast', () => {
    const advice = assessPlantingWindow({
      crop: 'maize',
      zone: 'rainforest',
      daily: DRY_WEEK,
      referenceDate: '2027-03-10',
      forecastBasis: 'stub'
    });
    expect(advice.onset.detected).toBe(false);
    expect(advice.notes.some((n) => n.includes('UNVERIFIED'))).toBe(true);
  });

  it('asks the farmer to re-check when live rain has not established', () => {
    const advice = assessPlantingWindow({
      crop: 'maize',
      zone: 'rainforest',
      daily: DRY_WEEK,
      referenceDate: '2027-03-10',
      forecastBasis: 'live'
    });
    expect(advice.onset.detected).toBe(false);
    expect(advice.notes.some((n) => n.includes('re-check'))).toBe(true);
  });

  it('always serves the zone calendar and provenance', () => {
    const advice = assessPlantingWindow({
      crop: 'maize',
      zone: 'sudan',
      daily: DRY_WEEK,
      referenceDate: '2027-03-10',
      forecastBasis: 'live'
    });
    expect(advice.zoneCalendar.monoModal).toBe(true);
    expect(advice.provenance.calendar.reviewStatus).toBe('pending_agronomist_review');
    expect(advice.provenance.onset.basis).toBe('published_literature');
  });
});
