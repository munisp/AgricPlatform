import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderHttpError } from '../../integrations/drivers/http.js';
import { mapIntervals, SentinelHubNdviDriver } from './ndvi.sentinelhub.js';

function tokenResponse() {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ access_token: 'tok-1', expires_in: 3600 })
  };
}

function statsResponse() {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        data: [
          {
            interval: { from: '2026-12-01T00:00:00Z', to: '2026-12-06T00:00:00Z' },
            outputs: {
              ndvi: { bands: { B0: { stats: { mean: 0.612345678, sampleCount: 90, noDataCount: 10 } } } }
            }
          },
          {
            // Fully clouded interval — skipped.
            interval: { from: '2026-12-06T00:00:00Z', to: '2026-12-11T00:00:00Z' },
            outputs: {
              ndvi: { bands: { B0: { stats: { mean: 0, sampleCount: 100, noDataCount: 100 } } } }
            }
          },
          {
            interval: { from: '2026-12-11T00:00:00Z', to: '2026-12-16T00:00:00Z' },
            outputs: {
              ndvi: { bands: { B0: { stats: { mean: 0.587, sampleCount: 95, noDataCount: 5 } } } }
            }
          }
        ]
      })
  };
}

describe('SentinelHubNdviDriver', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gets a client-credentials token then maps Statistical API intervals', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(tokenResponse)
      .mockImplementationOnce(statsResponse);
    vi.stubGlobal('fetch', fetchMock);
    const result = await new SentinelHubNdviDriver('id', 'secret').series(9.05, 7.5, 30);

    expect(result.basis).toBe('live');
    expect(result.source).toBe('sentinel-hub');
    expect(result.points).toEqual([
      { date: '2026-12-01', ndvi: 0.612 },
      { date: '2026-12-11', ndvi: 0.587 }
    ]);

    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(tokenUrl).toContain('/auth/realms/main/protocol/openid-connect/token');
    expect(String(tokenInit.body)).toContain('grant_type=client_credentials');
    expect(String(tokenInit.body)).toContain('client_id=id');

    const [statsUrl, statsInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(statsUrl).toContain('/api/v1/statistics');
    expect((statsInit.headers as Record<string, string>).authorization).toBe('Bearer tok-1');
    const payload = JSON.parse(String(statsInit.body));
    expect(payload.input.data[0].type).toBe('sentinel-2-l2a');
    expect(payload.aggregation.aggregationInterval.of).toBe('P5D');
    expect(payload.aggregation.evalscript).toContain('B08 - sample.B04');
  });

  it('caches the token across series calls', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(tokenResponse)
      .mockImplementation(statsResponse);
    vi.stubGlobal('fetch', fetchMock);
    const driver = new SentinelHubNdviDriver('id', 'secret');
    await driver.series(9.05, 7.5, 30);
    await driver.series(9.05, 7.5, 30);
    const tokenCalls = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('openid-connect')
    );
    expect(tokenCalls).toHaveLength(1);
  });

  it('throws (fails closed) when every interval is cloud/no-data — never fabricates', async () => {
    const cloudy = {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          data: [
            {
              interval: { from: '2026-12-01T00:00:00Z', to: '2026-12-06T00:00:00Z' },
              outputs: {
                ndvi: { bands: { B0: { stats: { mean: 0, sampleCount: 50, noDataCount: 50 } } } }
              }
            }
          ]
        })
    };
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(tokenResponse)
      .mockImplementation(async () => cloudy);
    vi.stubGlobal('fetch', fetchMock);
    await expect(new SentinelHubNdviDriver('id', 'secret').series(9.05, 7.5, 30)).rejects.toThrow(
      ProviderHttpError
    );
  });

  it('does not retry a 4xx provider answer', async () => {
    const bad = {
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: 'bad request' })
    };
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(tokenResponse)
      .mockImplementation(async () => bad);
    vi.stubGlobal('fetch', fetchMock);
    await expect(new SentinelHubNdviDriver('id', 'secret').series(9.05, 7.5, 30)).rejects.toThrow(
      ProviderHttpError
    );
    const statsCalls = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/api/v1/statistics')
    );
    expect(statsCalls).toHaveLength(1);
  });
});

describe('mapIntervals', () => {
  it('drops entries without interval, stats or a finite mean', () => {
    expect(
      mapIntervals({
        data: [
          {},
          { interval: { from: '2026-12-01T00:00:00Z' } },
          {
            interval: { from: '2026-12-06T00:00:00Z' },
            outputs: { ndvi: { bands: { B0: { stats: { mean: Number.NaN, sampleCount: 5 } } } } }
          }
        ]
      })
    ).toEqual([]);
  });
});
