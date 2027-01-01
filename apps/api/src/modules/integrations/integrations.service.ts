import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { IntegrationStatus, NotificationChannel } from '@agric-platform/shared';
import { isProduction } from '../../common/auth/auth.config.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import { KEY_VALUE_STORE, WEBHOOK_DEDUPE_STORE } from '../../database/persistence.tokens.js';
import {
  createInMemoryWebhookDedupeStore,
  type WebhookDedupeStore
} from '../../database/repositories/webhook-dedupe.repository.js';
import type { KeyValueStore } from '../../redis/key-value-store.js';
import {
  ADAPTER_DEFINITIONS,
  createAdapter,
  stubDelivery,
  stubWeatherSnapshot,
  type DeliveryResult,
  type IntegrationAdapter,
  type WeatherSnapshot
} from './adapters.js';
import {
  createDirectusClient,
  createDiscourseClient,
  createMoodleClient,
  type DirectusClient,
  type DiscourseClient,
  type MoodleClient
} from './drivers/bridge.clients.js';
import { createEmailDriver, type EmailDriver } from './drivers/email.drivers.js';
import { ProviderConfigError } from './drivers/http.js';
import {
  createPaymentDriver,
  verifyFlutterwaveSignature,
  verifyPaystackSignature,
  type PaymentDriver
} from './drivers/payments.drivers.js';
import { createPushDriver, type OneSignalPushDriver } from './drivers/push.drivers.js';
import { createSearchProvider, type SearchProvider } from './drivers/search.drivers.js';
import { createSmsDriver, type SmsDriver } from './drivers/sms.drivers.js';
import { createWeatherProvider, type WeatherProvider } from './drivers/weather.drivers.js';
import {
  createWhatsAppDriver,
  type Dialog360WhatsAppDriver,
  type WhatsAppInteractiveListInput
} from './drivers/whatsapp.drivers.js';

/** Channels mapped to their provider adapter. */
const CHANNEL_PROVIDERS: Partial<Record<NotificationChannel, string>> = {
  sms: 'termii',
  whatsapp: 'whatsapp',
  email: 'mailgun',
  push: 'onesignal'
};

/**
 * Channels the synchronous notification pipeline (deliver → deliverMessage)
 * can honour with a live driver. A non-stub adapter on any other channel
 * would be silently unhonourable — the production boot guard below refuses
 * that configuration instead of fabricating delivery.
 */
const LIVE_DELIVERABLE_CHANNELS: ReadonlySet<string> = new Set(['sms', 'whatsapp', 'email', 'push']);

/**
 * Signature headers for the GENERIC scheme (HMAC-SHA256 hex over the raw
 * body, optionally `sha256=`-prefixed). Paystack and Flutterwave do NOT use
 * this scheme — see WEBHOOK_SIGNATURE_SCHEMES.
 */
const SIGNATURE_HEADERS = ['x-webhook-signature', 'x-paystack-signature', 'x-flutterwave-signature'];

/**
 * Webhook signature scheme per provider (audit C3 — the shared verifier
 * must match what each real provider actually sends, otherwise every live
 * webhook fails closed with 401):
 * - paystack: HMAC-SHA512 hex of the raw body, keyed by the secret
 *   (PAYSTACK_WEBHOOK_SECRET / WEBHOOK_SIGNING_SECRET), header
 *   `x-paystack-signature`.
 * - flutterwave: static shared-secret comparison — the `verif-hash` header
 *   must equal the configured secret (FLUTTERWAVE_WEBHOOK_SECRET /
 *   WEBHOOK_SIGNING_SECRET), timing-safe.
 * - every other registry provider (termii, whatsapp, mailgun, onesignal,
 *   moodle, discourse, directus, weather, search): the generic HMAC-SHA256
 *   scheme over the raw body via SIGNATURE_HEADERS. Providers that do not
 *   document an HMAC scheme should run the stub driver (bypass is
 *   non-production only) until their native scheme is added here.
 */
const WEBHOOK_SIGNATURE_SCHEMES = {
  paystack: 'hmac-sha512',
  flutterwave: 'verif-hash'
} as const;

type WebhookSignatureScheme =
  | (typeof WEBHOOK_SIGNATURE_SCHEMES)[keyof typeof WEBHOOK_SIGNATURE_SCHEMES]
  | 'hmac-sha256';

