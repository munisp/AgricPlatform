import type { ApiClient, ApiRequestOptions } from './client';
import type {
  AgentAssignment,
  Animal,
  ApiListResponse,
  Course,
  DraftOrder,
  FarmPlot,
  MarketplaceListing,
  MyPathwayEnrolmentSummary,
  NotificationMessage,
  Opportunity,
  Order,
  OrderStatus,
  RegisterAnimalInput,
  SelfRegistrationRole,
  User,
  VaccinationDueItem,
  WeatherSnapshot
} from './types';

/**
 * Typed endpoint wrappers mirroring the NestJS controllers (and the web
 * client in apps/web/lib/api/endpoints.ts). Item endpoints unwrap
 * `{ data: T }`; list endpoints return the pagination envelope unless the
 * controller returns a plain `{ data: T[] }` (noted per function).
 *
 * GET wrappers accept an optional trailing `options` carrying an
 * AbortSignal so screens can cancel in-flight reads on unmount.
 */

/** Caller cancellation options for idempotent GET reads. */
export type ReadOptions = Pick<ApiRequestOptions, 'signal'>;

/* ------------------------------- auth ---------------------------------- */

export function requestOtp(
  client: ApiClient,
  phone: string
): Promise<{ data: { requestId: string; devCode?: string } }> {
  return client.apiFetch('/auth/otp/request', { method: 'POST', body: { phone } });
}

/** Login response (Wave P): access token + first-generation refresh token. */
export interface SessionTokens {
  token: string;
  refreshToken: string;
  refreshTokenExpiresAt?: string;
  user: User;
}

export function verifyOtp(
  client: ApiClient,
  requestId: string,
  code: string
): Promise<{ data: SessionTokens }> {
  return client.apiFetch('/auth/otp/verify', { method: 'POST', body: { requestId, code } });
}

export function fetchSession(
  client: ApiClient,
  options?: ReadOptions
): Promise<{ data: { user: User } }> {
  return client.apiFetch('/auth/session', { ...options });
}

/** Registration input (POST /auth/register). Phone must be E.164. */
export interface RegisterAccountInput {
  phone: string;
  fullName: string;
  email?: string;
  roles: SelfRegistrationRole[];
  preferredLanguage: User['preferredLanguage'];
}

/**
 * OB-01 contract: registration creates an UNVERIFIED account and returns
 * the user plus an OTP challenge id — NO session tokens. The caller must
 * complete verification via verifyOtp(otpRequestId, code) to obtain a
 * session.
 */
export function registerAccount(
  client: ApiClient,
  input: RegisterAccountInput
): Promise<{ data: { user: User; otpRequestId: string } }> {
  return client.apiFetch('/auth/register', { method: 'POST', body: input });
}

/** Revoke the refresh-token session on sign-out (idempotent server-side). */
export function logoutSession(
  client: ApiClient,
  refreshToken: string
): Promise<{ data: { revoked: boolean } }> {
  return client.apiFetch('/auth/logout', { method: 'POST', body: { refreshToken } });
}

/* ------------------------------ learning ------------------------------- */

export function listCourses(
  client: ApiClient,
  params: { category?: string; page?: number; pageSize?: number } = {},
  options?: ReadOptions
): Promise<ApiListResponse<Course>> {
  return client.apiFetch('/courses', { query: { ...params }, ...options });
}

export function fetchCourse(
  client: ApiClient,
  id: string,
  options?: ReadOptions
): Promise<{ data: Course }> {
  return client.apiFetch(`/courses/${encodeURIComponent(id)}`, { ...options });
}

/* ----------------------------- marketplace ------------------------------ */

export function listListings(
  client: ApiClient,
  params: { kind?: MarketplaceListing['kind']; state?: string; page?: number; pageSize?: number } = {},
  options?: ReadOptions
): Promise<ApiListResponse<MarketplaceListing>> {
  return client.apiFetch('/listings', { query: { ...params }, ...options });
}

export function fetchListing(
  client: ApiClient,
  id: string,
  options?: ReadOptions
): Promise<{ data: MarketplaceListing }> {
  return client.apiFetch(`/listings/${encodeURIComponent(id)}`, { ...options });
}

