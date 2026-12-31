import { describe, expect, it } from 'vitest';
import { BadRequestException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { AgronomyService } from './agronomy.service.js';

const actor = { id: 'user-1' } as never;
const envBackup = { ...process.env };

function freshService(): AgronomyService {
  delete process.env.AGRONOMY_WEATHER_DRIVER;
  delete process.env.GEOID_DRIVER;
  return new AgronomyService(undefined);
}

describe('AgronomyService (stub drivers)', () => {
  it('requires authentication', async () => {
    await expect(freshService().getForecast(null, 6.5, 3.4)).rejects.toThrow(UnauthorizedException);
    await expect(freshService().getPestRisk(null, 6.5, 3.4, 'fall-armyworm')).rejects.toThrow(
      UnauthorizedException
    );
  });

  it('serves a labelled stub forecast', async () => {
    const fc = await freshService().getForecast(actor, 6.5, 3.4, 3);
    expect(fc.basis).toBe('stub');
    expect(fc.days).toHaveLength(3);
  });

  it('computes THI alerts with severities and thresholds', async () => {
    const res = await freshService().getThiAlerts(actor, 6.5, 3.4);
    expect(res.alerts.length).toBeGreaterThan(0);
    expect(res.thresholds).toMatchObject({ minor: 72, critical: 89 });
    for (const a of res.alerts) {
      expect(['none', 'minor', 'moderate', 'severe', 'critical']).toContain(a.severity);
      expect(a.thi).toBeGreaterThan(0);
    }
  });

  it('computes spray windows and UAV verdicts', async () => {
    const svc = freshService();
    const spray = await svc.getSprayWindows(actor, 6.5, 3.4);
    const uav = await svc.getUavConditions(actor, 6.5, 3.4);
    expect(spray.days.length).toBeGreaterThan(0);
    expect(['good', 'marginal', 'poor']).toContain(spray.days[0].verdict);
    expect(['fly', 'marginal', 'no-fly']).toContain(uav.days[0].verdict);
  });

  it('computes FAO-56 water need for a supported crop', async () => {
    const res = await freshService().getWaterNeed(actor, 6.5, 3.4, 'maize', '2026-01-01', 2);
    expect(res.crop).toBe('maize');
    expect(res.days.length).toBeGreaterThan(0);
    expect(res.days[0].etoMm).toBeGreaterThan(0);
    expect(res.totals.netIrrigationLitres).toBeGreaterThanOrEqual(0);
    expect(res.calibrated).toBe(false);
  });

  it('rejects an unsupported crop with the supported list', async () => {
    await expect(
      freshService().getWaterNeed(actor, 6.5, 3.4, 'cocoa', '2026-01-01')
    ).rejects.toThrow(BadRequestException);
    await expect(
      freshService().getWaterNeed(actor, 6.5, 3.4, 'cocoa', '2026-01-01')
    ).rejects.toThrow(/maize/);
  });

  it('assesses pest risk with stage + severity and honest calibration flag', async () => {
    const res = await freshService().getPestRisk(actor, 6.5, 3.4, 'fall-armyworm');
    expect(res.pestId).toBe('fall-armyworm');
    expect(res.accumulatedDd).toBeGreaterThan(0);
    expect(['low', 'moderate', 'high']).toContain(res.severity);
    expect(res.calibrated).toBe(false);
  });

  it('rejects an unknown pest with the catalogue hint', async () => {
    await expect(freshService().getPestRisk(actor, 6.5, 3.4, 'locust')).rejects.toThrow(/catalogue/);
  });

  it('exposes the pest catalogue', () => {
    const catalogue = freshService().getPestCatalogue(actor);
    expect(catalogue.length).toBeGreaterThanOrEqual(4);
    expect(catalogue.every((p) => p.calibrated === false)).toBe(true);
  });

  it('registers a deterministic stub GeoID from raw WKT', async () => {
    const res = await freshService().registerGeoId(actor, {
      wkt: 'POLYGON ((3.5 6.6, 3.52 6.6, 3.52 6.63, 3.5 6.6))'
    });
    expect(res.basis).toBe('stub');
    expect(res.geoid).toMatch(/^[0-9a-f]{64}$/);
  });

  it('fails closed to a 503 when the live weather driver is misconfigured', async () => {
    process.env.AGRONOMY_WEATHER_DRIVER = 'open-meteo';
    process.env.AGRONOMY_OPENMETEO_BASE_URL = '   ';
    const svc = new AgronomyService(undefined);
    await expect(svc.getForecast(actor, 6.5, 3.4)).rejects.toThrow(ServiceUnavailableException);
  });

  it('reports honest driver status', async () => {
    const status = await freshService().weatherStatus(actor);
    expect(status).toMatchObject({ driver: 'stub', configured: true, healthy: true });
    const geoStatus = await freshService().geoidStatus(actor);
    expect(geoStatus).toMatchObject({ driver: 'stub', configured: true });
  });
});

process.env = envBackup;
