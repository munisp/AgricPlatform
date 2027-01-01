import { NotFoundException } from '@nestjs/common';

/**
 * Wave AG6 innovation I4 — group bulk-buy pool repositories.
 * Pools aggregate member pledges toward a bulk-discount quantity target.
 * PLEDGES ARE COMMITMENTS ONLY: no money moves here; settlement stays
 * with the existing marketplace order/escrow flows after a pool fills.
 */

export type BulkBuyUnit = 'kg' | 'bag50' | 'litre' | 'unit';
export type BulkBuyPoolStatus = 'open' | 'target_reached' | 'closed' | 'cancelled';

export interface BulkBuyPool {
  id: string;
  groupId: string;
  creatorUserId: string;
  commodity: string;
  unit: BulkBuyUnit;
  targetQuantity: number;
  deadlineAt: string;
  status: BulkBuyPoolStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BulkBuyPledge {
  id: string;
  poolId: string;
  userId: string;
  quantity: number;
  createdAt: string;
  updatedAt: string;
}

export interface BulkBuyPoolRepository {
  create(pool: BulkBuyPool): Promise<BulkBuyPool>;
  getById(id: string): Promise<BulkBuyPool>;
  update(id: string, patch: Partial<Omit<BulkBuyPool, 'id' | 'createdAt'>>): Promise<BulkBuyPool>;
  listForGroup(groupId: string): Promise<BulkBuyPool[]>;
}

export interface BulkBuyPledgeRepository {
  /** Insert or replace keyed on (poolId, userId). */
  upsert(pledge: BulkBuyPledge): Promise<BulkBuyPledge>;
  listForPool(poolId: string): Promise<BulkBuyPledge[]>;
  remove(poolId: string, userId: string): Promise<boolean>;
  /** Erasure fan-out: drop every pledge belonging to one user. */
  removeForUser(userId: string): Promise<number>;
}

export function createInMemoryBulkBuyPoolRepository(
  seed: BulkBuyPool[] = []
): BulkBuyPoolRepository {
  const items = new Map<string, BulkBuyPool>();
  for (const pool of seed) {
    items.set(pool.id, { ...pool });
  }
  return {
    async create(pool: BulkBuyPool): Promise<BulkBuyPool> {
      items.set(pool.id, { ...pool });
      return { ...pool };
    },
    async getById(id: string): Promise<BulkBuyPool> {
      const found = items.get(id);
      if (!found) {
        throw new NotFoundException(`Bulk-buy pool '${id}' not found`);
      }
      return { ...found };
    },
    async update(
      id: string,
      patch: Partial<Omit<BulkBuyPool, 'id' | 'createdAt'>>
    ): Promise<BulkBuyPool> {
      const found = items.get(id);
      if (!found) {
        throw new NotFoundException(`Bulk-buy pool '${id}' not found`);
      }
      const next = { ...found, ...patch };
      items.set(id, next);
      return { ...next };
    },
    async listForGroup(groupId: string): Promise<BulkBuyPool[]> {
      return [...items.values()]
        .filter((pool) => pool.groupId === groupId)
        .map((pool) => ({ ...pool }));
    }
  };
}

export function createInMemoryBulkBuyPledgeRepository(
  seed: BulkBuyPledge[] = []
): BulkBuyPledgeRepository {
  const items = new Map<string, BulkBuyPledge>();
  const keyOf = (poolId: string, userId: string): string => JSON.stringify([poolId, userId]);
  for (const pledge of seed) {
    items.set(keyOf(pledge.poolId, pledge.userId), { ...pledge });
  }
  return {
    async upsert(pledge: BulkBuyPledge): Promise<BulkBuyPledge> {
      items.set(keyOf(pledge.poolId, pledge.userId), { ...pledge });
      return { ...pledge };
    },
    async listForPool(poolId: string): Promise<BulkBuyPledge[]> {
      return [...items.values()]
        .filter((pledge) => pledge.poolId === poolId)
        .map((pledge) => ({ ...pledge }));
    },
    async remove(poolId: string, userId: string): Promise<boolean> {
      return items.delete(keyOf(poolId, userId));
    },
    async removeForUser(userId: string): Promise<number> {
      let removed = 0;
      for (const [key, pledge] of items) {
        if (pledge.userId === userId) {
          items.delete(key);
          removed += 1;
        }
      }
      return removed;
    }
  };
}
