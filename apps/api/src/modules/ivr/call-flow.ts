import type { KycTier } from '@agric-platform/shared';
import { intentForDtmf, type VoiceIntentId } from '../voice/intent-router.js';
import {
  IVR_LANGUAGE_OPTIONS,
  IVR_PROMPTS,
  ivrT,
  ivrText,
  type IvrLanguageCode
} from './ivr-i18n.js';

/**
 * IVR call-flow engine (wave P6a) — a pure, deterministic state machine for
 * Africa's Talking Voice sessions. The engine never performs I/O: the caller
 * passes the current state, the DTMF digits for this turn and the data the
 * menu needs, and receives the next state, the Voice XML actions to render
 * and an optional side effect (agent callback request) for the service layer.
 *
 * Wave AG10: the whole call runs in the caller's language (en/ha/yo/ig/pcm
 * via ivr-i18n.ts) — the caller passes the resolved `lang` per turn, menu 7
 * changes it (the service persists the override), and menu 6 speaks the
 * weather forecast for the caller's profile state. The Voice Teller account
 * menu (Stage 27) keeps its own per-locale speech templates.
 *
 * Outbound TTS note: professional voice recording / TTS voice selection is a
 * provider-side external concern (Africa's Talking `voice` attribute or
 * pre-recorded `<Play>` URLs) and intentionally out of scope here.
 */

/** Africa's Talking GetDigits timeout (seconds) for every menu prompt. */
export const IVR_GET_DIGITS_TIMEOUT_SECONDS = 5;
/** Invalid/timeout re-prompts tolerated before the call ends politely. */
export const IVR_MAX_STRIKES = 3;

export type IvrMenuId = 'main' | 'price_select' | 'account_menu' | 'account_pin' | 'language_select';

export interface IvrCallState {
  menu: IvrMenuId;
  /** Consecutive invalid/timeout entries on the current menu. */
  strikes: number;
  /**
   * Stage 27 Voice Teller: the account intent awaiting PIN verification
   * (account_pin menu only). The engine never verifies the PIN itself —
   * it emits the `voice_intent` effect and the service layer resolves it.
   */
  pendingIntent?: VoiceIntentId;
}

/** Data the current turn may need; gathered by the service per callback. */
export interface IvrMenuData {
  /** Latest observation per crop (≤6 offered). */
  prices: Array<{
    crop: string;
    market: string;
    state: string;
    priceNgn: number;
    observedAt: string;
  }>;
  /** Latest advisory for the caller's state (or national fallback). */
  advisory?: { title: string; summary: string; kind: string };
  /**
   * Weather snapshot for the caller's profile state (wave AG10). Absent
   * when the caller has no profile location or the feed failed — menu 6
   * then answers honestly (never a fabricated forecast).
   */
  weather?: { state: string; temperatureCelsius: number; outlook: string };
  /** Caller's registration snapshot when the phone number is known. */
  caller?: {
    fullName: string;
    kycTier: KycTier;
    /** 0–100 profile completion score from the profiles module. */
    profileCompleteness: number;
    enrolments: { total: number; inProgress: number; completed: number };
  };
  /**
   * Stage 27 Voice Teller gate: present ONLY when the `voice-teller`
   * feature flag is on for this call (the account menu stays invisible —
   * and unreachable — otherwise). `registered` is false when the caller
   * number maps to no user.
   */
  voiceTeller?: { enabled: boolean; registered: boolean; locale?: string };
}

export type IvrEffect =
  | { type: 'callback_request' }
  /**
   * PIN-gated voice intent (Stage 27): the engine validated the digit
   * format and resolved the grammar-slot intent; the service layer
   * verifies the PIN against the caller's shared-device profiles, reads
   * the account fact live and renders the spoken answer (or the
   * unavailable/locked/wrong-PIN turn). The engine returns NO actions for
   * this turn — the service's resolved turn replaces it wholesale.
   */
  | { type: 'voice_intent'; intent: VoiceIntentId; pin: string }
  /**
   * Language change (wave AG10): the engine already rendered this turn in
   * the NEW language; the service persists the per-phone override so the
   * next callback (and the next call) resolves it.
   */
  | { type: 'set_language'; lang: IvrLanguageCode };

export type IvrOutcome = 'completed' | 'abandoned' | 'escalated';

/**
 * Africa's Talking Voice actions. `reject` is rendered as `<Reject/>` and is
 * used defensively when digits arrive for an already-terminated call.
 */
export type IvrAction =
  | { type: 'say'; text: string }
  | { type: 'getDigits'; prompt: string; timeoutSeconds: number; numDigits: number }
  | { type: 'enqueue' }
  | { type: 'reject' };

