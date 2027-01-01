import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { assertValidTrialObservation, trialCoverage } from './trials.js';

const base = {
  state: 'Kaduna',
  latitude: 11.08,
  longitude: 7.72,
  crop: 'maize',
  measurement: 'kc_estimate' as const,
  value: 1.12,
  observedAt: '2026-07-01T09:00:00.000Z'
};

describe('assertValidTrialObservation', () => {
  it('accepts a well-formed observation', () => {
    expect(() => assertValidTrialObservation(base)).not.toThrow();
  });

  it('rejects a non-Nigerian state, bad coordinates, bad measurement', () => {
    expect(() => assertValidTrialObservation({ ...base, state: 'Atlantis' })).toThrow(
      BadRequestException
    );
    expect(() => assertValidTrialObservation({ ...base, latitude: 91 })).toThrow(
      BadRequestException
    );
    expect(() =>
      assertValidTrialObservation({ ...base, measurement: 'vibes' as never })
    ).toThrow(BadRequestException);
  });

  it('rejects a missing crop and an unparseable date', () => {
    expect(() => assertValidTrialObservation({ ...base, crop: ' ' })).toThrow(BadRequestException);
    expect(() => assertValidTrialObservation({ ...base, observedAt: 'nope' })).toThrow(
      BadRequestException
    );
  });
});

describe('trialCoverage', () => {
  it('groups counts by crop+measurement with the latest date', () => {
    const coverage = trialCoverage([
      { crop: 'maize', measurement: 'kc_estimate', observedAt: '2026-07-01T00:00:00Z' },
      { crop: 'maize', measurement: 'kc_estimate', observedAt: '2026-08-01T00:00:00Z' },
      { crop: 'cowpea', measurement: 'yield_kg', observedAt: '2026-09-01T00:00:00Z' }
    ]);
    expect(coverage).toEqual([
      { crop: 'cowpea', measurement: 'yield_kg', observations: 1, latestObservedAt: '2026-09-01T00:00:00Z' },
      { crop: 'maize', measurement: 'kc_estimate', observations: 2, latestObservedAt: '2026-08-01T00:00:00Z' }
    ]);
  });

  it('is empty with no observations', () => {
    expect(trialCoverage([])).toEqual([]);
  });
});
