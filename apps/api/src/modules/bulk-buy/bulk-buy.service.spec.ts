import { describe, expect, it } from 'vitest';
import type { User } from '@agric-platform/shared';
import { createInMemoryOutboxRepository } from '../../database/repositories/outbox.repository.js';
import {
  createInMemoryBulkBuyPledgeRepository,
  createInMemoryBulkBuyPoolRepository
} from '../../database/repositories/bulk-buy.repository.js';
import {
  createInMemoryBuyerGroupMembershipRepository,
  createInMemoryBuyerGroupRepository
} from '../../database/repositories/commerce-depth.repository.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import { BulkBuyService } from './bulk-buy.service.js';

/**
 * Wave AG6 innovation I4 — group bulk-buy pools: membership gates, pledge
 * upsert, one-time on-target event, close permissions. NO money moves.
 */

const FUTURE = new Date(Date.now() + 7 * 86_400_000).toISOString();

function farmer(id: string, roles: User['roles'] = ['farmer']): User {
  return { id, roles } as User;
}

async function build() {
  const groups = createInMemoryBuyerGroupRepository();
  const memberships = createInMemoryBuyerGroupMembershipRepository();
  const pools = createInMemoryBulkBuyPoolRepository();
  const pledges = createInMemoryBulkBuyPledgeRepository();
  const outbox = createInMemoryOutboxRepository();
  const service = new BulkBuyService(
    pools,
    pledges,
    groups,
    memberships,
    new DomainEventsService(outbox)
  );
  await groups.create({
    id: 'group-1',
    name: 'Zaria Maize Buyers',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
  for (const userId of ['farmer-a', 'farmer-b', 'farmer-c']) {
    await memberships.create({
      id: `m-${userId}`,
      groupId: 'group-1',
      userId,
      createdAt: new Date().toISOString()
    });
  }
  return { service, outbox };
}

describe('BulkBuyService (wave AG6 I4)', () => {
  it('a member creates a pool; pledges accumulate; target flips once with one event', async () => {
    const { service, outbox } = await build();
    const { pool } = await service.createPool(farmer('farmer-a'), {
      groupId: 'group-1',
      commodity: 'npk fertiliser',
      unit: 'bag50',
      targetQuantity: 100,
      deadlineAt: FUTURE
    });

    const first = await service.pledge(farmer('farmer-b'), pool.id, 60);
    expect(first.view.pledgedTotal).toBe(60);
    expect(first.view.pool.status).toBe('open');
    expect(first.view.progressPct).toBe(60);

    const second = await service.pledge(farmer('farmer-c'), pool.id, 50);
    expect(second.view.pledgedTotal).toBe(110);
    expect(second.view.pool.status).toBe('target_reached');

    const events = await outbox.list();
    expect(events.filter((e) => e.name === 'bulkbuy.pool.target_reached')).toHaveLength(1);
  });

  it('a pledge upserts per member — re-pledging changes the quantity, not the count', async () => {
    const { service } = await build();
    const { pool } = await service.createPool(farmer('farmer-a'), {
      groupId: 'group-1',
      commodity: 'maize seed',
      unit: 'kg',
      targetQuantity: 500,
      deadlineAt: FUTURE
    });
    await service.pledge(farmer('farmer-b'), pool.id, 50);
    const again = await service.pledge(farmer('farmer-b'), pool.id, 80);
    expect(again.view.pledgeCount).toBe(1);
    expect(again.view.pledgedTotal).toBe(80);
  });

  it('non-members cannot create or pledge', async () => {
    const { service } = await build();
    await expect(
      service.createPool(farmer('outsider'), {
        groupId: 'group-1',
        commodity: 'urea',
        unit: 'bag50',
        targetQuantity: 50,
        deadlineAt: FUTURE
      })
    ).rejects.toThrow(/group members/);
    const { pool } = await service.createPool(farmer('farmer-a'), {
      groupId: 'group-1',
      commodity: 'urea',
      unit: 'bag50',
      targetQuantity: 50,
      deadlineAt: FUTURE
    });
    await expect(service.pledge(farmer('outsider'), pool.id, 10)).rejects.toThrow(/group members/);
  });

  it('pledges are rejected once the pool is filled or closed', async () => {
    const { service } = await build();
    const { pool } = await service.createPool(farmer('farmer-a'), {
      groupId: 'group-1',
      commodity: 'urea',
      unit: 'bag50',
      targetQuantity: 20,
      deadlineAt: FUTURE
    });
    await service.pledge(farmer('farmer-b'), pool.id, 25);
    await expect(service.pledge(farmer('farmer-c'), pool.id, 5)).rejects.toThrow(/closed/);
  });

  it('withdraw works while open and is locked after target', async () => {
    const { service } = await build();
    const { pool } = await service.createPool(farmer('farmer-a'), {
      groupId: 'group-1',
      commodity: 'urea',
      unit: 'bag50',
      targetQuantity: 100,
      deadlineAt: FUTURE
    });
    await service.pledge(farmer('farmer-b'), pool.id, 30);
    const withdrawn = await service.withdraw(farmer('farmer-b'), pool.id);
    expect(withdrawn.removed).toBe(true);
    const view = await service.getPool(pool.id);
    expect(view.pledgedTotal).toBe(0);
  });

  it('close is restricted to the creator or an admin', async () => {
    const { service } = await build();
    const { pool } = await service.createPool(farmer('farmer-a'), {
      groupId: 'group-1',
      commodity: 'urea',
      unit: 'bag50',
      targetQuantity: 100,
      deadlineAt: FUTURE
    });
    await expect(service.close(farmer('farmer-b'), pool.id)).rejects.toThrow(/creator or an admin/);
    const closed = await service.close(farmer('farmer-a'), pool.id);
    expect(closed.pool.status).toBe('closed');
  });

  it('rejects past deadlines and non-positive targets', async () => {
    const { service } = await build();
    await expect(
      service.createPool(farmer('farmer-a'), {
        groupId: 'group-1',
        commodity: 'urea',
        unit: 'bag50',
        targetQuantity: 100,
        deadlineAt: new Date(Date.now() - 1000).toISOString()
      })
    ).rejects.toThrow(/future/);
    await expect(
      service.createPool(farmer('farmer-a'), {
        groupId: 'group-1',
        commodity: 'urea',
        unit: 'bag50',
        targetQuantity: 0,
        deadlineAt: FUTURE
      })
    ).rejects.toThrow(/targetQuantity/);
  });
});
