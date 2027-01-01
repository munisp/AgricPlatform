import { describe, expect, it } from 'vitest';
import { createInMemoryOutboxRepository } from '../../database/repositories/outbox.repository.js';
import {
  createInMemoryBenchmarkHarvestRepository,
  createInMemoryBenchmarkSnapshotRepository
} from '../../database/repositories/benchmark.repository.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import { BENCHMARK_K_ANONYMITY, BenchmarksService } from './benchmarks.service.js';

/**
 * Wave AG6 innovation I3 — village benchmark: k-anonymity suppression,
 * percentile snapshots, rebuild deletion of sub-threshold groups.
 */

const ZARIA = { latitude: 11.08, longitude: 7.72 };

function build() {
  const harvests = createInMemoryBenchmarkHarvestRepository();
  const snapshots = createInMemoryBenchmarkSnapshotRepository();
  const outbox = createInMemoryOutboxRepository();
  const service = new BenchmarksService(harvests, snapshots, new DomainEventsService(outbox));
  return { service, harvests, snapshots, outbox };
}

async function contributeN(service: BenchmarksService, n: number, season = '2026-wet') {
  for (let i = 0; i < n; i += 1) {
    await service.contribute(`farmer-${i}`, {
      crop: 'maize',
      season,
      ...ZARIA,
      yieldKgPerHa: 1000 + i * 100 // 1000..1900 across 10 farmers
    });
  }
}

describe('BenchmarksService (wave AG6 I3)', () => {
  it('below the k floor, compare is honest: unavailable, no percentiles leak', async () => {
    const { service } = build();
    await contributeN(service, BENCHMARK_K_ANONYMITY - 1);
    await service.rebuild('admin-1');
    const comparison = await service.compare({
      crop: 'maize',
      season: '2026-wet',
      ...ZARIA
    });
    expect(comparison.available).toBe(false);
    expect(comparison.reason).toBe('insufficient_data');
    expect(comparison.snapshot).toBeUndefined();
  });

  it('at the k floor, rebuild publishes p25/p50/p75 and compare bands a yield', async () => {
    const { service } = build();
    await contributeN(service, BENCHMARK_K_ANONYMITY);
    const result = await service.rebuild('admin-1');
    expect(result.snapshotsWritten).toBe(1);
    expect(result.suppressedGroups).toBe(0);

    const comparison = await service.compare({
      crop: 'maize',
      season: '2026-wet',
      ...ZARIA,
      yieldKgPerHa: 1950
    });
    expect(comparison.available).toBe(true);
    expect(comparison.snapshot?.p50).toBeGreaterThan(0);
    expect(comparison.snapshot?.sampleSize).toBe(BENCHMARK_K_ANONYMITY);
    expect(comparison.band).toBe('above_p75');
  });

  it('bands classify below_p25 and p50_to_p75 correctly', async () => {
    const { service } = build();
    await contributeN(service, BENCHMARK_K_ANONYMITY);
    await service.rebuild('admin-1');
    const low = await service.compare({ crop: 'maize', season: '2026-wet', ...ZARIA, yieldKgPerHa: 500 });
    expect(low.band).toBe('below_p25');
    const mid = await service.compare({
      crop: 'maize',
      season: '2026-wet',
      ...ZARIA,
      // Snapshot percentiles for 1000..1900: p50 = 1400, p75 = 1600.
      yieldKgPerHa: 1500
    });
    expect(mid.band).toBe('p50_to_p75');
  });

  it('erasure shrinking a group under k deletes the stale snapshot on rebuild', async () => {
    const { service, harvests, snapshots } = build();
    await contributeN(service, BENCHMARK_K_ANONYMITY);
    await service.rebuild('admin-1');
    const cell = (await harvests.listGroups())[0].h3Cell;
    expect(await snapshots.listForCell(cell)).toHaveLength(1);

    // One farmer exercises erasure — group drops to 9 (< k).
    await harvests.removeForUser('farmer-0');
    const result = await service.rebuild('admin-1');
    expect(result.suppressedGroups).toBe(1);
    expect(result.snapshotsWritten).toBe(0);
    expect(await snapshots.listForCell(cell)).toHaveLength(0);
  });

  it('rebuild publishes a domain event when snapshots were written', async () => {
    const { service, outbox } = build();
    await contributeN(service, BENCHMARK_K_ANONYMITY);
    await service.rebuild('admin-1');
    const events = await outbox.list();
    expect(events.filter((e) => e.name === 'benchmarks.snapshots.rebuilt')).toHaveLength(1);
  });

  it('contribute rejects invalid yields and coordinates', async () => {
    const { service } = build();
    await expect(
      service.contribute('farmer-1', { crop: 'maize', season: '2026-wet', ...ZARIA, yieldKgPerHa: 0 })
    ).rejects.toThrow(/yieldKgPerHa/);
    await expect(
      service.contribute('farmer-1', {
        crop: 'maize',
        season: '2026-wet',
        latitude: 95,
        longitude: 0,
        yieldKgPerHa: 1200
      })
    ).rejects.toThrow(/latitude/);
  });
});
