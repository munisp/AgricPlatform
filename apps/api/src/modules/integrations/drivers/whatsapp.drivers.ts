/**
 * WhatsApp Business API via 360dialog (wave P1): template sends plus
 * inbound webhook normalisation. The stub stays default; this driver is
 * constructed only when WHATSAPP_DRIVER is sandbox/production with
 * WHATSAPP_360DIALOG_API_KEY present.
 */
import type { DeliveryResult, IntegrationDriver } from '../adapters.js';
import { httpJson, ProviderHttpError, ProviderRequestError, requireEnv } from './http.js';

const D360_BASE_URL = 'https://waba.360dialog.io';

export interface WhatsAppTemplateInput {
  to: string;
  /** Approved template name (Meta Business Manager). */
  template: string;
  /** BCP-47 language code, defaults to English. */
  languageCode?: string;
  /** Positional body parameters substituted into {{1}}, {{2}}, … */
  bodyParams?: string[];
}

/** Normalised inbound message extracted from a 360dialog webhook payload. */
export interface WhatsAppInboundMessage {
  providerMessageId: string;
  from: string;
  timestamp: string;
  type: string;
  text?: string;
  /** Wave AG8: provider media id for image messages (download via downloadMedia). */
  mediaId?: string;
  /** Wave AG8: caption sent with an image, when present. */
  caption?: string;
}

/** One row of an interactive list message (max 10 per section, Meta limit). */
export interface WhatsAppListRow {
  id: string;
  title: string;
  description?: string;
}

/** Interactive list payload (the tap-friendly menu; text stays the fallback). */
export interface WhatsAppInteractiveListInput {
  to: string;
  bodyText: string;
  /** Label of the button that opens the list (max 20 chars). */
  buttonLabel: string;
  sectionTitle: string;
  rows: WhatsAppListRow[];
}

interface D360SendResponse {
  messages?: Array<{ id?: string }>;
}

interface D360InboundRaw {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  image?: { id?: string; mime_type?: string; caption?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string };
  };
}

interface D360WebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        messages?: D360InboundRaw[];
      };
    }>;
  }>;
  // Sandbox payloads sometimes arrive without the entry/changes envelope.
  messages?: D360InboundRaw[];
}

export class Dialog360WhatsAppDriver {
  readonly name = 'whatsapp';

  constructor(
    private readonly apiKey: string,
    /** WABA namespace used for template lookups/reporting. */
    readonly namespace: string | undefined,
    private readonly driver: IntegrationDriver = 'production',
    private readonly baseUrl: string = D360_BASE_URL
  ) {}

