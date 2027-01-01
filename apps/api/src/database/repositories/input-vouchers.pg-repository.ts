import { ConflictException } from '@nestjs/common';
import type pg from 'pg';
import type { DomainEvent } from '../../core/domain-events.service.js';
import type {
  AllocationTx,
  BeneficiaryCriteria,
  BeneficiaryRecord,
  BeneficiaryRepository,
  FundingEventRecord,
  FundingTopUpResult,
  InputVoucherCriteria,
  InputVoucherRecord,
  InputVoucherRepository,
  ProgrammeCriteria,
  ProgrammeFundingRecord,
  ProgrammeFundingRepository,
  RedemptionCriteria,
  RedemptionRecord,
  RedemptionRepository,
  SubsidyProgrammeRecord,
  SubsidyProgrammeRepository,
  VoucherSweepCriteria
} from './input-vouchers.repository.js';

/**
 * PostgreSQL implementations over the input_vouchers schema
 * (infra/postgres/035_input_vouchers.sql). Compare-and-set updates compile
 * `expected` into WHERE fragments so a lost race updates 0 rows → 409,
 * mirroring the in-memory repositories used in unit tests. jsonb columns
 * (eligible_states / eligible_crops) are serialised explicitly — node-pg
 * would otherwise encode JS arrays as Postgres array literals, which do
 * not cast to jsonb.
 */

function assertPgUnique(error: unknown, message: string): never {
  if ((error as { code?: string }).code === '23505') {
    throw new ConflictException(message);
  }
  throw error;
}

function toIso(value: unknown): string | undefined {
  return value === null || value === undefined
    ? undefined
    : new Date(value as string).toISOString();
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(String);
  }
  if (typeof value === 'string') {
    return JSON.parse(value) as string[];
  }
  return [];
}

export class PgSubsidyProgrammeRepository implements SubsidyProgrammeRepository {
  constructor(private readonly pool: pg.Pool) {}

  async create(record: SubsidyProgrammeRecord): Promise<SubsidyProgrammeRecord> {
    await this.pool.query(
      'INSERT INTO input_vouchers.programmes (id, name, sponsor, description, status, funder_id, ' +
        'per_farmer_cap_kobo, budget_kobo, eligible_states, eligible_crops, ' +
        'liability_account_code, created_by, created_at, updated_at) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
      [
        record.id,
        record.name,
        record.sponsor,
        record.description ?? null,
        record.status,
        record.funderId ?? null,
        record.perFarmerCapKobo,
        record.budgetKobo,
        JSON.stringify(record.eligibleStates),
        JSON.stringify(record.eligibleCrops),
        record.liabilityAccountCode,
        record.createdBy,
        record.createdAt,
        record.updatedAt
      ]
    );
    return record;
  }

  async findById(id: string): Promise<SubsidyProgrammeRecord | undefined> {
    const result = await this.pool.query('SELECT * FROM input_vouchers.programmes WHERE id = $1', [id]);
    return result.rows[0] ? this.fromRow(result.rows[0]) : undefined;
  }

  async find(criteria: ProgrammeCriteria): Promise<SubsidyProgrammeRecord[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (criteria.status) {
      params.push(criteria.status);
      where.push(`status = $${params.length}`);
    }
    const sql =
      'SELECT * FROM input_vouchers.programmes' +
      (where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '') +
      ' ORDER BY created_at';
    const result = await this.pool.query(sql, params);
    return result.rows.map((row) => this.fromRow(row));
  }

