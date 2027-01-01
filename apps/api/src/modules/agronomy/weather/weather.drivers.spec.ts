import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderConfigError } from '../../integrations/drivers/http.js';
import {
  createWeatherDriver,
  OPENMETEO_DEFAULT_BASE_URL,
  OpenMeteoWeatherDriver,
  StubWeatherDriver
} from './weather.drivers.js';

describe('StubWeatherDriver', () => {
  const driver = new StubWeatherDriver();

  it('is deterministic per coordinate', async () => {
    // Freeze the clock: the fixture anchors its day/hour series at the
    // current UTC midnight, so two live-clock calls could straddle a
    // midnight boundary (same flake class as the AG5/AG11 fetchedAt
    // deflakes — the determinism contract covers the data, not the clock).
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-02T12:00:00.000Z'));
    try {
      const a = await driver.forecast(6.52, 3.37, 5);
      const b = await driver.forecast(6.52, 3.37, 5);
      expect(a.days).toEqual(b.days);
      expect(a.hours).toEqual(b.hours);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is honestly labelled as a simulated fixture', async () => {
    const fc = await driver.forecast(6.52, 3.37, 5);
    expect(fc.basis).toBe('stub');
    expect(fc.source).toBe('simulated-fixture');
    expect(fc.days).toHaveLength(5);
    expect(fc.hours).toHaveLength(120);
  });
});

describe('OpenMeteoWeatherDriver', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('normalises an Open-Meteo payload (live basis)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
          latitude: 6.52,
          longitude: 3.37,
          elevation: 41,
          timezone: 'Africa/Lagos',
          hourly: {
            time: ['2026-01-10T00:00'],
            temperature_2m: [27.5],
            relative_humidity_2m: [80],
            precipitation: [0],
            wind_speed_10m: [8.1],
            wind_gusts_10m: [12.4]
          },
          daily: {
            time: ['2026-01-10'],
            temperature_2m_max: [33.1],
            temperature_2m_min: [24.2],
            relative_humidity_2m_mean: [76],
            precipitation_sum: [0.4],
            wind_speed_10m_max: [14.3],
            wind_gusts_10m_max: [22.9],
            shortwave_radiation_sum: [19.8],
            et0_fao_evapotranspiration: [5.4]
          }
        })
      }))
    );
    const fc = await new OpenMeteoWeatherDriver(OPENMETEO_DEFAULT_BASE_URL).forecast(6.52, 3.37, 1);
    expect(fc.basis).toBe('live');
    expect(fc.source).toBe('open-meteo');
    expect(fc.elevationM).toBe(41);
    expect(fc.days[0]).toMatchObject({ tempMaxC: 33.1, shortwaveMjM2Day: 19.8 });
    // Wave AG3: the provider's FAO-56 ETo rides along (OpenAgri parity).
    expect(fc.days[0].etoMm).toBe(5.4);
    expect(fc.hours[0]).toMatchObject({ tempC: 27.5, gustKmh: 12.4 });
  });

  it('leaves etoMm undefined when the provider omits it (PM fallback)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
          latitude: 6.52,
          longitude: 3.37,
          elevation: 41,
          timezone: 'Africa/Lagos',
          hourly: { time: ['2026-01-10T00:00'], temperature_2m: [27.5] },
          daily: { time: ['2026-01-10'], temperature_2m_max: [33.1], temperature_2m_min: [24.2] }
        })
      }))
    );
    const fc = await new OpenMeteoWeatherDriver(OPENMETEO_DEFAULT_BASE_URL).forecast(6.52, 3.37, 1);
    expect(fc.days[0].etoMm).toBeUndefined();
  });

  it('does not retry 4xx contract violations', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 400,
      text: async () => 'bad request'
    }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      new OpenMeteoWeatherDriver(OPENMETEO_DEFAULT_BASE_URL).forecast(999, 3.37, 1)
    ).rejects.toThrow(/HTTP 400/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }, 20_000);

  it('retries 5xx then propagates — never substitutes the stub', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 503,
      text: async () => 'upstream down'
    }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      new OpenMeteoWeatherDriver(OPENMETEO_DEFAULT_BASE_URL).forecast(6.52, 3.37, 1)
    ).rejects.toThrow(/HTTP 503/);
    expect(fetchMock).toHaveBeenCalledTimes(3); // 1 + 2 retries
  }, 20_000);
});

describe('createWeatherDriver', () => {
  it('defaults to live open-meteo (wave AG2); stub is an explicit opt-in', () => {
    expect(createWeatherDriver({}).name).toBe('open-meteo');
    expect(createWeatherDriver({ AGRONOMY_WEATHER_DRIVER: 'stub' }).name).toBe('stub');
  });

  it('selects open-meteo with the default endpoint', () => {
    const d = createWeatherDriver({ AGRONOMY_WEATHER_DRIVER: 'open-meteo' });
    expect(d.name).toBe('open-meteo');
  });

  it('fails closed on an explicitly blank base URL', () => {
    expect(() =>
      createWeatherDriver({ AGRONOMY_WEATHER_DRIVER: 'open-meteo', AGRONOMY_OPENMETEO_BASE_URL: '  ' })
    ).toThrow(ProviderConfigError);
  });

  it('fails closed on an unknown driver flag', () => {
    expect(() => createWeatherDriver({ AGRONOMY_WEATHER_DRIVER: 'wat' })).toThrow(ProviderConfigError);
  });
});
