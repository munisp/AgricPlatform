import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderConfigError } from '../../integrations/drivers/http.js';
import { createNdviDriver, LiveNdviDriver, StubNdviDriver } from './ndvi.drivers.js';

describe('StubNdviDriver', () => {
  it('returns a deterministic, clearly-labelled simulated series', async () => {
    const first = await new StubNdviDriver().series(9.05, 7.5, 30);
    const second = await new StubNdviDriver().series(9.05, 7.5, 30);
    expect(first.basis).toBe('stub');
    expect(first.source).toBe('simulated-fixture');
    expect(first.points.map((p) => p.ndvi)).toEqual(second.points.map((p) => p.ndvi));
    expect(first.points.length).toBeGreaterThanOrEqual(2);
    for (const point of first.points) {
      expect(point.ndvi).toBeGreaterThan(0);
      expect(point.ndvi).toBeLessThanOrEqual(1);
    }
  });
});

describe('LiveNdviDriver', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fetches the series and drops malformed points', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          points: [
            { date: '2026-12-01', ndvi: 0.61 },
            { date: '2026-12-06' },
            { date: '2026-12-11', ndvi: 0.58 }
          ]
        })
    }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await new LiveNdviDriver('https://ndvi.example', 'k').series(9.05, 7.5, 30);
    expect(result.basis).toBe('live');
    expect(result.points).toEqual([
      { date: '2026-12-01', ndvi: 0.61 },
      { date: '2026-12-11', ndvi: 0.58 }
    ]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('https://ndvi.example/ndvi/series');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer k');
  });
});

describe('createNdviDriver', () => {
  it('defaults to stub — no keyless live NDVI source exists', () => {
    expect(createNdviDriver({}).name).toBe('stub');
  });

  it('fails closed when live lacks credentials', () => {
    expect(() => createNdviDriver({ AGRONOMY_NDVI_DRIVER: 'live' })).toThrow(ProviderConfigError);
  });

  it('fails closed when sentinel-hub lacks OAuth credentials', () => {
    expect(() => createNdviDriver({ AGRONOMY_NDVI_DRIVER: 'sentinel-hub' })).toThrow(
      ProviderConfigError
    );
  });

  it('builds the sentinel-hub driver with credentials', () => {
    const driver = createNdviDriver({
      AGRONOMY_NDVI_DRIVER: 'sentinel-hub',
      SENTINEL_HUB_CLIENT_ID: 'id',
      SENTINEL_HUB_CLIENT_SECRET: 'secret'
    });
    expect(driver.name).toBe('live');
  });

  it('rejects an unknown driver flag', () => {
    expect(() => createNdviDriver({ AGRONOMY_NDVI_DRIVER: 'bogus' })).toThrow(ProviderConfigError);
  });
});
