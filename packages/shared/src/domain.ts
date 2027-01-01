export const USER_ROLES = [
  'farmer',
  'student',
  'buyer',
  'supplier',
  'chapter_lead',
  'partner',
  'admin',
  // Wave L1b (ALTP): field veterinarian (Dr. Chidinma persona) and
  // regulator/state-vet auditor (Mrs. Comfort persona).
  'vet',
  // Wave L1c ALTP personas (finance + compliance).
  'lender',
  'insurer',
  'regulator',
  'donor',
  // Wave AGENTS: field enumerator — captures farmer data on behalf of
  // farmers (agent assignments queue, migration 023).
  'enumerator',
  // Wave VOICE: agronomist — works the voice-agronomist escalation queue
  // (agent cases, agent-assist console, migration 027).
  'agronomist',
  // Wave AGENTBANK: rural banking agent — runs a ledger-backed float for
  // farmer cash-in/cash-out and signed offline vouchers (migration 032).
  'agent',
  // Stage 27 innovation #19: supervisor — samples answer quality on the
  // agronomist SLA console queue (voice.escalation_cases, migration 078).
  'supervisor'
] as const;

export type UserRole = (typeof USER_ROLES)[number];

/**
 * Roles a member may self-select at registration (POST /auth/register).
 * Every other role is privileged and may only be granted by an
 * administrator via the admin roles endpoint (PATCH /admin/users/:id/roles):
 * - `admin` — platform administration;
 * - `partner`, `chapter_lead` — programme/chapter operations;
 * - `enumerator`, `agronomist`, `agent`, `vet` — agent-type field roles that
 *   act on behalf of farmers or work operational queues;
 * - `lender`, `insurer`, `regulator`, `donor` — finance/compliance oversight.
 * The plain member roles below carry no operational authority.
 */
export const SELF_REGISTRATION_ROLES = [
  'farmer',
  'student',
  'buyer',
  'supplier'
] as const satisfies readonly UserRole[];

export const LANGUAGE_CODES = ['en', 'ha', 'yo', 'ig', 'pcm'] as const;
export type LanguageCode = (typeof LANGUAGE_CODES)[number];

export const KYC_TIERS = ['tier_0', 'tier_1', 'tier_2', 'tier_3'] as const;
export type KycTier = (typeof KYC_TIERS)[number];

