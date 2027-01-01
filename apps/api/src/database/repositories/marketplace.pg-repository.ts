import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type pg from 'pg';
import type { MarketplaceListing, Order, OrderExtension } from '@agric-platform/shared';
import type { OrderReview } from '../seed-data.js';
import type { DomainEvent } from '../../core/domain-events.service.js';
import {
  composeWhere,
  eq,
  ilike,
  mapPgError,
  PgRepositoryBase,
  type WhereClause
} from '../pg/pg-repository.base.js';
import { listingMapper, orderMapper, reviewMapper } from '../pg/row-mappers.js';
import { orderExtensionMapper, promotionRedemptionMapper } from '../pg/commerce-mappers.js';
import type { ListingCriteria, ListingRepository } from './listing.repository.js';
import type {
  AtomicListingCheckoutRepository,
  OrderCriteria,
  PlaceOrderPromotionInput
} from './order.repository.js';
import type { ReviewCriteria, ReviewRepository } from './review.repository.js';

export function listingCriteriaSql(criteria: ListingCriteria): WhereClause {
  return composeWhere(
    eq('kind', criteria.kind),
    eq('location_state', criteria.state),
    eq('crop', criteria.crop),
    criteria.active === undefined ? null : eq('is_active', criteria.active),
    ilike('title', criteria.q)
  );
}

export class PgListingRepository
  extends PgRepositoryBase<MarketplaceListing, ListingCriteria>
  implements ListingRepository
{
  constructor(pool: pg.Pool) {
    super(pool, {
      table: 'marketplace.listings',
      mapper: listingMapper,
      criteria: listingCriteriaSql
    });
  }

  async activeListingCount(): Promise<number> {
    return this.count({ active: true });
  }

  /** Atomic stock increment (Wave M cancel-with-restock / RMA restock). */
  async restock(id: string, quantity: number): Promise<MarketplaceListing> {
    const result = await this.pool.query(
      `UPDATE marketplace.listings
          SET quantity = quantity + $2
        WHERE id = $1
        RETURNING ${listingMapper.columns.join(', ')}`,
      [id, quantity]
    );
    if (!result.rows[0]) {
      throw new NotFoundException(`Resource with id '${id}' not found`);
    }
    return listingMapper.fromRow(result.rows[0]);
  }
}

/**
 * Wave AG5 shared transaction helpers (used by PgOrderRepository and
 * PgListingVariantRepository): every checkout write — order row, extension
 * row, promotion increments + redemptions, outbox event — runs on ONE
 * client so the whole checkout commits or rolls back together.
 */
