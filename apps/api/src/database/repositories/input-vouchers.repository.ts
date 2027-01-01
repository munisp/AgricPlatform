import { ConflictException } from '@nestjs/common';
import type { DomainEvent } from '../../core/domain-events.service.js';

/**
 * Input-subsidy e-voucher persistence ports (wave NINVOUCHER). Rows map to
 * the input_vouchers schema (infra/postgres/035_input_vouchers.sql). These
 * tables hold OPERATIONAL records only — the budget envelope, outstanding
 * liability and supplier receivables post through the double-entry ledger
 * (finance module) and are cross-referenced by `ledgerEntryId`. State
 * machines advance via compare-and-set (`updateExpected`) so concurrent
 * transitions surface as 409 instead of silently overwriting each other.
 *
 * Data protection: the full NIN is NEVER persisted — only the salted
 * HMAC-SHA256 hash (`ninHash`) and the last-3 mask (`ninMask`).
 */

export const PROGRAMME_STATUSES = ['DRAFT', 'ACTIVE', 'CLOSED'] as const;
export type ProgrammeStatus = (typeof PROGRAMME_STATUSES)[number];

// Pending states (stage 22, audit C1-6): the CAS into a pending state happens
// BEFORE the ledger posting so only the CAS winner ever posts — a redeem vs
// expire/void race can no longer double-debit the programme liability. A
// retry that finds a pending state resumes finalization instead of reposting.
// W2-C2 (V-32/V-02): PARTIALLY_REDEEMED is the balance-bearing steady state
// between redemption parts; REFUNDING/REFUNDED mirror the claim-then-finalize
// doctrine for the refund reversal (REDEEMED/PARTIALLY_REDEEMED → REFUNDING →
// REFUNDED) so a refund and a redeem/expire can never interleave.
export const INPUT_VOUCHER_STATUSES = [
  'ISSUED',
  'REDEEMING',
  'PARTIALLY_REDEEMED',
  'REDEEMED',
  'EXPIRING',
  'EXPIRED',
  'VOIDING',
  'VOIDED',
  'REFUNDING',
  'REFUNDED'
] as const;
export type InputVoucherStatus = (typeof INPUT_VOUCHER_STATUSES)[number];

export const VERIFICATION_BASES = ['stub', 'live'] as const;
export type VerificationBasis = (typeof VERIFICATION_BASES)[number];

