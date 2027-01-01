/**
 * IVR spoken-prompt tables (wave AG10): en/ha/yo/ig/pcm. Every farmer-facing
 * spoken string in the call-flow engine resolves through ivrT() so the whole
 * call runs in the caller's language (per-phone KV override via menu 7, else
 * the account's preferredLanguage, else English). Sentence templates carry
 * {slot} placeholders interpolated by ivrText; the slotted DATA (crop names,
 * advisory titles, market names) stays as published — staff-authored content
 * is not UI copy.
 *
 * PROVENANCE (AGRONOMY_TRANSLATION_REVIEW='pending_native_review_v1', same
 * doctrine as the wave AG2/AG6/AG8 dictionaries): machine-assisted drafts —
 * ship behind the review flag, replace with native-speaker copy (ideally
 * recorded voice) when the review lands. Spoken copy avoids diacritics the
 * telephony TTS engines mangle (same constraint as the Stage 27 teller
 * templates), so Yoruba/Igbo tone marks are intentionally simplified.
 */

export type IvrLanguageCode = 'en' | 'ha' | 'yo' | 'ig' | 'pcm';

export const IVR_LANGUAGE_OPTIONS: { code: IvrLanguageCode; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'ha', label: 'Hausa' },
  { code: 'yo', label: 'Yoruba' },
  { code: 'ig', label: 'Igbo' },
  { code: 'pcm', label: 'Naija Pidgin' }
];

export type IvrPromptKey =
  | 'welcome'
  | 'main_menu'
  | 'invalid_choice'
  | 'no_input'
  | 'too_many_attempts'
  | 'goodbye'
  | 'no_prices'
  | 'price_prompt'
  | 'invalid_crop'
  | 'no_advisory'
  | 'not_registered'
  | 'no_courses'
  | 'escalation'
  | 'main_menu_teller_suffix'
  | 'account_menu'
  | 'account_pin'
  | 'pin_invalid_format'
  | 'language_menu'
  | 'language_set'
  | 'weather_none'
  | 'weather_line'
  | 'price_line'
  | 'advisory_line'
  | 'registration_line'
  | 'enrolment_line';

const en: Record<IvrPromptKey, string> = {
  welcome: 'Welcome to AgricPlatform voice service.',
  main_menu:
    'Press 1 for commodity prices. Press 2 for crop advisory. ' +
    'Press 3 for your registration status. Press 4 for your course enrolment status. ' +
    'Press 6 for the weather forecast. Press 7 to change language. ' +
    'Press 9 to repeat this menu. Press 0 to speak to an agent.',
  invalid_choice: 'Sorry, that was not a valid choice.',
  no_input: 'We did not hear any input.',
  too_many_attempts: 'Too many invalid entries. Thank you for calling AgricPlatform. Goodbye.',
  goodbye: 'Thank you for calling AgricPlatform. Goodbye.',
  no_prices: 'There are no market prices available right now. Please try again later.',
  price_prompt: 'Select a crop.',
  invalid_crop: 'Sorry, that crop number is not on the list.',
  no_advisory: 'There is no crop advisory available right now. Please try again later.',
  not_registered:
    'This phone number is not registered on AgricPlatform. ' +
    'Please register using our U S S D menu or mobile app, then call again.',
  no_courses: 'You are not enrolled in any courses yet.',
  escalation:
    'Please hold while we connect you to an AgricPlatform agent. ' +
    'If no agent is available, we will call you back on this number.',
  main_menu_teller_suffix: 'Press 5 for your account services.',
  account_menu:
    'Account services. Press 1 for your savings balance. Press 2 for your agent float balance. ' +
    'Press 3 for your next loan installment. Press 4 for your V S L A position. ' +
    'Press 5 for your voucher status. Press 9 to repeat this menu. Press 0 to speak to an agent.',
  account_pin: 'Please enter your 4 digit security PIN.',
  pin_invalid_format: 'The PIN must be exactly 4 digits.',
  language_menu:
    'Choose your language. Press 1 for English. Press 2 for Hausa. ' +
    'Press 3 for Yoruba. Press 4 for Igbo. Press 5 for Naija Pidgin.',
  language_set: 'Language set to {language}.',
  weather_none:
    'We do not know your farm location yet, so we cannot give your weather forecast. ' +
    'Please update your profile using the U S S D menu or the mobile app.',
  weather_line: 'Weather for {state}: {temperature} degrees celsius, {outlook}.',
  price_line: '{crop} is {price} at {market} market, {state}. Recorded on {day}.',
  advisory_line: 'Latest crop advisory: {title}. {summary}',
  registration_line:
    '{name}, you are registered on AgricPlatform with K Y C {tier}. ' +
    'Your profile is {percent} percent complete.',
  enrolment_line:
    'You are enrolled in {total} courses: {inProgress} in progress and {completed} completed.'
};

