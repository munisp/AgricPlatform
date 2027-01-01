import type pg from 'pg';
import type { PestMeshReport, PestMeshReportRepository } from './pest-mesh.repository.js';

/**
 * PostgreSQL implementation over advisory.pest_mesh_reports
 * (infra/postgres/131_pest_mesh.sql).
 */
export function createPgPestMeshReportRepository(pool: pg.Pool): PestMeshReportRepository {
  function fromRow(row: Record<string, unknown>): PestMeshReport {
    return {
      id: row.id as string,
      reporterUserId: row.reporter_user_id as string,
      pestId: row.pest_id as string,
      ...(row.crop != null ? { crop: row.crop as string } : {}),
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      h3Cell: row.h3_cell as string,
      severity: row.severity as PestMeshReport['severity'],
      ...(row.note != null ? { note: row.note as string } : {}),
      reportedAt: (row.reported_at as Date).toISOString(),
      createdAt: (row.created_at as Date).toISOString()
    };
  }

  const COLUMNS =
    'id, reporter_user_id, pest_id, crop, latitude, longitude, h3_cell, severity, note, reported_at, created_at';

  function cellFilter(
    h3Cell: string,
    filter?: { pestId?: string; sinceIso?: string }
  ): { where: string; params: unknown[] } {
    const params: unknown[] = [h3Cell];
    let where = 'h3_cell = $1';
    if (filter?.pestId) {
      params.push(filter.pestId);
      where += ` AND pest_id = $${params.length}`;
    }
    if (filter?.sinceIso) {
      params.push(filter.sinceIso);
      where += ` AND reported_at >= $${params.length}`;
    }
    return { where, params };
  }

  return {
    async create(report: PestMeshReport): Promise<PestMeshReport> {
      await pool.query(
        'INSERT INTO advisory.pest_mesh_reports ' +
          '(id, reporter_user_id, pest_id, crop, latitude, longitude, h3_cell, severity, note, reported_at, created_at) ' +
          'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
        [
          report.id,
          report.reporterUserId,
          report.pestId,
          report.crop ?? null,
          report.latitude,
          report.longitude,
          report.h3Cell,
          report.severity,
          report.note ?? null,
          report.reportedAt,
          report.createdAt
        ]
      );
      return report;
    },
    async listForCell(
      h3Cell: string,
      filter?: { pestId?: string; sinceIso?: string }
    ): Promise<PestMeshReport[]> {
      const { where, params } = cellFilter(h3Cell, filter);
      const result = await pool.query(
        `SELECT ${COLUMNS} FROM advisory.pest_mesh_reports WHERE ${where} ORDER BY reported_at ASC`,
        params
      );
      return result.rows.map(fromRow);
    },
    async distinctReporters(
      h3Cell: string,
      filter?: { pestId?: string; sinceIso?: string }
    ): Promise<string[]> {
      const { where, params } = cellFilter(h3Cell, filter);
      const result = await pool.query(
        `SELECT DISTINCT reporter_user_id FROM advisory.pest_mesh_reports WHERE ${where}`,
        params
      );
      return result.rows.map((row) => row.reporter_user_id as string);
    },
    async cellsWithReportsSince(sinceIso: string): Promise<string[]> {
      const result = await pool.query(
        'SELECT DISTINCT h3_cell FROM advisory.pest_mesh_reports WHERE reported_at >= $1',
        [sinceIso]
      );
      return result.rows.map((row) => row.h3_cell as string);
    },
    async removeForUser(userId: string): Promise<number> {
      const result = await pool.query(
        'DELETE FROM advisory.pest_mesh_reports WHERE reporter_user_id = $1',
        [userId]
      );
      return result.rowCount ?? 0;
    }
  };
}