export interface SubsidyProgrammeRecord {
  id: string;
  name: string;
  sponsor: string;
  description?: string;
  status: ProgrammeStatus;
  /**
   * Donor user funding this programme (V-61): donor reads of funding state,
   * voucher lists and reconciliation are scoped to programmes they fund.
   * NULL on pre-082 programmes — those are admin/regulator-only for donors
   * (fail closed).
   */
  funderId?: string;
  perFarmerCapKobo: number;
  budgetKobo: number;
  /** Empty array = all states eligible. */
  eligibleStates: string[];
  /** Empty array = all crops eligible. */
  eligibleCrops: string[];
  /** Ledger liability account backing the budget envelope (programme:<id>:liability). */
  liabilityAccountCode: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProgrammeCriteria {
  status?: ProgrammeStatus;
}

export interface BeneficiaryRecord {
  id: string;
  programmeId: string;
  farmerId: string;
  /** Salted HMAC-SHA256 of the normalised NIN — never the plaintext NIN. */
  ninHash: string;
  /** Last-3 mask for operator display (e.g. '********123'). */
  ninMask: string;
  /** Honest provenance label of the identity verification. */
  verificationBasis: VerificationBasis;
  nameMatchScore?: number;
  state?: string;
  primaryCrop?: string;
  verifiedAt: string;
  createdAt: string;
}

export interface BeneficiaryCriteria {
  programmeId?: string;
  farmerId?: string;
}

export interface InputVoucherRecord {
  id: string;
  programmeId: string;
  beneficiaryId: string;
  farmerId: string;
  amountKobo: number;
  status: InputVoucherStatus;
  /** UNIQUE — allocation retries with the same key replay, never double-issue. */
  idempotencyKey: string;
  expiresAt: string;
  distributedAt?: string;
  redeemedAt?: string;
  voidedAt?: string;
  /**
   * W2-C2 (V-32): face value redeemed so far across all parts
   * (Σ redemptions rows). Undefined/zero on pre-100 rows. Invariant:
   * redeemedAmountKobo <= amountKobo (CHECK vouchers_redeemed_lte_face).
   */
  redeemedAmountKobo?: number;
  /**
   * W2-C2 (V-32): amount of the in-flight redemption part while status is
   * REDEEMING; set by the claim CAS so a crash-resume finalizes with the
   * claimed amount. Undefined when no claim is held.
   */
  pendingAmountKobo?: number;
  /** V-02: refund terminal marker (REDEEMED/PARTIALLY_REDEEMED → REFUNDED). */
  refundedAt?: string;
  /** V-02: total amount returned to the programme budget by the refund. */
  refundedAmountKobo?: number;
  /** V-02: operator reason recorded on the refund (audit trail). */
  refundReason?: string;
  /** V-02: complaint/dispute case the refund resolves (linkage field). */
  complaintCaseId?: string;
  /** Redemption ledger entry id (set on REDEEMED). */
  ledgerEntryId?: string;
  createdAt: string;
  /**
   * Last state-write timestamp (WP-G12; column added by migration 061).
   * Stamped by every updateExpected write; older rows fall back to
   * createdAt. The stuck-voucher sweeper uses it to age pending states
   * (VOIDING/REDEEMING) against the stuck TTL.
   */
  updatedAt?: string;
}

/**
 * WP-G12 stuck-voucher sweeper selection: ISSUED/EXPIRING vouchers whose
 * expiresAt has passed (expiry sweep), plus VOIDING/REDEEMING pending claims
 * last touched before the stuck TTL cutoff (crash-resume sweep).
 */
export interface VoucherSweepCriteria {
  /** ISO now: ISSUED/EXPIRING vouchers with expiresAt <= nowIso are due. */
  nowIso: string;
  /** ISO cutoff: VOIDING/REDEEMING rows not updated since this are stuck. */
  stuckBeforeIso: string;
  /** Batch cap per sweep pass. */
  limit: number;
}

export interface InputVoucherCriteria {
  programmeId?: string;
  beneficiaryId?: string;
  farmerId?: string;
  status?: InputVoucherStatus;
}

export interface RedemptionRecord {
  id: string;
  /**
   * W2-C2 (V-32): redemptions are PER-PART rows; the hard anti-double-spend
   * constraint is UNIQUE (voucher_id, part_seq) (migration 100). part 1 keeps
   * the legacy idempotency key input-voucher-redemption:<voucherId>.
   */
  voucherId: string;
  /** 1-based redemption part sequence within the voucher (default 1). */
  partSeq?: number;
  programmeId: string;
  supplierId: string;
  invoiceRef: string;
  amountKobo: number;
  /** UNIQUE — transport retries replay, never double-post. */
  idempotencyKey: string;
  ledgerEntryId: string;
  createdAt: string;
}

export interface RedemptionCriteria {
  voucherId?: string;
  programmeId?: string;
  supplierId?: string;
}

/**
 * Funded-float backing state per programme (stage 23, audit C3 —
 * infra/postgres/046_voucher_programme_funding.sql). Invariant:
 * `reservedKobo + settledKobo <= fundedKobo` — outstanding plus settled face
 * value never exceeds actually-funded money.
 */
export interface ProgrammeFundingRecord {
  programmeId: string;
  /** Money actually topped up into the programme float. */
  fundedKobo: number;
  /** Face value reserved by live vouchers (ISSUED / pending states). */
  reservedKobo: number;
  /** Face value paid out on REDEEMED vouchers. */
  settledKobo: number;
  updatedAt: string;
}

export const FUNDING_EVENT_KINDS = ['top_up', 'settle', 'release', 'refund'] as const;
export type FundingEventKind = (typeof FUNDING_EVENT_KINDS)[number];

export interface FundingEventRecord {
  id: string;
  programmeId: string;
  kind: FundingEventKind;
  amountKobo: number;
  /**
   * UNIQUE. top_up events carry the mandatory CLIENT idempotency key;
   * settle/release events carry the system marker
   * input-voucher-funding-{settle,release}:<voucherId> so a crash-resume or
   * concurrent retry applies the funding move exactly once per voucher.
   */
  idempotencyKey: string;
  reference?: string;
  createdBy: string;
  createdAt: string;
}

export interface FundingTopUpResult {
  event: FundingEventRecord;
  funding: ProgrammeFundingRecord;
  /** True when the idempotency key was already recorded — no double credit. */
  replayed: boolean;
}

/**
 * Opaque transaction handle scoped to
 * SubsidyProgrammeRepository.withAllocationLock (stage 24, audit A4-2). The
 * pg implementation passes the lock-transaction client so the conditional
 * reserve UPDATE and the voucher INSERT commit — or roll back — TOGETHER
 * with the programme row lock; the in-memory implementation passes nothing
 * (its reserve/create steps are already atomic under the promise mutex).
 */
export interface AllocationTx {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount?: number | null }>;
}