/**
 * Hausa (machine-assisted draft — pending native-speaker review).
 */
const ha: Record<IvrPromptKey, string> = {
  welcome: 'Barka da zuwa sabis na murya na AgricPlatform.',
  main_menu:
    'Danna 1 don farashin kayayyaki. Danna 2 don shawarar shuka. ' +
    'Danna 3 don matsayin rajistarku. Danna 4 don matsayin kwasa-kwasanku. ' +
    'Danna 6 don hasashen yanayi. Danna 7 don canza harshe. ' +
    'Danna 9 don maimaita wannan menu. Danna 0 don magana da wakili.',
  invalid_choice: 'Yi hakuri, wannan zabi ba daidai ba ne.',
  no_input: 'Ba mu ji wani amsa ba.',
  too_many_attempts: 'Kuskure sau da yawa. Na gode da kiran AgricPlatform. Sai an jima.',
  goodbye: 'Na gode da kiran AgricPlatform. Sai an jima.',
  no_prices: 'Babu farashin kasuwa a yanzu. Sake gwadawa an jima.',
  price_prompt: 'Zabi amfanin gona.',
  invalid_crop: 'Yi hakuri, wannan lambar amfanin gona ba ta cikin jeri ba.',
  no_advisory: 'Babu shawarar shuka a yanzu. Sake gwadawa an jima.',
  not_registered:
    'Ba a yi rajistar wannan lamba a AgricPlatform ba. ' +
    'Yi rajista ta menu U S S D ko app, saan nan sake kira.',
  no_courses: 'Ba ku da kwasa-kwasa tukuna.',
  escalation:
    'Jira mana yayin da muke hada ku da wakilin AgricPlatform. ' +
    'Idan babu wakili, za mu kiraye ku a wannan lamba.',
  main_menu_teller_suffix: 'Danna 5 don sabis na asusunku.',
  account_menu:
    'Sabis na asusu. Danna 1 don balankin ajiya. Danna 2 don balankin float na wakili. ' +
    'Danna 3 don biyan bashi na gaba. Danna 4 don matsayin V S L A naku. ' +
    'Danna 5 don matsayin voucher. Danna 9 don maimaita menu. Danna 0 don magana da wakili.',
  account_pin: 'Shigar da lambar sirri PIN digit 4.',
  pin_invalid_format: 'PIN dole ya zama digit 4 daidai.',
  language_menu:
    'Zabi harshenku. Danna 1 don Turanci. Danna 2 don Hausa. ' +
    'Danna 3 don Yoruba. Danna 4 don Igbo. Danna 5 don Naija Pidgin.',
  language_set: 'An saita harshe zuwa {language}.',
  weather_none:
    'Ba mu san wurin gonarku ba tukuna, don haka ba mu iya ba da hasashen yanayi ba. ' +
    'Sabunta bayananku ta menu U S S D ko app.',
  weather_line: 'Yanayi a {state}: digiri {temperature} celsius, {outlook}.',
  price_line: '{crop} yana {price} a kasuwar {market}, {state}. An rubuta a ranar {day}.',
  advisory_line: 'Shawarar shuka na baya-bayan nan: {title}. {summary}',
  registration_line:
    '{name}, kun yi rajista a AgricPlatform da K Y C {tier}. ' +
    'Bayananku sun cika kashi {percent} cikin dari.',
  enrolment_line:
    'Kun yi rajista a kwasa-kwasa {total}: {inProgress} ana ci gaba, {completed} an kammala.'
};

/**
 * Yoruba (machine-assisted draft — pending native-speaker review; tone marks
 * simplified for telephony TTS).
 */
