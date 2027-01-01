/**
 * Wave AG6 innovation I1 — pest outbreak mesh report repository.
 * One row per farmer pest sighting. Aggregation (distinct-reporter counts
 * per H3 cell) lives in the service; the repository only stores and lists.
 */
export type PestMeshSeverity = 'low' | 'moderate' | 'high';

export interface PestMeshReport {
  id: string;
  reporterUserId: string;
  pestId: string;
  crop?: string;
  latitude: number;
  longitude: number;
  /** H3 resolution-5 cell — the privacy/aggregation unit of the mesh. */
  h3Cell: string;
  severity: PestMeshSeverity;
  note?: string;
  reportedAt: string;
  createdAt: string;
}

export interface PestMeshReportRepository {
  create(report: PestMeshReport): Promise<PestMeshReport>;
  /** Reports in one cell, optionally one pest, since an ISO timestamp. */
  listForCell(
    h3Cell: string,
    filter?: { pestId?: string; sinceIso?: string }
  ): Promise<PestMeshReport[]>;
  /** Distinct reporter ids for one cell (+ optional pest) since a time. */
  distinctReporters(
    h3Cell: string,
    filter?: { pestId?: string; sinceIso?: string }
  ): Promise<string[]>;
  /** Cells with at least one report since a time (for alert sweeps). */
  cellsWithReportsSince(sinceIso: string): Promise<string[]>;
  /** Erasure fan-out: drop every report belonging to one user. */
  removeForUser(userId: string): Promise<number>;
}

export function createInMemoryPestMeshReportRepository(
  seed: PestMeshReport[] = []
): PestMeshReportRepository {
  const items = new Map<string, PestMeshReport>();
  for (const report of seed) {
    items.set(report.id, { ...report });
  }
  const matches = (
    report: PestMeshReport,
    h3Cell: string,
    filter?: { pestId?: string; sinceIso?: string }
  ): boolean =>
    report.h3Cell === h3Cell &&
    (!filter?.pestId || report.pestId === filter.pestId) &&
    (!filter?.sinceIso || report.reportedAt >= filter.sinceIso);
  return {
    async create(report: PestMeshReport): Promise<PestMeshReport> {
      items.set(report.id, { ...report });
      return { ...report };
    },
    async listForCell(
      h3Cell: string,
      filter?: { pestId?: string; sinceIso?: string }
    ): Promise<PestMeshReport[]> {
      return [...items.values()]
        .filter((report) => matches(report, h3Cell, filter))
        .map((report) => ({ ...report }));
    },
    async distinctReporters(
      h3Cell: string,
      filter?: { pestId?: string; sinceIso?: string }
    ): Promise<string[]> {
      const reporters = new Set<string>();
      for (const report of items.values()) {
        if (matches(report, h3Cell, filter)) {
          reporters.add(report.reporterUserId);
        }
      }
      return [...reporters];
    },
    async cellsWithReportsSince(sinceIso: string): Promise<string[]> {
      const cells = new Set<string>();
      for (const report of items.values()) {
        if (report.reportedAt >= sinceIso) {
          cells.add(report.h3Cell);
        }
      }
      return [...cells];
    },
    async removeForUser(userId: string): Promise<number> {
      let removed = 0;
      for (const [key, report] of items) {
        if (report.reporterUserId === userId) {
          items.delete(key);
          removed += 1;
        }
      }
      return removed;
    }
  };
}
