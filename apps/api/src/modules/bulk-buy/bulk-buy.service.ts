import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import type { User } from '@agric-platform/shared';
import { newId } from '../../common/async-repository.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import {
  BULK_BUY_PLEDGE_REPOSITORY,
  BULK_BUY_POOL_REPOSITORY,
  BUYER_GROUP_MEMBERSHIP_REPOSITORY,
  BUYER_GROUP_REPOSITORY
} from '../../database/persistence.tokens.js';
import type {
  BulkBuyPool,
  BulkBuyPoolRepository,
  BulkBuyPledge,
  BulkBuyPledgeRepository,
  BulkBuyUnit
} from '../../database/repositories/bulk-buy.repository.js';
import type {
  BuyerGroupMembershipRepository,
  BuyerGroupRepository
} from '../../database/repositories/commerce-depth.repository.js';

/**
 * Wave AG6 innovation I4 — group bulk-buy pools.
 * A buyer group pools input pledges (seed, fertiliser, feed) toward a
 * bulk-discount quantity. PLEDGES ARE COMMITMENTS ONLY — this module
 * moves NO money; when a pool fills, the group places a real order
 * through the existing marketplace order/escrow flows. The on-target
 * domain event lets notifications tell members the pool filled.
 */

export interface BulkBuyPoolView {
  pool: BulkBuyPool;
  pledgedTotal: number;
  remainingToTarget: number;
  progressPct: number;
  pledgeCount: number;
}

export interface CreateBulkBuyPoolInput {
  groupId: string;
  commodity: string;
  unit: BulkBuyUnit;
  targetQuantity: number;
  deadlineAt: string;
}

@Injectable()
export class BulkBuyService {
  constructor(
    @Inject(BULK_BUY_POOL_REPOSITORY) private readonly pools: BulkBuyPoolRepository,
    @Inject(BULK_BUY_PLEDGE_REPOSITORY) private readonly pledges: BulkBuyPledgeRepository,
    @Inject(BUYER_GROUP_REPOSITORY) private readonly groups: BuyerGroupRepository,
    @Inject(BUYER_GROUP_MEMBERSHIP_REPOSITORY)
    private readonly memberships: BuyerGroupMembershipRepository,
    private readonly events: DomainEventsService
  ) {}

  private async assertMember(groupId: string, userId: string): Promise<void> {
    const membership = await this.memberships.find({ groupId, userId });
    if (membership.length === 0) {
      throw new ForbiddenException('Only group members can join a bulk-buy pool');
    }
  }

  private async view(pool: BulkBuyPool): Promise<BulkBuyPoolView> {
    const pledges = await this.pledges.listForPool(pool.id);
    const pledgedTotal = pledges.reduce((sum, pledge) => sum + pledge.quantity, 0);
    return {
      pool,
      pledgedTotal,
      remainingToTarget: Math.max(0, pool.targetQuantity - pledgedTotal),
      progressPct: Math.min(100, Math.round((pledgedTotal / pool.targetQuantity) * 100)),
      pledgeCount: pledges.length
    };
  }

  async createPool(actor: User, input: CreateBulkBuyPoolInput): Promise<BulkBuyPoolView> {
    const group = await this.groups.getById(input.groupId).catch(() => {
      throw new NotFoundException(`Buyer group '${input.groupId}' not found`);
    });
    if (!group.isActive) {
      throw new BadRequestException('The buyer group is not active');
    }
    await this.assertMember(input.groupId, actor.id);
    const commodity = input.commodity.trim().toLowerCase();
    if (!commodity) {
      throw new BadRequestException('commodity is required');
    }
    if (!Number.isFinite(input.targetQuantity) || input.targetQuantity <= 0) {
      throw new BadRequestException('targetQuantity must be a positive number');
    }
    if (!Number.isFinite(Date.parse(input.deadlineAt))) {
      throw new BadRequestException('deadlineAt must be an ISO date-time');
    }
    if (Date.parse(input.deadlineAt) <= Date.now()) {
      throw new BadRequestException('deadlineAt must be in the future');
    }
    const now = new Date().toISOString();
    const pool: BulkBuyPool = {
      id: newId('bulk-pool'),
      groupId: input.groupId,
      creatorUserId: actor.id,
      commodity,
      unit: input.unit,
      targetQuantity: input.targetQuantity,
      deadlineAt: input.deadlineAt,
      status: 'open',
      createdAt: now,
      updatedAt: now
    };
    await this.pools.create(pool);
    await this.events.publish(
      'bulkbuy.pool.created',
      { poolId: pool.id, groupId: pool.groupId, commodity: pool.commodity },
      actor.id
    );
    return this.view(pool);
  }

