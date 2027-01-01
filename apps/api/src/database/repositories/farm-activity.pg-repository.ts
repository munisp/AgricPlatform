import type pg from 'pg';
import type { FarmActivity } from '@agric-platform/shared';
import {
  composeWhere,
  eq,
  num,
  PgRepositoryBase,
  ts,
  type RowMapper,
  type WhereClause
} from '../pg/pg-repository.base.js';
import type { FarmActivityCriteria, FarmActivityRepository } from './farm-activity.repository.js';

/**
 * Farm activity log pg implementation (wave AG4, farms schema, migration
 * 128). PK is plain `id`, so the base id-keyed methods apply unchanged.
 * toRow only emits keys present on the item so Partial<T> patches update
 * exactly the patched columns (present-but-undefined → SQL NULL = clearing).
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

const FARM_ACTIVITY_MAPPING = {
  id: 'id',
  plot_id: 'plotId',
  planting_id: 'plantingId',
  type: 'type',
  activity_date: 'activityDate',
  materials: 'materials',
  notes: 'notes',
  source: 'source',
  created_at: 'createdAt',
  updated_at: 'updatedAt',
  version: 'version',
  client_id: 'clientId'
} as const;

export const farmActivityMapper: RowMapper<FarmActivity> = {
  columns: Object.keys(FARM_ACTIVITY_MAPPING),
  fromRow: (row) => ({
    id: row.id as string,
    plotId: row.plot_id as string,
    plantingId: (row.planting_id as string | null) ?? undefined,
    type: row.type as FarmActivity['type'],
    activityDate: ts(row.activity_date),
    materials: (row.materials as FarmActivity['materials']) ?? [],
    notes: (row.notes as string | null) ?? undefined,
    source: row.source as FarmActivity['source'],
    createdAt: ts(row.created_at),
    updatedAt: ts(row.updated_at),
    version: num(row.version),
    clientId: (row.client_id as string | null) ?? undefined
  }),
  toRow: (item) => {
    const row = present(item, FARM_ACTIVITY_MAPPING);
    // jsonb columns are serialised explicitly (node-pg would otherwise
    // encode a JS array as a Postgres array literal → 22P02 on jsonb).
    if ('materials' in row && row.materials !== null) {
      row.materials = JSON.stringify(row.materials ?? []);
    }
    return row;
  }
};

export function farmActivityCriteriaSql(criteria: FarmActivityCriteria): WhereClause {
  return composeWhere(
    eq('plot_id', criteria.plotId),
    eq('planting_id', criteria.plantingId),
    eq('type', criteria.type)
  );
}

export class PgFarmActivityRepository
  extends PgRepositoryBase<FarmActivity, FarmActivityCriteria>
  implements FarmActivityRepository
{
  constructor(pool: pg.Pool) {
    super(pool, {
      table: 'farms.farm_activities',
      mapper: farmActivityMapper,
      criteria: farmActivityCriteriaSql
    });
  }
}

export function createPgFarmActivityRepository(pool: pg.Pool): PgFarmActivityRepository {
  return new PgFarmActivityRepository(pool);
}
