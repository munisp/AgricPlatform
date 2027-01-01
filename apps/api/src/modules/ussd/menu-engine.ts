import type { LanguageCode } from '@agric-platform/shared';

/**
 * USSD menu engine (wave P5b, extended wave AG6) — a pure, deterministic
 * state machine for Africa's Talking sessions. Every response is prefixed
 * CON (session continues) or END (session closes) and capped at 182
 * characters so it fits one feature-phone screen. The engine never performs
 * I/O: the caller passes the current state, the latest input segment and
 * the data the menu needs, and receives the next state, the full response
 * text and an optional side effect (registration/enrolment/PIN save) for
 * the service layer to execute.
 *
 * Wave AG6 adds:
 *  - full Hausa/Yoruba/Igbo/Pidgin menu strings (machine-assisted, pending
 *    native-speaker review) with English fallback per key;
 *  - the "My money" menu (wallet balance, redeemable vouchers, savings,
 *    active loans) gated by a shared-device PIN. The engine never hashes,
 *    stores or persists PIN material: the SERVICE pre-computes
 *    `data.money.pinMatches` / `pinValid` and sanitises the one-hop
 *    `moneyPinDraft` out of the returned state before persisting anything.
 *
 * This file intentionally contains no literal backslash sequences (MCP
 * channel hazard — see PR #71 notes); multi-line menu text uses template
 * literals with real newlines, which are byte-identical in value to escape
 * sequences. Placeholder interpolation uses split/join (never regex).
 */

/** Africa's Talking turnaround limit for one USSD screen. */
export const USSD_MAX_RESPONSE_CHARS = 182;

/**
 * A single newline, expressed as a real line break inside a template
 * literal. This file intentionally contains no literal backslash sequences
 * (MCP channel hazard — see PR #71 notes); multi-line menu text uses real
 * newlines, which are byte-identical in value to escape sequences.
 */
const NEWLINE = `
`;

/** Roles offered during USSD self-registration (KYC tier 0 phone identity). */
export const USSD_REGISTRATION_ROLES = ['farmer', 'student', 'buyer', 'supplier'] as const;
export type UssdRegistrationRole = (typeof USSD_REGISTRATION_ROLES)[number];

export type UssdMenuId =
  | 'main'
  | 'register_name'
  | 'register_state'
  | 'register_role'
  | 'price_select'
  | 'wire_commodity'
  | 'wire_market'
  | 'course_code'
  | 'course_confirm'
  | 'language'
  | 'money_gate'
  | 'money_gate_confirm'
  | 'money_menu';

/** Menus whose input segment is PIN material (service masks it at rest). */
export const USSD_PIN_MENUS: ReadonlySet<UssdMenuId> = new Set([
  'money_gate',
  'money_gate_confirm'
]);

export interface UssdRegistrationDraft {
  fullName?: string;
  state?: string;
}

export interface UssdSessionState {
  menu: UssdMenuId;
  language: LanguageCode;
  draft: UssdRegistrationDraft;
  /** Course selected at course_code, awaiting confirmation. */
  courseId?: string;
  /** Commodity selected at wire_commodity, awaiting the market pick. */
  wireCommodity?: string;
  /**
   * One-hop PIN entry carried from money_gate to money_gate_confirm. The
   * SERVICE replaces it with `moneyPinDraftHash` immediately after the
   * engine returns — it is never persisted as plaintext.
   */
  moneyPinDraft?: string;
  /** Salted hash of the pending PIN (set flow), persisted in session state. */
  moneyPinDraftHash?: string;
}

/** Data the current turn may need; gathered by the service per callback. */
export interface UssdMenuData {
  /** Latest observation per crop (≤6 shown). */
  prices: Array<{
    crop: string;
    market: string;
    state: string;
    priceNgn: number;
    observedAt: string;
  }>;
  /** First open opportunities (≤3 shown). */
  opportunities: Array<{ id: string; title: string; type: string; deadline: string }>;
  /** Courses eligible for code-based enrolment. */
  courses: Array<{ id: string; title: string }>;
  /**
   * Planting-Window Pulse pull path (Stage 27, innovation 4): the caller's
   * next advisory, pre-rendered by the advisory module. Absent/available:false
   * → the menu answers honestly (never a fabricated window).
   */
  plantingPulse?: {
    available: boolean;
    /** 'no_active_subscription' shows the subscribe hint instead. */
    reason?: string;
    text?: string;
  };
  /**
   * Price Wire pull path (Stage 27, innovation 11): commodities, markets
   * and pre-rendered quotes computed by the advisory module. Absent or an
   * unavailable quote → the menu answers honestly (never a fabricated
   * price).
   */
  priceWire?: {
    commodities: string[];
    /** commodity → markets (most recently observed first). */
    markets: Record<string, string[]>;
    /** `${commodity}¦${market}` → rendered quote screen, when fresh+live. */
    quotes: Record<string, { available: boolean; text?: string }>;
  };
  /**
   * My-money pull data (wave AG6). `available:false` → the menu answers
   * honestly ("money info unavailable"); `registered:false` → the menu
   * tells the caller to register first. Balances are only populated on
   * money_menu turns (post-PIN); the engine never shows them otherwise.
   * PIN secrets never appear here — only booleans the service computed.
   */
  money?: {
    available: boolean;
    registered: boolean;
    pinConfigured: boolean;
    pinLocked: boolean;
    /** Verify flow: service-side hash comparison result for this segment. */
    pinMatches?: boolean;
    /** Set flow: service-side confirmation-match result for this segment. */
    confirmMatches?: boolean;
    /**
     * A balance source errored while gathering (money_menu turns). The menu
     * answers "unavailable" rather than a fabricated zero or stale figure.
     */
    balancesError?: boolean;
    walletBalanceKobo?: number;
    voucherCount?: number;
    voucherRemainingKobo?: number;
    savingsBalanceKobo?: number;
    activeLoans?: number;
  };
  /**
   * Harvest-window pull data (wave AG6 innovation I5). `available:false`
   * → the menu answers honestly ("unavailable"); `empty:true` → the farmer
   * has no active plantings on record. Dates/details are computed by the
   * service (FAO-56 windows + fail-closed forecast) — the engine only
   * renders and never invents a date.
   */
  harvest?: {
    available: boolean;
    empty?: boolean;
    items?: {
      crop: string;
      readiness: 'growing' | 'nearly_ready' | 'ready' | 'overdue_risk';
      daysToWindowStart: number;
      earliest: string;
      latest: string;
    }[];
  };
}

