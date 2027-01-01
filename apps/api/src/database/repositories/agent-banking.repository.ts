import { ConflictException } from '@nestjs/common';
import type { LedgerAccount } from '@agric-platform/shared';
import type { DomainEvent } from '../../core/domain-events.service.js';
import type { InMemoryLedgerAccountRepository } from './ledger.repository.js';

/**
 * Agent-banking persistence ports (wave AGENTBANK). Rows map to the
 * agent_banking schema (infra/postgres/032_agent_banking.sql). These tables
 * hold OPERATIONAL records only — every value movement posts through the
 * double-entry ledger (finance module) and is cross-referenced by
 * `ledgerEntryId`. State machines advance via compare-and-set
 * (`updateExpected`) so concurrent transitions surface as 409 instead of
 * silently overwriting each other, mirroring the loan disbursement path.
 */

// W2-C2 (V-40, migration 103): DEREGISTERING/DEREGISTERED close-out. The
// close-out sweeps the float to zero with balanced legs and settles accrued
// commission; pre-issued vouchers stay redeemable until voucherGraceUntil.
export const AGENT_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'DEREGISTERING', 'DEREGISTERED'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const AGENT_TOPUP_STATUSES = ['REQUESTED', 'APPROVED', 'SETTLED', 'REJECTED'] as const;
export type AgentTopUpStatus = (typeof AGENT_TOPUP_STATUSES)[number];

// REDEEMING (stage 22, audit C3/C2-9): the voucher CASes ISSUED→REDEEMING
// BEFORE the ledger posting so a redeem vs void race cannot both act on the
// same voucher — only the CAS winner posts voucher-redemption:<id>.
export const AGENT_VOUCHER_STATUSES = ['ISSUED', 'REDEEMING', 'REDEEMED', 'EXPIRED', 'VOIDED'] as const;
export type AgentVoucherStatus = (typeof AGENT_VOUCHER_STATUSES)[number];

// W2-C2 (V-08, migration 102): 'reversal' is the compensating-adjustment
// type posted by the maker-checker reversal instrument; its row carries
// reversalOfTransactionId (+ optional fraudCaseId) and a NEGATIVE
// commissionKobo so statement sums net out.
export const AGENT_TRANSACTION_TYPES = ['cash_in', 'cash_out', 'voucher_redemption', 'reversal'] as const;
export type AgentTransactionType = (typeof AGENT_TRANSACTION_TYPES)[number];

