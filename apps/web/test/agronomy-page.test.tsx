import { describe, expect, it } from 'vitest';
import { en } from '@/lib/i18n/dictionaries/en';
import {
  fetchAgronomyForecast,
  fetchAgronomyZone,
  fetchPestCatalogue,
  fetchThiAlerts
} from '@/lib/api/agronomy-endpoints';

/**
 * Agronomy UI smoke checks (waves AG1+AG2): the dictionary section the
 * dashboard renders from, and that the typed fetchers exist with the
 * expected function surface. Rendering itself is covered by the shared
 * QueryState/Card tests — this guards the agronomy wiring.
 */
describe('agronomy web surface', () => {
  it('ships a complete English dictionary section', () => {
    expect(en.nav.agronomy).toBe('Agronomy');
    expect(en.agronomy.title.length).toBeGreaterThan(0);
    expect(en.agronomy.weatherLive).toBe('Live forecast');
    expect(en.agronomy.weatherStub).toBe('Demo data');
    expect(en.agronomy.severity.critical).toBe('Critical');
    expect(en.agronomy.calibrationLiterature).toContain('calibration pending');
  });

  it('exposes typed agronomy fetchers', () => {
    for (const fn of [fetchAgronomyForecast, fetchAgronomyZone, fetchPestCatalogue, fetchThiAlerts]) {
      expect(typeof fn).toBe('function');
    }
  });
});
