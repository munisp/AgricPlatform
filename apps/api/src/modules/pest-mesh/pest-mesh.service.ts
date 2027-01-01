import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { gridDisk, isValidCell, latLngToCell } from 'h3-js';
import { newId } from '../../common/async-repository.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import { PEST_MESH_REPORT_REPOSITORY } from '../../database/persistence.tokens.js';
import type {
  PestMeshReport,
  PestMeshReportRepository,
  PestMeshSeverity
} from '../../database/repositories/pest-mesh.repository.js';

/**
 * Wave AG6 innovation I1 — pest outbreak early-warning mesh.
 * Farmers report sightings; reports aggregate into H3 resolution-5 cells
 * (~250 km² — village scale). A cell crosses:
 *   'watch'    at >= 5 distinct reporters (14-day window)
 *   'outbreak' at >= 10 distinct reporters
 * The thresholds double as k-anonymity bounds: counts below 5 are NEVER
 * exposed (suppressed), so the mesh can never single out a farmer.
 * Crossing into 'outbreak' publishes exactly one domain event per crossing
 * (not per report) — subscribers (notifications fan-out) stay honest
 * about what triggered them.
 */

export const PEST_MESH_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
export const PEST_MESH_WATCH_REPORTERS = 5;
export const PEST_MESH_OUTBREAK_REPORTERS = 10;
export const PEST_MESH_RESOLUTION = 5;

export type PestMeshLevel = 'normal' | 'watch' | 'outbreak';

export interface PestMeshCellPestStatus {
  pestId: string;
  level: PestMeshLevel;
  /** Distinct reporters — null when suppressed by the k-anonymity floor. */
  reporters: number | null;
}

export interface ReportPestSightingInput {
  pestId: string;
  crop?: string;
  latitude: number;
  longitude: number;
  severity: PestMeshSeverity;
  note?: string;
}

function levelForReporters(reporters: number): PestMeshLevel {
  if (reporters >= PEST_MESH_OUTBREAK_REPORTERS) return 'outbreak';
  if (reporters >= PEST_MESH_WATCH_REPORTERS) return 'watch';
  return 'normal';
}

@Injectable()
export class PestMeshService {
  constructor(
    @Inject(PEST_MESH_REPORT_REPOSITORY)
    private readonly reports: PestMeshReportRepository,
    private readonly events: DomainEventsService
  ) {}

  private windowStartIso(now: Date): string {
    return new Date(now.getTime() - PEST_MESH_WINDOW_MS).toISOString();
  }

  private async cellLevel(h3Cell: string, pestId: string, now: Date): Promise<PestMeshLevel> {
    const reporters = await this.reports.distinctReporters(h3Cell, {
      pestId,
      sinceIso: this.windowStartIso(now)
    });
    return levelForReporters(reporters.length);
  }

  async reportSighting(
    reporterUserId: string,
    input: ReportPestSightingInput
  ): Promise<{ report: PestMeshReport; cell: string; cellLevel: PestMeshLevel }> {
    if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90) {
      throw new BadRequestException('latitude must be between -90 and 90');
    }
    if (!Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) {
      throw new BadRequestException('longitude must be between -180 and 180');
    }
    const pestId = input.pestId.trim();
    if (!pestId) {
      throw new BadRequestException('pestId is required');
    }
    const now = new Date();
    const h3Cell = latLngToCell(input.latitude, input.longitude, PEST_MESH_RESOLUTION);

    // Crossing detection: level before this report lands vs after. The
    // outbreak event fires only on the transition, never per report.
    const before = await this.cellLevel(h3Cell, pestId, now);
    const report: PestMeshReport = {
      id: newId('pest-report'),
      reporterUserId,
      pestId,
      ...(input.crop?.trim() ? { crop: input.crop.trim() } : {}),
      latitude: input.latitude,
      longitude: input.longitude,
      h3Cell,
      severity: input.severity,
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      reportedAt: now.toISOString(),
      createdAt: now.toISOString()
    };
    await this.reports.create(report);
    const after = await this.cellLevel(h3Cell, pestId, now);

    if (before !== 'outbreak' && after === 'outbreak') {
      await this.events.publish(
        'pestmesh.outbreak.declared',
        { h3Cell, pestId, windowDays: PEST_MESH_WINDOW_MS / 86_400_000 },
        reporterUserId
      );
    }
    return { report, cell: h3Cell, cellLevel: after };
  }

  /** Status of one point's cell, per pest, with k-anonymity suppression. */
  async cellStatus(
    latitude: number,
    longitude: number,
    pestId?: string
  ): Promise<{
    cell: string;
    windowDays: number;
    statuses: PestMeshCellPestStatus[];
  }> {
    const h3Cell = latLngToCell(latitude, longitude, PEST_MESH_RESOLUTION);
    const now = new Date();
    const reports = await this.reports.listForCell(h3Cell, {
      ...(pestId ? { pestId } : {}),
      sinceIso: this.windowStartIso(now)
    });
    const pestIds = [...new Set(reports.map((report) => report.pestId))].sort();
    const statuses: PestMeshCellPestStatus[] = [];
    for (const id of pestIds) {
      const reporters = await this.reports.distinctReporters(h3Cell, {
        pestId: id,
        sinceIso: this.windowStartIso(now)
      });
      statuses.push({
        pestId: id,
        level: levelForReporters(reporters.length),
        // k-anonymity: counts below the watch floor are never exposed.
        reporters: reporters.length >= PEST_MESH_WATCH_REPORTERS ? reporters.length : null
      });
    }
    return { cell: h3Cell, windowDays: PEST_MESH_WINDOW_MS / 86_400_000, statuses };
  }

  /** Watch/outbreak cells around a point (own cell + first ring). */
  async alertsNear(
    latitude: number,
    longitude: number
  ): Promise<{ cells: { h3Cell: string; pestId: string; level: PestMeshLevel }[] }> {
    const centre = latLngToCell(latitude, longitude, PEST_MESH_RESOLUTION);
    // h3 v4 gridDisk already includes the origin — dedupe defensively.
    const cells = [...new Set(gridDisk(centre, 1))].filter((cell) => isValidCell(cell));
    const now = new Date();
    const sinceIso = this.windowStartIso(now);
    const alerts: { h3Cell: string; pestId: string; level: PestMeshLevel }[] = [];
    for (const cell of cells) {
      const reports = await this.reports.listForCell(cell, { sinceIso });
      const pestIds = [...new Set(reports.map((report) => report.pestId))];
      for (const id of pestIds) {
        const reporters = await this.reports.distinctReporters(cell, { pestId: id, sinceIso });
        const level = levelForReporters(reporters.length);
        if (level !== 'normal') {
          alerts.push({ h3Cell: cell, pestId: id, level });
        }
      }
    }
    return { cells: alerts };
  }
}