export type UssdEffect =
  | { type: 'register'; fullName: string; state: string; role: UssdRegistrationRole }
  | { type: 'enrol'; courseId: string; courseTitle: string }
  /**
   * Save the pending PIN (set flow). Carries no PIN material — the service
   * persists the `moneyPinDraftHash` already sitting in the session state.
   */
  | { type: 'money_set_pin' };

export interface UssdTurn {
  state: UssdSessionState;
  /** Full response body including the CON/END prefix (≤182 chars). */
  response: string;
  end: boolean;
  effect?: UssdEffect;
}

/**
 * Menu string table (wave AG6): English ships complete; Hausa, Yoruba,
 * Igbo and Nigerian Pidgin cover the same keys (machine-assisted, pending
 * native-speaker review). `t` falls back to English for any missing key.
 * Every language_menu lists all five languages so a speaker of any of
 * them can find the picker.
 */
const SUPPORTED_LANGUAGES: readonly LanguageCode[] = ['en', 'ha', 'yo', 'ig', 'pcm'];

/** language_menu option order (1-based) → language code. */
const LANGUAGE_MENU_ORDER: readonly LanguageCode[] = ['en', 'ha', 'yo', 'ig', 'pcm'];

type StringKey =
  | 'main_menu'
  | 'invalid_choice'
  | 'ask_name'
  | 'invalid_name'
  | 'ask_state'
  | 'invalid_state'
  | 'ask_role'
  | 'invalid_role'
  | 'registration_done'
  | 'no_prices'
  | 'price_prompt'
  | 'invalid_crop'
  | 'no_opportunities'
  | 'opportunities_header'
  | 'ask_course_code'
  | 'no_courses'
  | 'course_not_found'
  | 'course_confirm'
  | 'enrolment_done'
  | 'enrolment_cancelled'
  | 'invalid_confirmation'
  | 'language_menu'
  | 'language_set'
  | 'pulse_unavailable'
  | 'pulse_none'
  | 'wire_prompt'
  | 'wire_market_prompt'
  | 'wire_unavailable'
  | 'money_prompt_pin'
  | 'money_set_pin'
  | 'money_confirm_pin'
  | 'money_pin_mismatch'
  | 'money_pin_invalid'
  | 'money_pin_locked'
  | 'money_pin_saved'
  | 'money_menu'
  | 'money_wallet_line'
  | 'money_wallet_none'
  | 'money_vouchers_line'
  | 'money_vouchers_none'
  | 'money_savings_line'
  | 'money_savings_none'
  | 'money_loans_line'
  | 'money_loans_none'
  | 'money_not_registered'
  | 'money_unavailable'
  | 'harvest_title'
  | 'harvest_line_ready'
  | 'harvest_line_days'
  | 'harvest_line_overdue'
  | 'harvest_empty'
  | 'harvest_unavailable';

