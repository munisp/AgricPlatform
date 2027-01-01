import { BadRequestException } from '@nestjs/common';
import {
  FARM_ACTIVITY_SOURCES,
  FARM_ACTIVITY_TYPES,
  type FarmActivityMaterial,
  type FarmActivitySource,
  type FarmActivityType
} from '@agric-platform/shared';

/**
 * Farm activity log validation (wave AG4) — pure functions, no I/O. The
 * activity log is the OpenAgri FarmCalendar parity record: one row per
 * farm operation, with materials and honest capture provenance.
 */

export interface CreateActivityInput {
  /** Client-generated id allowed — makes offline-queue replays idempotent. */
  id?: string;
  plantingId?: string;
  type: FarmActivityType;
  activityDate: string;
  materials?: FarmActivityMaterial[];
  notes?: string;
  source?: FarmActivitySource;
  clientId?: string;
}

export function assertValidActivity(input: CreateActivityInput): void {
  if (!FARM_ACTIVITY_TYPES.includes(input.type)) {
    throw new BadRequestException(
      `unknown activity type '${input.type}' — supported: ${FARM_ACTIVITY_TYPES.join(', ')}`
    );
  }
  if (!input.activityDate || !Number.isFinite(Date.parse(input.activityDate))) {
    throw new BadRequestException('activityDate must be an ISO date or datetime');
  }
  if (input.source !== undefined && !FARM_ACTIVITY_SOURCES.includes(input.source)) {
    throw new BadRequestException(
      `unknown activity source '${input.source}' — supported: ${FARM_ACTIVITY_SOURCES.join(', ')}`
    );
  }
  for (const material of input.materials ?? []) {
    if (!material || typeof material.name !== 'string' || material.name.trim() === '') {
      throw new BadRequestException('every material needs a non-empty name');
    }
    if (material.quantity !== undefined && (!Number.isFinite(material.quantity) || material.quantity < 0)) {
      throw new BadRequestException('material quantity must be a non-negative number');
    }
  }
  if (input.notes !== undefined && input.notes.length > 2_000) {
    throw new BadRequestException('notes must be at most 2000 characters');
  }
}
