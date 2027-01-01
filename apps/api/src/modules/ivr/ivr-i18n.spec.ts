import { describe, expect, it } from 'vitest';
import {
  IVR_LANGUAGE_OPTIONS,
  IVR_PROMPTS,
  ivrRender,
  ivrT,
  ivrText,
  type IvrLanguageCode,
  type IvrPromptKey
} from './ivr-i18n.js';

describe('IVR prompt tables (wave AG10)', () => {
  it('covers every prompt key in every language', () => {
    const keys = Object.keys(IVR_PROMPTS.en) as IvrPromptKey[];
    expect(keys.length).toBeGreaterThan(20);
    for (const lang of Object.keys(IVR_PROMPTS) as IvrLanguageCode[]) {
      for (const key of keys) {
        expect(IVR_PROMPTS[lang][key], `${lang}.${key}`).toBeTruthy();
      }
    }
  });

  it('offers exactly the five platform languages', () => {
    expect(IVR_LANGUAGE_OPTIONS.map((option) => option.code)).toEqual(['en', 'ha', 'yo', 'ig', 'pcm']);
  });

  it('falls back to English for unknown languages and keys stay literal-safe', () => {
    expect(ivrT('zz', 'welcome')).toBe(IVR_PROMPTS.en.welcome);
    expect(ivrT(undefined, 'goodbye')).toBe(IVR_PROMPTS.en.goodbye);
  });

  it('interpolates slots and leaves unknown placeholders literal', () => {
    expect(ivrRender('Weather for {state}: {temperature}', { state: 'Kano', temperature: '31' })).toBe(
      'Weather for Kano: 31'
    );
    expect(ivrRender('Hi {name}', {})).toBe('Hi {name}');
  });

  it('renders sentence templates in the caller language', () => {
    expect(ivrText('ha', 'weather_line', { state: 'Kano', temperature: '31', outlook: 'Rana' })).toContain(
      'Yanayi a Kano'
    );
    expect(ivrText('pcm', 'language_set', { language: 'Hausa' })).toBe('Langwej don set to Hausa.');
  });

  it('keeps the English slot templates byte-stable (regression lock)', () => {
    expect(IVR_PROMPTS.en.price_line).toBe('{crop} is {price} at {market} market, {state}. Recorded on {day}.');
    expect(IVR_PROMPTS.en.registration_line).toContain('K Y C {tier}');
  });
});