export interface AgentRecord {
  id: string;
  userId: string;
  /** Organisation / cooperative the agent operates under. */
  organisation: string;
  status: AgentStatus;
  /** Ledger sub-account backing the agent float (agent:<id>:float). */
  floatAccountCode: string;
  /** Ledger liability account accruing commissions (agent:<id>:commission_payable). */
  commissionAccountCode: string;
  dailyLimitKobo: number;
  lowFloatThresholdKobo: number;
  /** W2-C2 (V-40, migration 103): close-out bookkeeping. */
  deregisteredAt?: string;
  /** V-40: pre-issued vouchers stay redeemable until this instant (grace window). */
  voucherGraceUntil?: string;
  deregistrationReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentCriteria {
  status?: AgentStatus;
  userId?: string;
}

export interface AgentFloatTopUpRecord {
  id: string;
  agentId: string;
  amountKobo: number;
  status: AgentTopUpStatus;
  requestedBy: string;
  decidedBy?: string;
  decidedAt?: string;
  settledAt?: string;
  ledgerEntryId?: string;
  rejectionReason?: string;
  /**
   * Client idempotency key (stage 22, audit C2-9) — partial UNIQUE in pg;
   * transport retries replay the original request instead of creating a
   * second settleable row. NULL only on rows predating migration 042.
   */
  idempotencyKey?: string;
  /**
   * Canonical payload fingerprint (Stage 27 WP-G11): same key + same
   * payload replays; same key + a different payload is a 409
   * IDEMPOTENCY_PAYLOAD_MISMATCH. Undefined only on pre-061 legacy rows.
   */
  payloadHash?: string;
  createdAt: string;
}

export interface AgentTopUpCriteria {
  agentId?: string;
  status?: AgentTopUpStatus;
}

export interface AgentDeviceRecord {
  id: string;
  agentId: string;
  /** SHA-256 hash of `agent-device:<agentId>:<token>` — raw tokens NEVER persist (V-41/V-60 hash-at-rest doctrine). */
  deviceTokenHash: string;
  label?: string;
  status: 'ACTIVE' | 'REVOKED';
  boundBy: string;
  revokedBy?: string;
  revokedAt?: string;
  revokeReason?: string;
  createdAt: string;
}

export const AGENT_REVERSAL_STATUSES = ['PENDING', 'APPROVED', 'POSTED', 'REJECTED'] as const;
export type AgentReversalStatus = (typeof AGENT_REVERSAL_STATUSES)[number];

/** W2-C2 (V-08): maker-checker reversal request for an agent transaction. */
export interface AgentReversalRecord {
  id: string;
  agentId: string;
  transactionId: string;
  amountKobo: number;
  reason: string;
  fraudCaseId?: string;
  status: AgentReversalStatus;
  initiatedBy: string;
  decidedBy?: string;
  decidedAt?: string;
  ledgerEntryId?: string;
  reversalTransactionId?: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface AgentDeviceRepository {
  create(record: AgentDeviceRecord): Promise<AgentDeviceRecord>;
  findByAgentAndHash(agentId: string, deviceTokenHash: string): Promise<AgentDeviceRecord | undefined>;
  findById(id: string): Promise<AgentDeviceRecord | undefined>;
  findByAgent(agentId: string): Promise<AgentDeviceRecord[]>;
  updateExpected(
    id: string,
    patch: Partial<AgentDeviceRecord>,
    expected: { status: AgentDeviceRecord['status'] }
  ): Promise<AgentDeviceRecord>;
}

export interface AgentReversalRepository {
  create(record: AgentReversalRecord): Promise<AgentReversalRecord>;
  findById(id: string): Promise<AgentReversalRecord | undefined>;
  findByIdempotencyKey(key: string): Promise<AgentReversalRecord | undefined>;
  /** Live (PENDING/APPROVED/POSTED) reversal for a transaction — one per tx. */
  findLiveByTransaction(transactionId: string): Promise<AgentReversalRecord | undefined>;
  findByAgent(agentId: string): Promise<AgentReversalRecord[]>;
  updateExpected(
    id: string,
    patch: Partial<AgentReversalRecord>,
    expected: { status: AgentReversalStatus }
  ): Promise<AgentReversalRecord>;
}

export interface AgentVoucherRecord {
  id: string;
  agentId: string;
  farmerId: string;
  amountKobo: number;
  expiresAt: string;
  nonce: string;
  /** HMAC-SHA256 hex over the canonical voucher payload (server-side secret). */
  signature: string;
  status: AgentVoucherStatus;
  redeemedAt?: string;
  ledgerEntryId?: string;
  /** Optional client idempotency key — transport retries replay, never duplicate. */
  idempotencyKey?: string;
  /**
   * Canonical payload fingerprint (Stage 27 WP-G11): same key + same
   * payload replays; same key + a different payload is a 409
   * IDEMPOTENCY_PAYLOAD_MISMATCH. Undefined only on pre-061 legacy rows.
   */
  payloadHash?: string;
  /** W2-C2 (V-33, migration 101): issuance-liability ledger entry (DR float / CR voucher_liability) posted at issue. */
  issuanceLedgerEntryId?: string;
  /** V-33: liability settlement entry posted at redemption. */
  settleLedgerEntryId?: string;
  /** V-33: NONE (legacy) | PAYABLE (expired unredeemed — refund owed) | PAID. */
  refundStatus?: 'NONE' | 'PAYABLE' | 'PAID';
  refundLedgerEntryId?: string;
  refundedAt?: string;
  createdAt: string;
}

export interface AgentVoucherCriteria {
  agentId?: string;
  farmerId?: string;
  status?: AgentVoucherStatus;
}

export interface AgentTransactionRecord {
  id: string;
  agentId: string;
  farmerId: string;
  type: AgentTransactionType;
  amountKobo: number;
  commissionKobo: number;
  /** UNIQUE — transport retries with the same key replay, never double-post. */
  idempotencyKey: string;
  ledgerEntryId: string;
  /**
   * Canonical payload fingerprint (Stage 27 WP-G11): same key + same
   * payload replays; same key + a different payload is a 409
   * IDEMPOTENCY_PAYLOAD_MISMATCH. Undefined only on pre-061 legacy rows.
   */
  payloadHash?: string;
  voucherId?: string;
  /**
   * Basis of the farmer presence proof (OTP) that authorised the cash
   * transaction: 'stub' (deterministic dev driver, non-production only) or
   * 'live'. Voucher redemptions carry no OTP and leave this unset.
   */
  otpBasis?: 'stub' | 'live';
  /** W2-C2 (V-08, migration 102): on type='reversal' rows — the reversed transaction. */
  reversalOfTransactionId?: string;
  /** V-08: fraud case (fraud.sentinel_cases id) the reversal resolves. */
  fraudCaseId?: string;
  createdAt: string;
}

export interface AgentTransactionCriteria {
  agentId?: string;
  farmerId?: string;
  type?: AgentTransactionType;
  /** Filter to the transaction that settled this voucher (redemptions only). */
  voucherId?: string;
  /** Inclusive ISO date/datetime bounds on createdAt. */
  from?: string;
  to?: string;
}

export interface AgentBankingAgentRepository {
  create(record: AgentRecord): Promise<AgentRecord>;
  /**
   * OB-12: agent registration + float/commission ledger-account provisioning
   * as ONE atomic unit. On the pg driver all three writes share a single
   * transaction (accounts use ensure semantics: INSERT ... ON CONFLICT (code)
   * DO NOTHING), so a failed agents insert rolls the accounts back. The
   * in-memory implementation compensates by removing accounts it created.
   */
  createWithLedgerAccounts(record: AgentRecord, accounts: LedgerAccount[]): Promise<AgentRecord>;
  findById(id: string): Promise<AgentRecord | undefined>;
  findByUserId(userId: string): Promise<AgentRecord | undefined>;
  find(criteria: AgentCriteria): Promise<AgentRecord[]>;
  updateExpected(
    id: string,
    patch: Partial<AgentRecord>,
    expected: Partial<AgentRecord>
  ): Promise<AgentRecord>;
}

export interface AgentFloatTopUpRepository {
  /**
   * True when updateExpected persists a passed outbox event in the same
   * database transaction as the state change (PostgreSQL implementation).
   * Absent/false for the in-memory implementation — callers must then
   * persist the event via DomainEventsService.persist themselves.
   */
  readonly transactionalOutbox?: boolean;
  /** Throws ConflictException when idempotencyKey already exists. */
  create(record: AgentFloatTopUpRecord): Promise<AgentFloatTopUpRecord>;
  findById(id: string): Promise<AgentFloatTopUpRecord | undefined>;
  findByIdempotencyKey(key: string): Promise<AgentFloatTopUpRecord | undefined>;
  find(criteria: AgentTopUpCriteria): Promise<AgentFloatTopUpRecord[]>;
  /**
   * Compare-and-set update. When `outboxEvent` is passed and the
   * implementation sets `transactionalOutbox`, the state change and the
   * outbox append commit in ONE database transaction (wave AG5), closing
   * the dual-write window on the float-settlement money path.
   */
  updateExpected(
    id: string,
    patch: Partial<AgentFloatTopUpRecord>,
    expected: Partial<AgentFloatTopUpRecord>,
    outboxEvent?: DomainEvent
  ): Promise<AgentFloatTopUpRecord>;
}

export interface AgentVoucherRepository {
  /** Throws ConflictException when idempotencyKey already exists. */
  create(record: AgentVoucherRecord): Promise<AgentVoucherRecord>;
  findById(id: string): Promise<AgentVoucherRecord | undefined>;
  findByIdempotencyKey(key: string): Promise<AgentVoucherRecord | undefined>;
  find(criteria: AgentVoucherCriteria): Promise<AgentVoucherRecord[]>;
  /** Compare-and-set on status; throws ConflictException when it moved on. */
  updateExpected(
    id: string,
    patch: Partial<AgentVoucherRecord>,
    expected: Partial<AgentVoucherRecord>
  ): Promise<AgentVoucherRecord>;
}

export interface AgentTransactionRepository {
  findById(id: string): Promise<AgentTransactionRecord | undefined>;
  /** Throws ConflictException when idempotencyKey already exists. */
  create(record: AgentTransactionRecord): Promise<AgentTransactionRecord>;
  findByIdempotencyKey(key: string): Promise<AgentTransactionRecord | undefined>;
  find(criteria: AgentTransactionCriteria): Promise<AgentTransactionRecord[]>;
}

export class InMemoryAgentBankingAgentRepository implements AgentBankingAgentRepository {
  private readonly items = new Map<string, AgentRecord>();

