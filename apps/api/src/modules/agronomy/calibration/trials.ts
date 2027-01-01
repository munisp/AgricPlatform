import { BadRequestException } from '@nestjs/common';
import {
  NIGERIAN_STATES,
  TRIAL_MEASUREMENTS,
  type TrialMeasurement
} from '@agric-platform/shared';

/**
 * Field trial observation validation + summary math (wave AG4) — the
 * capture channel for the Nigerian calibration programme. Pure functions.
 *
 * HONESTY CONTRACT: observations are EVIDENCE. The calibration
 * provenance ladder (provenance.ts) advances ONLY through human
 * agronomist review — a large observation count never auto-promotes a
 * model to field_calibrated.
 */

export interface CreateTrialObservationInput {
  /** Client-generated id allowed — idempotent offline-queue replays. */
  id?: string;
  plotId?: string;
  state: string;
  latitude: number;
  longitude: number;
  crop: string;
  measurement: TrialMeasurement;
  value: number;
  observedAt: string;
  notes?: string;
}

export function assertValidTrialObservation(input: CreateTrialObservationInput): void {
  if (!NIGERIAN_STATES.includes(input.state as never)) {
    throw new BadRequestException(`Unknown Nigerian state '${input.state}'`);
  }
  if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90) {
    throw new BadRequestException('latitude must be between -90 and 90');
  }
  if (!Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) {
    throw new BadRequestException('longitude must be between -180 and 180');
  }
  if (!input.crop || input.crop.trim() === '') {
    throw new BadRequestException('crop is required');
  }
  if (!TRIAL_MEASUREMENTS.includes(input.measurement)) {
    throw new BadRequestException(
      `unknown measurement '${input.measurement}' — supported: ${TRIAL_MEASUREMENTS.join(', ')}`
    );
  }
  if (!Number.isFinite(input.value)) {
    throw new BadRequestException('value must be a finite number');
  }
  if (!input.observedAt || !Number.isFinite(Date.parse(input.observedAt))) {
    throw new BadRequestException('observedAt must be an ISO date or datetime');
  }
}

export interface TrialCoverageEntry {
  crop: string;
  measurement: TrialMeasurement;
  observations: number;
  latestObservedAt: string;
}

/** Observation counts grouped by crop+measurement — the programme's coverage matrix. */
export function trialCoverage(
  rows: readonly { crop: string; measurement: TrialMeasurement; observedAt: string }[]
): TrialCoverageEntry[] {
  const byKey = new Map<string, TrialCoverageEntry>();
  for (const row of rows) {
    const key = `${row.crop}:${row.measurement}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.observations += 1;
      if (row.observedAt > existing.latestObservedAt) {
        existing.latestObservedAt = row.observedAt;
      }
    } else {
      byKey.set(key, {
        crop: row.crop,
        measurement: row.measurement,
        observations: 1,
        latestObservedAt: row.observedAt
      });
    }
  }
  return [...byKey.values()].sort((a, b) => a.crop.localeCompare(b.crop));
}