export interface ProgrammeFundingRepository {
  getFunding(programmeId: string): Promise<ProgrammeFundingRecord | undefined>;
  /**
   * Credits funded_kobo, idempotent on the event idempotency key: a replay
   * returns the original event WITHOUT double-crediting the float.
   */
  creditTopUp(event: FundingEventRecord): Promise<FundingTopUpResult>;
  /**
   * Atomic float reservation (audit C3): a single conditional UPDATE
   * (funded - reserved - settled >= amount); false means the float cannot
   * back the voucher and NOTHING may be issued. Pass the allocation-lock
   * `tx` (stage 24, audit A4-2) so the reservation commits/rolls back WITH
   * the voucher insert.
   */
  reserve(programmeId: string, amountKobo: number, tx?: AllocationTx): Promise<boolean>;
  /** Compensating release for a reservation whose voucher insert failed. */
  unreserve(programmeId: string, amountKobo: number): Promise<void>;
  /**
   * Exactly-once reserved → settled move, marker-keyed per voucher so
   * crash-resume replays never double-settle. No-op when the marker exists
   * or no reservation backs the voucher (legacy pre-046 vouchers).
   */
  settleReserved(programmeId: string, amountKobo: number, markerKey: string, actorId: string): Promise<void>;
  /**
   * Exactly-once reservation release on expire/void, marker-keyed per
   * voucher. Same no-op semantics as settleReserved.
   */
  releaseReserved(programmeId: string, amountKobo: number, markerKey: string, actorId: string): Promise<void>;
  /**
   * W2-C2 (V-02): exactly-once settled → available move on refund,
   * marker-keyed per voucher (`input-voucher-funding-refund:<voucherId>`) so
   * a crash-resume or retry never double-returns settled money. No-op when
   * the marker exists or no settled amount backs the voucher (legacy rows).
   */
  refundSettled(programmeId: string, amountKobo: number, markerKey: string, actorId: string): Promise<void>;
}

export interface SubsidyProgrammeRepository {
  create(record: SubsidyProgrammeRecord): Promise<SubsidyProgrammeRecord>;
  findById(id: string): Promise<SubsidyProgrammeRecord | undefined>;
  find(criteria: ProgrammeCriteria): Promise<SubsidyProgrammeRecord[]>;
  updateExpected(
    id: string,
    patch: Partial<SubsidyProgrammeRecord>,
    expected: Partial<SubsidyProgrammeRecord>
  ): Promise<SubsidyProgrammeRecord>;
  /**
   * Serialises the callback per programme (stage 22, audit C2-10): the
   * budget/cap check + voucher insert inside the callback cannot interleave
   * with a concurrent allocation for the same programme. The pg
   * implementation holds a `SELECT ... FOR UPDATE` row lock on the programme
   * for the callback's duration; the in-memory implementation chains a
   * per-programme promise mutex (Node is single-threaded, so each awaited
   * step is atomic — the chain closes the check-then-act window).
   */
  withAllocationLock<T>(programmeId: string, fn: (tx?: AllocationTx) => Promise<T>): Promise<T>;
}

