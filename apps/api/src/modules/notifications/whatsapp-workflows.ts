/**
 * WhatsApp guided-chat workflows (waves P5b + AG8) — pure, deterministic
 * state machines over inbound text. The conversation service
 * (inbound-conversations.service.ts) owns persistence (KV store, 24h TTL),
 * user resolution, media downloads and action execution; these functions
 * only decide the next prompt. Workflow state is serialisable JSON so it
 * round-trips through Redis unchanged.
 *
 * Wave AG8: every farmer-facing string resolves through the waT() prompt
 * tables (whatsapp-i18n.ts) — the router takes the sender's language and
 * the whole conversation runs in en/ha/yo/ig/pcm. Menu gained market
 * prices (3), order status (4), weather (5), pest photo (6) and language
 * (0); STOP/START opt-out commands are global actions (Meta policy).
 */
import {
  WA_LANGUAGE_OPTIONS,
  waT,
  waText,
  type WaLanguageCode
} from './whatsapp-i18n.js';

export type WaFlow =
  | {
      kind: 'listing';
      step: 'crop' | 'quantity' | 'price' | 'lga' | 'confirm';
      crop?: string;
      quantityKg?: number;
      priceNaira?: number;
      lga?: string;
    }
  | { kind: 'advisory'; step: 'crop' | 'state'; crop?: string }
  | {
      kind: 'price';
      step: 'commodity' | 'market';
      /** Service-injected: commodity choices shown to the sender. */
      commodities?: string[];
      commodity?: string;
      /** Service-injected: market choices for the chosen commodity. */
      markets?: string[];
    }
  | { kind: 'weather'; step: 'state' }
  | { kind: 'language'; step: 'pick' }
  | { kind: 'pest'; step: 'await_photo' }
  /**
   * My money (wave AG9): awaiting the 6-digit SMS code. The SERVICE owns
   * the challenge lifecycle (KV, 10-minute TTL, 3 attempts) and only opens
   * this step after the code SMS was accepted.
   */
  | { kind: 'money'; step: 'await_code' };

export type WaAction =
  | {
      type: 'create_listing';
      crop: string;
      quantityKg: number;
      priceNaira: number;
      /** Local Government Area the produce is sold from (wave P6b). */
      lga: string;
    }
  | { type: 'advisory_request'; crop: string; state: string }
  | { type: 'confirm_action'; code: string }
  /** Wave AG8 actions (executed by the service, never by the router). */
  | { type: 'price_menu' }
  | { type: 'price_markets'; commodity: string }
  | { type: 'price_quote'; commodity: string; market: string }
  | { type: 'orders_status' }
  | { type: 'weather_now'; state: string }
  | { type: 'set_language'; lang: WaLanguageCode }
  | { type: 'opt_out' }
  | { type: 'opt_in' }
  /** Wave AG9: request the money-view SMS code / verify a typed code. */
  | { type: 'money_request' }
  | { type: 'money_verify'; code: string };

export interface WaTurn {
  /** Next workflow state; undefined ends/clears the workflow. */
  flow?: WaFlow;
  /** Prompt sent back to the sender; the service may override it after executing an action. */
  reply: string;
  action?: WaAction;
}

/** English menu (kept exported for the wave P5b specs and as fallback). */
export const WA_MENU = waT('en', 'menu');

const YES = /^(yes|y|1)$/i;
const NO = /^(no|n|2)$/i;