const STRINGS: Record<LanguageCode, Partial<Record<StringKey, string>>> = {
  en: {
    main_menu: `Welcome to AgricPlatform
1 Register
2 Market prices
3 Opportunities
4 Course enrolment
5 Planting window
6 Price check
7 My money
8 Harvest window
0 Language`,
    invalid_choice: 'Invalid choice.',
    ask_name: 'Enter your full name:',
    invalid_name: 'Invalid name. Enter your full name (letters only):',
    ask_state: 'Enter your state (e.g. Kano):',
    invalid_state: 'Invalid state. Enter your state (e.g. Kano):',
    ask_role: `Select role:
1 Farmer
2 Student
3 Buyer
4 Supplier`,
    invalid_role: `Invalid role. Select:
1 Farmer
2 Student
3 Buyer
4 Supplier`,
    registration_done: 'Registration complete. Welcome to AgricPlatform!',
    no_prices: 'No market prices available right now. Please try again later.',
    price_prompt: 'Select crop:',
    invalid_crop: 'Invalid crop. Select a number from the list:',
    no_opportunities: 'No open opportunities right now. Please check again soon.',
    opportunities_header: 'Open opportunities:',
    ask_course_code: 'Enter the course code (from the app or SMS):',
    no_courses: 'No courses are open for enrolment right now.',
    course_not_found: 'Course not found. Enter the course code:',
    course_confirm: `Enrol in this course?
1 Yes
2 No`,
    enrolment_done: 'Enrolment confirmed. You will get an SMS shortly.',
    enrolment_cancelled: 'Enrolment cancelled.',
    invalid_confirmation: 'Reply 1 for Yes or 2 for No:',
    language_menu: `Language:
1 English
2 Hausa
3 Yorùbá
4 Igbo
5 Naijá`,
    language_set: 'Language set to English.',
    pulse_unavailable: 'Planting advisory is unavailable right now. Please try again later.',
    pulse_none:
      'No planting advisory subscription found for this phone. Use the app or ask your field agent to subscribe a plot.',
    wire_prompt: 'Price check — select crop:',
    wire_market_prompt: 'Select market:',
    wire_unavailable: 'Price unavailable right now. Please try again later.',
    money_prompt_pin: 'Enter your 4-digit PIN:',
    money_set_pin: 'Set your 4-digit PIN:',
    money_confirm_pin: 'Enter the PIN again to confirm:',
    money_pin_mismatch: 'PINs do not match. Set your PIN again:',
    money_pin_invalid: 'Wrong PIN. Enter your 4-digit PIN:',
    money_pin_locked: 'PIN locked after wrong tries. Use the app to reset.',
    money_pin_saved: 'PIN saved. Dial again and choose 7 for My money.',
    money_menu: `My money:
1 Wallet
2 Vouchers
3 Savings
4 Loans
0 Back`,
    money_wallet_line: 'Wallet: {amount}',
    money_wallet_none: 'No wallet yet. Cash in at an agent first.',
    money_vouchers_line: 'Vouchers: {count} ready, {amount} left',
    money_vouchers_none: 'No vouchers ready to redeem.',
    money_savings_line: 'Savings: {amount}',
    money_savings_none: 'No savings yet.',
    money_loans_line: 'Loans: {count} active',
    money_loans_none: 'No loans found.',
    money_not_registered: 'Register first (menu option 1) to use My money.',
    money_unavailable: 'Money info unavailable right now. Please try again later.',
    harvest_title: 'Harvest window',
    harvest_line_ready: '{crop}: ready now',
    harvest_line_days: '{crop}: ready in {days} days',
    harvest_line_overdue: '{crop}: overdue - harvest now',
    harvest_empty: 'No active plantings yet.',
    harvest_unavailable: 'Harvest window unavailable now.'
  },
  ha: {
    main_menu: `Barka da zuwa AgricPlatform
1 Rajista
2 Farashin kasuwa
3 Damammaki
4 Rajistar karatu
5 Lokacin shuka
6 Binciken farashi
7 Kuɗi na
8 Lokacin girbi
0 Harshe`,
    invalid_choice: 'Zaɓi ba daidai ba.',
    ask_name: 'Shigar da cikakken sunanku:',
    invalid_name: 'Suna ba daidai ba. Shigar da cikakken suna (haruffa kawai):',
    ask_state: 'Shigar da jiharku (misali Kano):',
    invalid_state: 'Jiha ba daidai ba. Shigar da jiharku (misali Kano):',
    ask_role: `Zaɓi matsayi:
1 Manomi
2 Ɗalibi
3 Mai saye
4 Mai sayarwa`,
    invalid_role: `Matsayi ba daidai ba. Zaɓi:
1 Manomi
2 Ɗalibi
3 Mai saye
4 Mai sayarwa`,
    registration_done: 'An kammala rajista. Barka da zuwa AgricPlatform!',
    no_prices: 'Babu farashin kasuwa yanzu. Sake gwadawa an jima.',
    price_prompt: 'Zaɓi amfanin gona:',
    invalid_crop: 'Amfanin ba daidai ba. Zaɓi lamba daga jerin:',
    no_opportunities: 'Babu damammaki yanzu. Duba an jima.',
    opportunities_header: 'Damammaki da suka bude:',
    ask_course_code: 'Shigar da lambar karatu (daga app ko SMS):',
    no_courses: 'Babu karatu da ake rajista yanzu.',
    course_not_found: 'Ba a samu karatu. Shigar da lambar karatu:',
    course_confirm: `Rajistar wannan karatu?
1 Eh
2 A’a`,
    enrolment_done: 'An tabbatar da rajista. Za ku sami SMS nan da kaɗan.',
    enrolment_cancelled: 'An soke rajista.',
    invalid_confirmation: 'Amsa 1 don Eh ko 2 don A’a:',
    language_menu: `Harshe:
1 English
2 Hausa
3 Yorùbá
4 Igbo
5 Naijá`,
    language_set: 'An saita harshe zuwa Hausa.',
    pulse_unavailable: 'Shawarar shuka ba a samu yanzu. Sake gwadawa an jima.',
    pulse_none: 'Babu rajistar shawarar shuka don wannan waya. Yi amfani da app ko tuntuɓi jami’in fili.',
    wire_prompt: 'Binciken farashi — zaɓi amfanin gona:',
    wire_market_prompt: 'Zaɓi kasuwa:',
    wire_unavailable: 'Farashi ba a samu yanzu. Sake gwadawa an jima.',
    money_prompt_pin: 'Shigar da PIN ɗin lamba 4:',
    money_set_pin: 'Saita PIN ɗin lamba 4:',
    money_confirm_pin: 'Shigar da PIN ɗin sake tabbatarwa:',
    money_pin_mismatch: 'PIN ɗin ba su dace ba. Saita sake:',
    money_pin_invalid: 'PIN ba daidai ba. Shigar da PIN ɗin lamba 4:',
    money_pin_locked: 'An kulle PIN saboda gwaje-gwaje kuskure. Yi amfani da app don sake saitawa.',
    money_pin_saved: 'An adana PIN. Kira sake kuma zaɓi 7 don Kuɗi na.',
    money_menu: `Kuɗi na:
1 Jaka
2 Takardu
3 Ajiya
4 Bashi
0 Baya`,
    money_wallet_line: 'Jaka: {amount}',
    money_wallet_none: 'Babu jaka tukuna. Shigar da kuɗi a wakili da farko.',
    money_vouchers_line: 'Takardu: {count} a shirye, {amount} ya rage',
    money_vouchers_none: 'Babu takardu a shirye don kari.',
    money_savings_line: 'Ajiya: {amount}',
    money_savings_none: 'Babu ajiya tukuna.',
    money_loans_line: 'Bashi: {count} yana aiki',
    money_loans_none: 'Babu bashi.',
    money_not_registered: 'Rajista da farko (zaɓi 1) don amfani da Kuɗi na.',
    money_unavailable: 'Bayanan kuɗi ba a samu yanzu. Sake gwadawa an jima.',
    harvest_title: 'Lokacin girbi',
    harvest_line_ready: '{crop}: a girbe yanzu',
    harvest_line_days: '{crop}: kwanaki {days} zuwa girbi',
    harvest_line_overdue: '{crop}: girbi ya wuce - a girbe yanzu',
    harvest_empty: 'Babu shuka a gona tukuna.',
    harvest_unavailable: 'Lokacin girbi ba a samu yanzu.'
  },
  yo: {
    main_menu: `Kaabo si AgricPlatform
1 Forúkọsílẹ̀
2 Owó ọjà
3 Anfaàní
4 Kósù
5 Ìgbà gbígbin
6 Ìwádìí owó
7 Òwó mi
8 Àkókò ìkórè
0 Èdè`,
    invalid_choice: 'Àṣàyàn kò tọ́.',
    ask_name: 'Tẹ orúkọ kíkún rẹ:',
    invalid_name: 'Orúkọ kò tọ́. Tẹ orúkọ kíkún (lẹ́tà nìkan):',
    ask_state: 'Tẹ ìpínlẹ̀ rẹ (bí Kano):',
    invalid_state: 'Ìpínlẹ̀ kò tọ́. Tẹ ìpínlẹ̀ rẹ (bí Kano):',
    ask_role: `Yan ipò:
1 Agbẹ̀
2 Akẹ́kọ̀ọ́
3 Olùra
4 Olùtajà`,
    invalid_role: `Ipò kò tọ́. Yan:
1 Agbẹ̀
2 Akẹ́kọ̀ọ́
3 Olùra
4 Olùtajà`,
    registration_done: 'Ìforúkọsílẹ̀ ti parí. Kaabo si AgricPlatform!',
    no_prices: 'Kò sí owó ọjà báyìí. Tún gbìyànjú lẹ́yìn.',
    price_prompt: 'Yan ọ̀gbìn:',
    invalid_crop: 'Ọ̀gbìn kò tọ́. Yan nọ́ńbà láti àtòjọ:',
    no_opportunities: 'Kò sí anfaàní báyìí. Ṣàyẹ̀wò lẹ́yìn.',
    opportunities_header: 'Àwọn anfaàní tó ṣí:',
    ask_course_code: 'Tẹ kóòdù kósù (láti app tàbí SMS):',
    no_courses: 'Kò sí kósù fún ìforúkọsílẹ̀ báyìí.',
    course_not_found: 'A kò rí kósù. Tẹ kóòdù kósù:',
    course_confirm: `Forúkọsílẹ̀ kósù yìí?
1 Bẹ́ẹ̀ni
2 Rárá`,
    enrolment_done: 'Ìforúkọsílẹ̀ ti fìdí múlẹ̀. Iwọ yóò gba SMS láìpẹ́.',
    enrolment_cancelled: 'A ti fagilé ìforúkọsílẹ̀.',
    invalid_confirmation: 'Dáhùn 1 fún Bẹ́ẹ̀ni tàbí 2 fún Rárá:',
    language_menu: `Èdè:
1 English
2 Hausa
3 Yorùbá
4 Igbo
5 Naijá`,
    language_set: 'A ti yan èdè Yorùbá.',
    pulse_unavailable: 'Ìmọ̀ràn gbígbin kò sí báyìí. Tún gbìyànjú lẹ́yìn.',
    pulse_none: 'Kò sí ìforúkọsílẹ̀ ìmọ̀ràn fún fóònù yìí. Lo app tàbí pàdé aṣojú ibúwọlé.',
    wire_prompt: 'Ìwádìí owó — yan ọ̀gbìn:',
    wire_market_prompt: 'Yan ọjà:',
    wire_unavailable: 'Owó kò sí báyìí. Tún gbìyànjú lẹ́yìn.',
    money_prompt_pin: 'Tẹ PIN dígíì 4 rẹ:',
    money_set_pin: 'Ṣètò PIN dígíì 4 rẹ:',
    money_confirm_pin: 'Tẹ PIN náà lẹ́ẹ̀kejì láti fìdí múlẹ̀:',
    money_pin_mismatch: 'Àwọn PIN kò bá ara wọn mu. Ṣètò lẹ́ẹ̀kejì:',
    money_pin_invalid: 'PIN kò tọ́. Tẹ PIN dígíì 4 rẹ:',
    money_pin_locked: 'A ti ti PIN lẹ́kun lẹ́yìn àìtọ́. Lo app láti tún ṣètò.',
    money_pin_saved: 'A ti fi PIN pamọ́. Pe lẹ́ẹ̀kejì kí o yan 7 fún Òwó mi.',
    money_menu: `Òwó mi:
1 Wallet
2 Ìwé ẹ̀bùn
3 Ìpamọ́
4 Gbese
0 Ẹyìn`,
    money_wallet_line: 'Wallet: {amount}',
    money_wallet_none: 'Kò sí wallet ṣùgbọ́n. Fi owó sínú ní aṣojú kọ́kọ́.',
    money_vouchers_line: 'Ìwé ẹ̀bùn: {count} ṣetan, {amount} kù',
    money_vouchers_none: 'Kò sí ìwé ẹ̀bùn tó ṣetan.',
    money_savings_line: 'Ìpamọ́: {amount}',
    money_savings_none: 'Kò sí ìpamọ́ ṣùgbọ́n.',
    money_loans_line: 'Gbese: {count} ń ṣiṣẹ́',
    money_loans_none: 'Kò sí gbese.',
    money_not_registered: 'Forúkọsílẹ̀ kọ́kọ́ (àṣàyàn 1) láti lo Òwó mi.',
    money_unavailable: 'Ìwífún òwó kò sí báyìí. Tún gbìyànjú lẹ́yìn.',
    harvest_title: 'Àkókò ìkórè',
    harvest_line_ready: '{crop}: kórè báyìí',
    harvest_line_days: '{crop}: ọjọ́ {days} sí ìkórè',
    harvest_line_overdue: '{crop}: ìkórè ti kọjá - kórè báyìí',
    harvest_empty: 'Kò sí ọ̀gbìn lóde báyìí.',
    harvest_unavailable: 'Àkókò ìkórè kò sí báyìí.'
  },
  ig: {
    main_menu: `Nnọọ na AgricPlatform
1 Debanye aha
2 Ọnụego ahịa
3 Ohere
4 Nkwụsị
5 Oge ịkụ
6 Nyocha ọnụego
7 Ego m
8 Oge owuwe ihe ubi
0 Asụsụ`,
    invalid_choice: 'Nhọrọ ezighi ezi.',
    ask_name: 'Tinye aha gị zuru ezu:',
    invalid_name: 'Aha ezighi ezi. Tinye aha zuru ezu (mkpụrụedemede naanị):',
    ask_state: 'Tinye steeti gị (dịka Kano):',
    invalid_state: 'Steeti ezighi ezi. Tinye steeti gị (dịka Kano):',
    ask_role: `Họrọ ọrụ:
1 Onye ọrụ ugbo
2 Nwa akwụkwọ
3 Onye na-azụ
4 Onye na-ere`,
    invalid_role: `Ọrụ ezighi ezi. Họrọ:
1 Onye ọrụ ugbo
2 Nwa akwụkwọ
3 Onye na-azụ
4 Onye na-ere`,
    registration_done: 'Ndebanye aha agwụla. Nnọọ na AgricPlatform!',
    no_prices: 'Ọ dịghị ọnụego ahịa ugbu a. Nwa ọzọ mgbe e mesịrị.',
    price_prompt: 'Họrọ ihe ubi:',
    invalid_crop: 'Ihe ubi ezighi ezi. Họrọ nọmba site na ndepụta:',
    no_opportunities: 'Ọ dịghị ohere ugbu a. Lelee ọzọ mgbe e mesịrị.',
    opportunities_header: 'Ohere mepere emepe:',
    ask_course_code: 'Tinye kọdụ nkwụsị (site na app ma ọ bụ SMS):',
    no_courses: 'Ọ dịghị nkwụsị maka ndebanye aha ugbu a.',
    course_not_found: 'Achọtaghị nkwụsị. Tinye kọdụ nkwụsị:',
    course_confirm: `Debanye aha na nkwụsị a?
1 Ee
2 Mba`,
    enrolment_done: 'Ekwenyela ndebanye aha. Ị ga-enweta SMS n’oge na-adịghị anya.',
    enrolment_cancelled: 'Akagbuola ndebanye aha.',
    invalid_confirmation: 'Zaa 1 maka Ee ma ọ bụ 2 maka Mba:',
    language_menu: `Asụsụ:
1 English
2 Hausa
3 Yorùbá
4 Igbo
5 Naijá`,
    language_set: 'Ahọrọla asụsụ Igbo.',
    pulse_unavailable: 'Ndụmọdụ ịkụ adịghị ugbu a. Nwa ọzọ mgbe e mesịrị.',
    pulse_none: 'Ọ dịghị ndebanye aha ndụmọdụ maka ekwentị a. Jiri app ma ọ bụ hụ onye ọrụ ọhịa.',
    wire_prompt: 'Nyocha ọnụego — họrọ ihe ubi:',
    wire_market_prompt: 'Họrọ ahịa:',
    wire_unavailable: 'Ọnụego adịghị ugbu a. Nwa ọzọ mgbe e mesịrị.',
    money_prompt_pin: 'Tinye PIN dịgíì 4 gị:',
    money_set_pin: 'Hazie PIN dịgíì 4 gị:',
    money_confirm_pin: 'Tinye PIN ọzọ ka i kwenye:',
    money_pin_mismatch: 'PIN abụọ adabaghị. Hazie ọzọ:',
    money_pin_invalid: 'PIN ezighi ezi. Tinye PIN dịgíì 4 gị:',
    money_pin_locked: 'Egbochila PIN maka mgbalị ezighi ezi. Jiri app hazie ọzọ.',
    money_pin_saved: 'Echekwala PIN. Kpọọ ọzọ ma họrọ 7 maka Ego m.',
    money_menu: `Ego m:
1 Wallet
2 Akwụkwọ
3 Nchekwa
4 Mgbazinye
0 Azụ`,
    money_wallet_line: 'Wallet: {amount}',
    money_wallet_none: 'Ọ dịghị wallet ugbu a. Tinye ego na nnọchi mbụ.',
    money_vouchers_line: 'Akwụkwọ: {count} dị njikere, {amount} fọdụrụ',
    money_vouchers_none: 'Ọ dịghị akwụkwọ dị njikere.',
    money_savings_line: 'Nchekwa: {amount}',
    money_savings_none: 'Ọ dịghị nchekwa ugbu a.',
    money_loans_line: 'Mgbazinye: {count} na-arụ ọrụ',
    money_loans_none: 'Ọ dịghị mgbazinye.',
    money_not_registered: 'Debanye aha mbụ (nhọrọ 1) iji Ego m.',
    money_unavailable: 'Ozi ego adịghị ugbu a. Nwa ọzọ mgbe e mesịrị.',
    harvest_title: 'Oge owuwe ihe ubi',
    harvest_line_ready: '{crop}: o ruru ugbu a',
    harvest_line_days: '{crop}: ụbọchị {days} ka ọ fọ',
    harvest_line_overdue: '{crop}: oge agafeela - wepu ugbu a',
    harvest_empty: 'Ọ nweghị ihe ọkụkụ dị ugbu a.',
    harvest_unavailable: 'Oge owuwe adịghị ugbu a.'
  },
  pcm: {
    main_menu: `Welcome to AgricPlatform
1 Register
2 Market price
3 Chances
4 Course
5 Planting time
6 Price check
7 My money
8 Harvest window
0 Language`,
    invalid_choice: 'Choice no correct.',
    ask_name: 'Enter your full name:',
    invalid_name: 'Name no correct. Enter full name (letters only):',
    ask_state: 'Enter your state (e.g. Kano):',
    invalid_state: 'State no correct. Enter your state (e.g. Kano):',
    ask_role: `Pick role:
1 Farmer
2 Student
3 Buyer
4 Seller`,
    invalid_role: `Role no correct. Pick:
1 Farmer
2 Student
3 Buyer
4 Seller`,
    registration_done: 'Registration done. Welcome to AgricPlatform!',
    no_prices: 'No market price now. Try again later.',
    price_prompt: 'Pick crop:',
    invalid_crop: 'Crop no correct. Pick number from list:',
    no_opportunities: 'No chance now. Check again later.',
    opportunities_header: 'Open chances:',
    ask_course_code: 'Enter course code (from app or SMS):',
    no_courses: 'No course dey for registration now.',
    course_not_found: 'We no see course. Enter course code:',
    course_confirm: `Register for dis course?
1 Yes
2 No`,
    enrolment_done: 'Registration confirmed. You go get SMS soon.',
    enrolment_cancelled: 'Registration cancelled.',
    invalid_confirmation: 'Reply 1 for Yes or 2 for No:',
    language_menu: `Language:
1 English
2 Hausa
3 Yorùbá
4 Igbo
5 Naijá`,
    language_set: 'Language don set to Naijá.',
    pulse_unavailable: 'Planting advice no dey now. Try again later.',
    pulse_none: 'No planting advice for dis phone. Use di app or ask your field agent.',
    wire_prompt: 'Price check — pick crop:',
    wire_market_prompt: 'Pick market:',
    wire_unavailable: 'Price no dey now. Try again later.',
    money_prompt_pin: 'Enter your 4-digit PIN:',
    money_set_pin: 'Set your 4-digit PIN:',
    money_confirm_pin: 'Enter di PIN again to confirm:',
    money_pin_mismatch: 'Di two PIN no match. Set am again:',
    money_pin_invalid: 'Wrong PIN. Enter your 4-digit PIN:',
    money_pin_locked: 'PIN don lock afta wrong tries. Use di app to reset am.',
    money_pin_saved: 'PIN saved. Dial again and pick 7 for My money.',
    money_menu: `My money:
1 Wallet
2 Vouchers
3 Savings
4 Loans
0 Back`,
    money_wallet_line: 'Wallet: {amount}',
    money_wallet_none: 'No wallet yet. Put money for agent first.',
    money_vouchers_line: 'Vouchers: {count} ready, {amount} remain',
    money_vouchers_none: 'No voucher ready to use.',
    money_savings_line: 'Savings: {amount}',
    money_savings_none: 'No savings yet.',
    money_loans_line: 'Loans: {count} active',
    money_loans_none: 'No loan dey.',
    money_not_registered: 'Register first (option 1) to use My money.',
    money_unavailable: 'Money info no dey now. Try again later.',
    harvest_title: 'Harvest window',
    harvest_line_ready: '{crop}: ready now',
    harvest_line_days: '{crop}: {days} days remain',
    harvest_line_overdue: '{crop}: time pass - harvest now',
    harvest_empty: 'No planting dey now.',
    harvest_unavailable: 'Harvest window no dey now.'
  }
};

