/**
 * Agronomy advisory message catalogs (wave AG2): localized farmer-facing
 * strings for THI heat-stress, spray windows, UAV verdicts, pest severity
 * and irrigation advice. Delivery channels (USSD, SMS, voice, web, mobile)
 * request a locale; the API keeps a single catalog so every channel speaks
 * the same words.
 *
 * TRANSLATION HONESTY: ha/yo/ig/pcm strings are v1 working translations
 * pending native-speaker/agronomist review (same posture as the planting
 * pulse templates). English is the reference; unknown locales and missing
 * keys fall back to English. Strings stay short and idiom-free so they
 * survive 182-character USSD and 160-character SMS budgets.
 */

export const AGRONOMY_MESSAGE_LOCALES = ['en', 'ha', 'yo', 'ig', 'pcm'] as const;
export type AgronomyMessageLocale = (typeof AGRONOMY_MESSAGE_LOCALES)[number];

export const AGRONOMY_TRANSLATION_REVIEW = 'pending_native_review_v1';

/** Resolve a raw query value to a supported locale (default en). */
export function resolveAgronomyLocale(raw: string | undefined | null): AgronomyMessageLocale {
  const key = (raw ?? '').trim().toLowerCase();
  return (AGRONOMY_MESSAGE_LOCALES as readonly string[]).includes(key)
    ? (key as AgronomyMessageLocale)
    : 'en';
}

type MessageKey =
  | 'thi.none'
  | 'thi.minor'
  | 'thi.moderate'
  | 'thi.severe'
  | 'thi.critical'
  | 'spray.good'
  | 'spray.marginal'
  | 'spray.poor'
  | 'uav.fly'
  | 'uav.marginal'
  | 'uav.no-fly'
  | 'pest.low'
  | 'pest.moderate'
  | 'pest.high'
  | 'irrigation.needed'
  | 'irrigation.notNeeded'
  | 'basis.live'
  | 'basis.stub';

const EN: Record<MessageKey, string> = {
  'thi.none': 'No heat stress. Animals are comfortable.',
  'thi.minor': 'Mild heat stress. Give shade and plenty of water.',
  'thi.moderate': 'Heat stress rising. Move animals to shade; wet the pen floor.',
  'thi.severe': 'Severe heat stress. Cool animals now; do not transport them.',
  'thi.critical': 'Dangerous heat. Emergency cooling; call a vet for weak animals.',
  'spray.good': 'Good spraying conditions today.',
  'spray.marginal': 'Spray with care; wind or heat may reduce effect.',
  'spray.poor': 'Do not spray today; rain or wind will waste it.',
  'uav.fly': 'Conditions are safe for spray-drone flight.',
  'uav.marginal': 'Fly with caution; check wind before each pass.',
  'uav.no-fly': 'Do not fly the spray drone today.',
  'pest.low': 'Pest risk is low. Keep scouting weekly.',
  'pest.moderate': 'Pest risk is building. Scout this crop within 2 days.',
  'pest.high': 'Pest damage stage is near. Scout now and treat if seen.',
  'irrigation.needed': 'This crop needs {litres} litres of water per hectare this week.',
  'irrigation.notNeeded': 'Expected rain covers this crop’s water need.',
  'basis.live': 'Live forecast',
  'basis.stub': 'Demo data'
};

const HA: Record<MessageKey, string> = {
  'thi.none': 'Babu matsalar zafi. Dabbobi suna da kwanciyar hankali.',
  'thi.minor': 'Zafi ya fara damun dabbobi. Ka samar da inuwa da ruwa mai yawa.',
  'thi.moderate': 'Zafi yana ƙaruwa. Ka kai dabbobi inuwa; ka jika ƙasan rumfa.',
  'thi.severe': 'Munanan zafi. Ka sanyaya dabbobi yanzu; kada ka safarar da su.',
  'thi.critical': 'Zafi mai hadari. Ka yi sanyaya gaggawa; ka kira likitan dabbobi.',
  'spray.good': 'Yau yanayi yayi kyau don fesa magani.',
  'spray.marginal': 'Ka fesa da hankali; iska ko zafi na iya rage amfani.',
  'spray.poor': 'Kada ka fesa yau; ruwa ko iska zai ɓata maganin.',
  'uav.fly': 'Yanayi yayi kyau don tashin jirgin fesa.',
  'uav.marginal': 'Ka tashi da hankali; ka duba iska kafin kowane zagaye.',
  'uav.no-fly': 'Kada ka tashi jirgin fesa yau.',
  'pest.low': 'Barazanar kwari ta yi ƙasa. Ka ci gaba da dubawa mako-mako.',
  'pest.moderate': 'Barazanar kwari tana ƙaruwa. Ka duba wannan amfanin cikin kwanaki 2.',
  'pest.high': 'Lokacin ɓarnar kwari ya kusa. Ka duba yanzu ka yi magani idan ka ga su.',
  'irrigation.needed': 'Wannan amfanin yana buƙatar lita {litres} na ruwa a kowace hectare mako nan.',
  'irrigation.notNeeded': 'Ruqan da ake sa rai zai ishe wannan amfanin.',
  'basis.live': 'Hasashe na kai tsaye',
  'basis.stub': 'Bayanai na gwaji'
};