  /**
   * Allocation serialisation (stage 22, audit C2-10): locks the programme row
   * (SELECT ... FOR UPDATE) inside a transaction for the callback's duration
   * so a concurrent allocation for the same programme waits until this
   * check+insert finishes — two 60% allocations can no longer both pass the
   * budget check. Transaction style mirrors ledger.pg-repository.postEntry.
   *
   * Stage 24 (audit A4-2): the callback receives the transaction client so
   * the conditional float-reserve UPDATE and the voucher INSERT run on THIS
   * connection — reserve + create commit together or roll back together.
   * Before this change they autocommitted on other pool connections, so a
   * post-commit failure could unreserve the backing of a LIVE voucher.
   */
  async withAllocationLock<T>(programmeId: string, fn: (tx?: AllocationTx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM input_vouchers.programmes WHERE id = $1 FOR UPDATE', [
        programmeId
      ]);
      const result = await fn(client as unknown as AllocationTx);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async updateExpected(
    id: string,
    patch: Partial<SubsidyProgrammeRecord>,
    expected: Partial<SubsidyProgrammeRecord>
  ): Promise<SubsidyProgrammeRecord> {
    const columns: Record<string, string> = { status: 'status', updatedAt: 'updated_at' };
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [key, column] of Object.entries(columns)) {
      if (key in patch) {
        params.push(patch[key as keyof SubsidyProgrammeRecord]);
        sets.push(`${column} = $${params.length}`);
      }
    }
    const where: string[] = [];
    for (const [key, column] of Object.entries(columns)) {
      if (key in expected) {
        params.push(expected[key as keyof SubsidyProgrammeRecord]);
        where.push(`${column} = $${params.length}`);
      }
    }
    const result = await this.pool.query(
      `UPDATE input_vouchers.programmes SET ${sets.join(', ')} WHERE id = $1` +
        (where.length > 0 ? ` AND ${where.join(' AND ')}` : ''),
      params
    );
    if ((result.rowCount ?? 0) === 0) {
      throw new ConflictException(`Programme '${id}' changed concurrently; reload and retry`);
    }
    const updated = await this.findById(id);
    return updated as SubsidyProgrammeRecord;
  }

  private fromRow(row: Record<string, unknown>): SubsidyProgrammeRecord {
    return {
      id: row.id as string,
      name: row.name as string,
      sponsor: row.sponsor as string,
      description: (row.description as string) ?? undefined,
      status: row.status as SubsidyProgrammeRecord['status'],
      funderId: (row.funder_id as string | null) ?? undefined,
      perFarmerCapKobo: Number(row.per_farmer_cap_kobo),
      budgetKobo: Number(row.budget_kobo),
      eligibleStates: toStringArray(row.eligible_states),
      eligibleCrops: toStringArray(row.eligible_crops),
      liabilityAccountCode: row.liability_account_code as string,
      createdBy: row.created_by as string,
      createdAt: toIso(row.created_at) as string,
      updatedAt: toIso(row.updated_at) as string
    };
  }
}

export class PgBeneficiaryRepository implements BeneficiaryRepository {
  constructor(private readonly pool: pg.Pool) {}

  async create(record: BeneficiaryRecord): Promise<BeneficiaryRecord> {
    try {
      await this.pool.query(
        'INSERT INTO input_vouchers.beneficiaries (id, programme_id, farmer_id, nin_hash, nin_mask, ' +
          'verification_basis, name_match_score, state, primary_crop, verified_at, created_at) ' +
          'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [
          record.id,
          record.programmeId,
          record.farmerId,
          record.ninHash,
          record.ninMask,
          record.verificationBasis,
          record.nameMatchScore ?? null,
          record.state ?? null,
          record.primaryCrop ?? null,
          record.verifiedAt,
          record.createdAt
        ]
      );
    } catch (error) {
      assertPgUnique(error, 'This farmer or NIN is already enrolled in the programme');
    }
    return record;
  }

  async findById(id: string): Promise<BeneficiaryRecord | undefined> {
    const result = await this.pool.query('SELECT * FROM input_vouchers.beneficiaries WHERE id = $1', [id]);
    return result.rows[0] ? this.fromRow(result.rows[0]) : undefined;
  }

  async findByProgrammeAndFarmer(
    programmeId: string,
    farmerId: string
  ): Promise<BeneficiaryRecord | undefined> {
    const result = await this.pool.query(
      'SELECT * FROM input_vouchers.beneficiaries WHERE programme_id = $1 AND farmer_id = $2',
      [programmeId, farmerId]
    );
    return result.rows[0] ? this.fromRow(result.rows[0]) : undefined;
  }

  async find(criteria: BeneficiaryCriteria): Promise<BeneficiaryRecord[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (criteria.programmeId) {
      params.push(criteria.programmeId);
      where.push(`programme_id = $${params.length}`);
    }
    if (criteria.farmerId) {
      params.push(criteria.farmerId);
      where.push(`farmer_id = $${params.length}`);
    }
    const sql =
      'SELECT * FROM input_vouchers.beneficiaries' +
      (where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '') +
      ' ORDER BY created_at';
    const result = await this.pool.query(sql, params);
    return result.rows.map((row) => this.fromRow(row));
  }

  private fromRow(row: Record<string, unknown>): BeneficiaryRecord {
    return {
      id: row.id as string,
      programmeId: row.programme_id as string,
      farmerId: row.farmer_id as string,
      ninHash: row.nin_hash as string,
      ninMask: row.nin_mask as string,
      verificationBasis: row.verification_basis as BeneficiaryRecord['verificationBasis'],
      nameMatchScore:
        row.name_match_score === null || row.name_match_score === undefined
          ? undefined
          : Number(row.name_match_score),
      state: (row.state as string) ?? undefined,
      primaryCrop: (row.primary_crop as string) ?? undefined,
      verifiedAt: toIso(row.verified_at) as string,
      createdAt: toIso(row.created_at) as string
    };
  }
}