  /** Insert or update the caller's pledge; fires the on-target event once. */
  async pledge(
    actor: User,
    poolId: string,
    quantity: number
  ): Promise<{ pledge: BulkBuyPledge; view: BulkBuyPoolView }> {
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('quantity must be a positive number');
    }
    const pool = await this.pools.getById(poolId);
    await this.assertMember(pool.groupId, actor.id);
    if (pool.status !== 'open') {
      throw new BadRequestException(`Pool is '${pool.status}' — pledges are closed`);
    }
    if (Date.parse(pool.deadlineAt) <= Date.now()) {
      throw new BadRequestException('Pool deadline has passed — pledges are closed');
    }
    const now = new Date().toISOString();
    const pledge: BulkBuyPledge = {
      id: newId('bulk-pledge'),
      poolId,
      userId: actor.id,
      quantity,
      createdAt: now,
      updatedAt: now
    };
    await this.pledges.upsert(pledge);
    const view = await this.view(pool);
    if (view.pledgedTotal >= pool.targetQuantity && pool.status === 'open') {
      const updated = await this.pools.update(pool.id, {
        status: 'target_reached',
        updatedAt: now
      });
      await this.events.publish(
        'bulkbuy.pool.target_reached',
        {
          poolId: pool.id,
          groupId: pool.groupId,
          commodity: pool.commodity,
          pledgedTotal: view.pledgedTotal
        },
        actor.id
      );
      return { pledge, view: await this.view(updated) };
    }
    return { pledge, view };
  }

  /** Withdraw the caller's own pledge (open pools only). */
  async withdraw(actor: User, poolId: string): Promise<{ removed: boolean }> {
    const pool = await this.pools.getById(poolId);
    if (pool.status !== 'open') {
      throw new BadRequestException(`Pool is '${pool.status}' — pledges are locked`);
    }
    return { removed: await this.pledges.remove(poolId, actor.id) };
  }

  /** Close a pool (creator or admin). A filled pool closes as 'closed'. */
  async close(actor: User, poolId: string): Promise<BulkBuyPoolView> {
    const pool = await this.pools.getById(poolId);
    if (pool.creatorUserId !== actor.id && !actor.roles.includes('admin')) {
      throw new ForbiddenException('Only the pool creator or an admin can close a pool');
    }
    if (pool.status === 'closed' || pool.status === 'cancelled') {
      return this.view(pool);
    }
    const updated = await this.pools.update(poolId, {
      status: 'closed',
      updatedAt: new Date().toISOString()
    });
    await this.events.publish(
      'bulkbuy.pool.closed',
      { poolId, groupId: pool.groupId },
      actor.id
    );
    return this.view(updated);
  }

  async getPool(poolId: string): Promise<BulkBuyPoolView> {
    return this.view(await this.pools.getById(poolId));
  }

  async listForGroup(actor: User, groupId: string): Promise<BulkBuyPoolView[]> {
    await this.assertMember(groupId, actor.id);
    const pools = await this.pools.listForGroup(groupId);
    const views: BulkBuyPoolView[] = [];
    for (const pool of pools) {
      views.push(await this.view(pool));
    }
    return views;
  }
}
