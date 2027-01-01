import { ConflictException, NotFoundException } from '@nestjs/common';
import type pg from 'pg';
import type {
  EscrowPayout,
  EscrowRecord,
  EscrowStatus,
  Invoice,
  LedgerJournalEntry,
  Shipment
} from '@agric-platform/shared';
import type { DomainEvent } from '../../core/domain-events.service.js';
import {
  composeWhere,
  eq,
  PgRepositoryBase,
  type WhereClause
} from '../pg/pg-repository.base.js';
import { escrowPayoutMapper, escrowRecordMapper } from '../pg/escrow.mapper.js';
import { invoiceMapper, shipmentMapper } from '../pg/row-mappers.js';
import { postLedgerEntryTx } from './ledger.pg-repository.js';
import type {
  AtomicEscrowCompletionRepository,
  EscrowCriteria
} from './escrow.repository.js';
import type { InvoiceCriteria, InvoiceRepository } from './invoice.repository.js';
import type { EscrowPayoutCriteria, EscrowPayoutRepository } from './payout.repository.js';
import type { ShipmentCriteria, ShipmentRepository } from './shipment.repository.js';

/**
 * Wave P2a marketplace depth pg repositories (marketplace.escrow_records,
 * marketplace.invoices + invoice_counters, marketplace.shipments).
 */
export function escrowCriteriaSql(criteria: EscrowCriteria): WhereClause {
  return composeWhere(
    eq('order_id', criteria.orderId),
    eq('status', criteria.status),
    eq('deposit_payment_reference', criteria.depositReference)
  );
}

export class PgEscrowRepository
  extends PgRepositoryBase<EscrowRecord, EscrowCriteria>
  implements AtomicEscrowCompletionRepository
{
  constructor(pool: pg.Pool) {
    super(pool, {
      table: 'marketplace.escrow_records',
      // Stage 22 (audit C2): wrapper mapper adds the deposit-evidence
      // columns from migration 045 to the base escrowMapper.
      mapper: escrowRecordMapper,
      criteria: escrowCriteriaSql
    });
  }

  /**
   * Wave AG5 (funds atomicity): terminal money-out status CAS + settlement
   * ledger leg + outbox event in ONE transaction. Either everything commits
   * or the escrow stays in its pending (releasing/refunding) state and the
   * transition is retried — the legacy window where a terminal escrow had
   * no settlement leg (holds-liability invariant falsified until the replay
   * repaired it) is eliminated. The leg's idempotency key makes a retried
   * posting after a commit impossible: the CAS fails first (status moved).
   */
  async completeWithLedgerLeg(input: {
    id: string;
    status: 'released' | 'refunded';
    expectedStatus: EscrowStatus;
    resolvedAt: string;
    entry: LedgerJournalEntry;
    event: DomainEvent;
  }): Promise<EscrowRecord> {
    return this.withTransaction(async (client) => {
      const updated = await client.query(
        `UPDATE marketplace.escrow_records
            SET status = $2, resolved_at = $3
          WHERE id = $1 AND status = $4
          RETURNING ${escrowRecordMapper.columns.join(', ')}`,
        [input.id, input.status, input.resolvedAt, input.expectedStatus]
      );
      if (!updated.rows[0]) {
        const current = await client.query(
          'SELECT status FROM marketplace.escrow_records WHERE id = $1',
          [input.id]
        );
        if (!current.rows[0]) {
          throw new NotFoundException(`Resource with id '${input.id}' not found`);
        }
        throw new ConflictException(
          `Concurrent state change on marketplace.escrow_records row '${input.id}'; re-read and retry the operation`
        );
      }
      await postLedgerEntryTx(client, input.entry, undefined, input.event);
      return escrowRecordMapper.fromRow(updated.rows[0]);
    });
  }

  /**
   * WP-G12 sweeper batch: non-terminal escrows past their heldUntil
   * deadline, oldest first, selected FOR UPDATE SKIP LOCKED so a concurrent
   * sweeper pass (or an in-flight party transition holding a row lock)
   * never blocks the scan — locked rows are simply skipped this pass. The
   * row lock itself is held only for the statement (autocommit); the
   * correctness guard on write stays with the CAS in updateExpected, so a
   * row skipped or double-selected here still converges exactly once.
   */
  async findExpiredForSweep(nowIso: string, limit: number): Promise<EscrowRecord[]> {
    const result = await this.pool.query(
      `SELECT ${this.mapper.columns.join(', ')} FROM marketplace.escrow_records
       WHERE status IN ('held', 'releasing', 'refunding')
         AND held_until IS NOT NULL
         AND held_until <= $1
       ORDER BY held_until
       LIMIT $2
       FOR UPDATE SKIP LOCKED`,
      [nowIso, Math.max(0, limit)]
    );
    return result.rows.map((row) => this.mapper.fromRow(row));
  }
}

