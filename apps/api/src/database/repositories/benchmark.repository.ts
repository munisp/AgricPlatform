/**
 * Wave AG6 innovation I3 — village benchmark repositories.
 * Harvests are farmer-contributed yield figures; snapshots are the
 * aggregated percentile views. The k>=10 suppression rule is enforced in
 * the service AND in the database CHECK constraint on sample_size — a
 * sub-threshold cell physically cannot persist a snapshot.
 */

export interface BenchmarkHarvest {
  id: string;
  reporterUserId: string;
  crop: string;
  /** Season label, e.g. '2027-wet' — assigned by the caller, never guessed. */
  season: string;
  h3Cell: string;
  yieldKgPerHa: number;
  reportedAt: string;
  createdAt: string;
}

export interface BenchmarkSnapshot {
  id: string;
  scopeType: 'h3_cell';
  scopeKey: string;
  crop: string;
  season: string;
  metric: 'yield_kg_per_ha';
  p25: number;
  p50: number;
  p75: number;
  sampleSize: number;
  rebuiltAt: string;
  createdAt: string;
}

export interface BenchmarkHarvestGroup {
  h3Cell: string;
  crop: string;
  season: string;
}

export interface BenchmarkHarvestRepository {
  create(harvest: BenchmarkHarvest): Promise<BenchmarkHarvest>;
  listForCellCropSeason(h3Cell: string, crop: string, season: string): Promise<BenchmarkHarvest[]>;
  /** Distinct (cell, crop, season) groups — the rebuild work list. */
  listGroups(): Promise<BenchmarkHarvestGroup[]>;
  /** Erasure fan-out: drop every harvest belonging to one user. */
  removeForUser(userId: string): Promise<number>;
}

export interface BenchmarkSnapshotRepository {
  upsert(snapshot: BenchmarkSnapshot): Promise<BenchmarkSnapshot>;
  get(
    scopeKey: string,
    crop: string,
    season: string,
    metric: 'yield_kg_per_ha'
  ): Promise<BenchmarkSnapshot | undefined>;
  listForCell(scopeKey: string): Promise<BenchmarkSnapshot[]>;
  /** Drop a snapshot that fell below the anonymity threshold on rebuild. */
  remove(scopeKey: string, crop: string, season: string, metric: 'yield_kg_per_ha'): Promise<boolean>;
}

export function createInMemoryBenchmarkHarvestRepository(
  seed: BenchmarkHarvest[] = []
): BenchmarkHarvestRepository {
  const items = new Map<string, BenchmarkHarvest>();
  for (const harvest of seed) {
    items.set(harvest.id, { ...harvest });
  }
  return {
    async create(harvest: BenchmarkHarvest): Promise<BenchmarkHarvest> {
      items.set(harvest.id, { ...harvest });
      return { ...harvest };
    },
    async listForCellCropSeason(
      h3Cell: string,
      crop: string,
      season: string
    ): Promise<BenchmarkHarvest[]> {
      return [...items.values()]
        .filter(
          (harvest) =>
            harvest.h3Cell === h3Cell && harvest.crop === crop && harvest.season === season
        )
        .map((harvest) => ({ ...harvest }));
    },
    async listGroups(): Promise<BenchmarkHarvestGroup[]> {
      const seen = new Map<string, BenchmarkHarvestGroup>();
      for (const harvest of items.values()) {
        seen.set(JSON.stringify([harvest.h3Cell, harvest.crop, harvest.season]), {
          h3Cell: harvest.h3Cell,
          crop: harvest.crop,
          season: harvest.season
        });
      }
      return [...seen.values()];
    },
    async removeForUser(userId: string): Promise<number> {
      let removed = 0;
      for (const [key, harvest] of items) {
        if (harvest.reporterUserId === userId) {
          items.delete(key);
          removed += 1;
        }
      }
      return removed;
    }
  };
}

export function createInMemoryBenchmarkSnapshotRepository(
  seed: BenchmarkSnapshot[] = []
): BenchmarkSnapshotRepository {
  const items = new Map<string, BenchmarkSnapshot>();
  const keyOf = (scopeKey: string, crop: string, season: string, metric: string): string =>
    JSON.stringify([scopeKey, crop, season, metric]);
  for (const snapshot of seed) {
    items.set(keyOf(snapshot.scopeKey, snapshot.crop, snapshot.season, snapshot.metric), {
      ...snapshot
    });
  }
  return {
    async upsert(snapshot: BenchmarkSnapshot): Promise<BenchmarkSnapshot> {
      items.set(keyOf(snapshot.scopeKey, snapshot.crop, snapshot.season, snapshot.metric), {
        ...snapshot
      });
      return { ...snapshot };
    },
    async get(
      scopeKey: string,
      crop: string,
      season: string,
      metric: 'yield_kg_per_ha'
    ): Promise<BenchmarkSnapshot | undefined> {
      const found = items.get(keyOf(scopeKey, crop, season, metric));
      return found ? { ...found } : undefined;
    },
    async listForCell(scopeKey: string): Promise<BenchmarkSnapshot[]> {
      return [...items.values()]
        .filter((snapshot) => snapshot.scopeKey === scopeKey)
        .map((snapshot) => ({ ...snapshot }));
    },
    async remove(
      scopeKey: string,
      crop: string,
      season: string,
      metric: 'yield_kg_per_ha'
    ): Promise<boolean> {
      return items.delete(keyOf(scopeKey, crop, season, metric));
    }
  };
}