/** Order placement input (POST /listings/:id/orders). */
export interface PlaceOrderInput {
  buyerId: string;
  quantity: number;
}

/**
 * ONE body-builder for the buy action (GAP-H11): the online wrapper and the
 * offline-queue entry both serialize through this, so a queued replay is
 * byte-identical to the request the user would have sent online.
 */
export function buildPlaceOrderBody(input: PlaceOrderInput): PlaceOrderInput {
  return { buyerId: input.buyerId, quantity: input.quantity };
}

/**
 * Place an order against a listing (escrow-ready above threshold
 * server-side). The idempotency key travels as the Idempotency-Key header,
 * so an offline-queue replay with the same key replays the original order.
 */
export function placeOrder(
  client: ApiClient,
  listingId: string,
  input: PlaceOrderInput,
  idempotencyKey?: string
): Promise<{ data: Order }> {
  return client.apiFetch(`/listings/${encodeURIComponent(listingId)}/orders`, {
    method: 'POST',
    body: buildPlaceOrderBody(input),
    idempotencyKey
  });
}

/* ------------------------------- orders -------------------------------- */

/** Own orders (buyer side). Plain `{ data: Order[] }`. */
export function listMyOrders(
  client: ApiClient,
  buyerId: string,
  status?: OrderStatus,
  options?: ReadOptions
): Promise<{ data: Order[] }> {
  return client.apiFetch('/orders', { query: { buyerId, status }, ...options });
}

export function fetchOrder(
  client: ApiClient,
  id: string,
  options?: ReadOptions
): Promise<{ data: Order }> {
  return client.apiFetch(`/orders/${encodeURIComponent(id)}`, { ...options });
}

/** Draft orders created for the buyer by an agent (Wave M). Plain list. */
export function listDraftOrders(
  client: ApiClient,
  buyerId: string,
  options?: ReadOptions
): Promise<{ data: DraftOrder[] }> {
  return client.apiFetch('/draft-orders', { query: { buyerId }, ...options });
}

/** Buyer confirms a draft order into a normal order. */
export function confirmDraftOrder(
  client: ApiClient,
  id: string
): Promise<{ data: DraftOrder }> {
  return client.apiFetch(`/draft-orders/${encodeURIComponent(id)}/confirm`, { method: 'POST' });
}

/* ---------------------------- notifications ----------------------------- */

/** Own notifications, newest first. Plain `{ data: NotificationMessage[] }`. */
export function listNotifications(
  client: ApiClient,
  userId: string,
  options?: ReadOptions
): Promise<{ data: NotificationMessage[] }> {
  return client.apiFetch('/notifications', { query: { userId }, ...options });
}

export function markNotificationRead(
  client: ApiClient,
  id: string,
  idempotencyKey?: string
): Promise<{ data: NotificationMessage }> {
  return client.apiFetch(`/notifications/${encodeURIComponent(id)}/read`, {
    method: 'POST',
    ...(idempotencyKey ? { idempotencyKey } : {})
  });
}

/* ------------------------------ livestock ------------------------------- */

/** Own registered animals. Plain `{ data: Animal[] }`. */
export function listMyAnimals(
  client: ApiClient,
  options?: ReadOptions
): Promise<{ data: Animal[] }> {
  return client.apiFetch('/livestock/animals/mine', { ...options });
}

export function registerAnimal(
  client: ApiClient,
  input: RegisterAnimalInput
): Promise<{ data: Animal }> {
  return client.apiFetch('/livestock/animals', { method: 'POST', body: input });
}

/**
 * Computed due-vaccination schedule (plain `{ data: VaccinationDueItem[] }`).
 * Farmers see their own animals; `days` is the lookahead window (default 30)
 * separating 'due' from 'upcoming'. This is the real pending-health-tasks
 * source for the dashboard card.
 */
export function listDueVaccinations(
  client: ApiClient,
  days = 30,
  options?: ReadOptions
): Promise<{ data: VaccinationDueItem[] }> {
  return client.apiFetch('/livestock-health/vaccinations/due', { query: { days }, ...options });
}