const YO: Record<MessageKey, string> = {
  'thi.none': 'Ko si wahala ooru. Awon eranko wa ni itura.',
  'thi.minor': 'Ooru die n damu eranko. Fun won ni boji ati omi to.',
  'thi.moderate': 'Ooru n le si. Gbe eranko lo si boji; da omi si ile ago.',
  'thi.severe': 'Ooru buruju. Tutu awon eranko nisinsiyi; ma gbe won lo irinna.',
  'thi.critical': 'Ooru ewu. Tutu pelu kiakia; pe onisegun eranko fun alailera.',
  'spray.good': 'Oni dara fun sisan oogun.',
  'spray.marginal': 'Si oogun pelu ogbon; afefe tabi ooru le din ipa ku.',
  'spray.poor': 'Ma si oogun loni; ojo tabi afefe ma ba a je.',
  'uav.fly': 'Oni dara fun fifuranda ero sisan oogun.',
  'uav.marginal': 'Furanda pelu isora; wo afefe kafin ikopa kookan.',
  'uav.no-fly': 'Ma furanda ero sisan oogun loni.',
  'pest.low': 'Ewu kokoro kere. Ma wo o ni ose-ose.',
  'pest.moderate': 'Ewu kokoro n po si. Wo ogbin yi laarin ojo meji.',
  'pest.high': 'Igba iparun kokoro ti de. Wo o bayi, si oogun ti o ba ri won.',
  'irrigation.needed': 'Ogbin yi nilo lita {litres} omi fun hectare kokan ni ose yi.',
  'irrigation.notNeeded': 'Ojo ti a reti yoo to ogbin yi.',
  'basis.live': 'Asotele laaye',
  'basis.stub': 'Data idanwo'
};

const IG: Record<MessageKey, string> = {
  'thi.none': 'Enweghi nsogbu okpomọkụ. Anụmanụ dị jụụ.',
  'thi.minor': 'Okpomọkụ malitere ichọpụta anụmanụ. Nye ha onyinyo na mmiri ọtụtụ.',
  'thi.moderate': 'Okpomọkụ na-arị. Kpọga anụmanụ n’onyinyo; mịrị ala ụlọ ha.',
  'thi.severe': 'Okpomọkụ dị njọ. Jụụ anụmanụ ugbu a; adọgharịla ha.',
  'thi.critical': 'Okpomọkụ dị ịrịba ama. Jụụ ngwa ngwa; kpọọ dọkịta anụmanụ.',
  'spray.good': 'Taa dị mma maka ịfesa ọgwụ.',
  'spray.marginal': 'Fesa n’ikanam; ikuku ma ọ bụ okpomọkụ nwere ike belata ike ya.',
  'spray.poor': 'Afesala taa; mmiri ozuzo ma ọ bụ ikuku ga-emefu ya.',
  'uav.fly': 'Ụbọchị dị mma maka ịfega ụgbọ elu ịfesa ọgwụ.',
  'uav.marginal': 'Fee n’ikanam; lelee ikuku tupu ọ bụla gafee.',
  'uav.no-fly': 'Efeghe ụgbọ elu ịfesa ọgwụ taa.',
  'pest.low': 'Ihe ize ndụ ahụhụ dị ala. Na-ele anya kwa izu.',
  'pest.moderate': 'Ihe ize ndụ ahụhụ na-arị. Lelee ọkụkụ a n’ime ụbọchị 2.',
  'pest.high': 'Oge mmebi ahụhụ adịlarị nso. Lelee ugbu a, gwọọ ọ bụrụ na ị hụ ha.',
  'irrigation.needed': 'Ọkụkụ a chọrọ lita {litres} mmiri maka hectare ọ bụla n’izu a.',
  'irrigation.notNeeded': 'Mmiri ozuzo a tụrụ anya ga-ezuru ọkụkụ a.',
  'basis.live': 'Amụma dị ndụ',
  'basis.stub': 'Data nnwale'
};

const PCM: Record<MessageKey, string> = {
  'thi.none': 'Heat no dey disturb animals. Dem dey alright.',
  'thi.minor': 'Small heat dey worry animals. Give dem shade and plenty water.',
  'thi.moderate': 'Heat dey rise. Carry animals go shade; pour water for pen floor.',
  'thi.severe': 'Heat don bad. Cool animals now; no carry dem travel.',
  'thi.critical': 'Danger heat. Cool dem quick quick; call vet for weak animals.',
  'spray.good': 'Today weather good to spray medicine.',
  'spray.marginal': 'Spray with care; wind or heat fit reduce di power.',
  'spray.poor': 'No spray today; rain or wind go waste am.',
  'uav.fly': 'Weather dey okay to fly spray drone.',
  'uav.marginal': 'Fly with care; check wind before every pass.',
  'uav.no-fly': 'No fly spray drone today.',
  'pest.low': 'Pest danger dey low. Keep dey check every week.',
  'pest.moderate': 'Pest danger dey build. Check dis crop within 2 days.',
  'pest.high': 'Pest damage time don near. Check now and treat if you see dem.',
  'irrigation.needed': 'Dis crop need {litres} litres of water per hectare dis week.',
  'irrigation.notNeeded': 'Di rain wey dey come go do dis crop.',
  'basis.live': 'Live forecast',
  'basis.stub': 'Demo data'
};

const CATALOGS: Record<AgronomyMessageLocale, Record<MessageKey, string>> = {
  en: EN,
  ha: HA,
  yo: YO,
  ig: IG,
  pcm: PCM
};

/** Look up a message with interpolation; always falls back to English. */
export function agronomyMessage(
  locale: AgronomyMessageLocale,
  key: MessageKey,
  vars?: Record<string, string | number>
): string {
  let text = CATALOGS[locale][key] ?? EN[key];
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return text;
}
