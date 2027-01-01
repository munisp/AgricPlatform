import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EscrowPayout, EscrowRecord, EscrowStatus, LedgerJournalEntry, PaymentProviderPort, User } from '@agric-platform/shared';
import { newId } from '../../common/async-repository.js';
import { isProduction } from '../../common/auth/auth.config.js';
import { TelemetryService } from '../../common/telemetry/telemetry.service.js';
import { AuditService } from '../../core/audit.service.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import {
  ESCROW_PAYOUT_REPOSITORY,
  ESCROW_REPOSITORY,
  ORDER_REPOSITORY
} from '../../database/persistence.tokens.js';
import type {
  AtomicEscrowCompletionRepository,
  EscrowRepository
} from '../../database/repositories/escrow.repository.js';
import type { OrderRepository } from '../../database/repositories/order.repository.js';
import {
  claimPayoutAttempt,
  finalizePayoutAttempt,
  hashPayoutPayload,
  revalidatePayoutClaimLease,
  type EscrowPayoutRepository
} from '../../database/repositories/payout.repository.js';
import { LedgerService } from '../finance/ledger.service.js';
import {
  ESCROW_HOLDS_LIABILITY_ACCOUNT,
  ESCROW_PROVIDER_FLOAT_ACCOUNT,
  escrowLegPostingInput,
  escrowSplitLegPostingInput,
  type EscrowLedgerLeg
} from './escrow-ledger.js';
import { ESCROW_PAYOUT_DRIVER, type EscrowPayoutDriverPort } from './payout.driver.js';

/**
 * Payment provider port token. Stage 22 (audit C2) registers the
 * Paystack/Flutterwave driver adapter against this token from
 * MarketplaceModule (see payment-provider.ts); without a provider the
 * escrow record still tracks state with no network calls, but the
 * deposit/release path then runs unverified — a non-production convenience
 * only.
 */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

/**
 * Deposit evidence captured at the deposit_paid transition (Stage 22,
 * audit C2: verify-before-credit). `verified` is true only when a payment
 * provider confirmed the reference (status success + exact kobo amount).
 */
export interface DepositEvidence {
  reference: string;
  verified: boolean;
}

/** Which order party may drive each escrow transition (admins may drive any). */
type EscrowActor = 'buyer' | 'seller';

/**
 * GAP-M23 — client contract "escrow expiry race" (docs/runbooks/ops.md):
 * a payment intent IS the escrow hold; the intent id is the escrow id and
 * `expiresAt` is the hold's `heldUntil`. Expiry is LAZY: the record is not
 * mutated on read — a held escrow past `heldUntil` reports
 * `status: 'expired'` and the background sweeper (or the admin
 * POST /escrow/expire path) drives the actual auto-refund. A confirmation
 * attempt against an expired intent is refused with 409 `intent_expired`
 * (see transition()) — clients must mint a new intent, never retry.
 */
export interface PaymentIntentView {
  /** Intent id (= escrow record id). */
  id: string;
  orderId: string;
  amountKobo: number;
  /** Escrow status, with the lazy 'expired' overlay for lapsed holds. */
  status: EscrowStatus | 'expired';
  /** Server-issued expiry deadline (the escrow's heldUntil) — countdowns MUST use this, never a client-side estimate. */
  expiresAt: string | null;
  heldAt: string;
  /** True only when a payment provider verified the deposit. */
  depositVerified: boolean;
}

/** Lazy-expiry predicate: a HELD escrow at/past its heldUntil deadline. */
export function isEscrowExpired(
  record: EscrowRecord,
  now: string = new Date().toISOString()
): boolean {
  return (
    record.status === 'held' &&
    typeof record.heldUntil === 'string' &&
    record.heldUntil <= now
  );
}

/** Maps an escrow record to the documented payment-intent read model. */
export function toPaymentIntentView(record: EscrowRecord): PaymentIntentView {
  return {
    id: record.id,
    orderId: record.orderId,
    amountKobo: record.amountKobo,
    status: isEscrowExpired(record) ? 'expired' : record.status,
    expiresAt: record.heldUntil ?? null,
    heldAt: record.heldAt,
    depositVerified: typeof record.depositVerifiedAt === 'string'
  };
}

/**
 * Escrow state machine: HELD → RELEASED | REFUNDED | DISPUTED, with
 * DISPUTED → RELEASED | REFUNDED as the admin-mediated resolution.
 * Terminal states accept no outbound transitions; re-sending the current
 * status is an idempotent no-op (same replay semantics as ORDER_TRANSITIONS).
 *
 * Provider-backed releases/refunds pass through the system-driven pending
 * states RELEASING/REFUNDING: the intent is persisted (guarded write) BEFORE
 * the provider call, so a crash mid-call is resumable and a retry converges
 * instead of double-releasing. Pending states are re-drivable by the party
 * that started them (and by admins/system paths).
 */
export const ESCROW_TRANSITIONS: Readonly<
  Record<EscrowStatus, Readonly<Partial<Record<EscrowStatus, readonly EscrowActor[]>>>>
> = {
  held: {
    released: ['buyer'],
    refunded: ['seller'],
    disputed: ['buyer', 'seller'],
    // V-36: split settlement of a partially-delivered order before any
    // geo-sealed attestation. Admin/system mediated only (empty actor list).
    settled: []
  },
  releasing: {
    // Retry/finalize of a provider-backed release (system-driven entry).
    released: ['buyer']
  },
  refunding: {
    // Retry/finalize of a provider-backed refund (system-driven entry).
    refunded: ['seller']
  },
  disputed: {
    // Dispute resolution is admin-mediated only (empty actor list). V-06:
    // 'settled' is the split-settlement outcome (partial release + partial
    // refund summing exactly to the held amount) — also admin-mediated only
    // and only via resolveDisputeSplit/settleSplit.
    released: [],
    refunded: [],
    settled: []
  },
  // Stage 27 (Innovation 9): entered ONLY by the geo-sealed attestation path
  // (markDeliveredPendingConfirm) — it is deliberately absent from `held`'s
  // map so the party-driven transition() API can never request it. The buyer
  // may confirm early (released); the confirm-window sweep auto-releases once
  // the deadline passes.
  delivered_pending_confirm: {
    released: ['buyer'],
    // V-36: a partial delivery settles the escrow by split (delivered share
    // released to the seller, remainder refunded to the buyer). System/admin
    // mediated only — never a party-driven transition.
    settled: []
  },
  released: {},
  refunded: {},
  settled: {}
};