/* ------------------------------ dashboard ------------------------------- */

/** Training progress source: own pathway enrolments. Plain `{ data: T[] }`. */
export function listMyPathwayEnrolments(
  client: ApiClient,
  options?: ReadOptions
): Promise<{ data: MyPathwayEnrolmentSummary[] }> {
  return client.apiFetch('/pathway-enrolments/mine', { ...options });
}

export function listOpportunities(
  client: ApiClient,
  params: { type?: string; page?: number; pageSize?: number } = {},
  options?: ReadOptions
): Promise<ApiListResponse<Opportunity>> {
  return client.apiFetch('/opportunities', { query: { ...params }, ...options });
}

export function fetchWeather(
  client: ApiClient,
  state: string,
  options?: ReadOptions
): Promise<{ data: WeatherSnapshot }> {
  return client.apiFetch(`/advisory/weather/${encodeURIComponent(state)}`, { ...options });
}

/* --------------------- sync protocol v1 (Wave SYNCSRV) -------------------- */
/* Contract: docs/sync-protocol.md. All operations are scoped to the caller. */

export type SyncPushOp = 'upsert' | 'delete';

export interface SyncPushItem {
  entity: string;
  entityId: string;
  clientMutationId: string;
  baseVersion: number;
  op: SyncPushOp;
  payload?: Record<string, unknown>;
}

export interface SyncPushItemResult {
  entity: string;
  entityId: string;
  clientMutationId: string;
  status: 'applied' | 'conflict' | 'error';
  newVersion?: number;
  serverVersion?: number;
  serverPayload?: unknown;
  error?: string;
}

export interface SyncPullItem {
  entityId: string;
  version: number;
  deleted: boolean;
  payload: unknown;
}

export interface SyncPullPage {
  entity: string;
  items: SyncPullItem[];
  /** Monotonic per (user, entity); pass back as `since` on the next pull. */
  cursor: number;
  hasMore: boolean;
}

export interface SyncStatusEntry {
  entity: string;
  serverMaxVersion: number;
  cursor: number;
}

/** Push a batch of offline mutations (1–200 items; outcomes are per item). */
export function syncPush(
  client: ApiClient,
  items: SyncPushItem[]
): Promise<{ data: { results: SyncPushItemResult[] } }> {
  return client.apiFetch('/sync/push', { method: 'POST', body: { items } });
}

/** Pull caller-scoped changes since a cursor (version-ordered, tombstoned). */
export function syncPull(
  client: ApiClient,
  params: { entity: string; since?: number; limit?: number; v?: number }
): Promise<{ data: SyncPullPage }> {
  return client.apiFetch('/sync/pull', { query: { ...params } });
}

/** Per-entity server max version + recorded cursor for the caller. */
export function syncStatus(client: ApiClient): Promise<{ data: SyncStatusEntry[] }> {
  return client.apiFetch('/sync/status');
}

/* -------------------------------- farms --------------------------------- */

/**
 * Own farm plots (GET /farms/plots — owner-scoped server-side, so the
 * caller only ever receives their own). Plain `{ data: FarmPlot[] }`.
 */
export function listMyFarmPlots(
  client: ApiClient,
  options?: ReadOptions
): Promise<{ data: FarmPlot[] }> {
  return client.apiFetch('/farms/plots', { ...options });
}

/* ---------------------------- field agents ------------------------------- */

/** Enumerator's own open assignment queue. Plain `{ data: T[] }` envelope. */
export function listMyAgentAssignments(
  client: ApiClient,
  options?: ReadOptions
): Promise<{ data: AgentAssignment[] }> {
  return client.apiFetch('/field-agents/assignments/mine', { ...options });
}

/**
 * Report progress on an own assignment (auto-completes server-side at the
 * target count). Idempotency-keyed by the caller when replayed from the
 * offline queue, so a replay cannot double-count a visit.
 */
export function reportAgentAssignmentProgress(
  client: ApiClient,
  id: string,
  count = 1,
  idempotencyKey?: string
): Promise<{ data: AgentAssignment }> {
  return client.apiFetch(`/field-agents/assignments/${encodeURIComponent(id)}/progress`, {
    method: 'POST',
    body: { count },
    ...(idempotencyKey ? { idempotencyKey } : {})
  });
}