export function invoiceCriteriaSql(criteria: InvoiceCriteria): WhereClause {
  return composeWhere(
    eq('order_id', criteria.orderId),
    eq('seller_id', criteria.sellerId),
    eq('buyer_id', criteria.buyerId),
    eq('status', criteria.status)
  );
}

export class PgInvoiceRepository
  extends PgRepositoryBase<Invoice, InvoiceCriteria>
  implements InvoiceRepository
{
  constructor(pool: pg.Pool) {
    super(pool, { table: 'marketplace.invoices', mapper: invoiceMapper, criteria: invoiceCriteriaSql });
  }

  /**
   * Per-seller sequence allocation with INSERT … ON CONFLICT … RETURNING so
   * concurrent issuances cannot collide (same pattern as learning counters).
   */
  async nextInvoiceSequence(sellerId: string): Promise<number> {
    const result = await this.pool.query(
      `INSERT INTO marketplace.invoice_counters (seller_id, next)
       VALUES ($1, 2)
       ON CONFLICT (seller_id) DO UPDATE SET next = marketplace.invoice_counters.next + 1
       RETURNING next - 1 AS sequence`,
      [sellerId]
    );
    return result.rows[0].sequence as number;
  }
}

export function shipmentCriteriaSql(criteria: ShipmentCriteria): WhereClause {
  return composeWhere(eq('order_id', criteria.orderId), eq('status', criteria.status));
}

export class PgShipmentRepository
  extends PgRepositoryBase<Shipment, ShipmentCriteria>
  implements ShipmentRepository
{
  constructor(pool: pg.Pool) {
    super(pool, {
      table: 'marketplace.shipments',
      mapper: shipmentMapper,
      criteria: shipmentCriteriaSql
    });
  }
}

export function createPgEscrowRepository(pool: pg.Pool): PgEscrowRepository {
  return new PgEscrowRepository(pool);
}

/**
 * Stage 23: pg repository for marketplace.escrow_payouts
 * (infra/postgres/048_escrow_payouts.sql) — recorded payout attempts behind
 * the escrow payout driver rail.
 */
export function escrowPayoutCriteriaSql(criteria: EscrowPayoutCriteria): WhereClause {
  return composeWhere(
    eq('escrow_id', criteria.escrowId),
    eq('order_id', criteria.orderId),
    eq('idempotency_key', criteria.idempotencyKey),
    eq('status', criteria.status)
  );
}

export class PgEscrowPayoutRepository
  extends PgRepositoryBase<EscrowPayout, EscrowPayoutCriteria>
  implements EscrowPayoutRepository
{
  constructor(pool: pg.Pool) {
    super(pool, {
      table: 'marketplace.escrow_payouts',
      mapper: escrowPayoutMapper,
      criteria: escrowPayoutCriteriaSql
    });
  }
}

export function createPgEscrowPayoutRepository(pool: pg.Pool): PgEscrowPayoutRepository {
  return new PgEscrowPayoutRepository(pool);
}

export function createPgInvoiceRepository(pool: pg.Pool): PgInvoiceRepository {
  return new PgInvoiceRepository(pool);
}

export function createPgShipmentRepository(pool: pg.Pool): PgShipmentRepository {
  return new PgShipmentRepository(pool);
}
