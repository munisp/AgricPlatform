import { describe, expect, it } from 'vitest';
import { BadRequestException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { AgronomyService } from './agronomy.service.js';
import { StubWeatherDriver, type WeatherDriver } from './weather/weather.drivers.js';

const actor = { id: 'user-1' } as never;
const envBackup = { ...process.env };

function freshService(): AgronomyService {
  // Wave AG2: live Open-Meteo is the runtime default, so tests pin the
  // deterministic stub drivers explicitly instead of relying on defaults.
  process.env.AGRONOMY_WEATHER_DRIVER = 'stub';
  process.env.GEOID_DRIVER = 'stub';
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
    // Wave AG2: flat flag replaced by a provenance block (FAO defaults).
    expect(res.calibration.status).toBe('uncalibrated_defaults');
    expect(res.calibration.packVersion).toBe('ng-calibration-v1');
    expect(res.zone).toBe('derived_savanna'); // lat 6.5 ∈ [5.5, 7.5)
    expect(res.advice.length).toBeGreaterThan(0);
  });

  it('labels the local PM fallback when the driver has no ETo (wave AG3)', async () => {
    const res = await freshService().getWaterNeed(actor, 6.5, 3.4, 'maize', '2026-01-01', 2);
    expect(res.etoSource).toBe('fao56-pm');
  });

  it('prefers the provider ETo when the driver supplies it (wave AG3)', async () => {
    const svc = freshService();
    const base = await new StubWeatherDriver().forecast(6.5, 3.4, 7);
    const fake: WeatherDriver = {
      name: 'open-meteo',
      forecast: async () => ({
        ...base,
        basis: 'live',
        source: 'open-meteo',
        days: base.days.map((d) => ({ ...d, etoMm: 5 }))
      }),
      status: async () => ({ configured: true, healthy: true, detail: 'fake' })
    };
    (svc as unknown as { weatherDriver: WeatherDriver }).weatherDriver = fake;
    const res = await svc.getWaterNeed(actor, 6.5, 3.4, 'maize', '2026-01-01', 2);
    expect(res.etoSource).toBe('open-meteo');
    expect(res.days.every((d) => d.etoMm === 5)).toBe(true);
  });

  it('localizes irrigation advice', async () => {
    const res = await freshService().getWaterNeed(actor, 6.5, 3.4, 'maize', '2026-01-01', 2, 'pcm');
    expect(typeof res.advice).toBe('string');
    expect(res.advice.length).toBeGreaterThan(0);
  });

  it('rejects an unsupported crop with the supported list', async () => {
    await expect(
      freshService().getWaterNeed(actor, 6.5, 3.4, 'cocoa', '2026-01-01')
    ).rejects.toThrow(BadRequestException);
    await expect(
      freshService().getWaterNeed(actor, 6.5, 3.4, 'cocoa', '2026-01-01')
    ).rejects.toThrow(/maize/);
  });

  it('assesses pest risk with stage + severity and honest provenance block', async () => {
    const res = await freshService().getPestRisk(actor, 6.5, 3.4, 'fall-armyworm');
    expect(res.pestId).toBe('fall-armyworm');
    expect(res.accumulatedDd).toBeGreaterThan(0);
    expect(['low', 'moderate', 'high']).toContain(res.severity);
    expect(res.severityAdvice.length).toBeGreaterThan(0);
    expect(res.calibration.status).toBe('literature_informed');
    expect(res.calibration.provenance.reviewStatus).toBe('pending_agronomist_review');
  });

  it('assesses wave-AG2 catalogue pests (maruca pod borer)', async () => {
    const res = await freshService().getPestRisk(actor, 6.5, 3.4, 'maruca-pod-borer');
    expect(res.pestName).toContain('Maruca vitrata');
    expect(res.calibration.status).toBe('literature_informed');
  });

  it('rejects an unknown pest with the catalogue hint', async () => {
    await expect(freshService().getPestRisk(actor, 6.5, 3.4, 'locust')).rejects.toThrow(/catalogue/);
  });

  it('exposes the pest catalogue with per-entry provenance', () => {
    const catalogue = freshService().getPestCatalogue(actor);
    expect(catalogue.length).toBe(7); // AG1 four + AG2 three
    expect(catalogue.every((p) => p.calibration.status === 'literature_informed')).toBe(true);
  });

  it('reports the agro-ecological zone for a latitude', () => {
    const report = freshService().getZoneReport(actor, 11.0);
    expect(report.zone).toBe('sudan');
    expect(report.seasonWindows.monoModal).toBe(true);
    expect(report.calibration.packVersion).toBe('ng-calibration-v1');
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