function parseAmount(text: string): number | undefined {
  const value = Number(text.replace(/[,\s]/g, ''));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function isCropName(text: string): boolean {
  return /^[a-zA-Z][a-zA-Z' -]{1,39}$/.test(text.trim());
}

/**
 * LGA capture (wave P6b): packages/shared ships no Nigeria LGA fixture, so
 * the chat step accepts free text up to 60 chars (letters/spaces — matches
 * real LGA names like "Kano Municipal" or "Obafemi Owode").
 */
export const WA_LGA_MAX_CHARS = 60;

function isLgaName(text: string): boolean {
  return /^[a-zA-Z][a-zA-Z' -]{0,59}$/.test(text.trim());
}

/**
 * Routes one inbound WhatsApp text through the active workflow (if any).
 * Global commands win everywhere: CANCEL aborts, MENU resets to the menu,
 * STOP/START opt the sender out/in (Meta policy), CONFIRM <code> triggers
 * a pending notification action. `lang` is the sender's resolved language
 * (per-phone override → account preferredLanguage → en).
 */
export function routeWaMessage(flow: WaFlow | undefined, rawText: string, lang = 'en'): WaTurn {
  const text = rawText.trim();

  if (/^cancel$/i.test(text)) {
    return { reply: waT(lang, 'cancelled') };
  }
  if (/^(menu|start over|hi|hello)$/i.test(text)) {
    return { reply: waT(lang, 'menu') };
  }
  // Meta WhatsApp policy opt-out keywords (STOP must always work, any flow).
  if (/^(stop|stopall|unsubscribe)$/i.test(text)) {
    return { reply: waT(lang, 'opt_out_done'), action: { type: 'opt_out' } };
  }
  if (/^(start|unstop|subscribe)$/i.test(text)) {
    return { reply: waT(lang, 'opt_in_done'), action: { type: 'opt_in' } };
  }
  const confirmMatch = /^confirm\s+([a-z0-9-]+)$/i.exec(text);
  if (confirmMatch && !flow) {
    return {
      reply: waT(lang, 'confirm_ok'),
      action: { type: 'confirm_action', code: confirmMatch[1].toLowerCase() }
    };
  }

  if (!flow) {
    if (text === '1' || /^listing$/i.test(text)) {
      return {
        flow: { kind: 'listing', step: 'crop' },
        reply: waT(lang, 'ask_crop_sell')
      };
    }
    if (text === '2' || /^advisory$/i.test(text)) {
      return {
        flow: { kind: 'advisory', step: 'crop' },
        reply: waT(lang, 'ask_crop_advice')
      };
    }
    if (text === '3' || /^prices?$/i.test(text)) {
      return {
        flow: { kind: 'price', step: 'commodity' },
        reply: waT(lang, 'price_pick'),
        action: { type: 'price_menu' }
      };
    }
    if (text === '4' || /^orders?$/i.test(text)) {
      return { reply: waT(lang, 'orders_header'), action: { type: 'orders_status' } };
    }
    if (text === '5' || /^weather$/i.test(text)) {
      return { flow: { kind: 'weather', step: 'state' }, reply: waT(lang, 'weather_ask_state') };
    }
    if (text === '6' || /^pest$/i.test(text)) {
      return { flow: { kind: 'pest', step: 'await_photo' }, reply: waT(lang, 'pest_prompt') };
    }
    if (text === '7' || /^money$/i.test(text)) {
      // No flow yet: the service only opens await_code after the code SMS
      // was actually accepted for delivery.
      return { reply: waT(lang, 'money_ask_code'), action: { type: 'money_request' } };
    }
    if (text === '0' || /^language$/i.test(text)) {
      return {
        flow: { kind: 'language', step: 'pick' },
        reply: waT(lang, 'language_menu')
      };
    }
    return { reply: waT(lang, 'menu') };
  }

  switch (flow.kind) {
    case 'listing':
      return advanceListing(flow, text, lang);
    case 'advisory':
      return advanceAdvisory(flow, text, lang);
    case 'price':
      return advancePrice(flow, text, lang);
    case 'weather':
      return advanceWeather(flow, text, lang);
    case 'language':
      return advanceLanguage(flow, text, lang);
    case 'pest':
      // A text turn while awaiting the photo (the image itself bypasses the
      // router in the service): re-prompt honestly.
      return { flow, reply: waT(lang, 'pest_not_photo') };
    case 'money': {
      // Keep the flow on BOTH outcomes: wrong codes re-prompt inside the
      // same challenge, and on success the SERVICE clears it (it owns the
      // challenge lifecycle, including lock/expiry teardown).
      const codeMatch = /^(\d{6})$/.exec(text);
      if (!codeMatch) {
        return { flow, reply: waT(lang, 'money_ask_code') };
      }
      return {
        flow,
        reply: waT(lang, 'confirm_ok'),
        action: { type: 'money_verify', code: codeMatch[1] }
      };
    }
  }
}

function advanceListing(flow: Extract<WaFlow, { kind: 'listing' }>, text: string, lang: string): WaTurn {
  switch (flow.step) {
    case 'crop': {
      if (!isCropName(text)) {
        return { flow, reply: waT(lang, 'invalid_crop') };
      }
      return {
        flow: { ...flow, step: 'quantity', crop: text.trim() },
        reply: waText(lang, 'ask_quantity', { crop: text.trim() })
      };
    }
    case 'quantity': {
      const quantityKg = parseAmount(text);
      if (!quantityKg) {
        return { flow, reply: waT(lang, 'invalid_quantity') };
      }
      return {
        flow: { ...flow, step: 'price', quantityKg },
        reply: waText(lang, 'ask_price', {
          crop: flow.crop as string,
          quantity: String(quantityKg)
        })
      };
    }
    case 'price': {
      const priceNaira = parseAmount(text);
      if (!priceNaira) {
        return { flow, reply: waT(lang, 'invalid_price') };
      }
      return {
        flow: { ...flow, step: 'lga', priceNaira },
        reply: waText(lang, 'ask_lga', { crop: flow.crop as string })
      };
    }
    case 'lga': {
      if (!isLgaName(text)) {
        return { flow, reply: waT(lang, 'invalid_lga') };
      }
      return {
        flow: { ...flow, step: 'confirm', lga: text.trim() },
        reply:
          waText(lang, 'listing_confirm', {
            crop: flow.crop as string,
            quantity: String(flow.quantityKg),
            price: (flow.priceNaira as number).toLocaleString('en-NG'),
            lga: text.trim()
          }) +
          '\n' +
          waT(lang, 'listing_yes_no')
      };
    }
    case 'confirm': {
      if (!flow.lga) {
        // Flow serialised before the LGA step shipped (24h KV TTL): collect it.
        return {
          flow: { ...flow, step: 'lga' },
          reply: waText(lang, 'ask_lga', { crop: flow.crop as string })
        };
      }
      if (YES.test(text)) {
        return {
          reply: waT(lang, 'confirm_ok'),
          action: {
            type: 'create_listing',
            crop: flow.crop as string,
            quantityKg: flow.quantityKg as number,
            priceNaira: flow.priceNaira as number,
            lga: flow.lga as string
          }
        };
      }
      if (NO.test(text)) {
        return { reply: waT(lang, 'cancelled') };
      }
      return { flow, reply: waT(lang, 'listing_yes_no') };
    }
  }
}

function advanceAdvisory(
  flow: Extract<WaFlow, { kind: 'advisory' }>,
  text: string,
  lang: string
): WaTurn {
  switch (flow.step) {
    case 'crop': {
      if (!isCropName(text)) {
        return { flow, reply: waT(lang, 'invalid_crop') };
      }
      return {
        flow: { ...flow, step: 'state', crop: text.trim() },
        reply: waText(lang, 'ask_state_advice', { crop: text.trim() })
      };
    }
    case 'state': {
      if (!isCropName(text)) {
        return { flow, reply: waT(lang, 'invalid_state') };
      }
      return {
        reply: waT(lang, 'confirm_ok'),
        action: { type: 'advisory_request', crop: flow.crop as string, state: text.trim() }
      };
    }
  }
}

/**
 * Price check (wave AG8): the service injects the commodity list into the
 * flow after the price_menu action, then the market list after
 * price_markets — the router only validates the numeric picks.
 */
function advancePrice(flow: Extract<WaFlow, { kind: 'price' }>, text: string, lang: string): WaTurn {
  const pick = Number.parseInt(text, 10);
  switch (flow.step) {
    case 'commodity': {
      const commodities = flow.commodities ?? [];
      const commodity = commodities[pick - 1];
      if (!commodity) {
        return { flow, reply: waT(lang, 'invalid_choice') };
      }
      return {
        flow: { ...flow, step: 'market', commodity },
        reply: waT(lang, 'price_market_pick'),
        action: { type: 'price_markets', commodity }
      };
    }
    case 'market': {
      const markets = flow.markets ?? [];
      const market = markets[pick - 1];
      if (!market) {
        return { flow, reply: waT(lang, 'invalid_choice') };
      }
      return {
        reply: waT(lang, 'confirm_ok'),
        action: { type: 'price_quote', commodity: flow.commodity as string, market }
      };
    }
  }
}

function advanceWeather(flow: Extract<WaFlow, { kind: 'weather' }>, text: string, lang: string): WaTurn {
  if (!isCropName(text)) {
    return { flow, reply: waT(lang, 'weather_ask_state') };
  }
  return {
    reply: waT(lang, 'confirm_ok'),
    action: { type: 'weather_now', state: text.trim() }
  };
}

function advanceLanguage(
  flow: Extract<WaFlow, { kind: 'language' }>,
  text: string,
  lang: string
): WaTurn {
  const pick = Number.parseInt(text, 10);
  const option = WA_LANGUAGE_OPTIONS[pick - 1];
  if (!option) {
    return { flow, reply: waT(lang, 'language_menu') };
  }
  return {
    // The service replies in the NEW language after applying the override.
    reply: waText(option.code, 'language_set', { language: option.label }),
    action: { type: 'set_language', lang: option.code }
  };
}