function t(language: LanguageCode, key: StringKey): string {
  return STRINGS[language]?.[key] ?? STRINGS.en[key] ?? key;
}

/** Interpolates {amount}/{count} placeholders without regex (backslash hazard). */
function render(template: string, vars: Record<string, string>): string {
  let out = template;
  for (const [name, value] of Object.entries(vars)) {
    out = out.split(`{${name}}`).join(value);
  }
  return out;
}

/** Formats a kobo amount as a feature-phone-friendly naira string. */
function formatKoboAsNgn(kobo: number): string {
  return `NGN ${Math.round(kobo / 100).toLocaleString('en-NG')}`;
}

export function supportedLanguages(): readonly LanguageCode[] {
  return SUPPORTED_LANGUAGES;
}

export function initialUssdState(language: LanguageCode = 'en'): UssdSessionState {
  return { menu: 'main', language, draft: {} };
}

/** Whitespace that can appear in a menu body (spaces and newlines only). */
function isMenuWhitespace(char: string): boolean {
  return char === ' ' || char === NEWLINE;
}

/**
 * Drops a trailing partial word: the trailing whitespace run plus any
 * non-whitespace run after it, mirroring the previous regex
 * `[whitespace]+[non-whitespace]*$` — unchanged when the slice ends with a
 * complete word preceded by no whitespace. Menu bodies only ever contain
 * spaces and newlines, so the behaviour is identical on all real inputs.
 */