export class PgInputVoucherRepository implements InputVoucherRepository {
  readonly transactionalOutbox = true;

  constructor(private readonly pool: pg.Pool) {}

  async create(record: InputVoucherRecord, tx?: AllocationTx): Promise<InputVoucherRecord> {
    try {
      await (tx ?? this.pool).query(
        'INSERT INTO input_vouchers.vouchers (id, programme_id, beneficiary_id, farmer_id, amount_kobo, ' +
          'status, idempotency_key, expires_at, distributed_at, redeemed_at, voided_at, ledger_entry_id, created_at, updated_at, ' +
          'redeemed_amount_kobo, pending_amount_kobo) ' +
          'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)',
        [
          record.id,
          record.programmeId,
          record.beneficiaryId,
          record.farmerId,
          record.amountKobo,
          record.status,
          record.idempotencyKey,
          record.expiresAt,
          record.distributedAt ?? null,
          record.redeemedAt ?? null,
          record.voidedAt ?? null,
          record.ledgerEntryId ?? null,
          record.createdAt,
          // WP-G12 (migration 061): state-write clock for the stuck-voucher
          // sweeper; fresh rows start at their creation time.
          record.updatedAt ?? record.createdAt,
          // W2-C2 (V-32, migration 100): balance-bearing voucher counters.
          record.redeemedAmountKobo ?? 0,
          record.pendingAmountKobo ?? null
        ]
      );
    } catch (error) {
      assertPgUnique(error, 'A record with these unique values already exists');
    }
    return record;
  }

  async findById(id: string): Promise<InputVoucherRecord | undefined> {
    const result = await this.pool.query('SELECT * FROM input_vouchers.vouchers WHERE id = $1', [id]);
    return result.rows[0] ? this.fromRow(result.rows[0]) : undefined;
  }

  async findByIdempotencyKey(key: string): Promise<InputVoucherRecord | undefined> {
    const result = await this.pool.query(
      'SELECT * FROM input_vouchers.vouchers WHERE idempotency_key = $1',
      [key]
    );
    return result.rows[0] ? this.fromRow(result.rows[0]) : undefined;
  }

  async find(criteria: InputVoucherCriteria): Promise<InputVoucherRecord[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (criteria.programmeId) {
      params.push(criteria.programmeId);
      where.push(`programme_id = $${params.length}`);
    }
    if (criteria.beneficiaryId) {
      params.push(criteria.beneficiaryId);
      where.push(`beneficiary_id = $${params.length}`);
    }
    if (criteria.farmerId) {
      params.push(criteria.farmerId);
      where.push(`farmer_id = $${params.length}`);
    }
    if (criteria.status) {
      params.push(criteria.status);
      where.push(`status = $${params.length}`);
    }
    const sql =
      'SELECT * FROM input_vouchers.vouchers' +
      (where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '') +
      ' ORDER BY created_at';
    const result = await this.pool.query(sql, params);
    return result.rows.map((row) => this.fromRow(row));
  }

