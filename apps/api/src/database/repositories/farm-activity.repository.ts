import type { FarmActivity, FarmActivityType } from '@agric-platform/shared';
import type { AsyncRepository } from '../../common/async-repository.js';
import { InMemoryRepository } from '../../common/in-memory.repository.js';

/**
 * Farm activity log persistence port (wave AG4, migration 128). The
 * in-memory implementation mirrors the pg semantics so unit tests keep
 * full fidelity; production swaps it behind the same port via the
 * DatabaseModule factory.
 */

export interface FarmActivityCriteria {
  plotId?: string;
  plantingId?: string;
  type?: FarmActivityType;
}

export interface FarmActivityRepository
  extends AsyncRepository<FarmActivity, FarmActivityCriteria> {}

export function farmActivityMatcher(
  criteria: FarmActivityCriteria
): (activity: FarmActivity) => boolean {
  return (activity) =>
    (!criteria.plotId || activity.plotId === criteria.plotId) &&
    (!criteria.plantingId || activity.plantingId === criteria.plantingId) &&
    (!criteria.type || activity.type === criteria.type);
}

export class InMemoryFarmActivityRepository
  extends InMemoryRepository<FarmActivity, FarmActivityCriteria>
  implements FarmActivityRepository
{
  constructor(seed: readonly FarmActivity[] = []) {
    super(seed, farmActivityMatcher);
  }
}

export function createInMemoryFarmActivityRepository(
  seed: readonly FarmActivity[] = []
): InMemoryFarmActivityRepository {
  return new InMemoryFarmActivityRepository(seed);
}