/* --------------------------- agronomy (waves AG1+AG2) ------------------- */

export interface AgronomyThiAlert {
  date: string;
  thi: number;
  severity: 'none' | 'minor' | 'moderate' | 'severe' | 'critical';
  advice: string;
}

export interface AgronomyThiResponse {
  basis: 'live' | 'stub';
  source: string;
  locale: string;
  alerts: AgronomyThiAlert[];
}

export interface AgronomySprayDay {
  date: string;
  verdict: 'good' | 'marginal' | 'poor';
  advice: string;
}

export interface AgronomyWaterNeed {
  crop: string;
  zone: string;
  basis: 'live' | 'stub';
  /** ETo provenance (wave AG3): provider et0 vs local PM fallback. */
  etoSource?: 'open-meteo' | 'fao56-pm' | 'mixed';
  advice: string;
  totals: { etcMm: number; netIrrigationMm: number; netIrrigationLitres: number };
  days: { date: string; etoMm: number; rainMm: number; netIrrigationMm: number }[];
  calibration: { status: string; packVersion: string };
}

export interface AgronomyPestRisk {
  pestId: string;
  pestName: string;
  severity: 'low' | 'moderate' | 'high';
  severityAdvice: string;
  currentStage: string;
  nextStage?: { stage: string; etaDays?: number };
  basis: 'live' | 'stub';
  calibration: { status: string };
}

export interface AgronomyPestCatalogueEntry {
  id: string;
  name: string;
  crops: string[];
}

export function fetchAgronomyThiAlerts(
  client: ApiClient,
  params: { lat: number; long: number; locale?: string },
  options?: ReadOptions
): Promise<{ data: AgronomyThiResponse }> {
  return client.apiFetch('/agronomy/weather/thi-alerts', { query: { ...params }, ...options });
}

export function fetchAgronomySprayWindows(
  client: ApiClient,
  params: { lat: number; long: number; locale?: string },
  options?: ReadOptions
): Promise<{ data: { basis: 'live' | 'stub'; days: AgronomySprayDay[] } }> {
  return client.apiFetch('/agronomy/weather/spray-windows', { query: { ...params }, ...options });
}

export function fetchAgronomyWaterNeed(
  client: ApiClient,
  params: { lat: number; long: number; crop: string; plantedAt: string; areaHectares?: number; locale?: string },
  options?: ReadOptions
): Promise<{ data: AgronomyWaterNeed }> {
  return client.apiFetch('/agronomy/irrigation/water-need', { query: { ...params }, ...options });
}

export function fetchAgronomyPestCatalogue(
  client: ApiClient,
  options?: ReadOptions
): Promise<{ data: AgronomyPestCatalogueEntry[] }> {
  return client.apiFetch('/agronomy/pest/catalogue', { ...options });
}

export function fetchAgronomyPestRisk(
  client: ApiClient,
  params: { lat: number; long: number; pest: string; locale?: string },
  options?: ReadOptions
): Promise<{ data: AgronomyPestRisk }> {
  return client.apiFetch('/agronomy/pest/risk', { query: { ...params }, ...options });
}

export function registerAgronomyGeoId(
  client: ApiClient,
  input: { plotId?: string; wkt?: string },
  options?: ReadOptions
): Promise<{ data: { geoid: string; basis: 'live' | 'stub'; source: string; registeredAt: string } }> {
  return client.apiFetch('/agronomy/geoid/register', { method: 'POST', body: input, ...options });
}

/* --------------------------- wave AG4 -------------------------------- */

export interface AgronomySoilProfile {
  texture: string;
  ph: number;
  organicCarbonGKg: number;
  awcMmPerM: number;
  rootZoneWaterMm: number;
  basis: 'live' | 'stub';
  source: string;
}

export interface AgronomySeasonalOutlook {
  months: { month: string; tempMeanC: number; precipitationMm: number }[];
  skill: 'low';
  basis: 'live' | 'stub';
}