function webhookSignatureScheme(provider: string): WebhookSignatureScheme {
  return (
    (WEBHOOK_SIGNATURE_SCHEMES as Record<string, WebhookSignatureScheme>)[provider] ??
    'hmac-sha256'
  );
}

/**
 * Envelope POSTed by the event-gw sidecar to POST /api/v1/internal/events
 * (GAP-C03/GAP-H01; mirrors services/event-gw/internal/gateway/fanout.go).
 * The sidecar verifies provider-native signatures at the edge and strips
 * the original headers, so this envelope carries NO trustworthy
 * provider-native signature — authenticity comes solely from the
 * X-Internal-Token shared credential (see internal-token.guard.ts).
 */
export interface EventGwEnvelope {
  provider: string;
  eventId: string;
  /** RFC3339 UTC timestamp assigned by the sidecar on receipt. */
  receivedAt: string;
  /** Raw provider event body, forwarded unmodified. */
  payload: unknown;
}

/**
 * Dedupe record persisted for an internal event: the raw payload plus its
 * provenance (source sidecar, event id, sidecar receipt timestamp), so the
 * durable integrations.inbound_events row keeps the full envelope context
 * (GAP-H01: explicitly record provider/eventId/receivedAt provenance).
 */
export interface InternalEventRecord {
  source: 'event-gw';
  eventId: string;
  receivedAt: string;
  payload: unknown;
}

export interface WebhookReceipt {
  received: true;
  provider: string;
  /** True when the exact signed payload was already recorded. */
  duplicate?: boolean;
  /**
   * True on a duplicate whose processing never completed (crash between
   * recording and the side effects) — the caller MUST re-drive processing
   * and answer 5xx on failure so the provider keeps retrying (audit C2).
   */
  reprocess?: boolean;
}

/** Result of one crash-recovery reprocessor pass (POST /admin/webhooks/reprocess). */
export interface WebhookReprocessResult {
  reprocessed: number;
  failed: number;
}

/** Outbound message for the live delivery path (deliverMessage). */
export interface OutboundMessage {
  /** Phone number, email address or external user id depending on channel. */
  to: string;
  text: string;
  /** Email subject / push title / WhatsApp template name. */
  subject?: string;
  html?: string;
  /**
   * Wave AG8: inbound-session replies bypass the WhatsApp STOP opt-out
   * gate. Meta's 24h customer-service window allows replying to a message
   * the user just sent; the gate exists for PROACTIVE/template sends.
   * Only the inbound conversation service sets this.
   */
  sessionReply?: boolean;
}

/** Live driver instances, keyed by provider name. */
type LiveDriver =
  | SmsDriver
  | Dialog360WhatsAppDriver
  | EmailDriver
  | OneSignalPushDriver
  | PaymentDriver
  | SearchProvider
  | WeatherProvider
  | MoodleClient
  | DiscourseClient
  | DirectusClient;

/**
 * Provider registry (SPEC contract 4): adapter interfaces with local stub
 * implementations and documented production drivers. Secrets come from the
 * environment only; nothing is committed to source control.
 */