/** System-driven pending states that API actors may never request directly. */
const PENDING_STATUSES: ReadonlySet<EscrowStatus> = new Set(['releasing', 'refunding']);

/** Default escrow hold lifetime before the deterministic auto-refund path. */
export const ESCROW_HOLD_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

/**
 * Stage 27 (Innovation 9): confirm window after a geo-verified delivery
 * attestation before the confirm sweep auto-releases the escrow. A
 * manual-basis attestation gets NO window (buyer confirm required by policy).
 */
export const DELIVERY_CONFIRM_WINDOW_MS = 72 * 60 * 60 * 1000; // 72 hours

@Injectable()
export class EscrowService {
  constructor(
    private readonly events: DomainEventsService,
    @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository,
    @Inject(ESCROW_REPOSITORY) private readonly escrows: EscrowRepository,
    @Optional() @Inject(PAYMENT_PROVIDER) private readonly provider?: PaymentProviderPort,
    @Optional() @Inject(ESCROW_PAYOUT_DRIVER) private readonly payoutDriver?: EscrowPayoutDriverPort,
    @Optional() @Inject(ESCROW_PAYOUT_REPOSITORY) private readonly payouts?: EscrowPayoutRepository,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly telemetry?: TelemetryService,
    /**
     * WP-G13 (Stage 27, ledger hardening): when wired (always in the Nest
     * module graph), every hold and money-out transition also posts its
     * balanced double-entry leg (see escrow-ledger.ts). Optional ONLY for
     * direct unit-test construction; production fails closed without it.
     */
    @Optional() private readonly ledger?: LedgerService
  ) {}

  /**
   * True when escrow transitions must also post their double-entry ledger
   * legs (WP-G13): a ledger is wired, or the process runs in production
   * (fail closed — an off-ledger escrow is a non-production convenience
   * only, same doctrine as verificationRequired/payoutRequired).
   */
  private escrowLedgerRequired(): boolean {
    return isProduction();
  }

  /**
   * Fail-closed availability check (WP-G13): in production an escrow money
   * path must have the ledger wired BEFORE any state persists — an
   * off-ledger hold/release must never exist. Audited on refusal.
   */
  private async assertEscrowLedgerAvailable(
    leg: EscrowLedgerLeg,
    recordRef: { id: string; orderId?: string },
    actorId: string
  ): Promise<void> {
    if (this.ledger || !this.escrowLedgerRequired()) {
      return;
    }
    await this.audit?.record({
      actorId,
      action: 'marketplace.escrow.ledger_unavailable',
      entityType: 'escrow_record',
      entityId: recordRef.id,
      metadata: { orderId: recordRef.orderId, leg, production: true }
    });
    throw new ServiceUnavailableException(
      `Escrow ledger leg '${leg}' cannot be posted: no ledger is wired (production fails closed). ` +
        `Refusing to move escrow ${recordRef.id} off-ledger — nothing was recorded or posted.`
    );
  }

  /**
   * Posts one escrow ledger leg (WP-G13; see escrow-ledger.ts). Idempotent
   * per (escrow, leg) via the deterministic idempotency key, so transition
   * retries, replay branches and the reconciliation repair sweep converge
   * instead of double-posting. A posting failure surfaces honestly (the
   * reconciliation job then reports the missing leg as drift until repaired).
   */
  private async postEscrowLedgerLeg(
    record: EscrowRecord,
    // Whole-amount legs only; V-06 split parts post via postSplitLedgerLegs.
    leg: 'hold' | 'released' | 'refunded',
    actorId: string
  ): Promise<void> {
    if (!this.ledger) {
      // Reached only outside production (the availability check above fires
      // first on the money paths) — direct unit construction convenience.
      return;
    }
    await this.ledger.ensureAccount({ code: ESCROW_PROVIDER_FLOAT_ACCOUNT, type: 'asset' });
    await this.ledger.ensureAccount({ code: ESCROW_HOLDS_LIABILITY_ACCOUNT, type: 'liability' });
    await this.ledger.postEntry(escrowLegPostingInput(record, leg), actorId);
  }

  /**
   * Posts every leg the record's current state requires (hold always; the
   * money-out leg for terminal states). All legs are idempotency-keyed, so
   * this is the safe replay/repair path.
   */
  private async ensureEscrowLedgerLegs(record: EscrowRecord, actorId: string): Promise<void> {
    await this.postEscrowLedgerLeg(record, 'hold', actorId);
    if (record.status === 'released' || record.status === 'refunded') {
      await this.postEscrowLedgerLeg(record, record.status, actorId);
    }
    if (record.status === 'settled') {
      // V-06: re-ensure BOTH split legs (idempotency-keyed per leg).
      await this.postSplitLedgerLegs(record, actorId);
    }
  }

  /**
   * V-06: posts the two balanced split legs of a settled escrow (partial
   * release to the seller + partial refund to the buyer). Each leg is
   * idempotency-keyed per (escrow, part) so replays converge.
   */
  private async postSplitLedgerLegs(record: EscrowRecord, actorId: string): Promise<void> {
    if (!this.ledger) {
      return; // unit-construction convenience; production fails closed earlier
    }
    const releasedKobo = record.releasedKobo ?? 0;
    const refundedKobo = record.refundedKobo ?? 0;
    await this.ledger.ensureAccount({ code: ESCROW_PROVIDER_FLOAT_ACCOUNT, type: 'asset' });
    await this.ledger.ensureAccount({ code: ESCROW_HOLDS_LIABILITY_ACCOUNT, type: 'liability' });
    if (releasedKobo > 0) {
      await this.ledger.postEntry(escrowSplitLegPostingInput(record, 'split_release', releasedKobo), actorId);
    }
    if (refundedKobo > 0) {
      await this.ledger.postEntry(escrowSplitLegPostingInput(record, 'split_refund', refundedKobo), actorId);
    }
  }

  async escrowForOrder(orderId: string): Promise<EscrowRecord | undefined> {
    return this.escrows.findOne({ orderId });
  }

  /**
   * Lookup by provider-verified deposit reference (Stage 24, audit A1-2):
   * one verified charge may credit exactly one order, so verifyDeposit
   * consults this before crediting a reference.
   */
  async escrowForDepositReference(reference: string): Promise<EscrowRecord | undefined> {
    return this.escrows.findOne({ depositReference: reference });
  }

  /**
   * True when deposits/releases must be backed by provider verification:
   * a provider is wired, or the process runs in production (fail closed —
   * declarative payment evidence is a non-production convenience only).
   */
  private verificationRequired(): boolean {
    return Boolean(this.provider) || isProduction();
  }