  async updateExpected(
    id: string,
    patch: Partial<InputVoucherRecord>,
    expected: Partial<InputVoucherRecord>,
    outboxEvent?: DomainEvent
  ): Promise<InputVoucherRecord> {
    const columns: Record<string, string> = {
      status: 'status',
      distributedAt: 'distributed_at',
      redeemedAt: 'redeemed_at',
      voidedAt: 'voided_at',
      ledgerEntryId: 'ledger_entry_id',
      // W2-C2 (V-32/V-02, migration 100): partial-redemption balance, the
      // in-flight claim amount and the refund terminal markers.
      redeemedAmountKobo: 'redeemed_amount_kobo',
      pendingAmountKobo: 'pending_amount_kobo',
      refundedAt: 'refunded_at',
      refundedAmountKobo: 'refunded_amount_kobo',
      refundReason: 'refund_reason',
      complaintCaseId: 'complaint_case_id'
    };
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [key, column] of Object.entries(columns)) {
      if (key in patch) {
        params.push(patch[key as keyof InputVoucherRecord] ?? null);
        sets.push(`${column} = $${params.length}`);
      }
    }
    // WP-G12 (migration 061): every guarded write stamps the state-change
    // clock so the stuck-voucher sweeper can age pending claims.
    sets.push('updated_at = now()');
    const where: string[] = [];
    for (const [key, column] of Object.entries(columns)) {
      if (key in expected) {
        params.push(expected[key as keyof InputVoucherRecord] ?? null);
        where.push(`${column} = $${params.length}`);
      }
    }
    const sql =
      `UPDATE input_vouchers.vouchers SET ${sets.join(', ')} WHERE id = $1` +
      (where.length > 0 ? ` AND ${where.join(' AND ')}` : '');
    const execute = async (
      queryable: Pick<pg.Pool, 'query'>
    ): Promise<number> => {
      const result = await queryable.query(sql, params);
      if ((result.rowCount ?? 0) > 0 && outboxEvent) {
        // Wave AG5: the redemption state change and the outbox event append
        // commit atomically — a crash cannot lose the event after the row
        // moved (same 7-column shape as the pg base outbox insert).
        await queryable.query(
          `INSERT INTO events.outbox (id, name, aggregate_type, aggregate_id, payload, actor_id, occurred_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            outboxEvent.id,
            outboxEvent.name,
            outboxEvent.aggregateType ?? null,
            outboxEvent.aggregateId ?? null,
            JSON.stringify(outboxEvent.payload ?? {}),
            outboxEvent.actorId ?? null,
            outboxEvent.occurredAt
          ]
        );
      }
      return result.rowCount ?? 0;
    };
    const updatedRows = outboxEvent
      ? await this.withTransaction(execute)
      : await execute(this.pool);
    if (updatedRows === 0) {
      throw new ConflictException(`Voucher '${id}' changed concurrently; reload and retry`);
    }
    const updated = await this.findById(id);
    return updated as InputVoucherRecord;
  }

  private async withTransaction<T>(
    fn: (client: pg.PoolClient) => Promise<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private fromRow(row: Record<string, unknown>): InputVoucherRecord {
    return {
      id: row.id as string,
      programmeId: row.programme_id as string,
      beneficiaryId: row.beneficiary_id as string,
      farmerId: row.farmer_id as string,
      amountKobo: Number(row.amount_kobo),
      status: row.status as InputVoucherRecord['status'],
      idempotencyKey: row.idempotency_key as string,
      expiresAt: toIso(row.expires_at) as string,
      distributedAt: toIso(row.distributed_at),
      redeemedAt: toIso(row.redeemed_at),
      voidedAt: toIso(row.voided_at),
      ledgerEntryId: (row.ledger_entry_id as string) ?? undefined,
      redeemedAmountKobo: Number(row.redeemed_amount_kobo ?? 0),
      pendingAmountKobo:
        row.pending_amount_kobo === null || row.pending_amount_kobo === undefined
          ? undefined
          : Number(row.pending_amount_kobo),
      refundedAt: toIso(row.refunded_at),
      refundedAmountKobo:
        row.refunded_amount_kobo === null || row.refunded_amount_kobo === undefined
          ? undefined
          : Number(row.refunded_amount_kobo),
      refundReason: (row.refund_reason as string) ?? undefined,
      complaintCaseId: (row.complaint_case_id as string) ?? undefined,
      createdAt: toIso(row.created_at) as string,
      updatedAt: toIso(row.updated_at)
    };
  }

  /**
   * WP-G12 sweeper batch: due expiries (ISSUED/EXPIRING past expires_at)
   * plus stuck pending claims (VOIDING/REDEEMING untouched since the TTL
   * cutoff), selected FOR UPDATE SKIP LOCKED so concurrent sweep passes and
   * in-flight transitions never block the scan — locked rows are skipped
   * this pass. Locks are held only for the statement (autocommit); the
   * correctness guard on write stays with the updateExpected CAS, so a
   * skipped or double-selected row still converges exactly once.
   */
  async findSweepCandidates(criteria: VoucherSweepCriteria): Promise<InputVoucherRecord[]> {
    const result = await this.pool.query(
      `SELECT * FROM input_vouchers.vouchers
       WHERE (
           status IN ('ISSUED', 'EXPIRING', 'PARTIALLY_REDEEMED')
           AND expires_at <= $1
         ) OR (
           status IN ('VOIDING', 'REDEEMING', 'REFUNDING')
           AND COALESCE(updated_at, created_at) <= $2
         )
       ORDER BY created_at
       LIMIT $3
       FOR UPDATE SKIP LOCKED`,
      [criteria.nowIso, criteria.stuckBeforeIso, Math.max(0, criteria.limit)]
    );
    return result.rows.map((row) => this.fromRow(row));
  }
}

export class PgRedemptionRepository implements RedemptionRepository {
  constructor(private readonly pool: pg.Pool) {}

  async create(record: RedemptionRecord): Promise<RedemptionRecord> {
    try {
      await this.pool.query(
        'INSERT INTO input_vouchers.redemptions (id, voucher_id, programme_id, supplier_id, invoice_ref, ' +
          'amount_kobo, idempotency_key, ledger_entry_id, created_at, part_seq) ' +
          'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [
          record.id,
          record.voucherId,
          record.programmeId,
          record.supplierId,
          record.invoiceRef,
          record.amountKobo,
          record.idempotencyKey,
          record.ledgerEntryId,
          record.createdAt,
          // W2-C2 (V-32, migration 100): per-part anti-double-spend key.
          record.partSeq ?? 1
        ]
      );
    } catch (error) {
      assertPgUnique(error, `Voucher '${record.voucherId}' has already been redeemed`);
    }
    return record;
  }

  async findByIdempotencyKey(key: string): Promise<RedemptionRecord | undefined> {
    const result = await this.pool.query(
      'SELECT * FROM input_vouchers.redemptions WHERE idempotency_key = $1',
      [key]
    );
    return result.rows[0] ? this.fromRow(result.rows[0]) : undefined;
  }

  async find(criteria: RedemptionCriteria): Promise<RedemptionRecord[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (criteria.voucherId) {
      params.push(criteria.voucherId);
      where.push(`voucher_id = $${params.length}`);
    }
    if (criteria.programmeId) {
      params.push(criteria.programmeId);
      where.push(`programme_id = $${params.length}`);
    }
    if (criteria.supplierId) {
      params.push(criteria.supplierId);
      where.push(`supplier_id = $${params.length}`);
    }
    const sql =
      'SELECT * FROM input_vouchers.redemptions' +
      (where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '') +
      ' ORDER BY created_at';
    const result = await this.pool.query(sql, params);
    return result.rows.map((row) => this.fromRow(row));
  }

  private fromRow(row: Record<string, unknown>): RedemptionRecord {
    return {
      id: row.id as string,
      voucherId: row.voucher_id as string,
      programmeId: row.programme_id as string,
      supplierId: row.supplier_id as string,
      invoiceRef: row.invoice_ref as string,
      amountKobo: Number(row.amount_kobo),
      idempotencyKey: row.idempotency_key as string,
      ledgerEntryId: row.ledger_entry_id as string,
      partSeq: Number(row.part_seq ?? 1),
      createdAt: toIso(row.created_at) as string
    };
  }
}

export function createPgSubsidyProgrammeRepository(pool: pg.Pool): PgSubsidyProgrammeRepository {
  return new PgSubsidyProgrammeRepository(pool);
}

export function createPgBeneficiaryRepository(pool: pg.Pool): PgBeneficiaryRepository {
  return new PgBeneficiaryRepository(pool);
}

export function createPgInputVoucherRepository(pool: pg.Pool): PgInputVoucherRepository {
  return new PgInputVoucherRepository(pool);
}

export function createPgRedemptionRepository(pool: pg.Pool): PgRedemptionRepository {
  return new PgRedemptionRepository(pool);
}

/**
 * Funded-float backing store (stage 23, audit C3 —
 * infra/postgres/046_voucher_programme_funding.sql). The reserve/settle/
 * release mutations are single conditional statements so concurrent issuers
 * serialise on the funding row lock and a lost race moves 0 rows instead of
 * overdrawing the float. Settle/release are marker-keyed: the event insert
 * (UNIQUE idempotency_key) and the funding UPDATE commit in ONE statement,
 * so crash-resume replays apply the move exactly once per voucher.
 */
export class PgProgrammeFundingRepository implements ProgrammeFundingRepository {
  constructor(private readonly pool: pg.Pool) {}

  async getFunding(programmeId: string): Promise<ProgrammeFundingRecord | undefined> {
    const result = await this.pool.query(
      'SELECT * FROM input_vouchers.programme_funding WHERE programme_id = $1',
      [programmeId]
    );
    return result.rows[0] ? this.fundingFromRow(result.rows[0]) : undefined;
  }

  async creditTopUp(event: FundingEventRecord): Promise<FundingTopUpResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'INSERT INTO input_vouchers.programme_funding (programme_id) VALUES ($1) ON CONFLICT DO NOTHING',
        [event.programmeId]
      );
      const inserted = await client.query(
        'INSERT INTO input_vouchers.programme_funding_events ' +
          '(id, programme_id, kind, amount_kobo, idempotency_key, reference, created_by, created_at) ' +
          'VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (idempotency_key) DO NOTHING RETURNING *',
        [
          event.id,
          event.programmeId,
          event.kind,
          event.amountKobo,
          event.idempotencyKey,
          event.reference ?? null,
          event.createdBy,
          event.createdAt
        ]
      );
      let record: FundingEventRecord;
      let replayed: boolean;
      if (inserted.rows[0]) {
        await client.query(
          'UPDATE input_vouchers.programme_funding SET funded_kobo = funded_kobo + $1, updated_at = now() ' +
            'WHERE programme_id = $2',
          [event.amountKobo, event.programmeId]
        );
        record = this.eventFromRow(inserted.rows[0]);
        replayed = false;
      } else {
        const existing = await client.query(
          'SELECT * FROM input_vouchers.programme_funding_events WHERE idempotency_key = $1',
          [event.idempotencyKey]
        );
        const original = existing.rows[0] ? this.eventFromRow(existing.rows[0]) : undefined;
        // Stage 24 (audit A4-9): same idempotency key + different payload is
        // a client bug on a money endpoint — 409, never a silent replay
        // (payout-rail payload-hash doctrine).
        if (
          original &&
          (original.programmeId !== event.programmeId ||
            original.kind !== event.kind ||
            original.amountKobo !== event.amountKobo)
        ) {
          throw new ConflictException(
            `Idempotency key '${event.idempotencyKey}' was already used with a different funding payload`
          );
        }
        record = original as FundingEventRecord;
        replayed = true;
      }
      const funding = await client.query(
        'SELECT * FROM input_vouchers.programme_funding WHERE programme_id = $1',
        [event.programmeId]
      );
      await client.query('COMMIT');
      return { event: record, funding: this.fundingFromRow(funding.rows[0]), replayed };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async reserve(programmeId: string, amountKobo: number, tx?: AllocationTx): Promise<boolean> {
    const result = await (tx ?? this.pool).query(
      'UPDATE input_vouchers.programme_funding ' +
        'SET reserved_kobo = reserved_kobo + $1, updated_at = now() ' +
        'WHERE programme_id = $2 AND funded_kobo - reserved_kobo - settled_kobo >= $1 ' +
        'RETURNING programme_id',
      [amountKobo, programmeId]
    );
    return (result.rowCount ?? 0) > 0;
  }

  async unreserve(programmeId: string, amountKobo: number): Promise<void> {
    await this.pool.query(
      'UPDATE input_vouchers.programme_funding ' +
        'SET reserved_kobo = reserved_kobo - $1, updated_at = now() ' +
        'WHERE programme_id = $2 AND reserved_kobo >= $1',
      [amountKobo, programmeId]
    );
  }

  async settleReserved(programmeId: string, amountKobo: number, markerKey: string, actorId: string): Promise<void> {
    await this.applyMarker(programmeId, amountKobo, markerKey, actorId, 'settle');
  }

  async releaseReserved(programmeId: string, amountKobo: number, markerKey: string, actorId: string): Promise<void> {
    await this.applyMarker(programmeId, amountKobo, markerKey, actorId, 'release');
  }

  async refundSettled(programmeId: string, amountKobo: number, markerKey: string, actorId: string): Promise<void> {
    await this.applyMarker(programmeId, amountKobo, markerKey, actorId, 'refund');
  }

  /**
   * Marker-first exactly-once move: the marker event inserts ON CONFLICT DO
   * NOTHING (a concurrent retry blocks then skips), and only the INSERT
   * winner's UPDATE applies the funding delta. A missing funding row or an
   * unbacked (legacy) voucher matches nothing — the UPDATE is a no-op and
   * the reserved/settled totals never go negative.
   */
  private async applyMarker(
    programmeId: string,
    amountKobo: number,
    markerKey: string,
    actorId: string,
    kind: 'settle' | 'release' | 'refund'
  ): Promise<void> {
    // W2-C2 (V-02): 'refund' moves SETTLED money back to available
    // (settled_kobo decreases; the funding row's available headroom rises) —
    // guard on settled_kobo so a refund can never drive settled negative.
    const updateSet =
      kind === 'refund'
        ? 'SET settled_kobo = settled_kobo - $3, updated_at = now() '
        : `SET reserved_kobo = reserved_kobo - $3, updated_at = now()${kind === 'settle' ? ', settled_kobo = settled_kobo + $3' : ''} `;
    const guard = kind === 'refund' ? 'settled_kobo >= $3' : 'reserved_kobo >= $3';
    await this.pool.query(
      'WITH ins AS (' +
        'INSERT INTO input_vouchers.programme_funding_events ' +
        '(id, programme_id, kind, amount_kobo, idempotency_key, created_by, created_at) ' +
        `VALUES ($1, $2, '${kind}', $3, $4, $5, now()) ` +
        // Stage 24 (audit A4-10 pg contract): the marker id IS the marker
        // key, so a conflict can surface on the PRIMARY KEY as well as the
        // idempotency_key UNIQUE index — a constraint-targeted clause would
        // let the twin fail with 23505 instead of skipping. Targetless ON
        // CONFLICT blocks the twin until the winner commits, then skips.
        'ON CONFLICT DO NOTHING RETURNING id' +
        ') ' +
        'UPDATE input_vouchers.programme_funding ' +
        updateSet +
        `WHERE programme_id = $2 AND ${guard} AND EXISTS (SELECT 1 FROM ins)`,
      [markerKey, programmeId, amountKobo, markerKey, actorId]
    );
  }

  private fundingFromRow(row: Record<string, unknown>): ProgrammeFundingRecord {
    return {
      programmeId: row.programme_id as string,
      fundedKobo: Number(row.funded_kobo),
      reservedKobo: Number(row.reserved_kobo),
      settledKobo: Number(row.settled_kobo),
      updatedAt: toIso(row.updated_at) as string
    };
  }

  private eventFromRow(row: Record<string, unknown>): FundingEventRecord {
    return {
      id: row.id as string,
      programmeId: row.programme_id as string,
      kind: row.kind as FundingEventRecord['kind'],
      amountKobo: Number(row.amount_kobo),
      idempotencyKey: row.idempotency_key as string,
      reference: (row.reference as string) ?? undefined,
      createdBy: row.created_by as string,
      createdAt: toIso(row.created_at) as string
    };
  }
}

export function createPgProgrammeFundingRepository(pool: pg.Pool): PgProgrammeFundingRepository {
  return new PgProgrammeFundingRepository(pool);
}
