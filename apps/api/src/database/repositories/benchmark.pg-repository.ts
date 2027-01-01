import type pg from 'pg';
import type {
  BenchmarkHarvest,
  BenchmarkHarvestGroup,
  BenchmarkHarvestRepository,
  BenchmarkSnapshot,
  BenchmarkSnapshotRepository
} from './benchmark.repository.js';

/**
 * PostgreSQL implementation over analytics.benchmark_harvests and
 * analytics.benchmark_snapshots (infra/postgres/132_benchmarks.sql).
 */
export function createPgBenchmarkHarvestRepository(pool: pg.Pool): BenchmarkHarvestRepository {
  function fromRow(row: Record<string, unknown>): BenchmarkHarvest {
    return {
      id: row.id as string,
      reporterUserId: row.reporter_user_id as string,
      crop: row.crop as string,
      season: row.season as string,
      h3Cell: row.h3_cell as string,
      yieldKgPerHa: Number(row.yield_kg_per_ha),
      reportedAt: (row.reported_at as Date).toISOString(),
      createdAt: (row.created_at as Date).toISOString()
    };
  }

  return {
    async create(harvest: BenchmarkHarvest): Promise<BenchmarkHarvest> {
      await pool.query(
        'INSERT INTO analytics.benchmark_harvests ' +
          '(id, reporter_user_id, crop, season, h3_cell, yield_kg_per_ha, reported_at, created_at) ' +
          'VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [
          harvest.id,
          harvest.reporterUserId,
          harvest.crop,
          harvest.season,
          harvest.h3Cell,
          harvest.yieldKgPerHa,
          harvest.reportedAt,
          harvest.createdAt
        ]
      );
      return harvest;
    },
    async listForCellCropSeason(
      h3Cell: string,
      crop: string,
      season: string
    ): Promise<BenchmarkHarvest[]> {
      const result = await pool.query(
        'SELECT id, reporter_user_id, crop, season, h3_cell, yield_kg_per_ha, reported_at, created_at ' +
          'FROM analytics.benchmark_harvests ' +
          'WHERE h3_cell = $1 AND crop = $2 AND season = $3 ORDER BY reported_at ASC',
        [h3Cell, crop, season]
      );
      return result.rows.map(fromRow);
    },
    async listGroups(): Promise<BenchmarkHarvestGroup[]> {
      const result = await pool.query(
        'SELECT DISTINCT h3_cell, crop, season FROM analytics.benchmark_harvests'
      );
      return result.rows.map((row) => ({
        h3Cell: row.h3_cell as string,
        crop: row.crop as string,
        season: row.season as string
      }));
    },
    async removeForUser(userId: string): Promise<number> {
      const result = await pool.query(
        'DELETE FROM analytics.benchmark_harvests WHERE reporter_user_id = $1',
        [userId]
      );
      return result.rowCount ?? 0;
    }
  };
}

export function createPgBenchmarkSnapshotRepository(pool: pg.Pool): BenchmarkSnapshotRepository {
  function fromRow(row: Record<string, unknown>): BenchmarkSnapshot {
    return {
      id: row.id as string,
      scopeType: row.scope_type as BenchmarkSnapshot['scopeType'],
      scopeKey: row.scope_key as string,
      crop: row.crop as string,
      season: row.season as string,
      metric: row.metric as BenchmarkSnapshot['metric'],
      p25: Number(row.p25),
      p50: Number(row.p50),
      p75: Number(row.p75),
      sampleSize: Number(row.sample_size),
      rebuiltAt: (row.rebuilt_at as Date).toISOString(),
      createdAt: (row.created_at as Date).toISOString()
    };
  }

  return {
    async upsert(snapshot: BenchmarkSnapshot): Promise<BenchmarkSnapshot> {
      await pool.query(
        'INSERT INTO analytics.benchmark_snapshots ' +
          '(id, scope_type, scope_key, crop, season, metric, p25, p50, p75, sample_size, rebuilt_at, created_at) ' +
          'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ' +
          'ON CONFLICT (scope_type, scope_key, crop, season, metric) DO UPDATE SET ' +
          'p25 = EXCLUDED.p25, p50 = EXCLUDED.p50, p75 = EXCLUDED.p75, ' +
          'sample_size = EXCLUDED.sample_size, rebuilt_at = EXCLUDED.rebuilt_at',
        [
          snapshot.id,
          snapshot.scopeType,
          snapshot.scopeKey,
          snapshot.crop,
          snapshot.season,
          snapshot.metric,
          snapshot.p25,
          snapshot.p50,
          snapshot.p75,
          snapshot.sampleSize,
          snapshot.rebuiltAt,
          snapshot.createdAt
        ]
      );
      return snapshot;
    },
    async get(
      scopeKey: string,
      crop: string,
      season: string,
      metric: 'yield_kg_per_ha'
    ): Promise<BenchmarkSnapshot | undefined> {
      const result = await pool.query(
        'SELECT id, scope_type, scope_key, crop, season, metric, p25, p50, p75, sample_size, rebuilt_at, created_at ' +
          'FROM analytics.benchmark_snapshots ' +
          "WHERE scope_type = 'h3_cell' AND scope_key = $1 AND crop = $2 AND season = $3 AND metric = $4",
        [scopeKey, crop, season, metric]
      );
      const row = result.rows[0] as Record<string, unknown> | undefined;
      return row ? fromRow(row) : undefined;
    },
    async listForCell(scopeKey: string): Promise<BenchmarkSnapshot[]> {
      const result = await pool.query(
        'SELECT id, scope_type, scope_key, crop, season, metric, p25, p50, p75, sample_size, rebuilt_at, created_at ' +
          'FROM analytics.benchmark_snapshots ' +
          "WHERE scope_type = 'h3_cell' AND scope_key = $1 ORDER BY crop ASC, season ASC",
        [scopeKey]
      );
      return result.rows.map(fromRow);
    },
    async remove(
      scopeKey: string,
      crop: string,
      season: string,
      metric: 'yield_kg_per_ha'
    ): Promise<boolean> {
      const result = await pool.query(
        'DELETE FROM analytics.benchmark_snapshots ' +
          "WHERE scope_type = 'h3_cell' AND scope_key = $1 AND crop = $2 AND season = $3 AND metric = $4",
        [scopeKey, crop, season, metric]
      );
      return (result.rowCount ?? 0) > 0;
    }
  };
}