const yo: Record<IvrPromptKey, string> = {
  welcome: 'Kaabo si ise ohun AgricPlatform.',
  main_menu:
    'Te 1 fun idiyele oja. Te 2 fun imoran lori ogbin. ' +
    'Te 3 fun ipo iforukosile re. Te 4 fun ipo koose re. ' +
    'Te 6 fun asotele oju ojo. Te 7 lati yi ede pada. ' +
    'Te 9 lati tun menu yii ka. Te 0 lati soro pelu asoju.',
  invalid_choice: 'Ma binu, asayan yen ko to.',
  no_input: 'A ko gbo ohun kankan.',
  too_many_attempts: 'Asise to poju. E seun pe i pe AgricPlatform. O da.',
  goodbye: 'E seun pe i pe AgricPlatform. O da.',
  no_prices: 'Ko si idiyele oja bayi. Gbiyanju leekansi.',
  price_prompt: 'Yan ogbin kan.',
  invalid_crop: 'Ma binu, nomba ogbin yen ko wa lori akojo.',
  no_advisory: 'Ko si imoran lori ogbin bayi. Gbiyanju leekansi.',
  not_registered:
    'A ko forukosile nomba yii lori AgricPlatform. ' +
    'Forukosile pelu menu U S S D tabi app, leyinna pe wa.',
  no_courses: 'O ko ni koose kankan sibe.',
  escalation:
    'Jowo duro nigba ti a n so o po pelu asoju AgricPlatform. ' +
    'Ti ko si asoju, a o pe o pada si nomba yii.',
  main_menu_teller_suffix: 'Te 5 fun ise akaunti re.',
  account_menu:
    'Ise akaunti. Te 1 fun balanse ifowopamo. Te 2 fun balanse float asoju. ' +
    'Te 3 fun sanwo gbese to nbo. Te 4 fun ipo V S L A re. ' +
    'Te 5 fun ipo voucher re. Te 9 lati tun menu ka. Te 0 lati soro pelu asoju.',
  account_pin: 'Te PIN aabo oninomba 4 re sii.',
  pin_invalid_format: 'PIN gbodo je oninomba 4 gan-an.',
  language_menu:
    'Yan ede re. Te 1 fun English. Te 2 don Hausa. ' +
    'Te 3 fun Yoruba. Te 4 fun Igbo. Te 5 fun Naija Pidgin.',
  language_set: 'A ti yan ede si {language}.',
  weather_none:
    'A ko mo ibi ti oko re wa sibe, nitorina a ko le fun o ni asotele oju ojo. ' +
    'Jowo se imudojuiwon profaili re pelu menu U S S D tabi app.',
  weather_line: 'Oju ojo ni {state}: ooru onidigiri {temperature} celsius, {outlook}.',
  price_line: '{crop} je {price} ni oja {market}, {state}. A gbasile ni ojo {day}.',
  advisory_line: 'Imoran lori ogbin tuntun: {title}. {summary}',
  registration_line:
    '{name}, o ti forukosile lori AgricPlatform pelu K Y C {tier}. ' +
    'Profaili re ti pari ogorun {percent}.',
  enrolment_line:
    'O forukosile koose {total}: {inProgress} n lo lowo, {completed} ti pari.'
};

/**
 * Igbo (machine-assisted draft — pending native-speaker review).
 */
const ig: Record<IvrPromptKey, string> = {
  welcome: 'Nnoo na oru olu AgricPlatform.',
  main_menu:
    'Pia 1 maka onu ahia ngwa ahia. Pia 2 maka ndumodu ihe ubi. ' +
    'Pia 3 maka onodu ndebanye aha gi. Pia 4 maka onodu koosi gi. ' +
    'Pia 6 maka amuma ihu igwe. Pia 7 iji gbanwee asusu. ' +
    'Pia 9 iji megharia menu a. Pia 0 iji kwurita onye nnochi anya.',
  invalid_choice: 'Ndo, nhoro ahụ ezighi ezi.',
  no_input: 'Anyi anughi ihe o bula.',
  too_many_attempts: 'Njehie otutu ugboro. Daalu maka ikpo AgricPlatform. Ka o di.',
  goodbye: 'Daalu maka ikpo AgricPlatform. Ka o di.',
  no_prices: 'Onu ahia adighi ugbu a. Nwaa ozo mgbe echi.',
  price_prompt: 'Horo ihe ubi.',
  invalid_crop: 'Ndo, nomba ihe ubi ahụ anaghi na ndeputa.',
  no_advisory: 'Ndumodu ihe ubi adighi ugbu a. Nwaa ozo mgbe echi.',
  not_registered:
    'Edebeyeghi nomba a na AgricPlatform. ' +
    'Debanye aha site na menu U S S D ma o bu app, wee kpoo ozo.',
  no_courses: 'I nwebeghi koosi o bula.',
  escalation:
    'Biko chere ka anyi jikoo gi na onye nnochi anya AgricPlatform. ' +
    'O buru na onye nnochi anya adighi, anyi ga-akpo gi na nomba a.',
  main_menu_teller_suffix: 'Pia 5 maka oru akauntu gi.',
  account_menu:
    'Oru akauntu. Pia 1 maka balanse nchekwa. Pia 2 maka balanse float onye nnochi anya. ' +
    'Pia 3 maka ikwu ugwo mgbazinye ozo. Pia 4 maka onodu V S L A gi. ' +
    'Pia 5 maka onodu voucher gi. Pia 9 iji megharia menu. Pia 0 iji kwurita onye nnochi anya.',
  account_pin: 'Tinye PIN nchekwa nomba 4 gi.',
  pin_invalid_format: 'PIN ga-abu nomba 4 kpomkwem.',
  language_menu:
    'Horo asusu gi. Pia 1 maka English. Pia 2 maka Hausa. ' +
    'Pia 3 maka Yoruba. Pia 4 maka Igbo. Pia 5 maka Naija Pidgin.',
  language_set: 'Ahoputala asusu {language}.',
  weather_none:
    'Anyi amatubeghi ebe ubi gi di, ya mere anyi enweghi ike inye gi amuma ihu igwe. ' +
    'Biko melite profailu gi site na menu U S S D ma o bu app.',
  weather_line: 'Ihu igwe na {state}: okpomoku ogugu {temperature} celsius, {outlook}.',
  price_line: '{crop} bu {price} na ahia {market}, {state}. Edekorọ na ubochi {day}.',
  advisory_line: 'Ndumodu ihe ubi kacha ohuru: {title}. {summary}',
  registration_line:
    '{name}, i debanyela aha na AgricPlatform na K Y C {tier}. ' +
    'Profailu gi zuru pasent {percent}.',
  enrolment_line:
    'I debanyela aha na koosi {total}: {inProgress} na-agu, {completed} agula.'
};

