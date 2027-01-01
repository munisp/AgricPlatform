import { describe, expect, it } from 'vitest';
import { createInMemoryOutboxRepository } from '../../database/repositories/outbox.repository.js';
import { createInMemoryPestMeshReportRepository } from '../../database/repositories/pest-mesh.repository.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import {
  PEST_MESH_OUTBREAK_REPORTERS,
  PEST_MESH_WATCH_REPORTERS,
  PestMeshService
} from './pest-mesh.service.js';

/**
 * Wave AG6 innovation I1 — pest mesh: watch/outbreak thresholds,
 * one-event-per-crossing, k-anonymity suppression, ring alerts.
 */

const ZARIA = { latitude: 11.08, longitude: 7.72 };

function build() {
  const reports = createInMemoryPestMeshReportRepository();
  const outbox = createInMemoryOutboxRepository();
  const events = new DomainEventsService(outbox);
  const service = new PestMeshService(reports, events);
  return { service, reports, outbox };
}

async function reportN(service: PestMeshService, n: number, prefix: string) {
  for (let i = 0; i < n; i += 1) {
    await service.reportSighting(`${prefix}-${i}`, {
      pestId: 'fall-armyworm',
      ...ZARIA,
      severity: 'moderate'
    });
  }
}

describe('PestMeshService (wave AG6 I1)', () => {
  it('single report: cell level stays normal, count is k-suppressed', async () => {
    const { service } = build();
    const result = await service.reportSighting('user-1', {
      pestId: 'fall-armyworm',
      ...ZARIA,
      severity: 'high'
    });
    expect(result.cellLevel).toBe('normal');
    const status = await service.cellStatus(ZARIA.latitude, ZARIA.longitude);
    expect(status.statuses).toHaveLength(1);
    expect(status.statuses[0].level).toBe('normal');
    expect(status.statuses[0].reporters).toBeNull(); // < 5 — never exposed
  });

  it(`${PEST_MESH_WATCH_REPORTERS} distinct reporters cross the cell into watch`, async () => {
    const { service } = build();
    await reportN(service, PEST_MESH_WATCH_REPORTERS, 'watcher');
    const status = await service.cellStatus(ZARIA.latitude, ZARIA.longitude, 'fall-armyworm');
    expect(status.statuses[0].level).toBe('watch');
    expect(status.statuses[0].reporters).toBe(PEST_MESH_WATCH_REPORTERS);
  });

  it('the same farmer reporting twice counts once (distinct reporters)', async () => {
    const { service } = build();
    for (let i = 0; i < PEST_MESH_OUTBREAK_REPORTERS; i += 1) {
      await service.reportSighting('same-farmer', {
        pestId: 'fall-armyworm',
        ...ZARIA,
        severity: 'high'
      });
    }
    const status = await service.cellStatus(ZARIA.latitude, ZARIA.longitude, 'fall-armyworm');
    expect(status.statuses[0].level).toBe('normal');
    expect(status.statuses[0].reporters).toBeNull();
  });

  it(`${PEST_MESH_OUTBREAK_REPORTERS} distinct reporters declare an outbreak — event fires exactly once`, async () => {
    const { service, outbox } = build();
    await reportN(service, PEST_MESH_OUTBREAK_REPORTERS, 'reporter');
    const status = await service.cellStatus(ZARIA.latitude, ZARIA.longitude, 'fall-armyworm');
    expect(status.statuses[0].level).toBe('outbreak');
    let events = await outbox.list();
    expect(events.filter((e) => e.name === 'pestmesh.outbreak.declared')).toHaveLength(1);

    // More reports past the threshold: still exactly one event (crossing, not per-report).
    await reportN(service, 3, 'late');
    events = await outbox.list();
    expect(events.filter((e) => e.name === 'pestmesh.outbreak.declared')).toHaveLength(1);
  });

  it('alertsNear lists watch/outbreak cells in the ring and omits normal ones', async () => {
    const { service } = build();
    await reportN(service, PEST_MESH_WATCH_REPORTERS, 'ringer');
    const alerts = await service.alertsNear(ZARIA.latitude, ZARIA.longitude);
    expect(alerts.cells).toHaveLength(1);
    expect(alerts.cells[0].level).toBe('watch');
    expect(alerts.cells[0].pestId).toBe('fall-armyworm');
  });

  it('rejects invalid coordinates and blank pest ids', async () => {
    const { service } = build();
    await expect(
      service.reportSighting('user-1', { pestId: 'x', latitude: 91, longitude: 0, severity: 'low' })
    ).rejects.toThrow(/latitude/);
    await expect(
      service.reportSighting('user-1', { pestId: '  ', ...ZARIA, severity: 'low' })
    ).rejects.toThrow(/pestId/);
  });
});