export interface AgronomyNdviHealth {
  points: { date: string; ndvi: number }[];
  assessment: { status: 'healthy' | 'watch' | 'stress'; mean: number; trend: number; latest: number };
  basis: 'live' | 'stub';
}

export interface AgronomyPestDiagnosis {
  candidates: { pestId: string; pestName: string; confidence: number }[];
  basis: 'live' | 'stub';
  reviewNote: string;
}

export interface AgronomyCreditReadiness {
  score: number;
  band: 'nascent' | 'emerging' | 'established' | 'strong';
  factors: { factor: string; points: number; maxPoints: number; note: string }[];
  provenance: 'advisory_only_not_a_credit_decision';
  plotId: string;
}

export interface FarmActivityRecord {
  id: string;
  plotId: string;
  plantingId?: string;
  type: string;
  activityDate: string;
  materials: { name: string; quantity?: number; unit?: string }[];
  notes?: string;
  source: string;
}

export function fetchAgronomySoilProfile(
  client: ApiClient,
  params: { lat: number; long: number },
  options?: ReadOptions
): Promise<{ data: AgronomySoilProfile }> {
  return client.apiFetch('/agronomy/soil/profile', { query: { ...params }, ...options });
}

export function fetchAgronomySeasonalOutlook(
  client: ApiClient,
  params: { lat: number; long: number; months?: number },
  options?: ReadOptions
): Promise<{ data: AgronomySeasonalOutlook }> {
  return client.apiFetch('/agronomy/weather/seasonal-outlook', { query: { ...params }, ...options });
}

export function fetchAgronomyNdviHealth(
  client: ApiClient,
  params: { lat: number; long: number; days?: number },
  options?: ReadOptions
): Promise<{ data: AgronomyNdviHealth }> {
  return client.apiFetch('/agronomy/ndvi/plot-health', { query: { ...params }, ...options });
}

export function diagnoseAgronomyPestImage(
  client: ApiClient,
  input: { imageRef?: string; imageBase64?: string; crop?: string }
): Promise<{ data: AgronomyPestDiagnosis }> {
  return client.apiFetch('/agronomy/pest/diagnose', { method: 'POST', body: input });
}

export function fetchAgronomyCreditReadiness(
  client: ApiClient,
  plotId: string,
  options?: ReadOptions
): Promise<{ data: AgronomyCreditReadiness }> {
  return client.apiFetch('/agronomy/credit-readiness', { query: { plotId }, ...options });
}

export function recordFarmActivity(
  client: ApiClient,
  plotId: string,
  input: {
    id?: string;
    plantingId?: string;
    type: string;
    activityDate: string;
    materials?: { name: string; quantity?: number; unit?: string }[];
    notes?: string;
    source?: string;
  }
): Promise<{ data: { activity: FarmActivityRecord; replayed: boolean } }> {
  return client.apiFetch(`/farms/plots/${encodeURIComponent(plotId)}/activities`, {
    method: 'POST',
    body: input
  });
}

export function fetchFarmActivities(
  client: ApiClient,
  plotId: string,
  params: { plantingId?: string; type?: string } = {},
  options?: ReadOptions
): Promise<{ data: FarmActivityRecord[] }> {
  return client.apiFetch(`/farms/plots/${encodeURIComponent(plotId)}/activities`, {
    query: { ...params },
    ...options
  });
}

export function recordTrialObservation(
  client: ApiClient,
  input: {
    id?: string;
    plotId?: string;
    state: string;
    latitude: number;
    longitude: number;
    crop: string;
    measurement: string;
    value: number;
    observedAt: string;
    notes?: string;
  }
): Promise<{ data: { observation: unknown; replayed: boolean } }> {
  return client.apiFetch('/agronomy/calibration/observations', { method: 'POST', body: input });
}

/* --- end agronomy --- */

/* --- wave AG6: push device registration --- */

export interface PushDeviceRegistration {
  platform: 'android' | 'ios';
  pushToken: string;
  appVersion?: string;
}

export function registerPushDevice(
  client: ApiClient,
  input: PushDeviceRegistration
): Promise<{ data: { id: string } }> {
  return client.apiFetch('/notifications/push-devices', { method: 'POST', body: input });
}

/* --- end push devices --- */
