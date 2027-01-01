import type pg from 'pg';
import type { TrialObservation } from '@agric-platform/shared';
import {
  composeWhere,
  eq,
  num,
  PgRepositoryBase,
  ts,
  type RowMapper,
  type WhereClause
} from '../pg/pg-repository.base.js';
import type {
  TrialObservationCriteria,
  TrialObservationRepository
} from './trial-observation.repository.js';

/**
 * Field trial observation pg implementation (wave AG4, agronomy schema,
 * migration 129). PK is plain `id`, so the base id-keyed methods apply
 * unchanged.
 */

function present<T extends object>(
  item: Partial<T>,
  mapping: Record<string, keyof Partial<T>>
): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [column, key] of Object.entries(mapping)) {
    if (key in item) {
      const value = (item as Record<string, unknown>)[key as string];
      row[column] = value === undefined ? null : value;
    }
  }
  return row;
}

const TRIAL_OBSERVATION_MAPPING = {
  id: 'id',
  observer_user_id: 'observerUserId',
  plot_id: 'plotId',
  state: 'state',
  latitude: 'latitude',
  longitude: 'longitude',
  crop: 'crop',
  measurement: 'measurement',
  value: 'value',
  observed_at: 'observedAt',
  notes: 'notes',
  created_at: 'createdAt'
} as const;

export const trialObservationMapper: RowMapper<TrialObservation> = {
  columns: Object.keys(TRIAL_OBSERVATION_MAPPING),
  fromRow: (row) => ({
    id: row.id as string,
    observerUserId: row.observer_user_id as string,
    plotId: (row.plot_id as string | null) ?? undefined,
    state: row.state as string,
    latitude: num(row.latitude),
    longitude: num(row.longitude),
    crop: row.crop as string,
    measurement: row.measurement as TrialObservation['measurement'],
    value: num(row.value),
    observedAt: ts(row.observed_at),
    notes: (row.notes as string | null) ?? undefined,
    createdAt: ts(row.created_at)
  }),
  toRow: (item) => present(item, TRIAL_OBSERVATION_MAPPING)
};

export function trialObservationCriteriaSql(criteria: TrialObservationCriteria): WhereClause {
  return composeWhere(
    eq('observer_user_id', criteria.observerUserId),
    eq('crop', criteria.crop),
    eq('measurement', criteria.measurement),
    eq('state', criteria.state)
  );
}

export class PgTrialObservationRepository
  extends PgRepositoryBase<TrialObservation, TrialObservationCriteria>
  implements TrialObservationRepository
{
  constructor(pool: pg.Pool) {
    super(pool, {
      table: 'agronomy.trial_observations',
      mapper: trialObservationMapper,
      criteria: trialObservationCriteriaSql
    });
  }
}

export function createPgTrialObservationRepository(pool: pg.Pool): PgTrialObservationRepository {
  return new PgTrialObservationRepository(pool);
}
