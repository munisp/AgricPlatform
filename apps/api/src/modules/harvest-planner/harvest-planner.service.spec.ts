import { describe, expect, it } from 'vitest';
import type { WeatherDriver, WeatherForecast } from '../agronomy/weather/weather.drivers.js';
import { HarvestPlannerService } from './harvest-planner.service.js';

/**
 * Wave AG6 innovation I5 — harvest window planner: FAO-56 windows work
 * without any weather feed; forecast suggestions are fail-closed on stub.
 */

const NOW = new Date('2027-06-15T12:00:00.000Z');
const ZARIA = { latitude: 11.08, longitude: 7.72 };

function forecast(basis: 'live' | 'stub', rainMm: number[] = []): WeatherForecast {
  return {
    latitude: ZARIA.latitude,
    longitude: ZARIA.longitude,
    elevationM: 640,
    timezone: 'Africa/Lagos',
    hours: [],
    days: rainMm.map((mm, index) => ({
      date: new Date(NOW.getTime() + index * 86_400_000).toISOString().slice(0, 10),
      tempMaxC: 32,
      tempMinC: 21,
      rhMeanPercent: 60,
      precipitationMm: mm,
      windMaxKmh: 10,
      gustMaxKmh: 20,
      shortwaveMjM2Day: 20
    })),
    basis,
    source: basis === 'live' ? 'test-live' : 'test-stub',
    fetchedAt: NOW.toISOString()
  } as WeatherForecast;
}

function driver(basis: 'live' | 'stub', rainMm: number[] = []): WeatherDriver {
  return {
    name: basis === 'live' ? 'open-meteo' : 'stub',
    forecast: async () => forecast(basis, rainMm),
    status: async () => ({ configured: basis === 'live', healthy: basis === 'live', detail: '' })
  };
}

describe('HarvestPlannerService (wave AG6 I5)', () => {
  it('maize planted 120 days ago is inside the harvest window (ready)', async () => {
    const service = new HarvestPlannerService(driver('stub'));
    const plantedAt = new Date(NOW.getTime() - 120 * 86_400_000).toISOString().slice(0, 10);
    const result = await service.assess({ crop: 'maize', plantedAt, ...ZARIA }, NOW);
    expect(result.available).toBe(true);
    expect(result.readiness).toBe('ready');
    expect(result.window.earliest <= '2027-06-15').toBe(true);
    expect(result.window.latest >= '2027-06-15').toBe(true);
  });

  it('maize planted 30 days ago is still growing, window ahead', async () => {
    const service = new HarvestPlannerService(driver('stub'));
    const plantedAt = new Date(NOW.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
    const result = await service.assess({ crop: 'maize', plantedAt, ...ZARIA }, NOW);
    expect(result.readiness).toBe('growing');
    expect(result.daysToWindowStart).toBeGreaterThan(0);
  });

  it('fail-closed on stub weather: window served, suggestions absent with honest note', async () => {
    const service = new HarvestPlannerService(driver('stub', [0, 0, 0]));
    const plantedAt = new Date(NOW.getTime() - 110 * 86_400_000).toISOString().slice(0, 10);
    const result = await service.assess({ crop: 'maize', plantedAt, ...ZARIA }, NOW);
    expect(result.available).toBe(true);
    expect(result.suggestedHarvestDays).toBeNull();
    expect(result.forecastNote).toBe('forecast_unavailable_window_is_literature_based');
    expect(result.provenance).toContain('literature');
  });

  it('live weather: suggests only low-rain days (max 3)', async () => {
    const service = new HarvestPlannerService(driver('live', [0, 12, 2, 20, 0, 8, 1]));
    const plantedAt = new Date(NOW.getTime() - 110 * 86_400_000).toISOString().slice(0, 10);
    const result = await service.assess({ crop: 'maize', plantedAt, ...ZARIA }, NOW);
    expect(result.suggestedHarvestDays).toEqual([
      '2027-06-15', // rain 0
      '2027-06-17', // rain 2
      '2027-06-19' // rain 0
    ]);
  });

  it('live weather with rain all week: honest no-good-days note', async () => {
    const service = new HarvestPlannerService(driver('live', [9, 12, 15, 20, 11, 8, 30]));
    const plantedAt = new Date(NOW.getTime() - 110 * 86_400_000).toISOString().slice(0, 10);
    const result = await service.assess({ crop: 'maize', plantedAt, ...ZARIA }, NOW);
    expect(result.suggestedHarvestDays).toEqual([]);
    expect(result.forecastNote).toBe('rain_expected_all_week_consider_drying_cover');
  });

  it('a planting long past its window is flagged overdue_risk', async () => {
    const service = new HarvestPlannerService(driver('stub'));
    const plantedAt = new Date(NOW.getTime() - 300 * 86_400_000).toISOString().slice(0, 10);
    const result = await service.assess({ crop: 'maize', plantedAt, ...ZARIA }, NOW);
    expect(result.readiness).toBe('overdue_risk');
  });

  it('northern short-season adjustment: same crop matures earlier in the sahel', async () => {
    const service = new HarvestPlannerService(driver('stub'));
    const plantedAt = '2027-03-01';
    const sahel = await service.assess(
      { crop: 'maize', plantedAt, latitude: 13.0, longitude: 8.0 },
      NOW
    );
    const south = await service.assess(
      { crop: 'maize', plantedAt, latitude: 7.0, longitude: 8.0 },
      NOW
    );
    expect(sahel.window.earliest < south.window.earliest).toBe(true);
  });

  it('rejects unsupported crops and bad dates', async () => {
    const service = new HarvestPlannerService(driver('stub'));
    await expect(
      service.assess({ crop: 'cocoa', plantedAt: '2027-03-01', ...ZARIA }, NOW)
    ).rejects.toThrow(/unsupported crop/);
    await expect(
      service.assess({ crop: 'maize', plantedAt: 'not-a-date', ...ZARIA }, NOW)
    ).rejects.toThrow(/plantedAt/);
  });
});
