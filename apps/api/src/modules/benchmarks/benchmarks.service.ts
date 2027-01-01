import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { latLngToCell } from 'h3-js';
import { newId } from '../../common/async-repository.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import {
  BENCHMARK_HARVEST_REPOSITORY,
  BENCHMARK_SNAPSHOT_REPOSITORY
} from '../../database/persistence.tokens.js';
import type {
  BenchmarkHarvestRepository,
  BenchmarkSnapshot,
  BenchmarkSnapshotRepository
} from '../../database/repositories/benchmark.repository.js';

/**
 * Wave AG6 innovation I3 — village benchmark.
 * Farmers contribute harvest yields; a rebuild aggregates them into
 * p25/p50/p75 snapshots per H3 resolution-5 cell x crop x season.
 * Privacy doctrine: a snapshot exists ONLY when at least K distinct
 * farmers contributed (default 10). Below the floor the group is
 * suppressed — no row, and any stale snapshot is deleted on rebuild, so
 * the API can never serve a near-individual figure.
 */

export const BENCHMARK_K_ANONYMITY = 10;
export const BENCHMARK_RESOLUTION = 5;

export type BenchmarkBand = 'below_p25' | 'p25_to_p50' | 'p50_to_p75' | 'above_p75';

export interface BenchmarkComparison {
  available: boolean;
  reason?: 'insufficient_data';
  snapshot?: {
    crop: string;
    season: string;
    p25: number;
    p50: number;
    p75: number;
    sampleSize: number;
    rebuiltAt: string;
  };
  /** Present only when the caller supplied their own yield. */
  band?: BenchmarkBand;
}

export interface ContributeHarvestInput {
  crop: string;
  season: string;
  latitude: number;
  longitude: number;
  yieldKgPerHa: number;
}

function percentile(sorted: number[], q: number): number {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return sorted[index];
}

@Injectable()
export class BenchmarksService {
  constructor(
    @Inject(BENCHMARK_HARVEST_REPOSITORY)
    private readonly harvests: BenchmarkHarvestRepository,
    @Inject(BENCHMARK_SNAPSHOT_REPOSITORY)
    private readonly snapshots: BenchmarkSnapshotRepository,
    private readonly events: DomainEventsService
  ) {}

  async contribute(
    reporterUserId: string,
    input: ContributeHarvestInput
  ): Promise<{ recorded: boolean; contributorsInCell: number; snapshotAt: number }> {
    const crop = input.crop.trim().toLowerCase();
    const season = input.season.trim();
    if (!crop || !season) {
      throw new BadRequestException('crop and season are required');
    }
    if (!Number.isFinite(input.yieldKgPerHa) || input.yieldKgPerHa <= 0) {
      throw new BadRequestException('yieldKgPerHa must be a positive number');
    }
    if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90) {
      throw new BadRequestException('latitude must be between -90 and 90');
    }
    if (!Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) {
      throw new BadRequestException('longitude must be between -180 and 180');
    }
    const now = new Date().toISOString();
    const h3Cell = latLngToCell(input.latitude, input.longitude, BENCHMARK_RESOLUTION);
    await this.harvests.create({
      id: newId('benchmark-harvest'),
      reporterUserId,
      crop,
      season,
      h3Cell,
      yieldKgPerHa: input.yieldKgPerHa,
      reportedAt: now,
      createdAt: now
    });
    const harvests = await this.harvests.listForCellCropSeason(h3Cell, crop, season);
    const contributors = new Set(harvests.map((harvest) => harvest.reporterUserId)).size;
    return {
      recorded: true,
      contributorsInCell: contributors,
      snapshotAt: BENCHMARK_K_ANONYMITY
    };
  }

  /**
   * Rebuild every (cell, crop, season) snapshot from contributed harvests.
   * Groups below the k floor are suppressed — including deleting a stale
   * snapshot whose group dropped under the floor (erasure fan-out can
   * shrink a group after it was published).
   */
  async rebuild(
    actorUserId: string
  ): Promise<{ snapshotsWritten: number; suppressedGroups: number }> {
    const groups = await this.harvests.listGroups();
    let written = 0;
    let suppressed = 0;
    for (const group of groups) {
      const harvests = await this.harvests.listForCellCropSeason(
        group.h3Cell,
        group.crop,
        group.season
      );
      const distinctReporters = new Set(harvests.map((harvest) => harvest.reporterUserId)).size;
      if (distinctReporters < BENCHMARK_K_ANONYMITY) {
        suppressed += 1;
        await this.snapshots.remove(group.h3Cell, group.crop, group.season, 'yield_kg_per_ha');
        continue;
      }
      const yields = harvests.map((harvest) => harvest.yieldKgPerHa).sort((a, b) => a - b);
      const now = new Date().toISOString();
      const snapshot: BenchmarkSnapshot = {
        id: newId('benchmark-snapshot'),
        scopeType: 'h3_cell',
        scopeKey: group.h3Cell,
        crop: group.crop,
        season: group.season,
        metric: 'yield_kg_per_ha',
        p25: percentile(yields, 0.25),
        p50: percentile(yields, 0.5),
        p75: percentile(yields, 0.75),
        sampleSize: harvests.length,
        rebuiltAt: now,
        createdAt: now
      };
      await this.snapshots.upsert(snapshot);
      written += 1;
    }
    if (written > 0) {
      await this.events.publish(
        'benchmarks.snapshots.rebuilt',
        { snapshotsWritten: written, suppressedGroups: suppressed },
        actorUserId
      );
    }
    return { snapshotsWritten: written, suppressedGroups: suppressed };
  }

  /** Compare the caller's yield against the cell snapshot (if published). */
  async compare(input: {
    crop: string;
    season: string;
    latitude: number;
    longitude: number;
    yieldKgPerHa?: number;
  }): Promise<BenchmarkComparison> {
    const h3Cell = latLngToCell(input.latitude, input.longitude, BENCHMARK_RESOLUTION);
    const snapshot = await this.snapshots.get(
      h3Cell,
      input.crop.trim().toLowerCase(),
      input.season.trim(),
      'yield_kg_per_ha'
    );
    if (!snapshot) {
      // Suppressed or never built — indistinguishable by design.
      return { available: false, reason: 'insufficient_data' };
    }
    const result: BenchmarkComparison = {
      available: true,
      snapshot: {
        crop: snapshot.crop,
        season: snapshot.season,
        p25: snapshot.p25,
        p50: snapshot.p50,
        p75: snapshot.p75,
        sampleSize: snapshot.sampleSize,
        rebuiltAt: snapshot.rebuiltAt
      }
    };
    if (input.yieldKgPerHa !== undefined && Number.isFinite(input.yieldKgPerHa)) {
      result.band =
        input.yieldKgPerHa < snapshot.p25
          ? 'below_p25'
          : input.yieldKgPerHa < snapshot.p50
            ? 'p25_to_p50'
            : input.yieldKgPerHa < snapshot.p75
              ? 'p50_to_p75'
              : 'above_p75';
    }
    return result;
  }
}
