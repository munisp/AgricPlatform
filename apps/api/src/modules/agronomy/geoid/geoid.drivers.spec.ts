import { describe, expect, it } from 'vitest';
import { ProviderConfigError } from '../../integrations/drivers/http.js';
import {
  assertPolygonWkt,
  createGeoIdDriver,
  geojsonToWkt,
  normalizeWkt,
  StubGeoIdDriver
} from './geoid.drivers.js';

const WKT = 'POLYGON ((3.5 6.6, 3.52 6.6, 3.52 6.63, 3.5 6.63, 3.5 6.6))';

describe('StubGeoIdDriver', () => {
  it('derives a deterministic local identifier from the boundary', async () => {
    const driver = new StubGeoIdDriver();
    const a = await driver.register(WKT);
    const b = await driver.register('  polygon  ((3.5 6.6, 3.52 6.6, 3.52 6.63, 3.5 6.63, 3.5 6.6)) ');
    expect(a.geoid).toMatch(/^[0-9a-f]{64}$/); // sha-256 hex
    expect(a.geoid).toBe(b.geoid); // normalisation-stable
    expect(a.basis).toBe('stub');
    expect(a.source).toBe('local-deterministic');
  });

  it('rejects non-polygon boundaries', async () => {
    await expect(new StubGeoIdDriver().register('POINT (3.5 6.6)')).rejects.toThrow(/POLYGON/);
  });
});

describe('createGeoIdDriver', () => {
  it('defaults to stub', () => {
    expect(createGeoIdDriver({}).name).toBe('stub');
  });

  it('fails closed when agstack is selected without endpoint or token', () => {
    expect(() => createGeoIdDriver({ GEOID_DRIVER: 'agstack' })).toThrow(ProviderConfigError);
    expect(() =>
      createGeoIdDriver({ GEOID_DRIVER: 'agstack', GEOID_API_BASE_URL: 'https://x.example' })
    ).toThrow(ProviderConfigError);
  });

  it('builds the agstack driver when fully configured', () => {
    const d = createGeoIdDriver({
      GEOID_DRIVER: 'agstack',
      GEOID_API_BASE_URL: 'https://x.example',
      GEOID_ACCESS_TOKEN: 'token'
    });
    expect(d.name).toBe('agstack');
  });
});

describe('geojsonToWkt', () => {
  it('converts a Polygon', () => {
    expect(
      geojsonToWkt({
        type: 'Polygon',
        coordinates: [
          [
            [3.5, 6.6],
            [3.52, 6.6],
            [3.52, 6.63],
            [3.5, 6.6]
          ]
        ]
      })
    ).toBe('POLYGON ((3.5 6.6, 3.52 6.6, 3.52 6.63, 3.5 6.6))');
  });

  it('converts a MultiPolygon', () => {
    const wkt = geojsonToWkt({
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0]
          ]
        ]
      ]
    });
    expect(wkt.startsWith('MULTIPOLYGON')).toBe(true);
    expect(normalizeWkt(wkt)).toContain('0 0');
  });

  it('rejects non-polygon geometry', () => {
    expect(() => geojsonToWkt({ type: 'Point', coordinates: [3.5, 6.6] })).toThrow(/unsupported/);
    expect(() => assertPolygonWkt('LINESTRING (0 0, 1 1)')).toThrow(/POLYGON/);
  });
});