function dropTrailingPartialWord(text: string): string {
  let wordStart = text.length;
  while (wordStart > 0 && !isMenuWhitespace(text[wordStart - 1])) {
    wordStart -= 1;
  }
  let keepEnd = wordStart;
  while (keepEnd > 0 && isMenuWhitespace(text[keepEnd - 1])) {
    keepEnd -= 1;
  }
  // No whitespace run before the tail word → nothing to drop.
  return text.slice(0, keepEnd === wordStart ? text.length : keepEnd);
}

/** Caps a response body at the turnaround limit, preserving line structure. */
export function capResponse(body: string, max: number = USSD_MAX_RESPONSE_CHARS): string {
  if (body.length <= max) {
    return body;
  }
  return dropTrailingPartialWord(body.slice(0, max - 1)).trimEnd();
}

/** Body cap so the prefixed response stays within the turnaround limit. */
const BODY_CAP = USSD_MAX_RESPONSE_CHARS - 4;

function con(state: UssdSessionState, body: string): UssdTurn {
  return { state, response: `CON ${capResponse(body, BODY_CAP)}`, end: false };
}

function end(state: UssdSessionState, body: string): UssdTurn {
  return { state, response: `END ${capResponse(body, BODY_CAP)}`, end: true };
}

function numbered(items: readonly string[]): string {
  return items.map((item, index) => `${index + 1} ${item}`).join(NEWLINE);
}