/**
 * Naija Pidgin (machine-assisted draft — pending native-speaker review).
 */
const pcm: Record<IvrPromptKey, string> = {
  welcome: 'Welcome to AgricPlatform voice service.',
  main_menu:
    'Press 1 for market price. Press 2 for crop advice. ' +
    'Press 3 for your registration status. Press 4 for your course status. ' +
    'Press 6 for weather forecast. Press 7 to change langwej. ' +
    'Press 9 to hear dis menu again. Press 0 to talk to agent.',
  invalid_choice: 'Sorry, dat choice no correct.',
  no_input: 'We no hear anything.',
  too_many_attempts: 'Too many wrong try. Thank you for calling AgricPlatform. Bye.',
  goodbye: 'Thank you for calling AgricPlatform. Bye.',
  no_prices: 'Market price no dey now. Try again later.',
  price_prompt: 'Pick one crop.',
  invalid_crop: 'Sorry, dat crop number no dey di list.',
  no_advisory: 'Crop advice no dey now. Try again later.',
  not_registered:
    'Dem never register dis number for AgricPlatform. ' +
    'Register first with di U S S D menu or di app, den call again.',
  no_courses: 'You never get any course yet.',
  escalation:
    'Abeg wait make we connect you to AgricPlatform agent. ' +
    'If no agent dey, we go call you back for dis number.',
  main_menu_teller_suffix: 'Press 5 for your account service.',
  account_menu:
    'Account service. Press 1 for your savings balance. Press 2 for your agent float balance. ' +
    'Press 3 for your next loan payment. Press 4 for your V S L A position. ' +
    'Press 5 for your voucher status. Press 9 to hear di menu again. Press 0 to talk to agent.',
  account_pin: 'Enter your 4 digit security PIN.',
  pin_invalid_format: 'Di PIN must be exactly 4 digits.',
  language_menu:
    'Pick your langwej. Press 1 for English. Press 2 for Hausa. ' +
    'Press 3 for Yoruba. Press 4 for Igbo. Press 5 for Naija Pidgin.',
  language_set: 'Langwej don set to {language}.',
  weather_none:
    'We no know your farm location yet, so we no fit give you weather forecast. ' +
    'Abeg update your profile with di U S S D menu or di app.',
  weather_line: 'Weather for {state}: {temperature} degrees celsius, {outlook}.',
  price_line: '{crop} na {price} for {market} market, {state}. Dem record am on {day}.',
  advisory_line: 'Latest crop advice: {title}. {summary}',
  registration_line:
    '{name}, you don register for AgricPlatform with K Y C {tier}. ' +
    'Your profile don reach {percent} percent.',
  enrolment_line:
    'You register for {total} courses: {inProgress} still dey go, {completed} don finish.'
};

export const IVR_PROMPTS: Record<IvrLanguageCode, Record<IvrPromptKey, string>> = {
  en,
  ha,
  yo,
  ig,
  pcm
};

/** Prompt lookup with English fallback; unknown languages fall back too. */
export function ivrT(lang: string | undefined, key: IvrPromptKey): string {
  const table = IVR_PROMPTS[lang as IvrLanguageCode] ?? en;
  return table[key] ?? en[key];
}

/** Interpolates {placeholders} from vars; unknown placeholders stay literal. */
export function ivrRender(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => vars[name] ?? match);
}

/** Convenience: ivrT + ivrRender in one call. */
export function ivrText(
  lang: string | undefined,
  key: IvrPromptKey,
  vars: Record<string, string> = {}
): string {
  return ivrRender(ivrT(lang, key), vars);
}
