import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderConfigError } from '../../integrations/drivers/http.js';
import {
  createSeasonalDriver,
  OpenMeteoSeasonalDriver,
  SEASONAL_DEFAULT_BASE_URL,
  StubSeasonalDriver
} from './seasonal.drivers.js';

describe('StubSeasonalDriver', () => {
  it('is deterministic, capped at 6 months and honestly labelled', async () => {
    const driver = new StubSeasonalDriver();
    const a = await driver.outlook(6.52, 3.37, 9);
    const b = await driver.outlook(6.52, 3.37, 9);
    // fetchedAt is a wall-clock stamp — the determinism contract covers the
    // outlook data, not the read time (a 1ms straddle used to flake CI).
    expect({ ...a, fetchedAt: '' }).toEqual({ ...b, fetchedAt: '' });
    expect(a.months).toHaveLength(6);
    expect(a.basis).toBe('stub');
    expect(a.skill).toBe('low');
  });
});

describe('OpenMeteoSeasonalDriver', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('normalises a seasonal payload with the low-skill label', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            monthly: {
              time: ['2026-01-01', '2026-02-01', '2026-03-01'],
              temperature_2m_mean: [27.1, 27.8, 28.3],
              precipitation_sum: [12.4, 45.6, 110.2]
            }
          })
      }))
    );
    const outlook = await new OpenMeteoSeasonalDriver(SEASONAL_DEFAULT_BASE_URL).outlook(6.52, 3.37, 6);
    expect(outlook.basis).toBe('live');
    expect(outlook.skill).toBe('low');
    expect(outlook.months).toEqual([
      { month: '2026-01', tempMeanC: 27.1, precipitationMm: 12.4 },
      { month: '2026-02', tempMeanC: 27.8, precipitationMm: 45.6 },
      { month: '2026-03', tempMeanC: 28.3, precipitationMm: 110.2 }
    ]);
  });

  it('fails on a payload without a monthly series', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, text: async () => '{}' }))
    );
    await expect(
      new OpenMeteoSeasonalDriver(SEASONAL_DEFAULT_BASE_URL).outlook(6.52, 3.37)
    ).rejects.toThrow(/monthly/);
  });
});

describe('createSeasonalDriver', () => {
  it('defaults to live open-meteo-seasonal; stub is an explicit opt-in', () => {
    expect(createSeasonalDriver({}).name).toBe('open-meteo-seasonal');
    expect(createSeasonalDriver({ AGRONOMY_SEASONAL_DRIVER: 'stub' }).name).toBe('stub');
  });

  it('fails closed on an explicitly blank base URL or unknown flag', () => {
    expect(() =>
      createSeasonalDriver({
        AGRONOMY_SEASONAL_DRIVER: 'open-meteo-seasonal',
        AGRONOMY_SEASONAL_BASE_URL: ' '
      })
    ).toThrow(ProviderConfigError);
    expect(() => createSeasonalDriver({ AGRONOMY_SEASONAL_DRIVER: 'wat' })).toThrow(
      ProviderConfigError
    );
  });
});