export interface IvrTurn {
  state: IvrCallState;
  actions: IvrAction[];
  /** True when the call ends after these actions (no input expected). */
  end: boolean;
  /** Terminal outcome to persist on the call record; unset while active. */
  outcome?: IvrOutcome;
  effect?: IvrEffect;
}

/**
 * English prompt table, kept exported under the wave P6a name for the
 * pre-AG10 specs and as the fallback table.
 */
export const PROMPTS = IVR_PROMPTS.en;

export function initialIvrState(): IvrCallState {
  return { menu: 'main', strikes: 0 };
}

function say(text: string): IvrAction {
  return { type: 'say', text };
}

function ask(prompt: string): IvrAction {
  return {
    type: 'getDigits',
    prompt,
    timeoutSeconds: IVR_GET_DIGITS_TIMEOUT_SECONDS,
    numDigits: 1
  };
}

/** PIN collection needs 4 digits and a longer entry window than menus. */
export const IVR_PIN_TIMEOUT_SECONDS = 10;

function askPin(prompt: string): IvrAction {
  return {
    type: 'getDigits',
    prompt,
    timeoutSeconds: IVR_PIN_TIMEOUT_SECONDS,
    numDigits: 4
  };
}

/**
 * Main-menu prompt for this call: the Voice Teller option is appended ONLY
 * when the flag is on (callers on a flag-off call hear — and can reach —
 * exactly the pre-teller menu).
 */
export function mainMenuPrompt(data: IvrMenuData, lang: IvrLanguageCode = 'en'): string {
  return data.voiceTeller?.enabled
    ? `${ivrT(lang, 'main_menu')} ${ivrT(lang, 'main_menu_teller_suffix')}`
    : ivrT(lang, 'main_menu');
}

/** Re-prompt text per menu (timeouts/invalid entries re-ask the same menu). */
function promptFor(state: IvrCallState, data: IvrMenuData, lang: IvrLanguageCode): string {
  switch (state.menu) {
    case 'price_select':
      return ivrT(lang, 'price_prompt');
    case 'account_menu':
      return ivrT(lang, 'account_menu');
    case 'account_pin':
      return ivrT(lang, 'account_pin');
    case 'language_select':
      return ivrT(lang, 'language_menu');
    default:
      return mainMenuPrompt(data, lang);
  }
}

function endTurn(state: IvrCallState, text: string, outcome: IvrOutcome): IvrTurn {
  return { state, actions: [say(text)], end: true, outcome };
}

function formatPriceNgn(value: number): string {
  return `${Math.round(value).toLocaleString('en-NG')} naira`;
}

/** Voice-friendly KYC tier label ('tier_2' → 'tier 2'). */
export function formatKycTier(tier: KycTier): string {
  return tier.replace('_', ' ');
}

function cropMenuPrompt(prices: IvrMenuData['prices'], lang: IvrLanguageCode): string {
  const options = prices
    .slice(0, 6)
    .map((price, index) => `Press ${index + 1} for ${price.crop}.`)
    .join(' ');
  return `${ivrT(lang, 'price_prompt')} ${options}`;
}

function priceSummary(price: IvrMenuData['prices'][number], lang: IvrLanguageCode): string {
  const day = price.observedAt.slice(0, 10);
  return (
    ivrText(lang, 'price_line', {
      crop: price.crop,
      price: formatPriceNgn(price.priceNgn),
      market: price.market,
      state: price.state,
      day
    }) + ` ${ivrT(lang, 'goodbye')}`
  );
}

function advisorySummary(
  advisory: NonNullable<IvrMenuData['advisory']>,
  lang: IvrLanguageCode
): string {
  return (
    ivrText(lang, 'advisory_line', { title: advisory.title, summary: advisory.summary }) +
    ` ${ivrT(lang, 'goodbye')}`
  );
}

function registrationSummary(
  caller: NonNullable<IvrMenuData['caller']>,
  lang: IvrLanguageCode
): string {
  return (
    ivrText(lang, 'registration_line', {
      name: caller.fullName,
      tier: formatKycTier(caller.kycTier),
      percent: String(caller.profileCompleteness)
    }) + ` ${ivrT(lang, 'goodbye')}`
  );
}

function enrolmentSummary(
  caller: NonNullable<IvrMenuData['caller']>,
  lang: IvrLanguageCode
): string {
  if (caller.enrolments.total === 0) {
    return `${ivrT(lang, 'no_courses')} ${ivrT(lang, 'goodbye')}`;
  }
  const { total, inProgress, completed } = caller.enrolments;
  return (
    ivrText(lang, 'enrolment_line', {
      total: String(total),
      inProgress: String(inProgress),
      completed: String(completed)
    }) + ` ${ivrT(lang, 'goodbye')}`
  );
}

