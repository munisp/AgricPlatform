import type { TrialMeasurement, TrialObservation } from '@agric-platform/shared';
import type { AsyncRepository } from '../../common/async-repository.js';
import { InMemoryRepository } from '../../common/in-memory.repository.js';

/**
 * Field trial observation persistence port (wave AG4, migration 129) —
 * the capture channel for the Nigerian calibration programme. In-memory
 * mirrors pg semantics; production swaps behind the same port.
 */

export interface TrialObservationCriteria {
  observerUserId?: string;
  crop?: string;
  measurement?: TrialMeasurement;
  state?: string;
}

export interface TrialObservationRepository
  extends AsyncRepository<TrialObservation, TrialObservationCriteria> {}

export function trialObservationMatcher(
  criteria: TrialObservationCriteria
): (observation: TrialObservation) => boolean {
  return (observation) =>
    (!criteria.observerUserId || observation.observerUserId === criteria.observerUserId) &&
    (!criteria.crop || observation.crop === criteria.crop) &&
    (!criteria.measurement || observation.measurement === criteria.measurement) &&
    (!criteria.state || observation.state === criteria.state);
}

export class InMemoryTrialObservationRepository
  extends InMemoryRepository<TrialObservation, TrialObservationCriteria>
  implements TrialObservationRepository
{
  constructor(seed: readonly TrialObservation[] = []) {
    super(seed, trialObservationMatcher);
  }
}

export function createInMemoryTrialObservationRepository(
  seed: readonly TrialObservation[] = []
): InMemoryTrialObservationRepository {
  return new InMemoryTrialObservationRepository(seed);
}