@Injectable()
export class IntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);
  private readonly adapters = new Map<string, IntegrationAdapter>();
  private readonly fallbackDedupe = createInMemoryWebhookDedupeStore();
  private readonly liveDrivers = new Map<string, LiveDriver>();

  constructor(
    @Optional() @Inject(KEY_VALUE_STORE) private readonly kv?: KeyValueStore,
    // Durable webhook dedupe (funds-integrity wave): pg-backed in
    // production; the bounded in-memory cache remains the fallback when no
    // store is wired (bare service constructions in unit tests).
    @Optional() @Inject(WEBHOOK_DEDUPE_STORE) private readonly dedupe?: WebhookDedupeStore,
    // Webhook crash-recovery reprocessor (audit C2): CoreModule is global,
    // so Nest always wires this; bare unit-test constructions may omit it
    // (recordWebhook/verifyWebhookSignature do not need it).
    @Optional() private readonly events?: DomainEventsService
  ) {
    for (const definition of ADAPTER_DEFINITIONS) {
      this.adapters.set(definition.provider, createAdapter(definition));
    }
    this.assertLiveDriversConfigured();
  }

  /**
   * Boot-time fail closed (wave P1): in production, every non-stub driver
   * is constructed eagerly so a missing credential aborts startup with a
   * ProviderConfigError instead of surfacing on the first outbound call.
   * Outside production, drivers build lazily so sandboxes can be partial.
   */
  private assertLiveDriversConfigured(): void {
    if (!isProduction()) {
      return;
    }
    for (const adapter of this.adapters.values()) {
      if (adapter.driver !== 'stub') {
        this.liveDriver(adapter.provider);
      }
    }
    // Fail closed when a notification channel's adapter is configured
    // non-stub but the deliver path has no live case for it — never boot a
    // production process whose notification pipeline cannot honour the
    // configured driver.
    for (const [channel, provider] of Object.entries(CHANNEL_PROVIDERS)) {
      const adapter = this.adapters.get(provider);
      if (adapter && adapter.driver !== 'stub' && !LIVE_DELIVERABLE_CHANNELS.has(channel)) {
        throw new Error(
          `FATAL: notification channel '${channel}' (provider '${provider}') is configured ` +
            `${adapter.driver} but the delivery pipeline has no live driver for it. ` +
            'Set the driver flag back to stub or wire the live driver. Refusing to start.'
        );
      }
    }
  }

  /** Builds (and caches) the live driver for a provider; undefined on stub. */
  private liveDriver(provider: string): LiveDriver | undefined {
    const adapter = this.get(provider);
    if (adapter.driver === 'stub') {
      return undefined;
    }
    const cached = this.liveDrivers.get(provider);
    if (cached) {
      return cached;
    }
    const env = process.env;
    let driver: LiveDriver;
    switch (provider) {
      case 'termii':
        driver = createSmsDriver(env, adapter.driver);
        break;
      case 'whatsapp':
        driver = createWhatsAppDriver(env, adapter.driver);
        break;
      case 'mailgun':
        driver = createEmailDriver(env, adapter.driver);
        break;
      case 'onesignal':
        driver = createPushDriver(env, adapter.driver);
        break;
      case 'paystack':
      case 'flutterwave':
        driver = createPaymentDriver(provider, env);
        break;
      case 'search':
        driver = createSearchProvider(env);
        break;
      case 'weather':
        // Open-Meteo needs no credentials; the 15-minute cache rides the
        // shared KeyValueStore (Redis when REDIS_URL is configured).
        driver = createWeatherProvider(this.kv);
        break;
      case 'moodle':
        driver = createMoodleClient(env);
        break;
      case 'discourse':
        driver = createDiscourseClient(env);
        break;
      case 'directus':
        driver = createDirectusClient(env);
        break;
      default:
        return undefined;
    }
    this.liveDrivers.set(provider, driver);
    return driver;
  }

  /** Live SMS driver (Termii + Twilio failover); undefined while stub. */
  smsDriver(): SmsDriver | undefined {
    return this.liveDriver('termii') as SmsDriver | undefined;
  }

  /** Live WhatsApp driver (360dialog); undefined while stub. */
  whatsappDriver(): Dialog360WhatsAppDriver | undefined {
    return this.liveDriver('whatsapp') as Dialog360WhatsAppDriver | undefined;
  }

  /** Live email driver (Mailgun or SendGrid); undefined while stub. */
  emailDriver(): EmailDriver | undefined {
    return this.liveDriver('mailgun') as EmailDriver | undefined;
  }

  /** Live push driver (OneSignal); undefined while stub. */
  pushDriver(): OneSignalPushDriver | undefined {
    return this.liveDriver('onesignal') as OneSignalPushDriver | undefined;
  }

  /** Live payment driver for paystack/flutterwave; undefined while stub. */
  paymentDriver(provider: 'paystack' | 'flutterwave'): PaymentDriver | undefined {
    return this.liveDriver(provider) as PaymentDriver | undefined;
  }

  /** Live search provider (Meilisearch); undefined while stub. */
  searchProvider(): SearchProvider | undefined {
    return this.liveDriver('search') as SearchProvider | undefined;
  }

  /** Live weather provider (Open-Meteo, cached); undefined while stub. */
  weatherProvider(): WeatherProvider | undefined {
    return this.liveDriver('weather') as WeatherProvider | undefined;
  }

  /** Fail-closed bridge clients for the self-hosted Phase 1 systems. */
  moodleClient(): MoodleClient | undefined {
    return this.liveDriver('moodle') as MoodleClient | undefined;
  }

  discourseClient(): DiscourseClient | undefined {
    return this.liveDriver('discourse') as DiscourseClient | undefined;
  }

  directusClient(): DirectusClient | undefined {
    return this.liveDriver('directus') as DirectusClient | undefined;
  }

  list(): IntegrationStatus[] {
    return [...this.adapters.values()].map((adapter) => adapter.status());
  }

  get(provider: string): IntegrationAdapter {
    const adapter = this.adapters.get(provider);
    if (!adapter) {
      throw new NotFoundException(`Unknown integration provider '${provider}'`);
    }
    return adapter;
  }

  /**
   * Non-throwing adapter lookup. The event-gw internal ingress accepts
   * provider names outside the API adapter registry (the sidecar has its
   * own provider namespace, e.g. 'payments'/'imagery') — rejecting them
   * with 404 would re-create the spool-forever loop GAP-C03 fixes.
   */
  find(provider: string): IntegrationAdapter | undefined {
    return this.adapters.get(provider);
  }

  status(provider: string): IntegrationStatus {
    return this.get(provider).status();
  }

  health(provider: string): IntegrationStatus {
    return this.status(provider);
  }

  /**
   * Route a notification channel to its provider adapter. This is the SAME
   * live-driver switch as deliverMessage: a non-stub adapter invokes the
   * real provider driver, and the stub driver returns an honest
   * delivered:false result (never fabricated 'sent'). Channels without an
   * external provider (in_app) stay on the local stub.
   */
  async deliver(channel: NotificationChannel, message: OutboundMessage): Promise<DeliveryResult> {
    return this.deliverMessage(channel, message);
  }

  /**
   * Live delivery path (wave P1): routes the message through the real
   * provider driver when the channel's adapter is non-stub, and returns an
   * honest stub result otherwise (delivered:false — nothing was sent; the
   * retry machinery keeps the message pending). Drivers throw
   * ProviderConfigError/ProviderHttpError/ProviderRequestError — callers
   * own retry policy.
   */
  async deliverMessage(
    channel: NotificationChannel,
    message: OutboundMessage
  ): Promise<DeliveryResult> {
    const provider = CHANNEL_PROVIDERS[channel] ?? 'local';
    const adapter = this.adapters.get(provider);
    if (provider === 'local') {
      // In-app channel: the persisted notification record IS the delivery
      // (no external provider exists), so delivered:true is honest here.
      return {
        delivered: true,
        provider,
        driver: 'stub',
        providerRef: `local-inbox-${Date.now()}`,
        note: 'In-app inbox delivery (notification record persisted locally)'
      };
    }
    // Wave AG8 opt-out gate (Meta policy): a phone that replied STOP must
    // not receive proactive/template sends — every notification pipeline
    // funnels through here, so this is the single choke point. Inbound
    // session replies (sessionReply) bypass it by design.
    if (channel === 'whatsapp' && !message.sessionReply && (await this.isWhatsAppOptedOut(message.to))) {
      return {
        delivered: false,
        provider,
        driver: adapter?.driver ?? 'stub',
        providerRef: `whatsapp-optout-${Date.now()}`,
        note: 'recipient opted out (STOP) — message suppressed'
      };
    }
    if (!adapter || adapter.driver === 'stub') {
      return stubDelivery(provider, adapter?.driver ?? 'stub', channel);
    }
    switch (channel) {
      case 'sms':
        return this.requiredDriver(this.smsDriver(), provider).sendSms({
          to: message.to,
          message: message.text
        });
      case 'whatsapp':
        return this.requiredDriver(this.whatsappDriver(), provider).sendText({
          to: message.to,
          message: message.text
        });
      case 'email':
        return this.requiredDriver(this.emailDriver(), provider).send({
          to: message.to,
          subject: message.subject ?? 'AgricPlatform notification',
          text: message.text,
          html: message.html
        });
      case 'push':
        return this.requiredDriver(this.pushDriver(), provider).send({
          userIds: [message.to],
          title: message.subject ?? 'AgricPlatform',
          body: message.text
        });
      default:
        return stubDelivery(provider, adapter.driver, channel);
    }
  }

  /** Fail closed when a non-stub adapter has no live driver (should not happen). */
  private requiredDriver<T>(driver: T | undefined, provider: string): T {
    if (!driver) {
      throw new Error(`Live driver for provider '${provider}' is unavailable`);
    }
    return driver;
  }

  /**
   * WhatsApp STOP opt-out check (wave AG8): the KV flag is keyed by phone
   * in both the raw and the +-prefixed variant (inbound senders arrive
   * without the prefix, outbound notifications usually carry it). No KV
   * store wired → no opt-outs recorded → nothing is gated.
   */
  private async isWhatsAppOptedOut(to: string): Promise<boolean> {
    if (!this.kv) {
      return false;
    }
    // Normalise first: keys exist in the raw and +-prefixed variants, so a
    // leading '+' must not double up ('++…' never matches).
    const raw = to.startsWith('+') ? to.slice(1) : to;
    return (
      (await this.kv.get(`wa:optout:${raw}`)) !== undefined ||
      (await this.kv.get(`wa:optout:+${raw}`)) !== undefined
    );
  }

  /**
   * True when the live 360dialog driver is configured — interactive lists
   * and media downloads exist only on the live path (wave AG8).
   */
  whatsAppInteractiveAvailable(): boolean {
    return this.whatsappDriver() !== undefined;
  }

  /**
   * Sends a tap-friendly interactive list (wave AG8). The STOP opt-out
   * gate applies exactly like text sends. Stub configuration returns an
   * honest not-sent result so callers fall back to plain text.
   */
  async deliverWhatsAppInteractive(input: WhatsAppInteractiveListInput): Promise<DeliveryResult> {
    const adapter = this.get('whatsapp');
    if (await this.isWhatsAppOptedOut(input.to)) {
      return {
        delivered: false,
        provider: 'whatsapp',
        driver: adapter.driver,
        providerRef: `whatsapp-optout-${Date.now()}`,
        note: 'recipient opted out (STOP) — interactive list suppressed'
      };
    }
    const driver = this.whatsappDriver();
    if (!driver) {
      const stub = stubDelivery('whatsapp', adapter.driver, 'whatsapp');
      return {
        ...stub,
        note: `${stub.note} — interactive lists require the live 360dialog driver`
      };
    }
    return driver.sendInteractiveList(input);
  }

  /**
   * Downloads inbound WhatsApp media as base64 (wave AG8 pest-photo
   * flow). Fail-closed: the stub driver has no media endpoint, so this
   * throws ProviderConfigError instead of fabricating bytes.
   */
  async downloadWhatsAppMedia(mediaId: string): Promise<string> {
    const driver = this.whatsappDriver();
    if (!driver) {
      throw new ProviderConfigError('whatsapp', [
        'WHATSAPP_DRIVER=sandbox|production',
        'WHATSAPP_360DIALOG_API_KEY'
      ]);
    }
    return driver.downloadMedia(mediaId);
  }

  /**
   * Weather readiness snapshot for the advisory path (wave P1). A non-stub
   * WEATHER_DRIVER resolves to the Open-Meteo live feed (no credentials
   * required) with a 15-minute cache on the shared KeyValueStore. The stub
   * fixture is NON-PRODUCTION ONLY and clearly labelled as a fixture —
   * production fails CLOSED with 503 instead of serving fabricated weather
   * (mirrors the commodity-price provider pattern).
   */
  async weatherSnapshot(state: string): Promise<WeatherSnapshot> {
    const adapter = this.get('weather');
    const provider = adapter.driver === 'stub' ? undefined : this.weatherProvider();
    if (!provider) {
      if (isProduction()) {
        throw new ServiceUnavailableException(
          'Weather feed is not configured. Set WEATHER_DRIVER=sandbox|production to enable the ' +
            'live Open-Meteo feed (see docs/integration-matrix.md). Refusing to serve the ' +
            'deterministic fixture in production.'
        );
      }
      return stubWeatherSnapshot(
        state,
        `FIXTURE ${adapter.provider} ${adapter.driver} driver (non-production only, not live data)`
      );
    }
    return provider.snapshot(state);
  }

  /**
   * Webhook signature bypass is a development convenience only: it applies
   * when the provider runs the stub driver AND the process is not in
   * production. Every other case requires a valid HMAC signature.
   */
  webhookBypassAllowed(provider: string): boolean {
    return this.get(provider).driver === 'stub' && !isProduction();
  }

  /** Resolves the webhook signing secret for a provider, if configured. */
  webhookSecret(provider: string): string | undefined {
    const adapter = this.get(provider);
    return (
      process.env[`${adapter.envPrefix}_WEBHOOK_SECRET`] ?? process.env.WEBHOOK_SIGNING_SECRET
    );
  }

  /**
   * Verifies a provider webhook using that provider's NATIVE scheme (see
   * WEBHOOK_SIGNATURE_SCHEMES): Paystack signs HMAC-SHA512 over the raw
   * body, Flutterwave sends a static `verif-hash` shared secret, and the
   * remaining providers use the generic HMAC-SHA256 hex digest of the raw
   * body (optionally `sha256=`-prefixed). `rawBody` must be the exact
   * request body bytes (preserved in bootstrap). Fail-closed throughout:
   * missing secret throws (misconfiguration), missing/invalid signature is
   * a 401, and every comparison is timing-safe.
   *
   * Returns the dedupe digest for the verified payload: the provider's own
   * signature digest where it is payload-dependent, otherwise an internal
   * HMAC-SHA256 of the raw body (Flutterwave's verif-hash is static and
   * MUST NOT be used as a dedupe key — it is identical for every event).
   * Returns undefined only on the non-production stub bypass.
   */
  verifyWebhookSignature(
    provider: string,
    rawBody: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>
  ): string | undefined {
    if (this.webhookBypassAllowed(provider)) {
      return undefined;
    }
    const secret = this.webhookSecret(provider);
    if (!secret) {
      // Fail closed: a non-stub webhook endpoint without a secret is a
      // misconfiguration, not an open door.
      throw new Error(
        `Webhook signature verification for provider '${provider}' requires ` +
          `${this.get(provider).envPrefix}_WEBHOOK_SECRET or WEBHOOK_SIGNING_SECRET`
      );
    }
    const scheme = webhookSignatureScheme(provider);
    if (scheme === 'verif-hash') {
      return this.verifyStaticHashWebhook(provider, secret, rawBody, headers);
    }
    if (!rawBody) {
      throw new UnauthorizedException(`Missing webhook signature for provider '${provider}'`);
    }
    if (scheme === 'hmac-sha512') {
      return this.verifyPaystackWebhook(provider, secret, rawBody, headers);
    }
    return this.verifyGenericHmacWebhook(provider, secret, rawBody, headers);
  }

  /** Paystack: HMAC-SHA512 hex of the raw body in `x-paystack-signature`. */
  private verifyPaystackWebhook(
    provider: string,
    secret: string,
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>
  ): string {
    const signature = firstHeader(headers, 'x-paystack-signature');
    if (!signature || !verifyPaystackSignature(rawBody, secret, signature)) {
      throw new UnauthorizedException(
        `${signature ? 'Invalid' : 'Missing'} webhook signature for provider '${provider}'`
      );
    }
    return createHmac('sha512', secret).update(rawBody).digest('hex');
  }

  /**
   * Flutterwave: the `verif-hash` header must equal the configured secret
   * (timing-safe). The dedupe digest is an internal HMAC-SHA256 of the raw
   * body — never the static hash itself.
   */
  private verifyStaticHashWebhook(
    provider: string,
    secret: string,
    rawBody: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>
  ): string | undefined {
    const verifHash = firstHeader(headers, 'verif-hash');
    if (!verifHash || !verifyFlutterwaveSignature(secret, verifHash)) {
      throw new UnauthorizedException(
        `${verifHash ? 'Invalid' : 'Missing'} webhook signature for provider '${provider}'`
      );
    }
    return rawBody
      ? createHmac('sha256', secret).update(rawBody).digest('hex')
      : undefined;
  }

  /** Generic scheme: HMAC-SHA256 hex of the raw body (`sha256=` prefix optional). */
  private verifyGenericHmacWebhook(
    provider: string,
    secret: string,
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>
  ): string {
    const signatureHeader = SIGNATURE_HEADERS.map((name) => firstHeader(headers, name)).find(
      (value) => Boolean(value)
    );
    if (!signatureHeader) {
      throw new UnauthorizedException(`Missing webhook signature for provider '${provider}'`);
    }
    const provided = signatureHeader.replace(/^sha256=/, '').trim();
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    const providedBuffer = Buffer.from(provided, 'utf8');
    const expectedBuffer = Buffer.from(expected, 'utf8');
    if (
      providedBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(providedBuffer, expectedBuffer)
    ) {
      throw new UnauthorizedException(`Invalid webhook signature for provider '${provider}'`);
    }
    return expected;
  }

  /**
   * Records a verified webhook. Replays of the exact signed payload are
   * idempotent: when the original delivery completed processing they return
   * `duplicate: true` without re-triggering side effects (callers still get
   * a 200 so providers stop retrying). A replay whose record is still
   * UNPROCESSED (the first attempt crashed between recording and the side
   * effects) returns `duplicate: true, reprocess: true` — the caller must
   * re-run the (idempotent) side effects and answer 5xx on failure so the
   * provider keeps retrying instead of the verified event being lost
   * (audit C2). Dedupe is durable when the WEBHOOK_DEDUPE_STORE is
   * pg-backed — replays are suppressed across restarts and instances via
   * integrations.inbound_events UNIQUE (system, dedupe_key).
   */
  async recordWebhook(
    provider: string,
    payload: unknown,
    signatureDigest?: string
  ): Promise<WebhookReceipt> {
    this.get(provider); // validates the provider exists
    const digest = this.webhookDigest(payload, signatureDigest);
    return this.recordDeduped(provider, digest, payload);
  }

  /**
   * Records an event-gw internal event (GAP-C03/GAP-H01). The envelope is
   * schema-validated (fail-closed 400 on a malformed envelope) and deduped
   * on an INTERNAL digest of provider + eventId + canonical payload — the
   * exact-replay semantics of recordWebhook, keyed by the sidecar-assigned
   * event id instead of a provider-native signature (which this path never
   * consults; any signature material inside the payload is opaque data).
   * The persisted record keeps the raw payload plus its provenance
   * (eventId/receivedAt/source) so the durable row is self-describing.
   *
   * The provider name is NOT required to exist in the API adapter
   * registry: the sidecar's namespace is broader (e.g. 'payments',
   * 'imagery'), and a 404 here would be a non-2xx fanout response — the
   * exact spool-forever loop this ingress exists to close. Unknown
   * providers are still recorded, audited and published; consumers
   * subscribe by provider name.
   */
  async recordInternalEvent(envelope: EventGwEnvelope): Promise<WebhookReceipt> {
    const valid = assertInternalEventEnvelope(envelope);
    return this.recordDeduped(
      valid.provider,
      internalEventDigest(valid),
      internalEventRecord(valid)
    );
  }

  /** Shared check-and-record for both webhook ingress paths (audit C2 semantics). */
  private async recordDeduped(
    provider: string,
    digest: string,
    storedPayload: unknown
  ): Promise<WebhookReceipt> {
    const store = this.dedupe ?? this.fallbackDedupe;
    const isNew = await store.recordIfNew(provider, digest, storedPayload);
    if (isNew) {
      return { received: true, provider };
    }
    const processed = await store.isProcessed(provider, digest);
    return processed
      ? { received: true, provider, duplicate: true }
      : { received: true, provider, duplicate: true, reprocess: true };
  }

  /**
   * Marks a recorded webhook processed. Call ONLY after the side effects
   * (audit + domain-event publish) succeeded — until then a replay re-drives
   * processing (audit C2).
   */
  async markWebhookProcessed(
    provider: string,
    payload: unknown,
    signatureDigest?: string
  ): Promise<void> {
    const digest = this.webhookDigest(payload, signatureDigest);
    await (this.dedupe ?? this.fallbackDedupe).markProcessed(provider, digest);
  }

  /**
   * Marks a recorded internal event processed. Call ONLY after the side
   * effects (audit + domain-event publish) succeeded — until then a replay
   * is re-driven (same crash-recovery contract as markWebhookProcessed).
   */
  async markInternalEventProcessed(envelope: EventGwEnvelope): Promise<void> {
    const valid = assertInternalEventEnvelope(envelope);
    await (this.dedupe ?? this.fallbackDedupe).markProcessed(
      valid.provider,
      internalEventDigest(valid)
    );
  }

  /**
   * Crash-recovery reprocessor (audit C2): re-publishes recorded webhooks
   * whose processing never completed, marking each row processed only after
   * the event is accepted. Failures stay unprocessed for the next sweep.
   * Invoked via POST /admin/webhooks/reprocess (same external-scheduler
   * pattern as the outbox sweep); the API starts no timers of its own.
   */
  async reprocessUnprocessedWebhooks(limit = 100): Promise<WebhookReprocessResult> {
    const store = this.dedupe ?? this.fallbackDedupe;
    const pending = await store.listUnprocessed(limit);
    const result: WebhookReprocessResult = { reprocessed: 0, failed: 0 };
    for (const record of pending) {
      try {
        if (!this.events) {
          throw new Error('DomainEventsService is not wired into IntegrationsService');
        }
        await this.events.publish('integration.webhook.received', {
          provider: record.provider,
          // Internal-event rows persist the envelope provenance wrapper;
          // consumers always receive the RAW provider payload, identical to
          // the live-path publish.
          payload: unwrapInternalEventRecord(record.payload)
        });
        await store.markProcessed(record.provider, record.digest);
        result.reprocessed += 1;
      } catch (error) {
        result.failed += 1;
        this.logger.warn(
          `webhook reprocess failed for ${record.provider} (${record.digest.slice(0, 12)}…): ` +
            `${(error as Error).message}`
        );
      }
    }
    return result;
  }

  /** Dedupe key for a webhook: the verified signature digest, else a payload hash. */
  private webhookDigest(payload: unknown, signatureDigest?: string): string {
    return (
      signatureDigest ??
      createHmac('sha256', 'unsigned').update(stableStringify(payload)).digest('hex')
    );
  }
}