/**
 * Advances the machine one turn. `digits` is the Africa's Talking
 * `dtmfDigits` field for this callback: `undefined` on the opening ring (no
 * prior session) and the empty string when the caller let the GetDigits
 * timeout lapse. A timeout counts as an invalid entry (strike). `lang` is
 * the caller's resolved language for this turn (wave AG10).
 */
export function handleIvrTurn(
  state: IvrCallState,
  digits: string | undefined,
  data: IvrMenuData,
  lang: IvrLanguageCode = 'en'
): IvrTurn {
  if (digits === undefined) {
    // Opening ring: greet and present the main menu.
    return {
      state: initialIvrState(),
      actions: [say(ivrT(lang, 'welcome')), ask(mainMenuPrompt(data, lang))],
      end: false
    };
  }
  const input = digits.trim();
  if (input === '') {
    return reprompt(state, ivrT(lang, 'no_input'), data, lang);
  }

  switch (state.menu) {
    case 'main':
      return handleMain(state, input, data, lang);
    case 'price_select':
      return handlePriceSelect(state, input, data, lang);
    case 'account_menu':
      return handleAccountMenu(state, input, data, lang);
    case 'account_pin':
      return handleAccountPin(state, input, data, lang);
    case 'language_select':
      return handleLanguageSelect(state, input, data, lang);
  }
}

/** Invalid-entry path shared by every menu: strike, re-prompt or END at 3. */
function reprompt(
  state: IvrCallState,
  reason: string,
  data: IvrMenuData,
  lang: IvrLanguageCode
): IvrTurn {
  const strikes = state.strikes + 1;
  if (strikes >= IVR_MAX_STRIKES) {
    return endTurn({ ...state, strikes }, ivrT(lang, 'too_many_attempts'), 'abandoned');
  }
  const prompt = promptFor(state, data, lang);
  return {
    state: { ...state, strikes },
    actions: [say(reason), state.menu === 'account_pin' ? askPin(prompt) : ask(prompt)],
    end: false
  };
}

function handleMain(
  state: IvrCallState,
  input: string,
  data: IvrMenuData,
  lang: IvrLanguageCode
): IvrTurn {
  switch (input) {
    case '1': {
      const crops = data.prices.slice(0, 6);
      if (crops.length === 0) {
        return endTurn(state, `${ivrT(lang, 'no_prices')} ${ivrT(lang, 'goodbye')}`, 'completed');
      }
      return {
        state: { menu: 'price_select', strikes: 0 },
        actions: [ask(cropMenuPrompt(crops, lang))],
        end: false
      };
    }
    case '2': {
      if (!data.advisory) {
        return endTurn(state, `${ivrT(lang, 'no_advisory')} ${ivrT(lang, 'goodbye')}`, 'completed');
      }
      return endTurn(state, advisorySummary(data.advisory, lang), 'completed');
    }
    case '3': {
      if (!data.caller) {
        return endTurn(state, ivrT(lang, 'not_registered'), 'completed');
      }
      return endTurn(state, registrationSummary(data.caller, lang), 'completed');
    }
    case '4': {
      if (!data.caller) {
        return endTurn(state, ivrT(lang, 'not_registered'), 'completed');
      }
      return endTurn(state, enrolmentSummary(data.caller, lang), 'completed');
    }
    case '5': {
      // Stage 27 Voice Teller: the account menu is reachable only when the
      // flag is on for this call (it is also unspoken otherwise, so a
      // flag-off caller dialling 5 hears the standard invalid-entry path).
      if (!data.voiceTeller?.enabled) {
        return reprompt(state, ivrT(lang, 'invalid_choice'), data, lang);
      }
      if (!data.voiceTeller.registered) {
        return endTurn(state, ivrT(lang, 'not_registered'), 'completed');
      }
      return {
        state: { menu: 'account_menu', strikes: 0 },
        actions: [ask(ivrT(lang, 'account_menu'))],
        end: false
      };
    }
    case '6': {
      // Weather (wave AG10): the caller's profile-state forecast, gathered
      // by the service; no profile location → honest guidance, never a
      // fabricated forecast.
      if (!data.weather) {
        return endTurn(state, `${ivrT(lang, 'weather_none')} ${ivrT(lang, 'goodbye')}`, 'completed');
      }
      return endTurn(
        state,
        ivrText(lang, 'weather_line', {
          state: data.weather.state,
          temperature: String(data.weather.temperatureCelsius),
          outlook: data.weather.outlook
        }) + ` ${ivrT(lang, 'goodbye')}`,
        'completed'
      );
    }
    case '7': {
      return {
        state: { menu: 'language_select', strikes: 0 },
        actions: [ask(ivrT(lang, 'language_menu'))],
        end: false
      };
    }
    case '9':
      // Repeat the menu without touching the strike counter.
      return { state, actions: [ask(mainMenuPrompt(data, lang))], end: false };
    case '0':
      return {
        state,
        actions: [say(ivrT(lang, 'escalation')), { type: 'enqueue' }],
        end: true,
        outcome: 'escalated',
        effect: { type: 'callback_request' }
      };
    default:
      return reprompt(state, ivrT(lang, 'invalid_choice'), data, lang);
  }
}