  /** Sends a pre-approved template message (Cloud-API-compatible payload). */
  async sendTemplate(input: WhatsAppTemplateInput): Promise<DeliveryResult> {
    const response = await httpJson<D360SendResponse>(this.name, `${this.baseUrl}/v1/messages`, {
      headers: { 'D360-API-KEY': this.apiKey },
      body: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: input.to,
        type: 'template',
        template: {
          name: input.template,
          language: { code: input.languageCode ?? 'en' },
          ...(input.bodyParams?.length
            ? {
                components: [
                  {
                    type: 'body',
                    parameters: input.bodyParams.map((text) => ({ type: 'text', text }))
                  }
                ]
              }
            : {})
        }
      }
    });
    return {
      delivered: true,
      provider: 'whatsapp',
      driver: this.driver,
      providerRef: response.messages?.[0]?.id ?? `whatsapp-${Date.now()}`,
      note: '360dialog template message accepted for delivery'
    };
  }

  /** Sends a free-form text message (valid inside the 24h session window). */
  async sendText(input: { to: string; message: string }): Promise<DeliveryResult> {
    const response = await httpJson<D360SendResponse>(this.name, `${this.baseUrl}/v1/messages`, {
      headers: { 'D360-API-KEY': this.apiKey },
      body: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: input.to,
        type: 'text',
        text: { body: input.message }
      }
    });
    return {
      delivered: true,
      provider: 'whatsapp',
      driver: this.driver,
      providerRef: response.messages?.[0]?.id ?? `whatsapp-${Date.now()}`,
      note: '360dialog text message accepted for delivery'
    };
  }

  /**
   * Normalises a 360dialog inbound webhook payload into provider-agnostic
   * messages. Unknown entries are skipped; an empty result is a valid
   * outcome for status-only webhooks (delivery receipts).
   *
   * Wave AG8: interactive button/list taps flatten to their reply id (so a
   * tap on "3" routes exactly like typing 3), and image messages surface
   * the provider media id for downloadMedia.
   */
  normalizeInboundWebhook(payload: unknown): WhatsAppInboundMessage[] {
    const body = (payload ?? {}) as D360WebhookPayload;
    const rawMessages =
      body.entry?.flatMap((entry) => entry.changes ?? []).flatMap((change) => change.value?.messages ?? []) ??
      body.messages ??
      [];
    const normalised: WhatsAppInboundMessage[] = [];
    for (const message of rawMessages) {
      if (!message?.id || !message.from) {
        continue;
      }
      const normalisedMessage: WhatsAppInboundMessage = {
        providerMessageId: message.id,
        from: message.from,
        timestamp: message.timestamp ?? new Date().toISOString(),
        type: message.type ?? 'unknown',
        text: message.text?.body
      };
      if (message.type === 'interactive') {
        const reply = message.interactive?.button_reply ?? message.interactive?.list_reply;
        normalisedMessage.text = reply?.id ?? reply?.title ?? '';
      }
      if (message.type === 'image' && message.image?.id) {
        normalisedMessage.mediaId = message.image.id;
        normalisedMessage.caption = message.image.caption;
      }
      normalised.push(normalisedMessage);
    }
    return normalised;
  }

  /**
   * Sends an interactive list message (wave AG8): the tap-friendly menu.
   * Meta caps lists at 10 rows per section — callers slice before sending.
   * Only valid inside the 24h session window (inbound-driven menus always
   * are); callers fall back to sendText outside it.
   */
  async sendInteractiveList(input: WhatsAppInteractiveListInput): Promise<DeliveryResult> {
    const response = await httpJson<D360SendResponse>(this.name, `${this.baseUrl}/v1/messages`, {
      headers: { 'D360-API-KEY': this.apiKey },
      body: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: input.to,
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: input.bodyText },
          action: {
            button: input.buttonLabel,
            sections: [{ title: input.sectionTitle, rows: input.rows }]
          }
        }
      }
    });
    return {
      delivered: true,
      provider: 'whatsapp',
      driver: this.driver,
      providerRef: response.messages?.[0]?.id ?? `whatsapp-${Date.now()}`,
      note: '360dialog interactive list message accepted for delivery'
    };
  }

  /**
   * Downloads inbound media (wave AG8, pest-photo flow): resolves the media
   * id to a short-lived URL, fetches the bytes with the same API key and
   * returns base64 — the exact shape the pest-diagnosis port accepts.
   * Raw fetch is used because httpRequest is JSON/text-oriented; error
   * classes mirror it (ProviderHttpError/ProviderRequestError).
   */
  async downloadMedia(mediaId: string, timeoutMs = 15_000): Promise<string> {
    const meta = await httpJson<{ url?: string }>(
      this.name,
      `${this.baseUrl}/v1/media/${encodeURIComponent(mediaId)}`,
      { headers: { 'D360-API-KEY': this.apiKey }, timeoutMs }
    );
    if (!meta.url) {
      throw new ProviderHttpError(this.name, 200, 'media endpoint returned no url');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(meta.url, {
        headers: { 'D360-API-KEY': this.apiKey },
        signal: controller.signal
      });
    } catch (error) {
      throw new ProviderRequestError(
        this.name,
        controller.signal.aborted ? 'timeout' : 'network',
        error
      );
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) {
      throw new ProviderHttpError(this.name, response.status, await response.text());
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.toString('base64');
  }
}

/** Builds the live WhatsApp driver; fails closed without the API key. */
export function createWhatsAppDriver(
  env: NodeJS.ProcessEnv = process.env,
  driver: IntegrationDriver = 'production'
): Dialog360WhatsAppDriver {
  const apiKey = requireEnv('whatsapp', env, ['WHATSAPP_360DIALOG_API_KEY']);
  return new Dialog360WhatsAppDriver(apiKey, env.WHATSAPP_360DIALOG_NAMESPACE, driver);
}
