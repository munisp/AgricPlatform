import { describe, expect, it } from 'vitest';
import {
  sprayHourStatus,
  sprayWindows,
  temperatureHumidityIndex,
  thiSeverity,
  uavConditions,
  wetBulbC,
  type HourPoint
} from './thi.js';

describe('temperatureHumidityIndex', () => {
  it('computes the cattle reference formula', () => {
    // THI = (1.8T+32) − (0.55−0.0055·RH)·(1.8T−26); T=30, RH=60 → 86 − 0.22·28 = 79.84
    expect(temperatureHumidityIndex(30, 60)).toBeCloseTo(79.84, 2);
  });

  it('rises with temperature at fixed humidity', () => {
    expect(temperatureHumidityIndex(35, 60)).toBeGreaterThan(temperatureHumidityIndex(25, 60));
  });

  it('rises with humidity at fixed temperature', () => {
    expect(temperatureHumidityIndex(30, 90)).toBeGreaterThan(temperatureHumidityIndex(30, 40));
  });
});

describe('thiSeverity', () => {
  it.each([
    [70, 'none'],
    [72, 'minor'],
    [78.9, 'minor'],
    [79, 'moderate'],
    [84, 'severe'],
    [89, 'critical'],
    [95, 'critical']
  ] as const)('THI %f → %s', (thi, expected) => {
    expect(thiSeverity(thi)).toBe(expected);
  });
});

function hour(date: string, h: number, patch: Partial<HourPoint> = {}): HourPoint {
  return {
    time: `${date}T${String(h).padStart(2, '0')}:00`,
    tempC: 15, // OpenAgri spray model: 8-18 °C is the optimal band
    rhPercent: 70, // 60-85 % optimal
    precipitationMm: 0,
    windKmh: 6, // <15 km/h optimal
    gustKmh: 9,
    ...patch
  };
}

describe('wetBulbC (Stull, OpenAgri-aligned)', () => {
  it('matches the Stull approximation at a reference point', () => {
    expect(wetBulbC(30, 50)).toBeCloseTo(22.297, 2);
  });
});

describe('sprayHourStatus (OpenAgri five-factor model, wave AG3)', () => {
  it('rates the reference hour optimal on every factor', () => {
    const a = sprayHourStatus(hour('2026-01-10', 9));
    expect(a.status).toBe('optimal');
    expect(a.factors).toEqual({
      temperature: 'optimal',
      wind: 'optimal',
      precipitation: 'optimal',
      humidity: 'optimal',
      deltaT: 'optimal'
    });
  });

  it('takes the worst factor rating (unsuitable wins)', () => {
    // temp 26 °C is unsuitable in the OpenAgri model even when all else is optimal.
    const a = sprayHourStatus(hour('2026-01-10', 9, { tempC: 26 }));
    expect(a.factors.temperature).toBe('unsuitable');
    expect(a.status).toBe('unsuitable');
  });

  it('marginal band: wind 15-25 km/h and RH 45-60%', () => {
    const a = sprayHourStatus(hour('2026-01-10', 9, { windKmh: 20, rhPercent: 50 }));
    expect(a.factors.wind).toBe('marginal');
    expect(a.factors.humidity).toBe('marginal');
    expect(a.status).toBe('marginal');
  });

  it('marginal band: trace precipitation ≤0.1 mm', () => {
    const a = sprayHourStatus(hour('2026-01-10', 9, { precipitationMm: 0.05 }));
    expect(a.factors.precipitation).toBe('marginal');
    expect(a.status).toBe('marginal');
  });
});

describe('sprayWindows', () => {
  it('rates a fully optimal daylight stretch as good with a window', () => {
    const hours = Array.from({ length: 24 }, (_, h) => hour('2026-01-10', h));
    const [day] = sprayWindows(hours);
    expect(day.verdict).toBe('good');
    expect(day.suitableHours).toBe(13); // 06:00-18:00 inclusive
    expect(day.windowStart).toBe('2026-01-10T06:00');
    expect(day.windowEnd).toBe('2026-01-10T18:00');
  });

  it('rates marginal-only days marginal', () => {
    const hours = Array.from({ length: 24 }, (_, h) =>
      hour('2026-01-10', h, { windKmh: 20 })
    );
    const [day] = sprayWindows(hours);
    expect(day.verdict).toBe('marginal');
    expect(day.suitableHours).toBe(0);
  });

  it('rates rainy or windy days poor and explains why', () => {
    const hours = Array.from({ length: 24 }, (_, h) =>
      hour('2026-01-10', h, { precipitationMm: 1, windKmh: 30 })
    );
    const [day] = sprayWindows(hours);
    expect(day.verdict).toBe('poor');
    expect(day.suitableHours).toBe(0);
    expect(day.reasons).toContain('precipitation in window');
    expect(day.reasons).toContain('wind above drift limit');
  });

  it('groups hours by date', () => {
    const hours = [
      ...Array.from({ length: 24 }, (_, h) => hour('2026-01-10', h)),
      ...Array.from({ length: 24 }, (_, h) => hour('2026-01-11', h, { windKmh: 30 }))
    ];
    const days = sprayWindows(hours);
    expect(days.map((d) => d.date)).toEqual(['2026-01-10', '2026-01-11']);
    expect(days[1].verdict).toBe('poor');
  });
});

describe('uavConditions', () => {
  it('rates calm dry days fly', () => {
    const hours = Array.from({ length: 24 }, (_, h) => hour('2026-01-10', h));
    const [day] = uavConditions(hours);
    expect(day.verdict).toBe('fly');
    expect(day.flyableHours).toBe(24);
  });

  it('rates gusty days no-fly', () => {
    const hours = Array.from({ length: 24 }, (_, h) =>
      hour('2026-01-10', h, { gustKmh: 45, windKmh: 30 })
    );
    const [day] = uavConditions(hours);
    expect(day.verdict).toBe('no-fly');
    expect(day.reasons).toContain('gusts above limit');
  });
});