  /**
   * True when money-out transitions must go through the recorded payout
   * rail (Stage 23): a payout driver is wired, or the process runs in
   * production (fail closed — declarative release/refund is a non-production
   * convenience only).
   */
  private payoutRequired(): boolean {
    return Boolean(this.payoutDriver) || isProduction();
  }

  /**
   * Stage 23 payout rail: drives one recorded, idempotent payout attempt for
   * a release/refund BEFORE the escrow may reach its terminal state.
   *
   * Fail-closed ordering:
   *   1. Production with a stub or unset driver → 503 immediately; NOTHING
   *      is persisted (no pending state, no payout attempt, no ledger-visible
   *      transition). This is the lazy use-time guard mirroring the Stage 22
   *      deposit path — deliberately not boot-fatal.
   *   2. The pending intent ('releasing'/'refunding') is persisted FIRST so a
   *      crash mid-payout leaves a resumable record.
   *   3. The attempt is CLAIMED under a deterministic idempotency key
   *      (Stage 24, audit A4-3): exactly one caller holds the 'in_progress'
   *      claim and drives the payout; a concurrent retry seeing a fresh
   *      claim is rejected 409 instead of invoking the driver a second
   *      time; an already-succeeded attempt replays without any driver
   *      call; the same key with a different payload is a 409 (the repo's
   *      idempotency contract).
   *   4. Immediately BEFORE the driver call the claimant CAS-revalidates the
   *      lease (WP-G12): a claimant that stalled past the claim lease between
   *      steps 3 and 4 may have lost the lease to a crash-recovery re-claim;
   *      it backs off instead of driving the same payout a second time.
   *   5. The driver is called by the claim holder only; the guarded
   *      finalize can never regress 'succeeded' to 'failed'. A driver
   *      failure leaves the escrow in the pending state and the attempt
   *      marked 'failed' so a retry re-claims and converges instead of
   *      double-paying.
   */
  private async executePayoutRail(
    record: EscrowRecord,
    status: 'released' | 'refunded',
    actorId: string
  ): Promise<EscrowRecord> {
    const kind: EscrowPayout['kind'] = status === 'released' ? 'release' : 'refund';
    const pending: EscrowStatus = status === 'released' ? 'releasing' : 'refunding';
    if (
      !this.payoutDriver ||
      !this.payouts ||
      (isProduction() && this.payoutDriver.name === 'stub')
    ) {
      await this.audit?.record({
        actorId,
        action: 'marketplace.escrow.payout_unavailable',
        entityType: 'escrow_record',
        entityId: record.id,
        metadata: {
          orderId: record.orderId,
          kind,
          driver: this.payoutDriver?.name ?? 'none',
          production: isProduction()
        }
      });
      throw new ServiceUnavailableException(
        `Escrow payout rail is not available for ${kind} (driver: ${this.payoutDriver?.name ?? 'none'}). ` +
          'Production requires ESCROW_PAYOUT_DRIVER=live with PAYOUT_PROVIDER_* configured; ' +
          `refusing to ${kind} escrow ${record.id} — nothing was recorded or posted.`
      );
    }
    let current = record;
    if (record.status !== pending) {
      // Persist the intent FIRST (guarded): after this write a crash can
      // only leave a resumable pending record, never an unrecorded payout.
      current = await this.persistTransition(record, pending, actorId);
    }
    const idempotencyKey = `escrow-payout:${kind}:${record.id}`;
    const payload = {
      escrowId: record.id,
      orderId: record.orderId,
      kind,
      amountKobo: record.amountKobo
    };
    const now = new Date().toISOString();
    const claim = await claimPayoutAttempt(this.payouts, {
      id: newId('payout'),
      ...payload,
      idempotencyKey,
      payloadHash: hashPayoutPayload(payload),
      provider: this.payoutDriver.name,
      createdAt: now,
      updatedAt: now
    });
    if (!claim.claimed) {
      // Replay of a retry after the driver succeeded but the process crashed
      // before the terminal write: never pay twice.
      return current;
    }
    // WP-G12 (lease-expiry double-drive fix): CAS-claim the lease AGAIN
    // immediately before invoking the driver. A claimant that stalled past
    // PAYOUT_CLAIM_LEASE_MS between the claim and this point may have lost
    // the lease to a retry's crash-recovery re-claim; without this check it
    // would wake up and drive the same payout a second time. The loser backs
    // off (adopting a succeeded twin, or surfacing 409 for a safe retry).
    const revalidation = await revalidatePayoutClaimLease(this.payouts, claim.attempt);
    if (!revalidation.held) {
      return current;
    }
    try {
      const result = await this.payoutDriver.payout({
        ...payload,
        idempotencyKey,
        depositProviderReference: record.providerReference
      });
      await finalizePayoutAttempt(this.payouts, revalidation.attempt, {
        status: 'succeeded',
        providerReference: result.providerReference
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const finalized = await finalizePayoutAttempt(this.payouts, revalidation.attempt, {
        status: 'failed',
        failureReason: message
      });
      if (finalized.status === 'succeeded') {
        // A concurrent claimant's driver call landed first: the payout
        // happened, so the escrow may proceed — never regress it to failed.
        return current;
      }
      await this.audit?.record({
        actorId,
        action: 'marketplace.escrow.payout_failed',
        entityType: 'escrow_record',
        entityId: record.id,
        metadata: {
          orderId: record.orderId,
          kind,
          pendingStatus: pending,
          driver: this.payoutDriver.name,
          idempotencyKey,
          error: message
        }
      });
      // The record stays in the pending state: retrying the same transition
      // resumes here and converges (the payout carries the same idempotency
      // key, and a succeeded attempt short-circuits the driver call).
      if (error instanceof ServiceUnavailableException) {
        // Fail-closed driver answers (e.g. live driver: PSSP disbursement
        // API not yet integrated) propagate as 503, never silently succeed.
        throw error;
      }
      throw new BadGatewayException(
        `Payout driver '${this.payoutDriver.name}' failed to ${kind} escrow ${record.id} ` +
          `(${message}); the escrow is '${pending}' and the transition must be retried`
      );
    }
    return current;
  }

  /**
   * Places the order total (integer kobo) into escrow. Idempotent per order:
   * an existing escrow record is returned unchanged so webhook/order retries
   * never double-hold. Deposit evidence (the buyer's payment reference and
   * whether a provider verified it) is persisted on the record so the
   * auto-release path can refuse unverified holds.
   *
   * Stage 24 (audit A1-1): when verification is required (a provider is
   * wired, or production), a hold without provider-verified deposit evidence
   * is REFUSED — an unfunded hold must never exist in a state where any
   * money-out path could pay it out. The direct POST /orders/:id/escrow
   * endpoint therefore re-verifies a caller-supplied payment reference
   * (MarketplaceService.verifyDepositForHold) before calling this.
   */
  async holdForOrder(
    orderId: string,
    actorId: string,
    deposit?: DepositEvidence
  ): Promise<EscrowRecord> {
    const existing = await this.escrowForOrder(orderId);
    if (existing) {
      // WP-G13: a replayed hold re-ensures the ledger leg (idempotent), so a
      // retry after a posting failure converges instead of staying off-ledger.
      await this.ensureEscrowLedgerLegs(existing, actorId);
      return existing;
    }
    // WP-G13: refuse BEFORE persisting anything when the ledger leg cannot
    // be posted (production without a wired ledger — never through the Nest
    // module graph, which always provides one).
    await this.assertEscrowLedgerAvailable('hold', { id: orderId, orderId }, actorId);
    const order = await this.orders.getById(orderId);
    if (order.status === 'cancelled') {
      throw new BadRequestException(`Cannot hold escrow for a cancelled order (${orderId})`);
    }
    if (this.verificationRequired() && deposit?.verified !== true) {
      await this.audit?.record({
        actorId,
        action: 'marketplace.escrow.hold_blocked_unverified',
        entityType: 'escrow_record',
        entityId: orderId,
        metadata: { orderId, depositReference: deposit?.reference }
      });
      throw new ConflictException(
        `Refusing to hold escrow for order ${orderId} without provider-verified deposit ` +
          'evidence; supply the payment reference so the deposit can be verified first.'
      );
    }
    const amountKobo = order.totalNaira * 100;
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
      throw new BadRequestException(`Order ${orderId} has no positive amount to escrow`);
    }
    let providerReference: string | undefined;
    if (this.provider) {
      const result = await this.provider.hold({
        orderId,
        amountKobo,
        currency: 'NGN',
        reference: `escrow:${orderId}`
      });
      providerReference = result.providerReference;
    }
    const heldAt = new Date();
    const record: EscrowRecord = {
      id: newId('escrow'),
      orderId,
      amountKobo,
      status: 'held',
      providerReference,
      depositReference: deposit?.reference,
      depositVerifiedAt: deposit?.verified ? heldAt.toISOString() : undefined,
      heldAt: heldAt.toISOString(),
      heldUntil: new Date(heldAt.getTime() + ESCROW_HOLD_TTL_MS).toISOString()
    };
    let created: EscrowRecord;
    try {
      created = await this.escrows.create(record);
    } catch (error) {
      // Adopt-on-conflict (V-49): a concurrent hold already claimed this
      // order (pg UNIQUE(order_id) / in-memory mirror) — converge on the
      // winner's record exactly like the replay branch above.
      if (error instanceof ConflictException) {
        const winner = await this.escrowForOrder(orderId);
        if (winner) {
          await this.ensureEscrowLedgerLegs(winner, actorId);
          return winner;
        }
      }
      throw error;
    }
    // WP-G13: the hold is a double-entry liability (DR provider float, CR
    // holds liability). Posted right after the record persists; on failure
    // the request fails honestly and a retry replays through the
    // existing-record branch above, which re-ensures the leg.
    await this.postEscrowLedgerLeg(created, 'hold', actorId);
    await this.audit?.record({
      actorId,
      action: 'marketplace.escrow.held',
      entityType: 'escrow_record',
      entityId: created.id,
      metadata: {
        orderId,
        amountKobo,
        provider: this.provider?.name ?? 'none',
        depositReference: deposit?.reference,
        depositVerified: deposit?.verified === true
      }
    });
    await this.events.publish(
      'marketplace.escrow.held',
      { escrowId: created.id, orderId, amountKobo },
      actorId
    );
    return created;
  }

  /**
   * GAP-M23 — documented payment-intent read (GET /payments/intents/:id):
   * the intent id is the escrow id. Read-time LAZY expiry: a held escrow
   * past its heldUntil deadline reports status 'expired' without mutating
   * the record (the sweeper owns the auto-refund flip). Authorization
   * (order parties / admin) is enforced by the controller, which has the
   * order lookup.
   */
  async paymentIntent(id: string): Promise<PaymentIntentView> {
    const record = await this.escrows.getById(id);
    return toPaymentIntentView(record);
  }

  /**
   * Drives the escrow state machine with the same replay/actor rules as the
   * order state machine. Every transition is audit-logged (money movement).
   */
  async transition(
    id: string,
    status: EscrowStatus,
    actor: Pick<User, 'id' | 'roles'>
  ): Promise<EscrowRecord> {
    if (PENDING_STATUSES.has(status)) {
      throw new BadRequestException(
        `Status '${status}' is system-driven; request the terminal status instead`
      );
    }
    if (status === 'settled') {
      // V-06: a split settlement needs its award amounts — drive it through
      // resolveDisputeSplit/settlePartialForOrder, never the generic machine.
      throw new BadRequestException(
        "Status 'settled' requires split amounts; use the dispute-resolution/partial-settlement path"
      );
    }
    const record = await this.escrows.getById(id);
    if (record.status === status) {
      // WP-G13: a terminal replay re-ensures the ledger legs (idempotent),
      // so a retry after a leg-posting failure converges from this path too.
      await this.ensureEscrowLedgerLegs(record, actor.id);
      return record; // idempotent replay of a retry
    }
    const allowed = ESCROW_TRANSITIONS[record.status]?.[status];
    if (!allowed) {
      throw new BadRequestException(
        `Invalid escrow transition '${record.status}' -> '${status}' for escrow ${id}`
      );
    }
    const isAdmin = actor.roles.includes('admin');
    if (!isAdmin) {
      const order = await this.orders.getById(record.orderId);
      const party: EscrowActor | null =
        actor.id === order.buyerId ? 'buyer' : actor.id === order.sellerId ? 'seller' : null;
      if (!party || !allowed.includes(party)) {
        throw new ForbiddenException(
          `Only the order ${allowed.length > 0 ? allowed.join(' or ') : 'administrator'} may move escrow from '${record.status}' to '${status}'`
        );
      }
    }
    // GAP-M23 (client contract "escrow expiry race", docs/runbooks/ops.md):
    // a confirmation attempt (held -> released) against an intent whose
    // server-issued expiresAt has passed is refused with 409 intent_expired
    // — the expiry outcome is the auto-refund, never a late release to the
    // seller. Clients MUST mint a new intent instead of retrying. System
    // paths (delivery-confirm release, expiry sweep) go through
    // applyTransition directly and are unaffected.
    if (record.status === 'held' && status === 'released' && isEscrowExpired(record)) {
      throw new ConflictException({
        message:
          `Payment intent ${id} expired at ${record.heldUntil} and can no longer be confirmed; ` +
          'mint a new intent instead of retrying',
        error: 'intent_expired'
      });
    }
    // Stage 24 (audit A1-1): the verify-before-credit gate applies to EVERY
    // money-out transition, including this party-driven path. The single
    // exception is an admin resolving a DISPUTED escrow (the documented
    // admin-mediated path for legacy/unverified holds).
    return this.applyTransition(record, status, actor.id, {
      allowUnverified: isAdmin && record.status === 'disputed'
    });
  }

  /**
   * System-path release (delivery confirmation, order completion).
   * Verify-before-credit (Stage 22, audit C2): when verification is
   * required (a provider is wired, or production), an escrow whose deposit
   * was never provider-verified is NOT auto-released — the hold predates
   * the fix or was declared without evidence. Such holds need the
   * admin-mediated path (dispute resolution / manual release).
   */
  async releaseForOrder(orderId: string, actorId: string): Promise<EscrowRecord | undefined> {
    const record = await this.escrowForOrder(orderId);
    if (!record) {
      return record;
    }
    if (record.status === 'releasing') {
      return this.applyTransition(record, 'released', actorId); // resume a stuck release
    }
    if (record.status !== 'held') {
      return record; // nothing held, or awaiting dispute resolution
    }
    if (this.verificationRequired() && !record.depositVerifiedAt) {
      await this.audit?.record({
        actorId,
        action: 'marketplace.escrow.release_blocked_unverified',
        entityType: 'escrow_record',
        entityId: record.id,
        metadata: { orderId, depositReference: record.depositReference }
      });
      throw new ConflictException(
        `Escrow ${record.id} for order ${orderId} has no provider-verified deposit; ` +
          'refusing auto-release. Resolve through the admin-mediated path.'
      );
    }
    return this.applyTransition(record, 'released', actorId);
  }

  /**
   * V-06 split-settlement resolution of a DISPUTED escrow (admin only):
   * instead of the all-or-nothing released/refunded outcomes, the mediator
   * awards a partial release to the seller and a partial refund to the
   * buyer. The two parts are validated to sum EXACTLY to the held amount —
   * no dust, no over-payment. Degenerate awards (one side zero) delegate to
   * the existing full release/refund transitions so history stays uniform.
   *
   * Replay: an already-'settled' record with the SAME amounts re-ensures the
   * ledger legs and returns (idempotent); a DIFFERENT split on a settled
   * escrow is a 409 — a money resolution is never silently re-decided.
   */
  async resolveDisputeSplit(
    id: string,
    split: { releaseKobo: number; refundKobo: number },
    actor: Pick<User, 'id' | 'roles'>
  ): Promise<EscrowRecord> {
    if (!actor.roles.includes('admin')) {
      throw new ForbiddenException('Only an administrator may resolve a dispute with a split award');
    }
    const record = await this.escrows.getById(id);
    this.assertSplitAmounts(record, split);
    if (record.status === 'settled') {
      if (record.releasedKobo !== split.releaseKobo || record.refundedKobo !== split.refundKobo) {
        throw new ConflictException(
          `Escrow ${id} is already settled (${record.releasedKobo} released / ${record.refundedKobo} refunded); ` +
            'a money resolution cannot be re-decided'
        );
      }
      await this.ensureEscrowLedgerLegs(record, actor.id);
      return record; // idempotent replay
    }
    if (record.status !== 'disputed') {
      throw new BadRequestException(
        `Only a disputed escrow can be split-resolved (escrow ${id} is '${record.status}')`
      );
    }
    // Degenerate awards ride the existing all-or-nothing rails.
    if (split.refundKobo === 0) {
      return this.applyTransition(record, 'released', actor.id, { allowUnverified: true });
    }
    if (split.releaseKobo === 0) {
      return this.applyTransition(record, 'refunded', actor.id, { allowUnverified: true });
    }
    // Admin dispute mediation is the documented path that may move money for
    // a legacy/unverified hold (same doctrine as transition()).
    return this.applySplitSettlement(record, split, actor.id, { allowUnverified: true });
  }

  /**
   * V-36 partial-fulfilment settlement (system path): a partially delivered
   * order settles its escrow by split — the delivered share releases to the
   * seller, the remainder refunds to the buyer. Allowed from 'held' and
   * 'delivered_pending_confirm' (and replayed from 'settled' with identical
   * amounts). Unlike dispute resolution this is NOT the unverified-deposit
   * escape hatch: the verify-before-credit gate applies normally.
   */
  async settlePartialForOrder(
    orderId: string,
    releaseKobo: number,
    actorId: string
  ): Promise<EscrowRecord | undefined> {
    const record = await this.escrowForOrder(orderId);
    if (!record) {
      return record;
    }
    const split = { releaseKobo, refundKobo: record.amountKobo - releaseKobo };
    this.assertSplitAmounts(record, split);
    if (record.status === 'settled') {
      if (record.releasedKobo !== split.releaseKobo || record.refundedKobo !== split.refundKobo) {
        throw new ConflictException(
          `Escrow ${record.id} is already settled with different amounts; refusing to re-decide`
        );
      }
      await this.ensureEscrowLedgerLegs(record, actorId);
      return record; // idempotent replay
    }
    if (record.status !== 'held' && record.status !== 'delivered_pending_confirm') {
      throw new ConflictException(
        `Escrow ${record.id} is '${record.status}'; a partial settlement requires 'held' or 'delivered_pending_confirm'`
      );
    }
    if (split.refundKobo === 0) {
      return this.applyTransition(record, 'released', actorId);
    }
    if (split.releaseKobo === 0) {
      return this.applyTransition(record, 'refunded', actorId);
    }
    return this.applySplitSettlement(record, split, actorId);
  }

  /**
   * Validates a split award against the held amount: integer kobo parts,
   * both non-negative, at least one positive, summing EXACTLY to the held
   * amount (the defining invariant of the V-06 design).
   */
  private assertSplitAmounts(
    record: EscrowRecord,
    split: { releaseKobo: number; refundKobo: number }
  ): void {
    for (const [label, value] of [
      ['releaseKobo', split.releaseKobo],
      ['refundKobo', split.refundKobo]
    ] as const) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new BadRequestException(`${label} must be a non-negative integer (kobo)`);
      }
    }
    if (split.releaseKobo === 0 && split.refundKobo === 0) {
      throw new BadRequestException('A split award cannot be zero on both sides');
    }
    if (split.releaseKobo + split.refundKobo !== record.amountKobo) {
      throw new BadRequestException(
        `Split award (${split.releaseKobo} + ${split.refundKobo} kobo) must sum EXACTLY to the ` +
          `held amount ${record.amountKobo} kobo for escrow ${record.id}`
      );
    }
  }

  /**
   * Core of the V-06/V-36 split settlement: persist 'settled' with the two
   * award parts, then post the two balanced legs. The payout rail (when
   * required) drives each part under its own claim key BEFORE the terminal
   * write, so a mid-split crash leaves a resumable record and retries
   * converge on the recorded attempts instead of double-paying.
   */
  private async applySplitSettlement(
    record: EscrowRecord,
    split: { releaseKobo: number; refundKobo: number },
    actorId: string,
    options?: { allowUnverified?: boolean }
  ): Promise<EscrowRecord> {
    await this.assertEscrowLedgerAvailable('split_release', record, actorId);
    if (!options?.allowUnverified && this.verificationRequired() && !record.depositVerifiedAt) {
      await this.audit?.record({
        actorId,
        action: 'marketplace.escrow.split_blocked_unverified',
        entityType: 'escrow_record',
        entityId: record.id,
        metadata: { orderId: record.orderId, depositReference: record.depositReference }
      });
      throw new ConflictException(
        `Escrow ${record.id} has no provider-verified deposit; refusing split settlement. ` +
          'Resolve through the admin-mediated dispute path.'
      );
    }
    if (this.payoutRequired()) {
      // Stage 23 rail, per part: recorded, claimed, idempotency-keyed.
      await this.executeSplitPayoutRail(record, 'release', split.releaseKobo, actorId);
      await this.executeSplitPayoutRail(record, 'refund', split.refundKobo, actorId);
    }
    const persisted = await this.persistTransition(record, 'settled', actorId, {
      releasedKobo: split.releaseKobo,
      refundedKobo: split.refundKobo
    });
    await this.postSplitLedgerLegs(persisted, actorId);
    await this.audit?.record({
      actorId,
      action: 'marketplace.escrow.settled_split',
      entityType: 'escrow_record',
      entityId: record.id,
      metadata: {
        orderId: record.orderId,
        releasedKobo: split.releaseKobo,
        refundedKobo: split.refundKobo,
        amountKobo: record.amountKobo
      }
    });
    return persisted;
  }

  /**
   * One payout-rail leg of a split settlement (V-06). Mirrors
   * executePayoutRail's claim/lease/finalize discipline under a PART-scoped
   * idempotency key, but does NOT move the escrow through a pending state —
   * the escrow stays in its pre-settlement status until BOTH parts have
   * succeeded and the guarded terminal write lands. A driver failure leaves
   * the attempt 'failed' and the escrow untouched; a retry re-claims and
   * converges, and an already-succeeded attempt replays without a second
   * driver call.
   */
  private async executeSplitPayoutRail(
    record: EscrowRecord,
    kind: 'release' | 'refund',
    amountKobo: number,
    actorId: string
  ): Promise<void> {
    if (
      !this.payoutDriver ||
      !this.payouts ||
      (isProduction() && this.payoutDriver.name === 'stub')
    ) {
      await this.audit?.record({
        actorId,
        action: 'marketplace.escrow.payout_unavailable',
        entityType: 'escrow_record',
        entityId: record.id,
        metadata: { orderId: record.orderId, kind: `split_${kind}`, driver: this.payoutDriver?.name ?? 'none', production: isProduction() }
      });
      throw new ServiceUnavailableException(
        `Escrow payout rail is not available for the split ${kind} part (driver: ${this.payoutDriver?.name ?? 'none'}). ` +
          'Production requires ESCROW_PAYOUT_DRIVER=live with PAYOUT_PROVIDER_* configured; ' +
          `refusing to settle escrow ${record.id} — nothing was recorded or posted.`
      );
    }
    const idempotencyKey = `escrow-payout:split-${kind}:${record.id}`;
    const payload = { escrowId: record.id, orderId: record.orderId, kind, amountKobo };
    const now = new Date().toISOString();
    const claim = await claimPayoutAttempt(this.payouts, {
      id: newId('payout'),
      ...payload,
      idempotencyKey,
      payloadHash: hashPayoutPayload(payload),
      provider: this.payoutDriver.name,
      createdAt: now,
      updatedAt: now
    });
    if (!claim.claimed) {
      return; // a prior attempt already succeeded — never pay twice
    }
    const revalidation = await revalidatePayoutClaimLease(this.payouts, claim.attempt);
    if (!revalidation.held) {
      return;
    }
    try {
      const result = await this.payoutDriver.payout({
        ...payload,
        idempotencyKey,
        depositProviderReference: record.providerReference
      });
      await finalizePayoutAttempt(this.payouts, revalidation.attempt, {
        status: 'succeeded',
        providerReference: result.providerReference
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const finalized = await finalizePayoutAttempt(this.payouts, revalidation.attempt, {
        status: 'failed',
        failureReason: message
      });
      if (finalized.status === 'succeeded') {
        return; // a concurrent claimant's driver call landed first
      }
      await this.audit?.record({
        actorId,
        action: 'marketplace.escrow.payout_failed',
        entityType: 'escrow_record',
        entityId: record.id,
        metadata: { orderId: record.orderId, kind: `split_${kind}`, driver: this.payoutDriver.name, idempotencyKey, error: message }
      });
      if (error instanceof ServiceUnavailableException) {
        throw error; // fail-closed driver answers propagate as 503
      }
      throw new BadGatewayException(
        `Payout driver '${this.payoutDriver.name}' failed the split ${kind} part of escrow ${record.id} ` +
          `(${message}); the escrow is unchanged and the settlement must be retried`
      );
    }
  }

  /** System-path dispute freeze when the underlying order is disputed. */
  async disputeForOrder(orderId: string, actorId: string): Promise<EscrowRecord | undefined> {
    const record = await this.escrowForOrder(orderId);
    if (!record || record.status !== 'held') {
      return record;
    }
    return this.applyTransition(record, 'disputed', actorId);
  }

  /** System-path refund (order cancellation). Held escrows only. */
  async refundForOrder(orderId: string, actorId: string): Promise<EscrowRecord | undefined> {
    const record = await this.escrowForOrder(orderId);
    if (!record) {
      return record;
    }
    if (record.status === 'refunding') {
      return this.applyTransition(record, 'refunded', actorId); // resume a stuck refund
    }
    if (record.status !== 'held') {
      return record;
    }
    return this.applyTransition(record, 'refunded', actorId);
  }

  /**
   * Deterministic expiry (funds-integrity wave): every held escrow whose
   * heldUntil deadline has passed is refunded through the same guarded
   * transition machinery. Safe to run repeatedly and concurrently — each
   * record moves exactly once; races against manual transitions surface as
   * conflicts and are skipped (the other transition already won).
   *
   * Stage 24 (audit A1-1): when verification is required, an EXPIRED but
   * never-verified hold is NOT refunded — refunding it would pay out money
   * that was never deposited. The sweep skips it (audited) and leaves it
   * for the admin-mediated dispute path.
   */
  async expireHeldEscrows(now: string = new Date().toISOString()): Promise<EscrowRecord[]> {
    const held = await this.escrows.find({ status: 'held' });
    const expired: EscrowRecord[] = [];
    for (const record of held) {
      if (!record.heldUntil || record.heldUntil > now) {
        continue;
      }
      if (this.verificationRequired() && !record.depositVerifiedAt) {
        await this.audit?.record({
          actorId: 'system',
          action: 'marketplace.escrow.expiry_blocked_unverified',
          entityType: 'escrow_record',
          entityId: record.id,
          metadata: { orderId: record.orderId, depositReference: record.depositReference }
        });
        continue;
      }
      try {
        expired.push(await this.applyTransition(record, 'refunded', 'system'));
      } catch (error) {
        if (!(error instanceof ConflictException)) {
          throw error;
        }
        // A concurrent transition won; the record is no longer held.
      }
    }
    return expired;
  }

  /**
   * Stage 27 (Innovation 9): opt this escrow into geo-sealed delivery by
   * pinning the agreed drop point. The res-9 H3 cell is computed SERVER-SIDE
   * (by DeliveryAttestationService) from buyer-supplied coordinates — callers
   * never supply the cell. Buyer-driven, only while 'held' (before any
   * delivery attestation); the guarded write rejects a concurrent transition
   * instead of overwriting it.
   */
  async setDeliveryPoint(
    orderId: string,
    deliveryPointH3: string,
    radiusCells: number,
    actorId: string
  ): Promise<EscrowRecord> {
    const record = await this.escrowForOrder(orderId);
    if (!record) {
      throw new BadRequestException(
        `Order ${orderId} has no escrow record; geo-sealed delivery requires an escrowed order`
      );
    }
    if (record.status !== 'held') {
      throw new ConflictException(
        `Escrow ${record.id} is '${record.status}'; the delivery point can only be set while 'held'`
      );
    }
    if (!Number.isInteger(radiusCells) || radiusCells < 0 || radiusCells > 10) {
      throw new BadRequestException('geofence radius must be an integer between 0 and 10 cells');
    }
    const updated = await this.escrows.updateExpected(
      record.id,
      { deliveryPointH3, geofenceRadiusCells: radiusCells },
      { status: 'held' }
    );
    await this.audit?.record({
      actorId,
      action: 'marketplace.escrow.delivery_point_set',
      entityType: 'escrow_record',
      entityId: record.id,
      // The H3 cell — never raw coordinates — is the audit-grade location.
      metadata: { orderId, deliveryPointH3, geofenceRadiusCells: radiusCells }
    });
    return updated;
  }

  /**
   * Stage 27 (Innovation 9): the ONLY entry into 'delivered_pending_confirm'
   * — invoked by the geo-sealed attestation path AFTER the server recomputed
   * containment and found the attestation in-geofence. CAS-guarded from
   * 'held': a concurrent admin refund (or any other transition) wins or loses
   * outright — exactly one outcome, never a silent overwrite.
   *
   * `confirmWindowMs` sets the auto-release deadline; when omitted (manual
   * device basis) deliveryConfirmUntil stays NULL and policy requires an
   * explicit buyer confirm — the sweep never auto-releases manual-only
   * deliveries.
   */
  async markDeliveredPendingConfirm(
    id: string,
    actorId: string,
    confirmWindowMs?: number
  ): Promise<EscrowRecord> {
    const record = await this.escrows.getById(id);
    if (record.status === 'delivered_pending_confirm') {
      return record; // idempotent replay of a retried attestation
    }
    if (record.status !== 'held') {
      throw new ConflictException(
        `Escrow ${id} is '${record.status}'; delivery attestation requires 'held'`
      );
    }
    const deliveryConfirmUntil =
      confirmWindowMs === undefined
        ? undefined
        : new Date(Date.now() + confirmWindowMs).toISOString();
    return this.persistTransition(record, 'delivered_pending_confirm', actorId, {
      deliveryConfirmUntil
    });
  }

  /**
   * Stage 27 (Innovation 9): deterministic confirm-window sweep — every
   * 'delivered_pending_confirm' escrow whose deadline has passed is released
   * through the SAME guarded transition machinery as the expiry path
   * (verify-before-credit, payout rail, CAS). Distinct from
   * expireHeldEscrows: existing held_until expiry semantics are unchanged.
   * Safe to run repeatedly and concurrently — each record moves exactly once;
   * races against manual transitions surface as conflicts and are skipped.
   * Records with no deadline (manual-basis attestations) are skipped.
   */
  async releaseDeliveredEscrows(now: string = new Date().toISOString()): Promise<EscrowRecord[]> {
    const pending = await this.escrows.find({ status: 'delivered_pending_confirm' });
    const released: EscrowRecord[] = [];
    for (const record of pending) {
      if (!record.deliveryConfirmUntil || record.deliveryConfirmUntil > now) {
        continue;
      }
      try {
        released.push(await this.applyTransition(record, 'released', 'system'));
        this.telemetry?.increment('marketplace.escrow_auto_releases_total');
        await this.events.publish(
          'marketplace.escrow.auto_released',
          { escrowId: record.id, orderId: record.orderId },
          'system'
        );
      } catch (error) {
        if (!(error instanceof ConflictException)) {
          throw error;
        }
        // A concurrent transition won; the record no longer awaits confirm.
      }
    }
    return released;
  }

  private async applyTransition(
    record: EscrowRecord,
    status: EscrowStatus,
    actorId: string,
    options?: { allowUnverified?: boolean }
  ): Promise<EscrowRecord> {
    let current = record;
    const moneyOut = status === 'released' || status === 'refunded';
    if (moneyOut) {
      // WP-G13: refuse BEFORE the pending intent persists when the
      // settlement leg cannot be posted (production without a ledger).
      await this.assertEscrowLedgerAvailable(
        status === 'released' ? 'released' : 'refunded',
        record,
        actorId
      );
    }
    // Stage 24 (audit A1-1): verify-before-credit on EVERY money-out path —
    // party-driven transitions, system release/refund, and the expiry sweep
    // alike. Only the admin-mediated dispute resolution may move money for
    // an unverified hold (opts.allowUnverified, set by transition()).
    if (
      moneyOut &&
      !options?.allowUnverified &&
      this.verificationRequired() &&
      !record.depositVerifiedAt
    ) {
      await this.audit?.record({
        actorId,
        action: 'marketplace.escrow.money_out_blocked_unverified',
        entityType: 'escrow_record',
        entityId: record.id,
        metadata: { orderId: record.orderId, targetStatus: status, depositReference: record.depositReference }
      });
      throw new ConflictException(
        `Escrow ${record.id} has no provider-verified deposit; refusing ${status}. ` +
          'Resolve through the admin-mediated dispute path.'
      );
    }
    const providerBacked = moneyOut && record.providerReference && this.provider;
    if (moneyOut && this.payoutRequired()) {
      // Stage 23: the disbursement rail owns money-out transitions whenever a
      // payout driver is wired (and ALWAYS in production — fail closed).
      current = await this.executePayoutRail(record, status, actorId);
    } else if (providerBacked) {
      const pending: EscrowStatus = status === 'released' ? 'releasing' : 'refunding';
      if (record.status !== pending) {
        // Persist the intent FIRST (guarded): after this write a crash can
        // only leave a resumable pending record, never an unrecorded payout.
        current = await this.persistTransition(record, pending, actorId);
      }
      try {
        if (status === 'released') {
          await this.provider!.release(record.providerReference!);
        } else {
          await this.provider!.refund(record.providerReference!);
        }
      } catch (error) {
        await this.audit?.record({
          actorId,
          action: `marketplace.escrow.provider_failed`,
          entityType: 'escrow_record',
          entityId: record.id,
          metadata: {
            orderId: record.orderId,
            pendingStatus: pending,
            targetStatus: status,
            provider: this.provider!.name,
            error: error instanceof Error ? error.message : String(error)
          }
        });
        // The record stays in the pending state: retrying the same
        // transition resumes here and converges (the provider call carries
        // the same idempotent providerReference).
        throw new BadGatewayException(
          `Payment provider '${this.provider!.name}' failed to ${status === 'released' ? 'release' : 'refund'} ` +
            `escrow ${record.id}; the escrow is '${pending}' and the transition must be retried`
        );
      }
    }
    const atomicCompletion = this.escrows as EscrowRepository &
      Partial<AtomicEscrowCompletionRepository>;
    if (moneyOut && this.ledger && typeof atomicCompletion.completeWithLedgerLeg === 'function') {
      // Wave AG5 (funds atomicity): terminal status + settlement ledger leg
      // + outbox event in ONE transaction — the legacy window (terminal
      // escrow committed, leg lost to a crash) is gone. On any failure the
      // escrow stays in its pending state and the transition is retried;
      // the leg's idempotency key can never double-post because the CAS
      // fails first once the status moved.
      const legInput = escrowLegPostingInput(
        current,
        status === 'released' ? 'released' : 'refunded'
      );
      await this.ledger.ensureAccount({ code: ESCROW_PROVIDER_FLOAT_ACCOUNT, type: 'asset' });
      await this.ledger.ensureAccount({ code: ESCROW_HOLDS_LIABILITY_ACCOUNT, type: 'liability' });
      const entry: LedgerJournalEntry = {
        id: randomUUID(),
        idempotencyKey: legInput.idempotencyKey,
        referenceType: legInput.referenceType,
        referenceId: legInput.referenceId,
        description: legInput.description,
        postedAt: new Date().toISOString(),
        postings: legInput.postings
      };
      const event = this.events.build(
        'marketplace.escrow.status_changed',
        { escrowId: current.id, orderId: current.orderId, from: current.status, to: status },
        actorId
      );
      const completed = await atomicCompletion.completeWithLedgerLeg({
        id: current.id,
        status: status as 'released' | 'refunded',
        expectedStatus: current.status,
        resolvedAt: new Date().toISOString(),
        entry,
        event
      });
      this.events.emit(event);
      await this.audit?.record({
        actorId,
        action: `marketplace.escrow.${status}`,
        entityType: 'escrow_record',
        entityId: completed.id,
        metadata: { orderId: completed.orderId, from: current.status, to: status, amountKobo: completed.amountKobo }
      });
      return completed;
    }
    const persisted = await this.persistTransition(current, status, actorId);
    if (moneyOut) {
      // WP-G13: settle the hold on-ledger (DR holds liability, CR provider
      // float), idempotency-keyed per escrow. On failure the escrow is
      // already terminal; the error surfaces honestly, the transition()
      // replay branch re-ensures the leg, and the reconciliation job
      // reports the drift until repaired.
      await this.postEscrowLedgerLeg(persisted, status === 'released' ? 'released' : 'refunded', actorId);
    }
    return persisted;
  }

  /**
   * Guarded state write + outbox event. The conditional update
   * (UPDATE … WHERE id AND status = :from) defeats concurrent-transition
   * races: the loser gets a 409 instead of silently overwriting. On
   * PostgreSQL the outbox event commits in the same transaction as the
   * state change (transactionalOutbox); in-memory repos persist the event
   * right after the synchronous check-and-set.
   */
  private async persistTransition(
    record: EscrowRecord,
    status: EscrowStatus,
    actorId: string,
    extra?: Partial<EscrowRecord>
  ): Promise<EscrowRecord> {
    const terminal = status === 'released' || status === 'refunded' || status === 'settled';
    const event = this.events.build(
      'marketplace.escrow.status_changed',
      { escrowId: record.id, orderId: record.orderId, from: record.status, to: status },
      actorId
    );
    const updated = await this.escrows.updateExpected(
      record.id,
      { status, resolvedAt: terminal ? new Date().toISOString() : undefined, ...extra },
      { status: record.status },
      event
    );
    if (this.escrows.transactionalOutbox) {
      this.events.emit(event);
    } else {
      await this.events.persist(event);
    }
    await this.audit?.record({
      actorId,
      action: `marketplace.escrow.${status}`,
      entityType: 'escrow_record',
      entityId: record.id,
      metadata: { orderId: record.orderId, from: record.status, to: status, amountKobo: record.amountKobo }
    });
    return updated;
  }
}
