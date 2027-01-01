import { ConflictException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { DomainEventsService } from '../../core/domain-events.service.js';
import { EventDedupService } from '../../core/event-dedup.service.js';
import { KEY_VALUE_STORE } from '../../database/persistence.tokens.js';
import { createInMemoryProcessedEventRepository } from '../../database/repositories/processed-event.repository.js';
import type { KeyValueStore } from '../../redis/key-value-store.js';
import { AdvisoryService } from '../advisory/advisory.service.js';
import { wireQuoteKey, PriceWireService } from '../advisory/price-wire.service.js';
import { AgronomyService } from '../agronomy/agronomy.service.js';
import type { WhatsAppInboundMessage } from '../integrations/drivers/whatsapp.drivers.js';
import { Dialog360WhatsAppDriver } from '../integrations/drivers/whatsapp.drivers.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { LearningService } from '../learning/learning.service.js';
import { MarketplaceService } from '../marketplace/marketplace.service.js';
import { ProfilesService } from '../profiles/profiles.service.js';
import { UsersService } from '../users/users.service.js';
import {
  WA_MENU_ROW_IDS,
  WA_PROMPTS,
  waMenuLabels,
  waT,
  waText,
  type WaLanguageCode
} from './whatsapp-i18n.js';
import { routeWaMessage, type WaAction, type WaFlow } from './whatsapp-workflows.js';

/** Multi-turn workflow state TTL (matches the idempotency store cadence). */
export const WA_FLOW_TTL_MS = 24 * 60 * 60 * 1000;
/** Pending tap-to-confirm action TTL. */
export const WA_CONFIRM_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * Opt-out and per-phone language overrides: ~400 days — far beyond any
 * session, refreshed on every explicit STOP/language pick (Meta policy
 * expects the opt-out to stick).
 */
export const WA_PREFERENCE_TTL_MS = 400 * 24 * 60 * 60 * 1000;

/** Replies shown for the menu options row cap (price lists slice to this). */
const WA_LIST_CAP = 9;

/** Pending confirmation registered for a notification tap-to-confirm action. */
export interface WaPendingConfirmation {
  kind: 'generic' | 'enrol_course';
  /** Sender phone the confirmation is bound to (E.164 or provider format). */
  phone: string;
  /** generic: reply shown on success. enrol_course: course to enrol in. */
  message?: string;
  courseId?: string;
}

export interface InboundConversationResult {
  from: string;
  reply: string;
  action?: WaAction;
  /** True when the provider message id was already processed (safe replay). */
  duplicate?: boolean;
}

/** Meta opt-in keywords — the ONLY texts honoured while a sender is opted out. */
const OPT_IN_PATTERN = /^(start|unstop|subscribe)$/i;

/**
 * Inbound WhatsApp conversation service (waves P5b + AG8). Consumes the
 * normalised 360dialog inbound events from wave P1 (the driver class is
 * only used for normalisation — never modified), routes them through the
 * pure workflow machines (whatsapp-workflows.ts), persists multi-turn
 * state in the shared KV store with a 24h TTL and replies via the
 * integrations delivery seam (stub-safe, live when WHATSAPP_DRIVER is
 * configured).
 *
 * Wave AG8 additions:
 *  - Language: every reply resolves in the sender's language — per-phone
 *    KV override (menu 0), else the account's preferredLanguage, else en.
 *  - STOP/START opt-out (Meta policy): STOP sets a long-lived KV flag;
 *    while set, only START-family texts are honoured and proactive sends
 *    are gated in IntegrationsService.deliverMessage. Session replies
 *    still flow (Meta's 24h customer-service window) via sessionReply.
 *  - New menu actions: market prices (PriceWireService), order status
 *    (MarketplaceService), weather (AdvisoryService), pest photo check
 *    (media download → AgronomyService pest-diagnosis port).
 *  - Interactive menus: when the live driver is configured the main menu
 *    goes out as a tap-friendly list; text stays the universal fallback.
 *
 * Wiring: subscribes to `integration.webhook.received` (published by the
 * integrations webhook controller with the verified payload), so no changes
 * to the driver or controller flow are needed beyond the additive payload.
 */
@Injectable()
export class InboundConversationsService {
  private readonly logger = new Logger(InboundConversationsService.name);

  constructor(
    private readonly integrations: IntegrationsService,
    private readonly users: UsersService,
    private readonly marketplace: MarketplaceService,
    private readonly advisory: AdvisoryService,
    private readonly learning: LearningService,
    private readonly events: DomainEventsService,
    private readonly profiles: ProfilesService,
    @Inject(KEY_VALUE_STORE) private readonly kv: KeyValueStore,
    // Normalisation-only driver instance; no credentials, no network calls.
    @Optional()
    private readonly normalizer: Pick<Dialog360WhatsAppDriver, 'normalizeInboundWebhook'> = new Dialog360WhatsAppDriver(
      '',
      undefined,
      'stub'
    ),
    // @Optional: unit specs construct the service directly; Nest injects the
    // shared EventDedupService (events.processed_events) at runtime.
    @Optional()
    private readonly dedup: EventDedupService = new EventDedupService(
      createInMemoryProcessedEventRepository()
    ),
    // Wave AG8: appended @Optional ports — bare unit-test constructions
    // (8-arg build()) keep compiling; the actions answer honestly when the
    // port is absent.
    @Optional()
    private readonly priceWire?: PriceWireService,
    @Optional()
    private readonly agronomy?: AgronomyService
  ) {}

  onModuleInit(): void {
    this.events.on('integration.webhook.received', (event) => {
      const payload = event.payload as { provider?: string; payload?: unknown };
      if (payload.provider !== 'whatsapp') {
        return;
      }
      void this.processEventOnce(event.id, payload.payload).catch((error) =>
        this.logger.warn(`WhatsApp inbound processing failed: ${(error as Error).message}`)
      );
    });
  }

  /**
   * Consumer-side dedup (Wave P): outbox-sweeper redeliveries of an
   * already-processed webhook event are ignored via events.processed_events.
   */
  private async processEventOnce(eventId: string, payload: unknown): Promise<void> {
    const fresh = await this.dedup.once('whatsapp-inbound-conversations', eventId);
    if (!fresh) {
      return;
    }
    await this.processWebhookPayload(payload);
  }

  /** Normalises a verified 360dialog webhook payload and handles its messages. */
  async processWebhookPayload(payload: unknown): Promise<InboundConversationResult[]> {
    return this.handleInbound(this.normalizer.normalizeInboundWebhook(payload));
  }

  /** Registers a pending tap-to-confirm action for a notification (24h TTL). */
  async registerConfirmation(code: string, pending: WaPendingConfirmation): Promise<void> {
    await this.kv.set(this.confirmKey(code), JSON.stringify(pending), WA_CONFIRM_TTL_MS);
  }

  /** Handles normalised inbound messages; provider-message-id idempotent. */
  async handleInbound(messages: WhatsAppInboundMessage[]): Promise<InboundConversationResult[]> {
    const results: InboundConversationResult[] = [];
    for (const message of messages) {
      const fresh = await this.kv.setNx(this.msgKey(message.providerMessageId), '1', WA_FLOW_TTL_MS);
      if (!fresh) {
        results.push({ from: message.from, reply: '', duplicate: true });
        continue;
      }
      const lang = await this.langFor(message.from);

      // Image turn (wave AG8 pest flow): bypasses the text router.
      if (message.mediaId) {
        const reply = await this.handleImageSafely(message, lang);
        if (reply) {
          await this.deliverReply(message.from, reply);
        }
        results.push({ from: message.from, reply });
        continue;
      }

      const text = (message.text ?? '').trim();
      // Opt-out gate (Meta policy): once stopped, only START-family texts
      // are honoured; everything else gets the one-line notice.
      if ((await this.isOptedOut(message.from)) && !OPT_IN_PATTERN.test(text)) {
        const reply = waT(lang, 'opted_out_notice');
        await this.deliverReply(message.from, reply);
        results.push({ from: message.from, reply });
        continue;
      }

      const stored = await this.kv.get(this.flowKey(message.from));
      const flow = stored ? (JSON.parse(stored) as WaFlow) : undefined;
      const turn = routeWaMessage(flow, text, lang);
      if (turn.flow) {
        await this.kv.set(this.flowKey(message.from), JSON.stringify(turn.flow), WA_FLOW_TTL_MS);
      } else {
        await this.kv.delete(this.flowKey(message.from));
      }
      const reply = turn.action
        ? await this.executeAction(message.from, turn.action, turn.reply, lang)
        : turn.reply;
      if (reply) {
        await this.deliverReply(message.from, reply, lang);
      }
      // The STOP/START flag flips AFTER the confirmation reply went out —
      // the opt-out gate in deliverMessage never eats its own confirmation.
      if (turn.action?.type === 'opt_out') {
        await this.setOptedOut(message.from, true);
      } else if (turn.action?.type === 'opt_in') {
        await this.setOptedOut(message.from, false);
      }
      results.push({ from: message.from, reply, action: turn.action });
    }
    return results;
  }

  /**
   * Session reply seam: inbound replies ride the 24h customer-service
   * window, so they bypass the STOP opt-out gate (which exists for
   * proactive/template sends). Menu replies go out as an interactive list
   * when the live driver is configured — text stays the fallback.
   */
  private async deliverReply(to: string, text: string, lang?: WaLanguageCode): Promise<void> {
    if (lang && text === waT(lang, 'menu') && (await this.tryInteractiveMenu(to, text, lang))) {
      return;
    }
    await this.integrations.deliverMessage('whatsapp', { to, text, sessionReply: true });
  }

  /**
   * Tap-friendly main menu (wave AG8): true when the interactive list was
   * accepted by the live driver; false (→ text fallback) on the stub
   * driver, an absent seam (bare unit-test mocks) or a failed send.
   */
  private async tryInteractiveMenu(to: string, bodyText: string, lang: WaLanguageCode): Promise<boolean> {
    const seam = this.integrations as Partial<IntegrationsService>;
    if (typeof seam.whatsAppInteractiveAvailable !== 'function' || !seam.whatsAppInteractiveAvailable()) {
      return false;
    }
    const labels = waMenuLabels(lang);
    const result = await seam.deliverWhatsAppInteractive?.({
      to,
      bodyText,
      buttonLabel: labels.button,
      sectionTitle: labels.section,
      rows: labels.options.map((title, index) => ({ id: WA_MENU_ROW_IDS[index], title }))
    });
    return result?.delivered === true;
  }

  /**
   * Image turn (wave AG8 pest flow): a photo while the pest flow awaits it
   * is downloaded through the live driver and diagnosed via the agronomy
   * pest port; a photo anywhere else honestly returns the menu.
   */
  private async handleImageSafely(message: WhatsAppInboundMessage, lang: WaLanguageCode): Promise<string> {
    try {
      const stored = await this.kv.get(this.flowKey(message.from));
      const flow = stored ? (JSON.parse(stored) as WaFlow) : undefined;
      if (flow?.kind !== 'pest' || flow.step !== 'await_photo') {
        return waT(lang, 'menu');
      }
      await this.kv.delete(this.flowKey(message.from));
      const user = await this.resolveUser(message.from);
      if (!user) {
        return waT(lang, 'not_registered');
      }
      if (!this.agronomy) {
        this.logger.warn('pest photo check requested but AgronomyService is not wired');
        return waT(lang, 'action_failed');
      }
      const imageBase64 = await this.integrations.downloadWhatsAppMedia(message.mediaId as string);
      const result = await this.agronomy.diagnosePestImage(user, {
        imageBase64,
        ...(message.caption ? { crop: message.caption } : {})
      });
      const lines = [waT(lang, 'pest_result_header')];
      for (const candidate of result.candidates.slice(0, 3)) {
        lines.push(`• ${candidate.pestName} (${Math.round(candidate.confidence * 100)}%)`);
      }
      lines.push(result.reviewNote);
      return lines.join('\n');
    } catch (error) {
      // Honest failure: the stub driver cannot download media, the live
      // diagnosis port may be down — never fabricate a diagnosis.
      this.logger.warn(`WhatsApp pest photo check failed: ${(error as Error).message}`);
      return waT(lang, 'action_failed');
    }
  }

  /** Executes a workflow action and returns the final reply text. */
  private async executeAction(
    from: string,
    action: WaAction,
    fallback: string,
    lang: WaLanguageCode
  ): Promise<string> {
    try {
      switch (action.type) {
        case 'create_listing':
          return await this.createListing(from, action, lang);
        case 'advisory_request':
          return await this.advisoryReply(action, lang);
        case 'confirm_action':
          return await this.confirmAction(from, action.code, lang);
        case 'price_menu':
          return await this.priceMenuReply(from, fallback, lang);
        case 'price_markets':
          return await this.priceMarketsReply(from, action.commodity, fallback, lang);
        case 'price_quote':
          return await this.priceQuoteReply(action.commodity, action.market, lang);
        case 'orders_status':
          return await this.ordersReply(from, lang);
        case 'weather_now':
          return await this.weatherReply(action.state, lang);
        case 'set_language':
          await this.kv.set(this.langKey(from), action.lang, WA_PREFERENCE_TTL_MS);
          // The router already rendered the confirmation in the NEW language.
          return fallback;
        case 'opt_out':
        case 'opt_in':
          // The KV flag flips in handleInbound AFTER this reply is delivered.
          return fallback;
      }
    } catch (error) {
      this.logger.warn(`WhatsApp action ${action.type} failed: ${(error as Error).message}`);
      return waT(lang, 'action_failed');
    }
    return fallback;
  }

  private async createListing(
    from: string,
    action: Extract<WaAction, { type: 'create_listing' }>,
    lang: WaLanguageCode
  ): Promise<string> {
    const user = await this.resolveUser(from);
    if (!user) {
      return waT(lang, 'not_registered');
    }
    // LGA is captured in the chat flow (wave P6b); the state comes from the
    // member profile when present so listings are discoverable by state.
    const profile = await this.profiles.get(user.id).catch(() => undefined);
    const listing = await this.marketplace.createListing({
      sellerId: user.id,
      kind: 'produce',
      title: `${action.crop} — ${action.quantityKg} kg`,
      crop: action.crop,
      quantity: action.quantityKg,
      unit: 'kg',
      priceNaira: action.priceNaira,
      location: { state: profile?.location?.state ?? 'unspecified', lga: action.lga }
    });
    return waText(lang, 'listing_created', { id: listing.id, crop: action.crop });
  }

  private async advisoryReply(
    action: Extract<WaAction, { type: 'advisory_request' }>,
    lang: WaLanguageCode
  ): Promise<string> {
    const items = await this.advisory.list({ crop: action.crop, state: action.state, pageSize: 3 });
    const lines = [waText(lang, 'advisory_header', { crop: action.crop, state: action.state })];
    if (items.data.length === 0) {
      lines.push(waT(lang, 'advisory_none'));
    } else {
      for (const item of items.data.slice(0, 2)) {
        lines.push(`• ${item.title}: ${item.summary}`);
      }
    }
    try {
      const weather = await this.advisory.weatherFor(action.state);
      lines.push(
        waText(lang, 'weather_line', {
          temperature: String(weather.temperatureCelsius),
          outlook: weather.outlook
        })
      );
    } catch {
      // Weather is best-effort context; the advisory answer stands alone.
    }
    const reply = lines.join('\n');
    return reply.length > 500 ? `${reply.slice(0, 497)}…` : reply;
  }

  /**
   * Price check (wave AG8): the router owns the numeric picks; this service
   * injects the real choices from PriceWireService.wireMenuData() into the
   * stored flow. Fails honestly (price_unavailable) when the port is not
   * wired or no observations exist — never fabricates a price.
   */
  private async priceMenuReply(from: string, fallback: string, lang: WaLanguageCode): Promise<string> {
    if (!this.priceWire) {
      return waT(lang, 'price_unavailable');
    }
    const data = await this.priceWire.wireMenuData();
    if (data.commodities.length === 0) {
      return waT(lang, 'price_unavailable');
    }
    const commodities = data.commodities.slice(0, WA_LIST_CAP);
    await this.patchFlow(from, { commodities });
    return [fallback, ...commodities.map((name, index) => `${index + 1} ${name}`)].join('\n');
  }

  private async priceMarketsReply(
    from: string,
    commodity: string,
    fallback: string,
    lang: WaLanguageCode
  ): Promise<string> {
    if (!this.priceWire) {
      return waT(lang, 'price_unavailable');
    }
    const data = await this.priceWire.wireMenuData();
    const markets = (data.markets[commodity] ?? []).slice(0, WA_LIST_CAP);
    if (markets.length === 0) {
      return waT(lang, 'price_unavailable');
    }
    await this.patchFlow(from, { markets });
    return [fallback, ...markets.map((name, index) => `${index + 1} ${name}`)].join('\n');
  }

  private async priceQuoteReply(
    commodity: string,
    market: string,
    lang: WaLanguageCode
  ): Promise<string> {
    if (!this.priceWire) {
      return waT(lang, 'price_unavailable');
    }
    const data = await this.priceWire.wireMenuData();
    const quote = data.quotes[wireQuoteKey(commodity, market)];
    return quote?.available && quote.text ? quote.text : waT(lang, 'price_unavailable');
  }

  /** My orders (wave AG8): the sender's three latest orders, honestly empty. */
  private async ordersReply(from: string, lang: WaLanguageCode): Promise<string> {
    const user = await this.resolveUser(from);
    if (!user) {
      return waT(lang, 'not_registered');
    }
    const orders = await this.marketplace.listOrders({ buyerId: user.id });
    if (orders.length === 0) {
      return waT(lang, 'orders_none');
    }
    const lines = [waT(lang, 'orders_header')];
    for (const order of orders.slice(0, 3)) {
      lines.push(
        `• ${order.id} — ${order.status} — NGN ${order.totalNaira.toLocaleString('en-NG')}`
      );
    }
    return lines.join('\n');
  }

  /** Weather now (wave AG8): the same advisory feed the USSD/app show. */
  private async weatherReply(state: string, lang: WaLanguageCode): Promise<string> {
    const weather = await this.advisory.weatherFor(state);
    return waText(lang, 'weather_line', {
      temperature: String(weather.temperatureCelsius),
      outlook: weather.outlook
    });
  }

  private async confirmAction(from: string, code: string, lang: WaLanguageCode): Promise<string> {
    // Read-then-delete (not getdel): a wrong-phone attempt must not consume
    // the rightful owner's pending action.
    const stored = await this.kv.get(this.confirmKey(code));
    if (!stored) {
      return waT(lang, 'confirm_unknown');
    }
    const pending = JSON.parse(stored) as WaPendingConfirmation;
    if (pending.phone !== from && pending.phone !== `+${from}`) {
      return waT(lang, 'confirm_wrong_phone');
    }
    await this.kv.delete(this.confirmKey(code));
    if (pending.kind === 'enrol_course') {
      const user = await this.resolveUser(from);
      if (!user) {
        return waT(lang, 'not_registered');
      }
      try {
        await this.learning.enrol(pending.courseId as string, user.id);
      } catch (error) {
        if (error instanceof ConflictException) {
          return waT(lang, 'enrol_duplicate');
        }
        throw error;
      }
      return waText(lang, 'enrol_done', { courseId: pending.courseId as string });
    }
    return pending.message ?? waT(lang, 'confirm_ok');
  }

  /** Matches a WhatsApp sender against registered phone identities. */
  private async resolveUser(from: string) {
    return (await this.users.findByPhone(from)) ?? (await this.users.findByPhone(`+${from}`));
  }

  /**
   * Sender language (wave AG8): per-phone KV override (menu 0), else the
   * account's preferredLanguage, else English. Unknown codes fall back.
   */
  private async langFor(from: string): Promise<WaLanguageCode> {
    const stored = await this.kv.get(this.langKey(from));
    if (stored && stored in WA_PROMPTS) {
      return stored as WaLanguageCode;
    }
    const user = await this.resolveUser(from).catch(() => undefined);
    const preferred = user?.preferredLanguage;
    if (preferred && preferred in WA_PROMPTS) {
      return preferred as WaLanguageCode;
    }
    return 'en';
  }

  /** STOP opt-out check — both the raw and the +-prefixed phone variant. */
  private async isOptedOut(from: string): Promise<boolean> {
    const raw = from.startsWith('+') ? from.slice(1) : from;
    return (
      (await this.kv.get(this.optOutKey(raw))) !== undefined ||
      (await this.kv.get(this.optOutKey(`+${raw}`))) !== undefined
    );
  }

  /** Sets/clears the opt-out flag for BOTH phone variants (400-day TTL). */
  private async setOptedOut(from: string, optedOut: boolean): Promise<void> {
    const raw = from.startsWith('+') ? from.slice(1) : from;
    for (const phone of [raw, `+${raw}`]) {
      if (optedOut) {
        await this.kv.set(this.optOutKey(phone), '1', WA_PREFERENCE_TTL_MS);
      } else {
        await this.kv.delete(this.optOutKey(phone));
      }
    }
  }

  /**
   * Merges service-injected choices (price commodities/markets) into the
   * stored flow — the router stays pure and only validates numeric picks.
   */
  private async patchFlow(from: string, patch: Partial<WaFlow>): Promise<void> {
    const stored = await this.kv.get(this.flowKey(from));
    if (!stored) {
      return;
    }
    const flow = { ...(JSON.parse(stored) as WaFlow), ...patch };
    await this.kv.set(this.flowKey(from), JSON.stringify(flow), WA_FLOW_TTL_MS);
  }

  private flowKey(from: string): string {
    return `wa:flow:${from}`;
  }

  private msgKey(providerMessageId: string): string {
    return `wa:msg:${providerMessageId}`;
  }

  private confirmKey(code: string): string {
    return `wa:confirm:${code.toLowerCase()}`;
  }

  private langKey(from: string): string {
    return `wa:lang:${from}`;
  }

  private optOutKey(phone: string): string {
    return `wa:optout:${phone}`;
  }
}
