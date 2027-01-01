import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderConfigError } from '../../integrations/drivers/http.js';
import { availableWaterCapacityMmPerM, rootZoneWaterMm, textureClass } from './soil.js';
import { createSoilDriver, SOILGRIDS_DEFAULT_BASE_URL, SoilGridsDriver, StubSoilDriver } from './soil.drivers.js';

describe('textureClass', () => {
  it('reads the simplified USDA triangle', () => {
    expect(textureClass(10, 85, 5)).toBe('sand');
    expect(textureClass(15, 75, 10)).toBe('loamy_sand');
    expect(textureClass(15, 55, 30)).toBe('sandy_loam');
    expect(textureClass(20, 40, 40)).toBe('loam');
    expect(textureClass(15, 20, 65)).toBe('silt_loam');
    expect(textureClass(35, 30, 35)).toBe('clay_loam');
    expect(textureClass(50, 25, 25)).toBe('clay');
  });

  it('returns unknown on implausible composition', () => {
    expect(textureClass(-1, 50, 50)).toBe('unknown');
    expect(textureClass(10, 10, 10)).toBe('unknown');
  });
});

describe('availableWaterCapacityMmPerM', () => {
  it('orders sand below silt loam', () => {
    expect(availableWaterCapacityMmPerM('sand')).toBeLessThan(
      availableWaterCapacityMmPerM('silt_loam')
    );
  });

  it('computes root-zone water from depth', () => {
    expect(rootZoneWaterMm('loam', 1)).toBe(150);
    expect(rootZoneWaterMm('loam', 0.6)).toBe(90);
  });
});

describe('StubSoilDriver', () => {
  it('is deterministic per coordinate and honestly labelled', async () => {
    const driver = new StubSoilDriver();
    const a = await driver.profile(6.52, 3.37);
    const b = await driver.profile(6.52, 3.37);
    // fetchedAt is a wall-clock stamp — the determinism contract covers the
    // profile data, not the read time (a 1ms straddle used to flake CI).
    expect({ ...a, fetchedAt: '' }).toEqual({ ...b, fetchedAt: '' });
    expect(a.basis).toBe('stub');
    expect(a.source).toBe('simulated-fixture');
    expect(a.clayPct + a.sandPct + a.siltPct).toBeCloseTo(100, 0);
    expect(a.awcMmPerM).toBeGreaterThan(0);
  });
});

describe('SoilGridsDriver', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('normalises a SoilGrids payload (live basis, CC-BY attribution)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            properties: {
              layers: [
                { name: 'clay', depths: [{ values: { mean: 220 } }] },
                { name: 'sand', depths: [{ values: { mean: 480 } }] },
                { name: 'silt', depths: [{ values: { mean: 300 } }] },
                { name: 'phh2o', depths: [{ values: { mean: 62 } }] },
                { name: 'soc', depths: [{ values: { mean: 14 } }] }
              ]
            }
          })
      }))
    );
    const profile = await new SoilGridsDriver(SOILGRIDS_DEFAULT_BASE_URL).profile(6.52, 3.37);
    expect(profile.basis).toBe('live');
    expect(profile.source).toContain('CC-BY');
    expect(profile.clayPct).toBe(22);
    expect(profile.sandPct).toBe(48);
    expect(profile.ph).toBe(6.2);
    expect(profile.texture).toBe('sandy_clay_loam');
  });

  it('fails on a payload without layers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, text: async () => '{}' }))
    );
    await expect(
      new SoilGridsDriver(SOILGRIDS_DEFAULT_BASE_URL).profile(6.52, 3.37)
    ).rejects.toThrow(/layers/);
  });
});

describe('createSoilDriver', () => {
  it('defaults to live soilgrids; stub is an explicit opt-in', () => {
    expect(createSoilDriver({}).name).toBe('soilgrids');
    expect(createSoilDriver({ AGRONOMY_SOIL_DRIVER: 'stub' }).name).toBe('stub');
  });

  it('fails closed on an explicitly blank base URL or unknown flag', () => {
    expect(() =>
      createSoilDriver({ AGRONOMY_SOIL_DRIVER: 'soilgrids', AGRONOMY_SOIL_BASE_URL: '  ' })
    ).toThrow(ProviderConfigError);
    expect(() => createSoilDriver({ AGRONOMY_SOIL_DRIVER: 'wat' })).toThrow(ProviderConfigError);
  });
});