function handlePriceSelect(
  state: IvrCallState,
  input: string,
  data: IvrMenuData,
  lang: IvrLanguageCode
): IvrTurn {
  const crops = data.prices.slice(0, 6);
  const index = Number.parseInt(input, 10);
  const price = crops[index - 1];
  if (!price) {
    return reprompt(state, ivrT(lang, 'invalid_crop'), data, lang);
  }
  return endTurn(initialIvrState(), priceSummary(price, lang), 'completed');
}

/**
 * Language selection (wave AG10): a valid pick emits the set_language
 * effect (the service persists the per-phone override) and re-asks the
 * main menu in the NEW language within the same call.
 */
function handleLanguageSelect(
  state: IvrCallState,
  input: string,
  data: IvrMenuData,
  lang: IvrLanguageCode
): IvrTurn {
  const pick = Number.parseInt(input, 10);
  const option = IVR_LANGUAGE_OPTIONS[pick - 1];
  if (option) {
    return {
      state: { menu: 'main', strikes: 0 },
      actions: [
        say(ivrText(option.code, 'language_set', { language: option.label })),
        ask(mainMenuPrompt(data, option.code))
      ],
      end: false,
      effect: { type: 'set_language', lang: option.code }
    };
  }
  switch (input) {
    case '9':
      return { state, actions: [ask(ivrT(lang, 'language_menu'))], end: false };
    case '0':
      return {
        state,
        actions: [say(ivrT(lang, 'escalation')), { type: 'enqueue' }],
        end: true,
        outcome: 'escalated',
        effect: { type: 'callback_request' }
      };
    default:
      return reprompt(state, ivrT(lang, 'invalid_choice'), data, lang);
  }
}

/**
 * Stage 27 Voice Teller: account-menu digit → grammar-slot intent (the
 * ACCOUNT_MENU_DTMF map in voice/intent-router.ts; the spoken menu and the
 * mapping share one source). A resolved intent moves to PIN collection —
 * the engine never answers account questions itself.
 */
function handleAccountMenu(
  state: IvrCallState,
  input: string,
  data: IvrMenuData,
  lang: IvrLanguageCode
): IvrTurn {
  const intent = intentForDtmf(input);
  if (intent) {
    return {
      state: { menu: 'account_pin', strikes: 0, pendingIntent: intent },
      actions: [askPin(ivrT(lang, 'account_pin'))],
      end: false
    };
  }
  switch (input) {
    case '9':
      return { state, actions: [ask(ivrT(lang, 'account_menu'))], end: false };
    case '0':
      return {
        state,
        actions: [say(ivrT(lang, 'escalation')), { type: 'enqueue' }],
        end: true,
        outcome: 'escalated',
        effect: { type: 'callback_request' }
      };
    default:
      return reprompt(state, ivrT(lang, 'invalid_choice'), data, lang);
  }
}

/**
 * PIN entry turn: the engine validates ONLY the format (exactly 4 digits —
 * character class, no escapes) and then hands off via the `voice_intent`
 * effect. Verification, read-model access and answer rendering all live in
 * VoiceTellerService.resolvePinTurn; the engine stays I/O-free.
 */
function handleAccountPin(
  state: IvrCallState,
  input: string,
  data: IvrMenuData,
  lang: IvrLanguageCode
): IvrTurn {
  const intent = state.pendingIntent;
  if (!intent) {
    // Defensive: a PIN turn without a pending intent restarts the menu.
    return { state: initialIvrState(), actions: [ask(mainMenuPrompt(data, lang))], end: false };
  }
  if (!/^[0-9]{4}$/.test(input)) {
    return reprompt(state, ivrT(lang, 'pin_invalid_format'), data, lang);
  }
  return {
    state: { menu: 'account_pin', strikes: state.strikes, pendingIntent: intent },
    actions: [],
    end: false,
    effect: { type: 'voice_intent', intent, pin: input }
  };
}
