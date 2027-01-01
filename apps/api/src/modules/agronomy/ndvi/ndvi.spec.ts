import { describe, expect, it } from 'vitest';
import { assessNdviSeries } from './ndvi.js';
import { createNdviDriver, StubNdviDriver } from './ndvi.drivers.js';
import { ProviderConfigError } from '../../integrations/drivers/http.js';

describe('assessNdviSeries', () => {
  it('rates a healthy rising canopy healthy', () => {
    const a = assessNdviSeries([
      { date: '2026-01-01', ndvi: 0.4 },
      { date: '2026-01-06', ndvi: 0.5 },
      { date: '2026-01-11', ndvi: 0.62 }
    ]);
    expect(a.status).toBe('healthy');
    expect(a.trend).toBeCloseTo(0.22, 2);
  });

  it('rates bare ground stress', () => {
    const a = assessNdviSeries([
      { date: '2026-01-01', ndvi: 0.18 },
      { date: '2026-01-06', ndvi: 0.15 }
    ]);
    expect(a.status).toBe('stress');
  });

  it('rates a sharp decline watch', () => {
    const a = assessNdviSeries([
      { date: '2026-01-01', ndvi: 0.6 },
      { date: '2026-01-06', ndvi: 0.5 },
      { date: '2026-01-11', ndvi: 0.42 }
    ]);
    expect(a.status).toBe('watch');
  });

  it('handles an empty series without fabricating a verdict', () => {
    expect(assessNdviSeries([]).status).toBe('watch');
  });
});

describe('StubNdviDriver', () => {
  it('is deterministic, 5-day cadence, honestly labelled', async () => {
    const driver = new StubNdviDriver();
    const a = await driver.series(6.52, 3.37, 60);
    const b = await driver.series(6.52, 3.37, 60);
    // fetchedAt is a wall-clock stamp — the determinism contract covers the
    // series data, not the clock (same 1ms-straddle doctrine as soil.spec).
    expect({ ...a, fetchedAt: '' }).toEqual({ ...b, fetchedAt: '' });
    expect(a.basis).toBe('stub');
    expect(a.source).toBe('simulated-fixture');
    expect(a.points.length).toBe(12);
    expect(a.points.every((p) => p.ndvi >= 0 && p.ndvi <= 1)).toBe(true);
  });
});

describe('createNdviDriver', () => {
  it('defaults to stub — no keyless live NDVI source exists', () => {
    expect(createNdviDriver({}).name).toBe('stub');
  });

  it('fails closed when live lacks credentials', () => {
    expect(() => createNdviDriver({ AGRONOMY_NDVI_DRIVER: 'live' })).toThrow(ProviderConfigError);
    expect(() =>
      createNdviDriver({ AGRONOMY_NDVI_DRIVER: 'live', AGRONOMY_NDVI_BASE_URL: 'https://x' })
    ).toThrow(ProviderConfigError);
  });

  it('builds the live driver with base URL + key', () => {
    const d = createNdviDriver({
      AGRONOMY_NDVI_DRIVER: 'live',
      AGRONOMY_NDVI_BASE_URL: 'https://ndvi.example',
      AGRONOMY_NDVI_API_KEY: 'k'
    });
    expect(d.name).toBe('live');
  });
});