export interface BeneficiaryRepository {
  /** Throws ConflictException on duplicate (programmeId, farmerId) or (programmeId, ninHash). */
  create(record: BeneficiaryRecord): Promise<BeneficiaryRecord>;
  findById(id: string): Promise<BeneficiaryRecord | undefined>;
  findByProgrammeAndFarmer(programmeId: string, farmerId: string): Promise<BeneficiaryRecord | undefined>;
  find(criteria: BeneficiaryCriteria): Promise<BeneficiaryRecord[]>;
}

export interface InputVoucherRepository {
  /**
   * True when updateExpected persists a passed outbox event in the same
   * database transaction as the state change (PostgreSQL implementation).
   * Absent/false for the in-memory implementation — callers must then
   * persist the event via DomainEventsService.persist themselves.
   */
  readonly transactionalOutbox?: boolean;
  /**
   * Throws ConflictException when idempotencyKey already exists. Pass the
   * allocation-lock `tx` (stage 24, audit A4-2) so the insert commits/rolls
   * back WITH the float reservation.
   */
  create(record: InputVoucherRecord, tx?: AllocationTx): Promise<InputVoucherRecord>;
  findById(id: string): Promise<InputVoucherRecord | undefined>;
  findByIdempotencyKey(key: string): Promise<InputVoucherRecord | undefined>;
  find(criteria: InputVoucherCriteria): Promise<InputVoucherRecord[]>;
  /**
   * Compare-and-set; throws ConflictException when the row moved on. When
   * `outboxEvent` is passed and the implementation sets `transactionalOutbox`,
   * the state change and the outbox append commit in ONE database
   * transaction (wave AG5), closing the dual-write window on the redemption
   * money path.
   */
  updateExpected(
    id: string,
    patch: Partial<InputVoucherRecord>,
    expected: Partial<InputVoucherRecord>,
    outboxEvent?: DomainEvent
  ): Promise<InputVoucherRecord>;
  /**
   * WP-G12 batch selection for the stuck-voucher sweeper. The pg
   * implementation selects FOR UPDATE SKIP LOCKED so concurrent sweepers
   * never block on rows locked by an in-flight transition; state
   * re-verification on write stays with the updateExpected CAS, so a
   * double-run is a no-op.
   */
  findSweepCandidates?(criteria: VoucherSweepCriteria): Promise<InputVoucherRecord[]>;
}

export interface RedemptionRepository {
  /** Throws ConflictException when voucherId or idempotencyKey already exists. */
  create(record: RedemptionRecord): Promise<RedemptionRecord>;
  findByIdempotencyKey(key: string): Promise<RedemptionRecord | undefined>;
  find(criteria: RedemptionCriteria): Promise<RedemptionRecord[]>;
}

// ------------------------------------------------------------ in-memory

function matches<T>(record: T, expected: Partial<T>): boolean {
  for (const [key, value] of Object.entries(expected)) {
    if (record[key as keyof T] !== value) {
      return false;
    }
  }
  return true;
}

export class InMemorySubsidyProgrammeRepository implements SubsidyProgrammeRepository {
  private readonly items = new Map<string, SubsidyProgrammeRecord>();
  private readonly allocationLocks = new Map<string, Promise<unknown>>();