  /**
   * @param ledgerAccounts OB-12: shared ledger-account store for the atomic
   *   register-with-accounts write. When omitted the accounts are not
   *   provisioned (bare unit-test constructions keep working).
   */
  constructor(private readonly ledgerAccounts?: InMemoryLedgerAccountRepository) {}

  async create(record: AgentRecord): Promise<AgentRecord> {
    for (const existing of this.items.values()) {
      if (existing.userId === record.userId) {
        throw new ConflictException('This user is already registered as an agent');
      }
    }
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  /**
   * In-memory counterpart of the pg single-transaction write (OB-12):
   * provisions only accounts that do not exist yet (ensure semantics); when
   * the agent insert fails, the accounts THIS call created are removed so no
   * orphaned ledger accounts persist.
   */
  async createWithLedgerAccounts(record: AgentRecord, accounts: LedgerAccount[]): Promise<AgentRecord> {
    const createdAccounts: string[] = [];
    try {
      for (const account of accounts) {
        if (this.ledgerAccounts && !(await this.ledgerAccounts.findByCode(account.code))) {
          await this.ledgerAccounts.create(account);
          createdAccounts.push(account.code);
        }
      }
      return await this.create(record);
    } catch (error) {
      for (const code of createdAccounts) {
        await this.ledgerAccounts?.remove(code);
      }
      throw error;
    }
  }

  async findById(id: string): Promise<AgentRecord | undefined> {
    const record = this.items.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async findByUserId(userId: string): Promise<AgentRecord | undefined> {
    const record = [...this.items.values()].find((item) => item.userId === userId);
    return record ? structuredClone(record) : undefined;
  }

  async find(criteria: AgentCriteria): Promise<AgentRecord[]> {
    return [...this.items.values()]
      .filter(
        (item) =>
          (!criteria.status || item.status === criteria.status) &&
          (!criteria.userId || item.userId === criteria.userId)
      )
      .map((item) => structuredClone(item));
  }

  async updateExpected(
    id: string,
    patch: Partial<AgentRecord>,
    expected: Partial<AgentRecord>
  ): Promise<AgentRecord> {
    const current = this.items.get(id);
    if (!current) {
      throw new ConflictException(`Agent '${id}' changed concurrently; reload and retry`);
    }
    for (const [key, value] of Object.entries(expected)) {
      if (current[key as keyof AgentRecord] !== value) {
        throw new ConflictException(`Agent '${id}' changed concurrently; reload and retry`);
      }
    }
    const updated = { ...current, ...patch };
    this.items.set(id, updated);
    return structuredClone(updated);
  }
}

export class InMemoryAgentFloatTopUpRepository implements AgentFloatTopUpRepository {
  private readonly items = new Map<string, AgentFloatTopUpRecord>();

  async create(record: AgentFloatTopUpRecord): Promise<AgentFloatTopUpRecord> {
    // Mirror the pg partial UNIQUE index on idempotency_key: a retry that
    // raced the original write surfaces as 409 instead of a second
    // settleable top-up row.
    if (record.idempotencyKey) {
      for (const existing of this.items.values()) {
        if (existing.idempotencyKey === record.idempotencyKey) {
          throw new ConflictException('A record with these unique values already exists');
        }
      }
    }
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findById(id: string): Promise<AgentFloatTopUpRecord | undefined> {
    const record = this.items.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async findByIdempotencyKey(key: string): Promise<AgentFloatTopUpRecord | undefined> {
    const record = [...this.items.values()].find((item) => item.idempotencyKey === key);
    return record ? structuredClone(record) : undefined;
  }

  async find(criteria: AgentTopUpCriteria): Promise<AgentFloatTopUpRecord[]> {
    return [...this.items.values()]
      .filter(
        (item) =>
          (!criteria.agentId || item.agentId === criteria.agentId) &&
          (!criteria.status || item.status === criteria.status)
      )
      .map((item) => structuredClone(item));
  }

  async updateExpected(
    id: string,
    patch: Partial<AgentFloatTopUpRecord>,
    expected: Partial<AgentFloatTopUpRecord>
  ): Promise<AgentFloatTopUpRecord> {
    const current = this.items.get(id);
    if (!current) {
      throw new ConflictException(`Float top-up '${id}' changed concurrently; reload and retry`);
    }
    for (const [key, value] of Object.entries(expected)) {
      if (current[key as keyof AgentFloatTopUpRecord] !== value) {
        throw new ConflictException(`Float top-up '${id}' changed concurrently; reload and retry`);
      }
    }
    const updated = { ...current, ...patch };
    this.items.set(id, updated);
    return structuredClone(updated);
  }
}

export class InMemoryAgentVoucherRepository implements AgentVoucherRepository {
  private readonly items = new Map<string, AgentVoucherRecord>();

  async create(record: AgentVoucherRecord): Promise<AgentVoucherRecord> {
    // Mirror the pg partial UNIQUE index on idempotency_key: a retry that
    // raced the original write surfaces as 409 instead of duplicating.
    if (record.idempotencyKey) {
      for (const existing of this.items.values()) {
        if (existing.idempotencyKey === record.idempotencyKey) {
          throw new ConflictException('A record with these unique values already exists');
        }
      }
    }
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findById(id: string): Promise<AgentVoucherRecord | undefined> {
    const record = this.items.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async findByIdempotencyKey(key: string): Promise<AgentVoucherRecord | undefined> {
    const record = [...this.items.values()].find((item) => item.idempotencyKey === key);
    return record ? structuredClone(record) : undefined;
  }

  async find(criteria: AgentVoucherCriteria): Promise<AgentVoucherRecord[]> {
    return [...this.items.values()]
      .filter(
        (item) =>
          (!criteria.agentId || item.agentId === criteria.agentId) &&
          (!criteria.farmerId || item.farmerId === criteria.farmerId) &&
          (!criteria.status || item.status === criteria.status)
      )
      .map((item) => structuredClone(item));
  }

  async updateExpected(
    id: string,
    patch: Partial<AgentVoucherRecord>,
    expected: Partial<AgentVoucherRecord>
  ): Promise<AgentVoucherRecord> {
    const current = this.items.get(id);
    if (!current) {
      throw new ConflictException(`Voucher '${id}' changed concurrently; reload and retry`);
    }
    for (const [key, value] of Object.entries(expected)) {
      if (current[key as keyof AgentVoucherRecord] !== value) {
        throw new ConflictException(`Voucher '${id}' changed concurrently; reload and retry`);
      }
    }
    const updated = { ...current, ...patch };
    this.items.set(id, updated);
    return structuredClone(updated);
  }
}

export class InMemoryAgentTransactionRepository implements AgentTransactionRepository {
  private readonly items = new Map<string, AgentTransactionRecord>();

  async findById(id: string): Promise<AgentTransactionRecord | undefined> {
    const record = this.items.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async create(record: AgentTransactionRecord): Promise<AgentTransactionRecord> {
    // Mirror the pg UNIQUE constraint on idempotency_key: a retry that raced
    // the original write surfaces as 409 instead of double-posting.
    for (const existing of this.items.values()) {
      if (existing.idempotencyKey === record.idempotencyKey) {
        throw new ConflictException('A record with these unique values already exists');
      }
    }
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findByIdempotencyKey(key: string): Promise<AgentTransactionRecord | undefined> {
    const record = [...this.items.values()].find((item) => item.idempotencyKey === key);
    return record ? structuredClone(record) : undefined;
  }

  async find(criteria: AgentTransactionCriteria): Promise<AgentTransactionRecord[]> {
    return [...this.items.values()]
      .filter(
        (item) =>
          (!criteria.agentId || item.agentId === criteria.agentId) &&
          (!criteria.farmerId || item.farmerId === criteria.farmerId) &&
          (!criteria.type || item.type === criteria.type) &&
          (!criteria.voucherId || item.voucherId === criteria.voucherId) &&
          (!criteria.from || item.createdAt >= criteria.from) &&
          (!criteria.to || item.createdAt <= criteria.to)
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((item) => structuredClone(item));
  }
}

export class InMemoryAgentDeviceRepository implements AgentDeviceRepository {
  private readonly items = new Map<string, AgentDeviceRecord>();

  async create(record: AgentDeviceRecord): Promise<AgentDeviceRecord> {
    // Mirror UNIQUE (agent_id, device_token_hash): re-binding replays as 409.
    for (const existing of this.items.values()) {
      if (existing.agentId === record.agentId && existing.deviceTokenHash === record.deviceTokenHash) {
        throw new ConflictException('This device is already bound to the agent');
      }
    }
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findByAgentAndHash(agentId: string, deviceTokenHash: string): Promise<AgentDeviceRecord | undefined> {
    const record = [...this.items.values()].find(
      (item) => item.agentId === agentId && item.deviceTokenHash === deviceTokenHash
    );
    return record ? structuredClone(record) : undefined;
  }

  async findById(id: string): Promise<AgentDeviceRecord | undefined> {
    const record = this.items.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async findByAgent(agentId: string): Promise<AgentDeviceRecord[]> {
    return [...this.items.values()].filter((item) => item.agentId === agentId).map((item) => structuredClone(item));
  }

  async updateExpected(
    id: string,
    patch: Partial<AgentDeviceRecord>,
    expected: { status: AgentDeviceRecord['status'] }
  ): Promise<AgentDeviceRecord> {
    const current = this.items.get(id);
    if (!current || current.status !== expected.status) {
      throw new ConflictException(`Device '${id}' changed concurrently; reload and retry`);
    }
    const updated = { ...current, ...patch };
    this.items.set(id, updated);
    return structuredClone(updated);
  }
}

export class InMemoryAgentReversalRepository implements AgentReversalRepository {
  private readonly items = new Map<string, AgentReversalRecord>();

  async create(record: AgentReversalRecord): Promise<AgentReversalRecord> {
    for (const existing of this.items.values()) {
      if (existing.idempotencyKey === record.idempotencyKey) {
        throw new ConflictException('A record with these unique values already exists');
      }
      // Mirror the partial UNIQUE index: one LIVE reversal per transaction.
      if (
        existing.transactionId === record.transactionId &&
        existing.status !== 'REJECTED'
      ) {
        throw new ConflictException(`Transaction '${record.transactionId}' already has a live reversal`);
      }
    }
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findById(id: string): Promise<AgentReversalRecord | undefined> {
    const record = this.items.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async findByIdempotencyKey(key: string): Promise<AgentReversalRecord | undefined> {
    const record = [...this.items.values()].find((item) => item.idempotencyKey === key);
    return record ? structuredClone(record) : undefined;
  }

  async findLiveByTransaction(transactionId: string): Promise<AgentReversalRecord | undefined> {
    const record = [...this.items.values()].find(
      (item) => item.transactionId === transactionId && item.status !== 'REJECTED'
    );
    return record ? structuredClone(record) : undefined;
  }

  async findByAgent(agentId: string): Promise<AgentReversalRecord[]> {
    return [...this.items.values()].filter((item) => item.agentId === agentId).map((item) => structuredClone(item));
  }

  async updateExpected(
    id: string,
    patch: Partial<AgentReversalRecord>,
    expected: { status: AgentReversalStatus }
  ): Promise<AgentReversalRecord> {
    const current = this.items.get(id);
    if (!current || current.status !== expected.status) {
      throw new ConflictException(`Reversal '${id}' changed concurrently; reload and retry`);
    }
    const updated = { ...current, ...patch };
    this.items.set(id, updated);
    return structuredClone(updated);
  }
}

export function createInMemoryAgentDeviceRepository(): InMemoryAgentDeviceRepository {
  return new InMemoryAgentDeviceRepository();
}

export function createInMemoryAgentReversalRepository(): InMemoryAgentReversalRepository {
  return new InMemoryAgentReversalRepository();
}

export function createInMemoryAgentBankingAgentRepository(
  ledgerAccounts?: InMemoryLedgerAccountRepository
): InMemoryAgentBankingAgentRepository {
  return new InMemoryAgentBankingAgentRepository(ledgerAccounts);
}

export function createInMemoryAgentFloatTopUpRepository(): InMemoryAgentFloatTopUpRepository {
  return new InMemoryAgentFloatTopUpRepository();
}

export function createInMemoryAgentVoucherRepository(): InMemoryAgentVoucherRepository {
  return new InMemoryAgentVoucherRepository();
}

export function createInMemoryAgentTransactionRepository(): InMemoryAgentTransactionRepository {
  return new InMemoryAgentTransactionRepository();
}