export async function insertOrderRowTx(client: pg.PoolClient, order: Order): Promise<void> {
  const orderRow = orderMapper.toRow(order);
  const columns = Object.keys(orderRow);
  try {
    await client.query(
      `INSERT INTO marketplace.orders (${columns.join(', ')})
       VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      columns.map((column) => orderRow[column])
    );
  } catch (error) {
    mapPgError(error);
  }
}

export async function insertOrderExtensionRowTx(
  client: pg.PoolClient,
  extension: OrderExtension
): Promise<void> {
  const extensionRow = orderExtensionMapper.toRow(extension);
  const extensionColumns = Object.keys(extensionRow);
  await client.query(
    `INSERT INTO marketplace.order_extensions (${extensionColumns.join(', ')})
     VALUES (${extensionColumns.map((_, i) => `$${i + 1}`).join(', ')})`,
    extensionColumns.map((column) => extensionRow[column])
  );
}

export async function recordPromotionsTx(
  client: pg.PoolClient,
  orderId: string,
  createdAt: string,
  promotions: readonly PlaceOrderPromotionInput[]
): Promise<void> {
  for (const promotion of promotions) {
    // Same guarded increment as PgPromotionRepository.incrementUsed: usage
    // limits hold under concurrency; a breach rolls back the whole checkout.
    const incremented = await client.query(
      `UPDATE marketplace.promotions
          SET used_count = used_count + 1, updated_at = now()
        WHERE id = $1 AND is_active
          AND (usage_limit IS NULL OR used_count < usage_limit)
        RETURNING id`,
      [promotion.promotionId]
    );
    if (!incremented.rows[0]) {
      const current = await client.query(
        `SELECT code, is_active FROM marketplace.promotions WHERE id = $1`,
        [promotion.promotionId]
      );
      const row = current.rows[0] as { code: string | null; is_active: boolean } | undefined;
      if (!row) {
        throw new BadRequestException(`Promotion '${promotion.promotionId}' does not exist`);
      }
      if (!row.is_active) {
        throw new ConflictException(`Promotion '${row.code ?? promotion.promotionId}' is not active`);
      }
      throw new ConflictException(
        `Promotion '${row.code ?? promotion.promotionId}' has reached its usage limit`
      );
    }
    const redemptionRow = promotionRedemptionMapper.toRow({
      id: promotion.redemptionId,
      promotionId: promotion.promotionId,
      orderId,
      discountKobo: promotion.discountKobo,
      createdAt
    });
    const redemptionColumns = Object.keys(redemptionRow);
    await client.query(
      `INSERT INTO marketplace.promotion_redemptions (${redemptionColumns.join(', ')})
       VALUES (${redemptionColumns.map((_, i) => `$${i + 1}`).join(', ')})`,
      redemptionColumns.map((column) => redemptionRow[column])
    );
  }
}

export async function insertOutboxEventTx(client: pg.PoolClient, event: DomainEvent): Promise<void> {
  await client.query(
    `INSERT INTO events.outbox (id, name, aggregate_type, aggregate_id, payload, actor_id, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      event.id,
      event.name,
      event.aggregateType ?? null,
      event.aggregateId ?? null,
      JSON.stringify(event.payload ?? {}),
      event.actorId ?? null,
      event.occurredAt
    ]
  );
}

export function orderCriteriaSql(criteria: OrderCriteria): WhereClause {
  return composeWhere(
    eq('buyer_id', criteria.buyerId),
    eq('seller_id', criteria.sellerId),
    eq('status', criteria.status),
    eq('listing_id', criteria.listingId),
    eq('idempotency_key', criteria.idempotencyKey)
  );
}

export class PgOrderRepository
  extends PgRepositoryBase<Order, OrderCriteria>
  implements AtomicListingCheckoutRepository
{
  constructor(pool: pg.Pool) {
    super(pool, { table: 'marketplace.orders', mapper: orderMapper, criteria: orderCriteriaSql });
  }

  /**
   * Order placement in one transaction (plan §10.15) with atomic stock
   * decrement (funds-integrity wave): the listing quantity is decremented by
   * a conditional UPDATE (`quantity >= $n`), so concurrent orders cannot
   * oversell — the loser gets 0 rows and the order is rejected.
   *
   * Wave AG5: `outboxEvent` commits in the SAME transaction (the
   * marketplace.order.placed event can never be lost between the stock+order
   * commit and a post-commit outbox append).
   */
  async placeOrder(order: Order, outboxEvent?: DomainEvent): Promise<Order> {
    return this.withTransaction(async (client) => {
      const decremented = await client.query(
        `UPDATE marketplace.listings
            SET quantity = quantity - $2
          WHERE id = $1 AND is_active AND seller_id <> $3 AND quantity >= $2 AND $2 > 0
        RETURNING seller_id, quantity`,
        [order.listingId, order.quantity, order.buyerId]
      );
      if (!decremented.rows[0]) {
        // Re-read to surface the precise rejection reason.
        const listing = await client.query(
          `SELECT seller_id, quantity, is_active FROM marketplace.listings WHERE id = $1`,
          [order.listingId]
        );
        const row = listing.rows[0] as
          | { seller_id: string; quantity: string; is_active: boolean }
          | undefined;
        if (!row || !row.is_active) {
          throw new BadRequestException('Listing is not active');
        }
        if (row.seller_id === order.buyerId) {
          throw new BadRequestException('Sellers cannot order their own listing');
        }
        throw new BadRequestException(`Quantity must be between 1 and ${row.quantity}`);
      }
      await insertOrderRowTx(client, order);
      if (outboxEvent) {
        await insertOutboxEventTx(client, outboxEvent);
      }
      return order;
    });
  }

  /**
   * Wave AG5: full listing-level checkout in ONE transaction — conditional
   * stock decrement, order insert, order-extension insert, guarded promotion
   * usage increments + redemption rows, and the outbox event. Any failure
   * rolls back ALL of them: a mid-path crash can no longer leak stock,
   * strand an order without its extension, or lose a promotion redemption
   * (which would let the buyer re-use the promo).
   */
  async placeOrderAtomic(input: {
    order: Order;
    extension?: OrderExtension;
    promotions?: readonly PlaceOrderPromotionInput[];
    outboxEvent?: DomainEvent;
  }): Promise<Order> {
    const { order, extension, promotions, outboxEvent } = input;
    return this.withTransaction(async (client) => {
      const decremented = await client.query(
        `UPDATE marketplace.listings
            SET quantity = quantity - $2
          WHERE id = $1 AND is_active AND seller_id <> $3 AND quantity >= $2 AND $2 > 0
        RETURNING seller_id`,
        [order.listingId, order.quantity, order.buyerId]
      );
      if (!decremented.rows[0]) {
        const listing = await client.query(
          `SELECT seller_id, quantity, is_active FROM marketplace.listings WHERE id = $1`,
          [order.listingId]
        );
        const row = listing.rows[0] as
          | { seller_id: string; quantity: string; is_active: boolean }
          | undefined;
        if (!row || !row.is_active) {
          throw new BadRequestException('Listing is not active');
        }
        if (row.seller_id === order.buyerId) {
          throw new BadRequestException('Sellers cannot order their own listing');
        }
        throw new BadRequestException(`Quantity must be between 1 and ${row.quantity}`);
      }
      await insertOrderRowTx(client, order);
      if (extension) {
        await insertOrderExtensionRowTx(client, extension);
      }
      await recordPromotionsTx(client, order.id, order.createdAt, promotions ?? []);
      if (outboxEvent) {
        await insertOutboxEventTx(client, outboxEvent);
      }
      return order;
    });
  }
}

export function reviewCriteriaSql(criteria: ReviewCriteria): WhereClause {
  return composeWhere(eq('order_id', criteria.orderId));
}

export class PgReviewRepository
  extends PgRepositoryBase<OrderReview, ReviewCriteria>
  implements ReviewRepository
{
  constructor(pool: pg.Pool) {
    super(pool, { table: 'marketplace.reviews', mapper: reviewMapper, criteria: reviewCriteriaSql });
  }
}

export function createPgListingRepository(pool: pg.Pool): PgListingRepository {
  return new PgListingRepository(pool);
}

export function createPgOrderRepository(pool: pg.Pool): PgOrderRepository {
  return new PgOrderRepository(pool);
}

export function createPgReviewRepository(pool: pg.Pool): PgReviewRepository {
  return new PgReviewRepository(pool);
}