export const APPLICATION_STATUSES = [
  'submitted',
  'under_review',
  'successful',
  'unsuccessful',
  'withdrawn'
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const ORDER_STATUSES = [
  'requested',
  'negotiating',
  'confirmed',
  'deposit_paid',
  'in_fulfilment',
  'delivered',
  'completed',
  'disputed',
  'cancelled'
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const NOTIFICATION_CHANNELS = ['in_app', 'sms', 'whatsapp', 'email', 'push'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export interface LocationRef {
  state: string;
  lga: string;
  ward?: string;
  latitude?: number;
  longitude?: number;
}

export interface User {
  id: string;
  phone: string;
  email?: string;
  fullName: string;
  roles: UserRole[];
  preferredLanguage: LanguageCode;
  kycTier: KycTier;
  isVerified: boolean;
  createdAt: string;
  lastActiveAt?: string;
}

export interface Profile {
  userId: string;
  location: LocationRef;
  farmingInterests: string[];
  valueChains: string[];
  bio?: string;
  farmSizeHectares?: number;
  yearsExperience?: number;
  completionScore: number;
  badges: string[];
}

export interface ConsentRecord {
  id: string;
  userId: string;
  purpose: string;
  granted: boolean;
  source: string;
  grantedAt: string;
  revokedAt?: string;
}

export interface Course {
  id: string;
  title: string;
  category: string;
  level: 'beginner' | 'intermediate' | 'advanced';
  durationMinutes: number;
  language: LanguageCode;
  enrolmentCount: number;
  offlineAvailable: boolean;
  /** URL-friendly unique handle (additive; learning.courses.slug). */
  slug?: string;
  /** Free-text course summary (additive; learning.courses.description). */
  description?: string;
  /** External Moodle reference — set only by the Moodle bridge sync (additive). */
  moodleCourseId?: number;
  /** Catalogue visibility flag (additive; learning.courses.published). */
  published?: boolean;
}

export interface Enrolment {
  id: string;
  courseId: string;
  userId: string;
  progressPercent: number;
  status: 'enrolled' | 'in_progress' | 'completed';
  enrolledAt: string;
  completedAt?: string;
}

export interface Certificate {
  id: string;
  userId: string;
  courseId: string;
  verificationCode: string;
  issuedAt: string;
  verificationUrl: string;
}

export interface ForumTopic {
  id: string;
  title: string;
  category: string;
  authorId: string;
  state?: string;
  crop?: string;
  replyCount: number;
  createdAt: string;
}

export interface MentorRequest {
  id: string;
  userId: string;
  crop: string;
  state: string;
  challenge: string;
  status: 'requested' | 'matched' | 'closed';
  createdAt: string;
}

export interface Opportunity {
  id: string;
  title: string;
  type: 'grant' | 'loan' | 'programme' | 'job' | 'internship' | 'competition' | 'equipment' | 'land';
  description: string;
  states: string[];
  valueChains: string[];
  eligibility: string[];
  deadline: string;
  partnerId?: string;
  isActive: boolean;
}

export interface OpportunityApplication {
  id: string;
  opportunityId: string;
  userId: string;
  status: ApplicationStatus;
  submittedAt: string;
  notes?: string;
}

export interface Chapter {
  id: string;
  name: string;
  level: 'national' | 'state' | 'lga' | 'ward';
  parentId?: string;
  state: string;
  lga?: string;
  /** Ward name for ward-level chapters (additive; chapters.ward). */
  ward?: string;
  leadUserId?: string;
  memberCount: number;
  active: boolean;
}

export interface ChapterMember {
  chapterId: string;
  userId: string;
  role: 'member' | 'lead' | 'secretary';
  joinedAt: string;
}

export interface ChapterEvent {
  id: string;
  chapterId: string;
  title: string;
  type: 'meeting' | 'training' | 'field_visit' | 'programme';
  startsAt: string;
  location: string;
  rsvpCount: number;
  attendanceCount: number;
  /** Optional agenda/notes (additive; chapters.events.description). */
  description?: string;
  /** Optional scheduled end (additive; chapters.events.ends_at). */
  endsAt?: string;
  /** Actor who created the event (additive; chapters.events.created_by). */
  createdBy?: string;
}

export interface AdvisoryItem {
  id: string;
  kind: 'crop_calendar' | 'pest_alert' | 'weather' | 'price' | 'guide';
  title: string;
  summary: string;
  state?: string;
  crop?: string;
  severity?: 'info' | 'warning' | 'critical';
  publishedAt: string;
}

export interface MarketplaceListing {
  id: string;
  sellerId: string;
  kind: 'produce' | 'input' | 'service' | 'equipment' | 'storage' | 'transport';
  title: string;
  /** Free-text listing detail (additive; marketplace.listings.description). */
  description?: string;
  crop?: string;
  quantity: number;
  unit: string;
  priceNaira: number;
  location: LocationRef;
  harvestDate?: string;
  /**
   * Link to the certified livestock listing this marketplace listing was
   * created from (migration 019a). Buyer-facing provenance badges prefer
   * this direct field over crop-term heuristics.
   */
  certifiedListingId?: string;
  isActive: boolean;
}

export interface Order {
  id: string;
  listingId: string;
  buyerId: string;
  sellerId: string;
  quantity: number;
  totalNaira: number;
  status: OrderStatus;
  escrowRequired: boolean;
  /**
   * V-36 partial fulfilment: the quantity the seller actually delivered when
   * it is less than the ordered quantity. Set by recordPartialDelivery; a
   * completed order with deliveredQuantity < quantity settles the escrow by
   * split (release the delivered share, refund the remainder).
   */
  deliveredQuantity?: number;
  /**
   * Optional client idempotency key (Stage 27 WP-G11; column exists since
   * 001, UNIQUE): a transport retry with the same key replays the original
   * order instead of double-booking stock.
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

export interface CreditProfile {
  userId: string;
  score: number;
  trainingSignals: number;
  transactionSignals: number;
  productionSignals: number;
  documentCount: number;
  improvementActions: string[];
}

export interface VaultDocument {
  id: string;
  userId: string;
  kind: 'national_id' | 'land_title' | 'farm_photo' | 'certificate' | 'business_plan' | 'utility_bill';
  fileName: string;
  status: 'uploaded' | 'verified' | 'rejected';
  uploadedAt: string;
  /** Object-store key resolving to the uploaded blob; never an inline PII blob (additive). */
  storageRef?: string;
  /** Stamped when an admin verifies the document (additive). */
  verifiedAt?: string;
}

export interface NotificationPreference {
  userId: string;
  channel: NotificationChannel;
  enabled: boolean;
}

export interface NotificationMessage {
  id: string;
  userId: string;
  channel: NotificationChannel;
  title: string;
  body: string;
  status: 'queued' | 'sent' | 'delivered' | 'failed' | 'read' | 'suppressed';
  createdAt: string;
  /** Deterministic dedupe key persisted under the UNIQUE guard (additive). */
  idempotencyKey?: string;
  /** Stamped when a delivery attempt records status 'sent' (additive). */
  sentAt?: string;
  /** Stamped when the recipient marks the message read (additive). */
  readAt?: string;
}

export interface AuditEvent {
  id: string;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  /** Hash of the previous audit event in the tamper-evident chain (additive). */
  prevHash?: string;
  /** sha256 over the canonical event payload + prevHash (additive). */
  hash?: string;
  /** Correlates the audit event with the HTTP request that caused it (additive). */
  requestId?: string;
}

/**
 * Anchoring checkpoint over the audit hash chain (Stage 23, additive).
 * Notarizes the chain tip at anchor time so a truncated/re-extended tail is
 * detectable after the fact. Anchors form their own hash chain
 * (prevAnchorHash → anchorHash, genesis = 64 zeros).
 */
export interface AuditAnchor {
  id: string;
  /** Chain tip event this anchor notarizes; null = anchor over an empty chain. */
  anchoredThroughEventId: string | null;
  /** Hash of the tip event (64 lowercase hex chars; genesis = 64 zeros). */
  tipHash: string;
  /** Number of chain events at anchor time. */
  eventCount: number;
  /** Hash of the previous anchor in the anchor chain. */
  prevAnchorHash: string;
  /** sha256 over the canonical anchor payload + prevAnchorHash. */
  anchorHash: string;
  createdAt: string;
}

/**
 * Evidence Locker item (Stage 27 Innovation 13, additive): one blob of
 * dispute evidence pinned to an escrow/vsla/insurance/pool case. Postgres
 * holds the reference and hash-chain fields only; the blob lives in
 * S3-compatible object storage. Items are hash-chained per case
 * (prevHash -> itemHash, genesis = 64 zeros); the hashed payload excludes
 * `status`, the only mutable field (active -> sealed -> expunged via
 * guarded CAS), so chain verification survives sealing and NDPA tombstones.
 */
export type EvidenceCaseType = 'escrow' | 'vsla' | 'insurance' | 'pool';

export type EvidenceItemStatus = 'active' | 'sealed' | 'expunged';

export interface EvidenceItem {
  id: string;
  caseType: EvidenceCaseType;
  caseId: string;
  uploaderId: string;
  /** Object-storage key; one object maps to exactly one row (UNIQUE). */
  objectKey: string;
  /** Lowercase hex sha256 of the blob bytes. */
  sha256: string;
  /** Hash of the previous item in this case's chain (genesis = 64 zeros). */
  prevHash: string;
  /** sha256 over the canonical immutable payload + prevHash. */
  itemHash: string;
  /** When the evidence was captured (device time), if declared. */
  capturedAt: string | null;
  uploadedAt: string;
  mime: string;
  sizeBytes: number;
  status: EvidenceItemStatus;
}

/**
 * Consistent API error envelope produced by the API exception filter.
 * `requestId` is additive: older clients ignore it (observability wave).
 */
export interface ApiErrorResponse {
  statusCode: number;
  error: string;
  message: string | string[];
  path: string;
  timestamp: string;
  requestId?: string;
}

export interface PlatformMetric {
  key: string;
  label: string;
  value: number;
  unit?: string;
  trend?: number;
  /**
   * Honesty flag: 'live' = computed from repositories at request time;
   * 'seed' = deterministic fixture (allowed in non-production responses and
   * client-side offline fallbacks only — refused in production responses).
   */
  basis: 'seed' | 'live';
}

export interface IntegrationStatus {
  provider: string;
  capability: string;
  driver: 'stub' | 'sandbox' | 'production';
  configured: boolean;
  healthy: boolean;
  notes?: string;
}

export interface ApiListResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

/* ---------------------------------------------------------------------------
 * Wave P2a: Produce Marketplace depth + Finance/Credit contracts.
 * Money is always integer kobo (1 NGN = 100 kobo); no float money arithmetic.
 * ------------------------------------------------------------------------- */

export const ESCROW_STATUSES = [
  'held',
  'releasing',
  'released',
  'refunding',
  'refunded',
  'disputed',
  'delivered_pending_confirm',
  // V-06: split settlement — a dispute/partial-fulfilment resolution that
  // pays the seller a partial release AND refunds the buyer the remainder in
  // two balanced legs summing EXACTLY to the held amount (releasedKobo +
  // refundedKobo === amountKobo). Terminal.
  'settled'
] as const;
export type EscrowStatus = (typeof ESCROW_STATUSES)[number];

/** Escrow record held against a marketplace order (provider-agnostic). */
export interface EscrowRecord {
  id: string;
  orderId: string;
  amountKobo: number;
  /**
   * 'releasing'/'refunding' are system-driven pending states: the intent is
   * persisted BEFORE the payment provider is called, so a crash mid-call
   * leaves a resumable record instead of a double-release risk.
   */
  status: EscrowStatus;
  /** Opaque reference returned by the payment provider adapter, when attached. */
  providerReference?: string;
  /**
   * Buyer-supplied payment reference declared at the deposit_paid transition
   * (Stage 22, audit C2). Always recorded when a reference was supplied;
   * `depositVerifiedAt` distinguishes a provider-verified deposit from a
   * declarative (non-production convenience) one.
   */
  depositReference?: string;
  /** Set only when a payment provider verified the deposit on-chain. */
  depositVerifiedAt?: string;
  heldAt: string;
  /** Expiry deadline: a held escrow past this timestamp is auto-refunded. */
  heldUntil?: string;
  resolvedAt?: string;
  /**
   * Geo-sealed delivery (Stage 27, Innovation 9): the agreed drop point as a
   * res-9 H3 cell, computed server-side from buyer-supplied coordinates.
   * Nullable — orders opt in; an escrow without it is not geo-sealed.
   */
  deliveryPointH3?: string;
  /** k-ring radius (cells) around the drop cell that counts as in-geofence. */
  geofenceRadiusCells?: number;
  /**
   * Confirm-window deadline set when a geo-verified attestation moves the
   * escrow to 'delivered_pending_confirm': past this timestamp the confirm
   * sweep auto-releases. NULL means a manual-basis attestation — policy
   * requires an explicit buyer confirm, the sweep never auto-releases it.
   */
  deliveryConfirmUntil?: string;
  /**
   * V-06 split settlement: the seller-side release part of a 'settled'
   * escrow (integer kobo). Set only on split settlement; undefined on the
   * all-or-nothing released/refunded paths (where the full amountKobo moved).
   */
  releasedKobo?: number;
  /**
   * V-06 split settlement: the buyer-side refund part of a 'settled' escrow
   * (integer kobo). Invariant: releasedKobo + refundedKobo === amountKobo.
   */
  refundedKobo?: number;
}

/**
 * Payment provider port. Wave P2a defined the interface; Stage 22 (audit C2)
 * wired the Paystack/Flutterwave driver adapter and added verify-before-
 * credit. Implementations must never be called with float amounts.
 */
export interface PaymentHoldCommand {
  orderId: string;
  amountKobo: number;
  currency: 'NGN';
  /** Platform reference the provider echoes back for reconciliation. */
  reference: string;
}

export interface PaymentProviderResult {
  /**
   * Opaque reference for later provider-backed release/refund calls. May be
   * absent when the provider has no separate hold artefact (e.g. the deposit
   * was already captured by a verified charge); releases/refunds then stay
   * on the declarative local path.
   */
  providerReference?: string;
}

/**
 * Result of verifying a buyer-supplied payment reference with the provider
 * (Stage 22, audit C2: verify-before-credit). Amounts are integer kobo —
 * adapters convert from provider units at the boundary.
 */
export interface PaymentVerificationResult {
  reference: string;
  status: 'success' | 'pending' | 'failed';
  /** Verified amount in integer kobo. */
  amountKobo: number;
  providerReference: string;
}

export interface PaymentProviderPort {
  readonly name: string;
  /**
   * Verifies a payment reference with the provider. Returns the provider-
   * reported status and the verified amount in integer kobo; callers must
   * require status === 'success' AND an exact amount match before crediting.
   */
  verify(reference: string): Promise<PaymentVerificationResult>;
  hold(command: PaymentHoldCommand): Promise<PaymentProviderResult>;
  release(providerReference: string): Promise<void>;
  refund(providerReference: string): Promise<void>;
}

/* ---------------------------------------------------------------------------
 * Stage 23: escrow payout rail (disbursement). Money out of escrow — a
 * release to the seller or a refund to the buyer — must go through the
 * ESCROW_PAYOUT_DRIVER port and every attempt is recorded (integer kobo,
 * idempotency key, provider reference, status) before/after the call.
 * ------------------------------------------------------------------------- */

export const ESCROW_PAYOUT_KINDS = ['release', 'refund'] as const;
export type EscrowPayoutKind = (typeof ESCROW_PAYOUT_KINDS)[number];

/**
 * Attempt lifecycle: a claimable row starts 'recorded' (legacy pre-claim
 * rows); a caller holds it via a CAS claim to 'in_progress' (exactly one
 * claimant drives the payout); the claimant finalizes to 'succeeded' or
 * 'failed'. 'succeeded' is terminal — guarded writes must never regress it.
 */
export const ESCROW_PAYOUT_STATUSES = ['recorded', 'in_progress', 'succeeded', 'failed'] as const;
export type EscrowPayoutStatus = (typeof ESCROW_PAYOUT_STATUSES)[number];

/** One recorded payout attempt against an escrow hold (audit-grade). */
export interface EscrowPayout {
  id: string;
  escrowId: string;
  orderId: string;
  kind: EscrowPayoutKind;
  /** Integer kobo; always the full held amount for this rail. */
  amountKobo: number;
  /** Deterministic per (escrow, kind); retries replay, mismatches 409. */
  idempotencyKey: string;
  /** Stable fingerprint of the payout payload the key was first used with. */
  payloadHash: string;
  /** Driver that owns the attempt ('stub' | 'live'). */
  provider: string;
  /** Opaque provider-side reference, set once the driver succeeds. */
  providerReference?: string;
  status: EscrowPayoutStatus;
  /** Set by the CAS claim while the attempt is 'in_progress' (lease start). */
  claimedAt?: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
}

export const INVOICE_STATUSES = ['draft', 'issued', 'paid', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unitPriceKobo: number;
  totalKobo: number;
}

export interface Invoice {
  id: string;
  /** Sequential per seller, e.g. INV-<seller>-000042. */
  invoiceNumber: string;
  orderId: string;
  sellerId: string;
  buyerId: string;
  status: InvoiceStatus;
  currency: 'NGN';
  subtotalKobo: number;
  /** VAT at 7.5% (Nigeria) computed in integer kobo. */
  vatKobo: number;
  totalKobo: number;
  lineItems: InvoiceLineItem[];
  issuedAt?: string;
  paidAt?: string;
  createdAt: string;
}

export const SHIPMENT_STATUSES = [
  'pickup_scheduled',
  'in_transit',
  'delivered',
  'confirmed',
  'failed'
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export interface Shipment {
  id: string;
  orderId: string;
  status: ShipmentStatus;
  carrier?: string;
  trackingReference?: string;
  scheduledPickupAt?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  confirmedAt?: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
}

export const LEDGER_ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const;
export type LedgerAccountType = (typeof LEDGER_ACCOUNT_TYPES)[number];

export interface LedgerAccount {
  id: string;
  /** Unique natural key, e.g. platform:cash, member:<userId>:loan_receivable. */
  code: string;
  /** Owning member for member-scoped accounts; undefined for platform accounts. */
  ownerId?: string;
  type: LedgerAccountType;
  currency: 'NGN';
  createdAt: string;
}

export const LEDGER_DIRECTIONS = ['debit', 'credit'] as const;
export type LedgerDirection = (typeof LEDGER_DIRECTIONS)[number];

export interface LedgerPosting {
  accountCode: string;
  direction: LedgerDirection;
  amountKobo: number;
}

/**
 * Immutable double-entry journal entry. Sum of debits always equals sum of
 * credits (enforced by the service before persistence). Corrections happen
 * only through a reversal entry referencing `reversesEntryId`.
 */
export interface LedgerJournalEntry {
  id: string;
  idempotencyKey: string;
  referenceType?: string;
  referenceId?: string;
  description?: string;
  reversesEntryId?: string;
  postedAt: string;
  postings: LedgerPosting[];
}

export interface LedgerBalance {
  accountCode: string;
  debitsKobo: number;
  creditsKobo: number;
  /** debitsKobo - creditsKobo (debit-positive convention). */
  balanceKobo: number;
}

export const LOAN_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'declined',
  'disbursed',
  'repaying',
  'closed',
  'defaulted'
] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

export interface LoanApplication {
  id: string;
  applicantId: string;
  lenderId: string;
  productName?: string;
  amountKobo: number;
  termMonths: number;
  /** Annual interest in basis points (integer; 2750 = 27.5%). */
  annualRateBps: number;
  purpose?: string;
  status: LoanStatus;
  submittedAt?: string;
  decidedAt?: string;
  disbursedAt?: string;
  closedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export const INSTALLMENT_STATUSES = ['pending', 'declared', 'paid', 'late'] as const;
export type InstallmentStatus = (typeof INSTALLMENT_STATUSES)[number];

export interface RepaymentInstallment {
  id: string;
  loanId: string;
  sequence: number;
  /** ISO date (YYYY-MM-DD). */
  dueDate: string;
  principalKobo: number;
  interestKobo: number;
  totalKobo: number;
  /**
   * 'declared' = the borrower asserts they paid (with paymentReference) and
   * the payment awaits lender/admin confirmation; only a confirmed payment
   * ('paid') posts to the ledger.
   */
  status: InstallmentStatus;
  paidAt?: string;
  /** External payment evidence (provider receipt / transfer reference). */
  paymentReference?: string;
  declaredBy?: string;
  declaredAt?: string;
}

export interface Lender {
  id: string;
  name: string;
  product: string;
  minTicketKobo: number;
  maxTicketKobo: number;
  /** Minimum versioned credit score required for eligibility. */
  minScore: number;
  criteria: string[];
  isActive: boolean;
  /**
   * Provenance of the catalogue row (WP-G18): 'sample_catalogue' for the
   * built-in unverified fixtures, 'admin_registered' for rows registered
   * through the admin API, or an import-rail tag. Never silently absent.
   */
  source: string;
  /** Vetted-lender flag — false until ops verifies the lender. */
  verified: boolean;
}

export interface CreditScoreResult {
  userId: string;
  /** Scoring function version, e.g. credit-score/v1. */
  version: string;
  score: number;
  components: Record<string, number>;
  computedAt: string;
}

/* ---------------------------------------------------------------------------
 * Wave AGENTS: field-agent (enumerator) assignments + productivity.
 * Enumerators are field staff who capture farmer data on behalf of farmer
 * users; assignments are the unit of work handed out by admins/chapter leads
 * (migration 023, schema `agents`).
 * ------------------------------------------------------------------------- */

export const AGENT_ASSIGNMENT_STATUSES = [
  'assigned',
  'in_progress',
  'completed',
  'cancelled'
] as const;
export type AgentAssignmentStatus = (typeof AGENT_ASSIGNMENT_STATUSES)[number];

/** Unit of field work assigned to an enumerator. */
export interface AgentAssignment {
  id: string;
  /** Enumerator (users.id with the 'enumerator' role) who owns the work. */
  agentUserId: string;
  /** Optional specific farmer the assignment targets. */
  farmerUserId?: string;
  chapterId?: string;
  state: string;
  lga: string;
  ward?: string;
  /** Free-text purpose, e.g. 'farmer-registration', 'farm-visit'. */
  purpose: string;
  /** Number of captures/visits expected (>= 1). */
  targetCount: number;
  completedCount: number;
  status: AgentAssignmentStatus;
  dueAt?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Append-only activity trail for enumerator actions (agents.agent_activity_log). */
export interface AgentActivityLogEntry {
  id: string;
  agentUserId: string;
  assignmentId?: string;
  /** e.g. 'assignment_created' | 'assignment_progress' | 'profile_captured'. */
  action: string;
  /** Subject of the action when it concerns a person (e.g. the farmer). */
  subjectUserId?: string;
  meta: Record<string, unknown>;
  createdAt: string;
}

/** Per-agent productivity aggregate (GET /field-agents/productivity). */
export interface AgentProductivity {
  agentUserId: string;
  totalAssignments: number;
  activeAssignments: number;
  completedAssignments: number;
  cancelledAssignments: number;
  targetCount: number;
  completedCount: number;
  /** completedCount / targetCount in [0, 1]; 0 when no target was set. */
  completionRate: number;
}

/** Consent purpose recorded when an enumerator captures data on behalf of a farmer. */
export const FIELD_DATA_CAPTURE_CONSENT_PURPOSE = 'field-data-capture';

/**
 * E.164-ish MSISDN boundary pattern: optional leading '+', 7–15 digits.
 * Matches the repo norm in modules/voice/msisdn-crypto.ts (normalizeMsisdn)
 * so provider callbacks (which send MSISDNs without '+') and client-facing
 * DTOs accept the same shape.
 */
export const MSISDN_PATTERN = /^\+?[0-9]{7,15}$/;

/** Nigerian National Identification Number: exactly 11 digits. */
export const NIN_PATTERN = /^[0-9]{11}$/;
