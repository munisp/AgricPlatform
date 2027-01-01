import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { FarmPlot } from '@agric-platform/shared';
import { DomainEventsService } from '../../core/domain-events.service.js';
import { createInMemoryFarmActivityRepository } from '../../database/repositories/farm-activity.repository.js';
import {
  createInMemoryCropPlantingRepository,
  createInMemoryFarmExpenseRepository,
  createInMemoryFarmPlotRepository,
  createInMemoryHarvestRecordRepository
} from '../../database/repositories/farms.repository.js';
import { createInMemoryOutboxRepository } from '../../database/repositories/outbox.repository.js';
import { assertValidActivity } from './farm-activities.js';
import { FarmsService } from './farms.service.js';

const owner = { id: 'farmer-1', roles: ['farmer'] } as never;
const intruder = { id: 'farmer-2', roles: ['farmer'] } as never;

const plot: FarmPlot = {
  id: 'plot-1',
  ownerUserId: 'farmer-1',
  name: 'Test Plot',
  state: 'Kaduna',
  lga: 'Zaria',
  centroidLat: 11.08,
  centroidLong: 7.72,
  sizeHectares: 2.5,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  version: 1
};

function freshService() {
  const activities = createInMemoryFarmActivityRepository();
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const svc = new FarmsService(
    audit as never,
    new DomainEventsService(createInMemoryOutboxRepository()),
    createInMemoryFarmPlotRepository([plot]),
    createInMemoryCropPlantingRepository(),
    createInMemoryHarvestRecordRepository(),
    createInMemoryFarmExpenseRepository(),
    undefined,
    undefined,
    undefined,
    activities
  );
  return { svc, activities };
}

const baseInput = {
  type: 'spraying' as const,
  activityDate: '2026-02-10',
  materials: [{ name: 'Glyphosate', quantity: 1.5, unit: 'litres' }]
};

describe('assertValidActivity', () => {
  it('accepts a well-formed activity', () => {
    expect(() => assertValidActivity(baseInput)).not.toThrow();
  });

  it('rejects an unknown type and a bad date', () => {
    expect(() => assertValidActivity({ ...baseInput, type: 'flying' as never })).toThrow(
      BadRequestException
    );
    expect(() => assertValidActivity({ ...baseInput, activityDate: 'not-a-date' })).toThrow(
      BadRequestException
    );
  });

  it('rejects nameless materials and negative quantities', () => {
    expect(() =>
      assertValidActivity({ ...baseInput, materials: [{ name: ' ' }] })
    ).toThrow(BadRequestException);
    expect(() =>
      assertValidActivity({ ...baseInput, materials: [{ name: 'Urea', quantity: -1 }] })
    ).toThrow(BadRequestException);
  });
});

describe('FarmsService activity log (wave AG4)', () => {
  it('requires authentication', async () => {
    const { svc } = freshService();
    await expect(svc.recordActivity(null, 'plot-1', baseInput)).rejects.toThrow(
      UnauthorizedException
    );
    await expect(svc.listActivities(null, 'plot-1')).rejects.toThrow(UnauthorizedException);
  });

  it('records an activity with honest default provenance', async () => {
    const { svc } = freshService();
    const { activity, replayed } = await svc.recordActivity(owner, 'plot-1', baseInput);
    expect(replayed).toBe(false);
    expect(activity.plotId).toBe('plot-1');
    expect(activity.source).toBe('manual');
    expect(activity.materials[0]).toMatchObject({ name: 'Glyphosate', quantity: 1.5 });
  });

  it('is idempotent on a client-supplied id (offline-queue replay)', async () => {
    const { svc } = freshService();
    const first = await svc.recordActivity(owner, 'plot-1', { ...baseInput, id: 'client-uuid-1' });
    const replay = await svc.recordActivity(owner, 'plot-1', { ...baseInput, id: 'client-uuid-1' });
    expect(replay.replayed).toBe(true);
    expect(replay.activity.id).toBe(first.activity.id);
    expect((await svc.listActivities(owner, 'plot-1')).length).toBe(1);
  });

  it('rejects a replayed id against a different plot', async () => {
    const { svc } = freshService();
    const otherPlot: FarmPlot = { ...plot, id: 'plot-2' };
    await (svc as never as { plots: { create(p: FarmPlot): Promise<FarmPlot> } }).plots.create(
      otherPlot
    );
    await svc.recordActivity(owner, 'plot-1', { ...baseInput, id: 'client-uuid-2' });
    await expect(
      svc.recordActivity(owner, 'plot-2', { ...baseInput, id: 'client-uuid-2' })
    ).rejects.toThrow(/different plot/);
  });

  it('scopes the log to the plot owner', async () => {
    const { svc } = freshService();
    await svc.recordActivity(owner, 'plot-1', baseInput);
    await expect(svc.listActivities(intruder, 'plot-1')).rejects.toThrow();
  });

  it('lists activities sorted by activity date with type filter', async () => {
    const { svc } = freshService();
    await svc.recordActivity(owner, 'plot-1', { ...baseInput, activityDate: '2026-02-12' });
    await svc.recordActivity(owner, 'plot-1', {
      ...baseInput,
      type: 'weeding',
      activityDate: '2026-02-08'
    });
    const all = await svc.listActivities(owner, 'plot-1');
    expect(all.map((a) => a.type)).toEqual(['weeding', 'spraying']);
    const spraying = await svc.listActivities(owner, 'plot-1', { type: 'spraying' });
    expect(spraying).toHaveLength(1);
  });
});