function formatPriceNgn(value: number): string {
  return `NGN ${Math.round(value).toLocaleString('en-NG')}`;
}

function isValidName(input: string): boolean {
  return /^[a-zA-Z][a-zA-Z' -]{1,48}$/.test(input.trim());
}

function isValidState(input: string): boolean {
  return /^[a-zA-Z][a-zA-Z' -]{1,29}$/.test(input.trim());
}

/** Four ASCII digits, no surrounding input tolerated beyond trim. */
function isValidPin(input: string): boolean {
  if (input.length !== 4) {
    return false;
  }
  for (const char of input) {
    if (char < '0' || char > '9') {
      return false;
    }
  }
  return true;
}

/** Resolves a typed course code against the catalogue (id, id suffix or 1-based index). */
export function resolveCourseCode(
  input: string,
  courses: UssdMenuData['courses']
): UssdMenuData['courses'][number] | undefined {
  const code = input.trim().toLowerCase();
  if (!code) {
    return undefined;
  }
  const index = Number.parseInt(code, 10);
  if (String(index) === code && index >= 1 && index <= courses.length) {
    return courses[index - 1];
  }
  return courses.find((course) => {
    const id = course.id.toLowerCase();
    return id === code || id.split('-').pop() === code;
  });
}

/** Quote lookup key for the Price Wire pull data (commodity¦market). */
export function wireQuoteMenuKey(commodity: string, market: string): string {
  return `${commodity}¦${market}`;
}

/**
 * Advances the machine one turn. `input` is the latest segment of the
 * Africa's Talking `text` field (empty string on the opening dial). In any
 * sub-menu, `0` navigates back to the main menu.
 */
export function handleUssdTurn(
  state: UssdSessionState,
  input: string,
  data: UssdMenuData
): UssdTurn {
  const text = input.trim();
  const lang = state.language;

  if (text === '') {
    return con(initialUssdState(lang), t(lang, 'main_menu'));
  }
  if (state.menu !== 'main' && text === '0') {
    return con({ ...initialUssdState(lang), language: state.language }, t(lang, 'main_menu'));
  }

  switch (state.menu) {
    case 'main':
      return handleMain(state, text, data);
    case 'register_name':
      return handleRegisterName(state, text);
    case 'register_state':
      return handleRegisterState(state, text);
    case 'register_role':
      return handleRegisterRole(state, text);
    case 'price_select':
      return handlePriceSelect(state, text, data);
    case 'wire_commodity':
      return handleWireCommodity(state, text, data);
    case 'wire_market':
      return handleWireMarket(state, text, data);
    case 'course_code':
      return handleCourseCode(state, text, data);
    case 'course_confirm':
      return handleCourseConfirm(state, text, data);
    case 'language':
      return handleLanguage(state, text);
    case 'money_gate':
      return handleMoneyGate(state, text, data);
    case 'money_gate_confirm':
      return handleMoneyGateConfirm(state, text, data);
    case 'money_menu':
      return handleMoneyMenu(state, text, data);
  }
}

function handleMain(state: UssdSessionState, text: string, data: UssdMenuData): UssdTurn {
  const lang = state.language;
  switch (text) {
    case '1':
      return con({ ...state, menu: 'register_name', draft: {} }, t(lang, 'ask_name'));
    case '2': {
      if (data.prices.length === 0) {
        return end(state, t(lang, 'no_prices'));
      }
      const crops = data.prices.slice(0, 6).map((price) => price.crop);
      return con(
        { ...state, menu: 'price_select' },
        `${t(lang, 'price_prompt')}
${numbered(crops)}`
      );
    }
    case '3': {
      const open = data.opportunities.slice(0, 3);
      if (open.length === 0) {
        return end(state, t(lang, 'no_opportunities'));
      }
      const lines = open.map((opportunity, index) => `${index + 1} ${opportunity.title}`);
      return end(state, `${t(lang, 'opportunities_header')}
${lines.join(NEWLINE)}`);
    }
    case '4': {
      if (data.courses.length === 0) {
        return end(state, t(lang, 'no_courses'));
      }
      return con({ ...state, menu: 'course_code', courseId: undefined }, t(lang, 'ask_course_code'));
    }
    case '5': {
      // Planting-Window Pulse pull: the advisory text arrives pre-rendered
      // from the advisory module; the engine never fabricates one.
      const pulse = data.plantingPulse;
      if (!pulse || !pulse.available || !pulse.text) {
        return end(
          state,
          pulse?.reason === 'no_active_subscription' ? t(lang, 'pulse_none') : t(lang, 'pulse_unavailable')
        );
      }
      return end(initialUssdState(lang), pulse.text);
    }
    case '6': {
      // Price Wire pull: commodities/markets/quotes arrive pre-computed from
      // the advisory module; the engine never fabricates a price.
      const wire = data.priceWire;
      if (!wire || wire.commodities.length === 0) {
        return end(state, t(lang, 'wire_unavailable'));
      }
      return con(
        { ...state, menu: 'wire_commodity', wireCommodity: undefined },
        `${t(lang, 'wire_prompt')}
${numbered(wire.commodities)}`
      );
    }
    case '7': {
      // My money (wave AG6): read-only balances behind a shared-device PIN.
      // The engine branches only on service-computed booleans — it never
      // sees a PIN hash, and the balances stay absent from `data.money`
      // until a post-PIN money_menu turn.
      const money = data.money;
      if (!money || !money.available) {
        return end(state, t(lang, 'money_unavailable'));
      }
      if (!money.registered) {
        return end(state, t(lang, 'money_not_registered'));
      }
      if (money.pinLocked) {
        return end(state, t(lang, 'money_pin_locked'));
      }
      if (!money.pinConfigured) {
        return con({ ...state, menu: 'money_gate' }, t(lang, 'money_set_pin'));
      }
      return con({ ...state, menu: 'money_gate' }, t(lang, 'money_prompt_pin'));
    }
    case '8': {
      // Harvest window (wave AG6 I5): FAO-56 maturity windows for the
      // farmer's active plantings. The service computed every date — the
      // engine only renders and never invents one.
      const harvest = data.harvest;
      if (!harvest || !harvest.available) {
        return end(state, t(lang, 'harvest_unavailable'));
      }
      if (harvest.empty || !harvest.items || harvest.items.length === 0) {
        return end(state, t(lang, 'harvest_empty'));
      }
      const lines = harvest.items.slice(0, 3).map((item) => {
        if (item.readiness === 'overdue_risk') {
          return render(t(lang, 'harvest_line_overdue'), { crop: item.crop });
        }
        if (item.readiness === 'ready') {
          return render(t(lang, 'harvest_line_ready'), { crop: item.crop });
        }
        return render(t(lang, 'harvest_line_days'), {
          crop: item.crop,
          days: String(Math.max(0, item.daysToWindowStart))
        });
      });
      return end(
        initialUssdState(lang),
        `${t(lang, 'harvest_title')}
${lines.join(NEWLINE)}`
      );
    }
    case '0':
      return con({ ...state, menu: 'language' }, t(lang, 'language_menu'));
    default:
      return con(state, `${t(lang, 'invalid_choice')}
${t(lang, 'main_menu')}`);
  }
}

function handleRegisterName(state: UssdSessionState, text: string): UssdTurn {
  const lang = state.language;
  if (!isValidName(text)) {
    return con(state, t(lang, 'invalid_name'));
  }
  return con(
    { ...state, menu: 'register_state', draft: { ...state.draft, fullName: text.trim() } },
    t(lang, 'ask_state')
  );
}

function handleRegisterState(state: UssdSessionState, text: string): UssdTurn {
  const lang = state.language;
  if (!isValidState(text)) {
    return con(state, t(lang, 'invalid_state'));
  }
  return con(
    { ...state, menu: 'register_role', draft: { ...state.draft, state: text.trim() } },
    t(lang, 'ask_role')
  );
}

function handleRegisterRole(state: UssdSessionState, text: string): UssdTurn {
  const lang = state.language;
  const index = Number.parseInt(text, 10);
  const role = USSD_REGISTRATION_ROLES[index - 1];
  const { fullName, state: homeState } = state.draft;
  if (!role || !fullName || !homeState) {
    return con(state, t(lang, 'invalid_role'));
  }
  return {
    state: initialUssdState(lang),
    response: `END ${t(lang, 'registration_done')}`,
    end: true,
    effect: { type: 'register', fullName, state: homeState, role }
  };
}

function handlePriceSelect(state: UssdSessionState, text: string, data: UssdMenuData): UssdTurn {
  const lang = state.language;
  const crops = data.prices.slice(0, 6);
  const index = Number.parseInt(text, 10);
  const price = crops[index - 1];
  if (!price) {
    return con(
      state,
      `${t(lang, 'invalid_crop')}
${numbered(crops.map((entry) => entry.crop))}`
    );
  }
  const day = price.observedAt.slice(0, 10);
  return end(
    initialUssdState(lang),
    `${price.crop}: ${formatPriceNgn(price.priceNgn)}
${price.market} (${price.state})
${day}`
  );
}

function handleWireCommodity(state: UssdSessionState, text: string, data: UssdMenuData): UssdTurn {
  const lang = state.language;
  const wire = data.priceWire;
  const commodities = wire?.commodities ?? [];
  const index = Number.parseInt(text, 10);
  const commodity = commodities[index - 1];
  if (!wire || !commodity) {
    return con(
      state,
      `${t(lang, 'invalid_crop')}
${numbered(commodities)}`
    );
  }
  const markets = wire.markets[commodity] ?? [];
  if (markets.length === 0) {
    return end(state, t(lang, 'wire_unavailable'));
  }
  return con(
    { ...state, menu: 'wire_market', wireCommodity: commodity },
    `${t(lang, 'wire_market_prompt')}
${numbered(markets)}`
  );
}

function handleWireMarket(state: UssdSessionState, text: string, data: UssdMenuData): UssdTurn {
  const lang = state.language;
  const wire = data.priceWire;
  const commodity = state.wireCommodity;
  const markets = (wire && commodity ? wire.markets[commodity] : undefined) ?? [];
  const index = Number.parseInt(text, 10);
  const market = markets[index - 1];
  if (!wire || !commodity || !market) {
    return con(
      state,
      `${t(lang, 'invalid_choice')}
${numbered(markets)}`
    );
  }
  const quote = wire.quotes[wireQuoteMenuKey(commodity, market)];
  if (!quote || !quote.available || !quote.text) {
    // Honest pull answer: stale/stub/unavailable feeds never render a number.
    return end(initialUssdState(lang), t(lang, 'wire_unavailable'));
  }
  return end(initialUssdState(lang), quote.text);
}

function handleCourseCode(state: UssdSessionState, text: string, data: UssdMenuData): UssdTurn {
  const lang = state.language;
  const course = resolveCourseCode(text, data.courses);
  if (!course) {
    return con(state, t(lang, 'course_not_found'));
  }
  return con(
    { ...state, menu: 'course_confirm', courseId: course.id },
    `${course.title}
${t(lang, 'course_confirm')}`
  );
}

function handleCourseConfirm(state: UssdSessionState, text: string, data: UssdMenuData): UssdTurn {
  const lang = state.language;
  const course = data.courses.find((entry) => entry.id === state.courseId);
  if (!course) {
    // Catalogue changed mid-session; restart rather than enrol blindly.
    return end(initialUssdState(lang), t(lang, 'no_courses'));
  }
  if (text === '1') {
    return {
      state: initialUssdState(lang),
      response: `END ${capResponse(`${t(lang, 'enrolment_done')} ${course.title}`, BODY_CAP)}`,
      end: true,
      effect: { type: 'enrol', courseId: course.id, courseTitle: course.title }
    };
  }
  if (text === '2') {
    return end(initialUssdState(lang), t(lang, 'enrolment_cancelled'));
  }
  return con(state, `${course.title}
${t(lang, 'invalid_confirmation')}`);
}

function handleLanguage(state: UssdSessionState, text: string): UssdTurn {
  const index = Number.parseInt(text, 10);
  const chosen = LANGUAGE_MENU_ORDER[index - 1];
  if (chosen) {
    return end(initialUssdState(chosen), t(chosen, 'language_set'));
  }
  return con(state, `${t(state.language, 'invalid_choice')}
${t(state.language, 'language_menu')}`);
}

/**
 * My-money PIN gate (wave AG6). Set flow (no PIN yet): validates the digit
 * shape and carries the entry one hop to money_gate_confirm — the SERVICE
 * swaps the raw draft for its hash before persisting. Verify flow (PIN
 * configured): branches on the service-computed hash match.
 */
function handleMoneyGate(state: UssdSessionState, text: string, data: UssdMenuData): UssdTurn {
  const lang = state.language;
  const money = data.money;
  if (!money || !money.available || !money.registered) {
    return end(initialUssdState(lang), t(lang, 'money_unavailable'));
  }
  if (money.pinLocked) {
    return end(initialUssdState(lang), t(lang, 'money_pin_locked'));
  }
  if (!money.pinConfigured) {
    if (!isValidPin(text)) {
      return con(state, `${t(lang, 'money_pin_invalid')}
${t(lang, 'money_set_pin')}`);
    }
    return con(
      { ...state, menu: 'money_gate_confirm', moneyPinDraft: text },
      t(lang, 'money_confirm_pin')
    );
  }
  if (money.pinMatches === true) {
    return con(
      { ...state, menu: 'money_menu', moneyPinDraft: undefined, moneyPinDraftHash: undefined },
      t(lang, 'money_menu')
    );
  }
  return con(state, t(lang, 'money_pin_invalid'));
}

/** Confirm leg of the PIN set flow: the service computed confirmMatches. */
function handleMoneyGateConfirm(
  state: UssdSessionState,
  text: string,
  data: UssdMenuData
): UssdTurn {
  const lang = state.language;
  const money = data.money;
  if (!money || !money.available || !money.registered || !state.moneyPinDraftHash) {
    return end(initialUssdState(lang), t(lang, 'money_unavailable'));
  }
  void text; // The service hashed this segment into money.confirmMatches.
  if (money.confirmMatches === true) {
    return {
      state: { ...initialUssdState(lang), moneyPinDraftHash: state.moneyPinDraftHash },
      response: `END ${t(lang, 'money_pin_saved')}`,
      end: true,
      effect: { type: 'money_set_pin' }
    };
  }
  return con(
    { ...state, menu: 'money_gate', moneyPinDraft: undefined, moneyPinDraftHash: undefined },
    t(lang, 'money_pin_mismatch')
  );
}

/** My-money readouts (post-PIN): balances arrive pre-computed in data.money. */
function handleMoneyMenu(state: UssdSessionState, text: string, data: UssdMenuData): UssdTurn {
  const lang = state.language;
  const money = data.money;
  if (!money || !money.available || !money.registered || money.balancesError) {
    return end(initialUssdState(lang), t(lang, 'money_unavailable'));
  }
  switch (text) {
    case '1':
      return end(
        initialUssdState(lang),
        money.walletBalanceKobo === undefined
          ? t(lang, 'money_wallet_none')
          : render(t(lang, 'money_wallet_line'), { amount: formatKoboAsNgn(money.walletBalanceKobo) })
      );
    case '2':
      return end(
        initialUssdState(lang),
        !money.voucherCount
          ? t(lang, 'money_vouchers_none')
          : render(t(lang, 'money_vouchers_line'), {
              count: String(money.voucherCount),
              amount: formatKoboAsNgn(money.voucherRemainingKobo ?? 0)
            })
      );
    case '3':
      return end(
        initialUssdState(lang),
        money.savingsBalanceKobo === undefined
          ? t(lang, 'money_savings_none')
          : render(t(lang, 'money_savings_line'), {
              amount: formatKoboAsNgn(money.savingsBalanceKobo)
            })
      );
    case '4':
      return end(
        initialUssdState(lang),
        money.activeLoans === undefined
          ? t(lang, 'money_loans_none')
          : render(t(lang, 'money_loans_line'), { count: String(money.activeLoans) })
      );
    default:
      return con(state, `${t(lang, 'invalid_choice')}
${t(lang, 'money_menu')}`);
  }
}
