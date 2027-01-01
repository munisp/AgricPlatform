import { NotFoundException } from '@nestjs/common';
import type pg from 'pg';
import type {
  BulkBuyPledge,
  BulkBuyPledgeRepository,
  BulkBuyPool,
  BulkBuyPoolRepository
} from './bulk-buy.repository.js';

/**
 * PostgreSQL implementation over marketplace.bulk_buy_pools and
 * marketplace.bulk_buy_pledges (infra/postgres/133_bulk_buy.sql).
 */
export function createPgBulkBuyPoolRepository(pool: pg.Pool): BulkBuyPoolRepository {
  function fromRow(row: Record<string, unknown>): BulkBuyPool {
    return {
      id: row.id as string,
      groupId: row.group_id as string,
      creatorUserId: row.creator_user_id as string,
      commodity: row.commodity as string,
      unit: row.unit as BulkBuyPool['unit'],
      targetQuantity: Number(row.target_quantity),
      deadlineAt: (row.deadline_at as Date).toISOString(),
      status: row.status as BulkBuyPool['status'],
      createdAt: (row.created_at as Date).toISOString(),
      updatedAt: (row.updated_at as Date).toISOString()
    };
  }

  const COLUMNS =
    'id, group_id, creator_user_id, commodity, unit, target_quantity, deadline_at, status, created_at, updated_at';

  async function getById(id: string): Promise<BulkBuyPool> {
    const result = await pool.query(
      `SELECT ${COLUMNS} FROM marketplace.bulk_buy_pools WHERE id = $1`,
      [id]
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    if (!row) {
      throw new NotFoundException(`Bulk-buy pool '${id}' not found`);
    }
    return fromRow(row);
  }

  return {
    async create(poolRow: BulkBuyPool): Promise<BulkBuyPool> {
      await pool.query(
        'INSERT INTO marketplace.bulk_buy_pools ' +
          '(id, group_id, creator_user_id, commodity, unit, target_quantity, deadline_at, status, created_at, updated_at) ' +
          'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        [
          poolRow.id,
          poolRow.groupId,
          poolRow.creatorUserId,
          poolRow.commodity,
          poolRow.unit,
          poolRow.targetQuantity,
          poolRow.deadlineAt,
          poolRow.status,
          poolRow.createdAt,
          poolRow.updatedAt
        ]
      );
      return poolRow;
    },
    getById,
    async update(
      id: string,
      patch: Partial<Omit<BulkBuyPool, 'id' | 'createdAt'>>
    ): Promise<BulkBuyPool> {
      const sets: string[] = [];
      const params: unknown[] = [id];
      const add = (column: string, value: unknown) => {
        params.push(value);
        sets.push(`${column} = $${params.length}`);
      };
      if (patch.groupId !== undefined) add('group_id', patch.groupId);
      if (patch.creatorUserId !== undefined) add('creator_user_id', patch.creatorUserId);
      if (patch.commodity !== undefined) add('commodity', patch.commodity);
      if (patch.unit !== undefined) add('unit', patch.unit);
      if (patch.targetQuantity !== undefined) add('target_quantity', patch.targetQuantity);
      if (patch.deadlineAt !== undefined) add('deadline_at', patch.deadlineAt);
      if (patch.status !== undefined) add('status', patch.status);
      if (patch.updatedAt !== undefined) add('updated_at', patch.updatedAt);
      if (sets.length === 0) {
        return getById(id);
      }
      const result = await pool.query(
        `UPDATE marketplace.bulk_buy_pools SET ${sets.join(', ')} WHERE id = $1 RETURNING ${COLUMNS}`,
        params
      );
      const row = result.rows[0] as Record<string, unknown> | undefined;
      if (!row) {
        throw new NotFoundException(`Bulk-buy pool '${id}' not found`);
      }
      return fromRow(row);
    },
    async listForGroup(groupId: string): Promise<BulkBuyPool[]> {
      const result = await pool.query(
        `SELECT ${COLUMNS} FROM marketplace.bulk_buy_pools WHERE group_id = $1 ORDER BY created_at DESC`,
        [groupId]
      );
      return result.rows.map(fromRow);
    }
  };
}

export function createPgBulkBuyPledgeRepository(pool: pg.Pool): BulkBuyPledgeRepository {
  function fromRow(row: Record<string, unknown>): BulkBuyPledge {
    return {
      id: row.id as string,
      poolId: row.pool_id as string,
      userId: row.user_id as string,
      quantity: Number(row.quantity),
      createdAt: (row.created_at as Date).toISOString(),
      updatedAt: (row.updated_at as Date).toISOString()
    };
  }

  return {
    async upsert(pledge: BulkBuyPledge): Promise<BulkBuyPledge> {
      await pool.query(
        'INSERT INTO marketplace.bulk_buy_pledges (id, pool_id, user_id, quantity, created_at, updated_at) ' +
          'VALUES ($1, $2, $3, $4, $5, $6) ' +
          'ON CONFLICT (pool_id, user_id) DO UPDATE SET ' +
          'quantity = EXCLUDED.quantity, updated_at = EXCLUDED.updated_at',
        [pledge.id, pledge.poolId, pledge.userId, pledge.quantity, pledge.createdAt, pledge.updatedAt]
      );
      return pledge;
    },
    async listForPool(poolId: string): Promise<BulkBuyPledge[]> {
      const result = await pool.query(
        'SELECT id, pool_id, user_id, quantity, created_at, updated_at ' +
          'FROM marketplace.bulk_buy_pledges WHERE pool_id = $1 ORDER BY created_at ASC',
        [poolId]
      );
      return result.rows.map(fromRow);
    },
    async remove(poolId: string, userId: string): Promise<boolean> {
      const result = await pool.query(
        'DELETE FROM marketplace.bulk_buy_pledges WHERE pool_id = $1 AND user_id = $2',
        [poolId, userId]
      );
      return (result.rowCount ?? 0) > 0;
    },
    async removeForUser(userId: string): Promise<number> {
      const result = await pool.query(
        'DELETE FROM marketplace.bulk_buy_pledges WHERE user_id = $1',
        [userId]
      );
      return result.rowCount ?? 0;
    }
  };
}
