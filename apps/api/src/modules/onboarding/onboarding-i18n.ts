import type { LanguageCode } from '@agric-platform/shared';

/**
 * Wave AG11: onboarding notification strings in the five platform
 * languages (English, Hausa, Yoruba, Igbo, Nigerian Pidgin).
 *
 * Provenance: pending_native_review_v1 — drafted by the product team,
 * awaiting native-speaker review before being presented as final. Tone
 * marks are simplified where they risk rendering issues on low-end
 * devices. Non-English templates keep the platform name and role codes
 * in English on purpose: those are brand/system nouns members already
 * see untranslated in every channel.
 */
export const ONBOARDING_PROVENANCE = 'pending_native_review_v1';

export type OnboardingPromptKey =
  | 'welcome_title'
  | 'welcome_body'
  | 'role_granted_title'
  | 'role_granted_body';

export const ONBOARDING_PROMPTS: Record<LanguageCode, Record<OnboardingPromptKey, string>> = {
  en: {
    welcome_title: 'Welcome to AgricPlatform',
    welcome_body:
      'Welcome, {name}. Your {role} account is ready. Verify your phone and complete your profile to unlock market prices, buyers, credit and training.',
    role_granted_title: 'New role on AgricPlatform',
    role_granted_body:
      'An administrator has given you the {roles} role. Sign in to open your new tools and finish the onboarding checklist.'
  },
  ha: {
    welcome_title: 'Barka da zuwa AgricPlatform',
    welcome_body:
      'Barka da zuwa, {name}. Asusunka na {role} ya shirya. Tabbatar da lambar wayarka kuma cika bayanan kaifi don samun farashin kasuwa, masu saye, bashi da horo.',
    role_granted_title: 'Sabon matsayi a AgricPlatform',
    role_granted_body:
      'Gudanarwa ta ba ka matsayin {roles}. Shiga don bude sababbin kayan aikinka kuma kammala jerin shiga.'
  },
  yo: {
    welcome_title: 'Kaabo si AgricPlatform',
    welcome_body:
      'Kaabo, {name}. Akanti {role} re ti setan. Fowo si nomba ero ibanisoro re ki o si pari profaili re lati gba idiyele oja, awon olura, gbese ati eko.',
    role_granted_title: 'Ipo tuntun lori AgricPlatform',
    role_granted_body:
      'Oludari ti fun ni ipo {roles}. Wole lati lo awon irinse tuntun re ati lati pari atokale wiwle sile.'
  },
  ig: {
    welcome_title: 'Nnoo na AgricPlatform',
    welcome_body:
      'Nnoo, {name}. Akauntu {role} gi di njikere. Kwenye nomba ekwenti gi wee mezue profailu gi iji nweta onuahia ahia, ndi na-azuta, ugwo na ozuzu.',
    role_granted_title: 'Okwa ohuru na AgricPlatform',
    role_granted_body:
      'Onye nchikwa enyela gi okwa {roles}. Banye iji mepee ngwa ohuru gi wee mezue ndeputa ntinye gi.'
  },
  pcm: {
    welcome_title: 'Welcome to AgricPlatform',
    welcome_body:
      'Welcome, {name}. Your {role} account don ready. Verify your phone number and complete your profile to open market prices, buyers, credit and training.',
    role_granted_title: 'New role for AgricPlatform',
    role_granted_body:
      'Admin don give you the {roles} role. Sign in to see your new tools and finish the onboarding checklist.'
  }
};

/** English fallback keeps unknown/unsupported codes safe. */
export function onboardingT(lang: string, key: OnboardingPromptKey): string {
  const table = ONBOARDING_PROMPTS[lang as LanguageCode] ?? ONBOARDING_PROMPTS.en;
  return table[key] ?? ONBOARDING_PROMPTS.en[key];
}

/** Minimal {slot} interpolation; unknown slots are left visible. */
export function onboardingRender(template: string, slots: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => slots[name] ?? match);
}

export function onboardingText(
  lang: string,
  key: OnboardingPromptKey,
  slots: Record<string, string>
): string {
  return onboardingRender(onboardingT(lang, key), slots);
}

/** Display form of a role code inside notification text. */
export function roleLabel(role: string): string {
  return role.replace(/_/g, ' ');
}