/**
 * Fail-closed schema validation for the event-gw envelope (defense in
 * depth behind the controller DTO so direct service callers get the same
 * 400s). Returns the envelope narrowed to valid fields.
 */
function assertInternalEventEnvelope(envelope: EventGwEnvelope): EventGwEnvelope {
  if (!envelope || typeof envelope !== 'object') {
    throw new BadRequestException('event-gw envelope must be a JSON object');
  }
  const { provider, eventId, receivedAt, payload } = envelope;
  if (typeof provider !== 'string' || provider.trim() === '') {
    throw new BadRequestException("event-gw envelope requires a non-empty string 'provider'");
  }
  if (typeof eventId !== 'string' || eventId.trim() === '') {
    throw new BadRequestException("event-gw envelope requires a non-empty string 'eventId'");
  }
  if (typeof receivedAt !== 'string' || Number.isNaN(Date.parse(receivedAt))) {
    throw new BadRequestException(
      "event-gw envelope requires an RFC3339 timestamp 'receivedAt'"
    );
  }
  if (payload === undefined) {
    throw new BadRequestException("event-gw envelope requires a 'payload' field");
  }
  return envelope;
}

/** Provenance-preserving record persisted in the dedupe store for an internal event. */
function internalEventRecord(envelope: EventGwEnvelope): InternalEventRecord {
  return {
    source: 'event-gw',
    eventId: envelope.eventId,
    receivedAt: envelope.receivedAt,
    payload: envelope.payload
  };
}

/**
 * Dedupe digest for the internal path: an INTERNAL HMAC-SHA256 over
 * provider + eventId + the canonical payload. Provider-native signatures
 * are never consulted here — the sidecar verified them at the edge and
 * stripped the headers, so any signature bytes inside the payload are
 * opaque data, not proof of authenticity (GAP-H01).
 */
function internalEventDigest(envelope: EventGwEnvelope): string {
  return createHmac('sha256', 'event-gw-internal')
    .update(`${envelope.provider}\n${envelope.eventId}\n${stableStringify(envelope.payload)}`)
    .digest('hex');
}

/**
 * Unwraps a persisted internal-event record to the raw provider payload;
 * public-webhook payloads (no event-gw marker) pass through unchanged.
 */
function unwrapInternalEventRecord(payload: unknown): unknown {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const record = payload as Partial<InternalEventRecord>;
    if (
      record.source === 'event-gw' &&
      typeof record.eventId === 'string' &&
      'payload' in record
    ) {
      return record.payload;
    }
  }
  return payload;
}

function firstHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'undefined';
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`);
  return `{${entries.join(',')}}`;
}
