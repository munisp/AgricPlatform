import { describe, expect, it } from 'vitest';
import {
  sprayWindows,
  temperatureHumidityIndex,
  thiSeverity,
  uavConditions,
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
    tempC: 26,
    rhPercent: 60,
    precipitationMm: 0,
    windKmh: 6,
    gustKmh: 9,
    ...patch
  };
}

describe('sprayWindows', () => {
  it('rates a fully suitable daylight stretch as good with a window', () => {
    const hours = Array.from({ length: 24 }, (_, h) => hour('2026-01-10', h));
    const [day] = sprayWindows(hours);
    expect(day.verdict).toBe('good');
    expect(day.suitableHours).toBe(13); // 06:00-18:00 inclusive
    expect(day.windowStart).toBe('2026-01-10T06:00');
    expect(day.windowEnd).toBe('2026-01-10T18:00');
  });

  it('rates rainy or windy days poor and explains why', () => {
    const hours = Array.from({ length: 24 }, (_, h) =>
      hour('2026-01-10', h, { precipitationMm: 1, windKmh: 20 })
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