  async create(record: SubsidyProgrammeRecord): Promise<SubsidyProgrammeRecord> {
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findById(id: string): Promise<SubsidyProgrammeRecord | undefined> {
    const record = this.items.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async find(criteria: ProgrammeCriteria): Promise<SubsidyProgrammeRecord[]> {
    return [...this.items.values()]
      .filter((item) => !criteria.status || item.status === criteria.status)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((item) => structuredClone(item));
  }

  async updateExpected(
    id: string,
    patch: Partial<SubsidyProgrammeRecord>,
    expected: Partial<SubsidyProgrammeRecord>
  ): Promise<SubsidyProgrammeRecord> {
    const current = this.items.get(id);
    if (!current || !matches(current, expected)) {
      throw new ConflictException(`Programme '${id}' changed concurrently; reload and retry`);
    }
    const updated = { ...current, ...patch };
    this.items.set(id, updated);
    return structuredClone(updated);
  }

  async withAllocationLock<T>(programmeId: string, fn: (tx?: AllocationTx) => Promise<T>): Promise<T> {
    // Per-programme promise-chain mutex: mirrors the pg row lock so the
    // budget/cap check + insert serialise in tests exactly as in production.
    // No tx handle exists in memory (each awaited step is already atomic);
    // the callback receives `undefined` and compensates failures itself.
    const previous = this.allocationLocks.get(programmeId) ?? Promise.resolve();
    const run = previous.then(() => fn());
    this.allocationLocks.set(
      programmeId,
      run.catch(() => undefined)
    );
    return run;
  }
}

export class InMemoryBeneficiaryRepository implements BeneficiaryRepository {
  private readonly items = new Map<string, BeneficiaryRecord>();

  async create(record: BeneficiaryRecord): Promise<BeneficiaryRecord> {
    for (const existing of this.items.values()) {
      if (existing.programmeId === record.programmeId && existing.farmerId === record.farmerId) {
        throw new ConflictException('This farmer is already enrolled in the programme');
      }
      if (existing.programmeId === record.programmeId && existing.ninHash === record.ninHash) {
        throw new ConflictException('This NIN is already enrolled in the programme');
      }
    }
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findById(id: string): Promise<BeneficiaryRecord | undefined> {
    const record = this.items.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async findByProgrammeAndFarmer(
    programmeId: string,
    farmerId: string
  ): Promise<BeneficiaryRecord | undefined> {
    const record = [...this.items.values()].find(
      (item) => item.programmeId === programmeId && item.farmerId === farmerId
    );
    return record ? structuredClone(record) : undefined;
  }

  async find(criteria: BeneficiaryCriteria): Promise<BeneficiaryRecord[]> {
    return [...this.items.values()]
      .filter(
        (item) =>
          (!criteria.programmeId || item.programmeId === criteria.programmeId) &&
          (!criteria.farmerId || item.farmerId === criteria.farmerId)
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((item) => structuredClone(item));
  }
}

export class InMemoryInputVoucherRepository implements InputVoucherRepository {
  private readonly items = new Map<string, InputVoucherRecord>();

  async create(record: InputVoucherRecord): Promise<InputVoucherRecord> {
    for (const existing of this.items.values()) {
      if (existing.idempotencyKey === record.idempotencyKey) {
        throw new ConflictException('A record with these unique values already exists');
      }
    }
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findById(id: string): Promise<InputVoucherRecord | undefined> {
    const record = this.items.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async findByIdempotencyKey(key: string): Promise<InputVoucherRecord | undefined> {
    const record = [...this.items.values()].find((item) => item.idempotencyKey === key);
    return record ? structuredClone(record) : undefined;
  }

  async find(criteria: InputVoucherCriteria): Promise<InputVoucherRecord[]> {
    return [...this.items.values()]
      .filter(
        (item) =>
          (!criteria.programmeId || item.programmeId === criteria.programmeId) &&
          (!criteria.beneficiaryId || item.beneficiaryId === criteria.beneficiaryId) &&
          (!criteria.farmerId || item.farmerId === criteria.farmerId) &&
          (!criteria.status || item.status === criteria.status)
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((item) => structuredClone(item));
  }

  async updateExpected(
    id: string,
    patch: Partial<InputVoucherRecord>,
    expected: Partial<InputVoucherRecord>
  ): Promise<InputVoucherRecord> {
    const current = this.items.get(id);
    if (!current || !matches(current, expected)) {
      throw new ConflictException(`Voucher '${id}' changed concurrently; reload and retry`);
    }
    // WP-G12: stamp the state-write time (mirrors the pg repo's
    // updated_at = now() on every guarded write) so the stuck-voucher
    // sweeper can age pending claims.
    const updated = { ...current, ...patch, updatedAt: new Date().toISOString() };
    this.items.set(id, updated);
    return structuredClone(updated);
  }

  /** Single-process equivalent of the pg FOR UPDATE SKIP LOCKED batch. */
  async findSweepCandidates(criteria: VoucherSweepCriteria): Promise<InputVoucherRecord[]> {
    return [...this.items.values()]
      .filter((item) => {
        if (
          (item.status === 'ISSUED' || item.status === 'EXPIRING' || item.status === 'PARTIALLY_REDEEMED') &&
          item.expiresAt <= criteria.nowIso
        ) {
          return true;
        }
        if (item.status === 'VOIDING' || item.status === 'REDEEMING' || item.status === 'REFUNDING') {
          return (item.updatedAt ?? item.createdAt) <= criteria.stuckBeforeIso;
        }
        return false;
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, Math.max(0, criteria.limit))
      .map((item) => structuredClone(item));
  }
}

export class InMemoryRedemptionRepository implements RedemptionRepository {
  private readonly items = new Map<string, RedemptionRecord>();

  async create(record: RedemptionRecord): Promise<RedemptionRecord> {
    const partSeq = record.partSeq ?? 1;
    for (const existing of this.items.values()) {
      // W2-C2 (V-32): anti-double-spend is per (voucher, part) — a voucher
      // may carry several redemption parts, never the same part twice.
      if (existing.voucherId === record.voucherId && (existing.partSeq ?? 1) === partSeq) {
        throw new ConflictException(`Voucher '${record.voucherId}' redemption part ${partSeq} already exists`);
      }
      if (existing.idempotencyKey === record.idempotencyKey) {
        throw new ConflictException('A record with these unique values already exists');
      }
    }
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findByIdempotencyKey(key: string): Promise<RedemptionRecord | undefined> {
    const record = [...this.items.values()].find((item) => item.idempotencyKey === key);
    return record ? structuredClone(record) : undefined;
  }

  async find(criteria: RedemptionCriteria): Promise<RedemptionRecord[]> {
    return [...this.items.values()]
      .filter(
        (item) =>
          (!criteria.voucherId || item.voucherId === criteria.voucherId) &&
          (!criteria.programmeId || item.programmeId === criteria.programmeId) &&
          (!criteria.supplierId || item.supplierId === criteria.supplierId)
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((item) => structuredClone(item));
  }
}

export function createInMemorySubsidyProgrammeRepository(): InMemorySubsidyProgrammeRepository {
  return new InMemorySubsidyProgrammeRepository();
}

export function createInMemoryBeneficiaryRepository(): InMemoryBeneficiaryRepository {
  return new InMemoryBeneficiaryRepository();
}

export function createInMemoryInputVoucherRepository(): InMemoryInputVoucherRepository {
  return new InMemoryInputVoucherRepository();
}

export function createInMemoryRedemptionRepository(): InMemoryRedemptionRepository {
  return new InMemoryRedemptionRepository();
}

/**
 * In-memory funded-float store (stage 23, audit C3). Mirrors the pg
 * conditional UPDATEs: Node's single-threaded awaits make each method
 * atomic, and the event-key set mirrors the UNIQUE idempotency_key marker
 * that makes settle/release exactly-once per voucher.
 */
export class InMemoryProgrammeFundingRepository implements ProgrammeFundingRepository {
  private readonly funding = new Map<string, ProgrammeFundingRecord>();
  private readonly events = new Map<string, FundingEventRecord>();

  async getFunding(programmeId: string): Promise<ProgrammeFundingRecord | undefined> {
    const record = this.funding.get(programmeId);
    return record ? { ...record } : undefined;
  }

  async creditTopUp(event: FundingEventRecord): Promise<FundingTopUpResult> {
    const replay = this.events.get(event.idempotencyKey);
    if (replay) {
      // Stage 24 (audit A4-9): same key + different payload is a client bug
      // on a money endpoint — 409, never a silent replay.
      if (
        replay.programmeId !== event.programmeId ||
        replay.kind !== event.kind ||
        replay.amountKobo !== event.amountKobo
      ) {
        throw new ConflictException(
          `Idempotency key '${event.idempotencyKey}' was already used with a different funding payload`
        );
      }
      return {
        event: { ...replay },
        funding: { ...this.requireFunding(event.programmeId) },
        replayed: true
      };
    }
    const current = this.funding.get(event.programmeId) ?? {
      programmeId: event.programmeId,
      fundedKobo: 0,
      reservedKobo: 0,
      settledKobo: 0,
      updatedAt: event.createdAt
    };
    const updated: ProgrammeFundingRecord = {
      ...current,
      fundedKobo: current.fundedKobo + event.amountKobo,
      updatedAt: event.createdAt
    };
    this.funding.set(event.programmeId, updated);
    this.events.set(event.idempotencyKey, { ...event });
    return { event: { ...event }, funding: { ...updated }, replayed: false };
  }

  async reserve(programmeId: string, amountKobo: number): Promise<boolean> {
    const current = this.funding.get(programmeId);
    if (!current || current.fundedKobo - current.reservedKobo - current.settledKobo < amountKobo) {
      return false;
    }
    this.funding.set(programmeId, {
      ...current,
      reservedKobo: current.reservedKobo + amountKobo,
      updatedAt: new Date().toISOString()
    });
    return true;
  }

  async unreserve(programmeId: string, amountKobo: number): Promise<void> {
    const current = this.funding.get(programmeId);
    if (!current || current.reservedKobo < amountKobo) {
      return;
    }
    this.funding.set(programmeId, {
      ...current,
      reservedKobo: current.reservedKobo - amountKobo,
      updatedAt: new Date().toISOString()
    });
  }

  async settleReserved(programmeId: string, amountKobo: number, markerKey: string, actorId: string): Promise<void> {
    this.applyMarker(programmeId, amountKobo, markerKey, actorId, 'settle');
  }

  async releaseReserved(programmeId: string, amountKobo: number, markerKey: string, actorId: string): Promise<void> {
    this.applyMarker(programmeId, amountKobo, markerKey, actorId, 'release');
  }

  async refundSettled(programmeId: string, amountKobo: number, markerKey: string, actorId: string): Promise<void> {
    this.applyMarker(programmeId, amountKobo, markerKey, actorId, 'refund');
  }

  private applyMarker(
    programmeId: string,
    amountKobo: number,
    markerKey: string,
    actorId: string,
    kind: 'settle' | 'release' | 'refund'
  ): void {
    if (this.events.has(markerKey)) {
      return; // exactly-once: the marker proves the move already happened
    }
    const current = this.funding.get(programmeId);
    // Stage 24 (audit A4-8): record the marker UNCONDITIONALLY, exactly like
    // the pg CTE (INSERT ... ON CONFLICT DO NOTHING). Recording it even when
    // the funding move no-ops (legacy/unbacked voucher) keeps a crash-resume
    // retry from moving ANOTHER voucher's reservation after unrelated
    // issuance raised reservedKobo >= amount.
    this.events.set(markerKey, {
      id: markerKey,
      programmeId,
      kind,
      amountKobo,
      idempotencyKey: markerKey,
      createdBy: actorId,
      createdAt: new Date().toISOString()
    });
    if (kind === 'refund') {
      // W2-C2 (V-02): refund moves SETTLED money back to available — the
      // source bucket is settledKobo, not the reservation. Fail closed (no
      // negative settled float) when nothing settled backs the refund.
      if (!current || current.settledKobo < amountKobo) {
        return;
      }
      this.funding.set(programmeId, {
        ...current,
        settledKobo: current.settledKobo - amountKobo,
        updatedAt: new Date().toISOString()
      });
      return;
    }
    if (!current || current.reservedKobo < amountKobo) {
      return; // no backing reservation (legacy voucher) — fail closed, no negative float
    }
    this.funding.set(programmeId, {
      ...current,
      reservedKobo: current.reservedKobo - amountKobo,
      settledKobo: kind === 'settle' ? current.settledKobo + amountKobo : current.settledKobo,
      updatedAt: new Date().toISOString()
    });
  }

  private requireFunding(programmeId: string): ProgrammeFundingRecord {
    const record = this.funding.get(programmeId);
    if (!record) {
      throw new ConflictException(`Programme '${programmeId}' has no funding row`);
    }
    return record;
  }
}

export function createInMemoryProgrammeFundingRepository(): InMemoryProgrammeFundingRepository {
  return new InMemoryProgrammeFundingRepository();
}
