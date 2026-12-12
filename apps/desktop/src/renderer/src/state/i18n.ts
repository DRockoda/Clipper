import { create } from 'zustand';
import { ES } from '../i18n/es';
import { FR } from '../i18n/fr';
import { HI } from '../i18n/hi';
import { PT } from '../i18n/pt';

/** The languages the interface can be shown in. English is the source: other languages list their own wording for it. */
export type Language = 'en' | 'es' | 'hi' | 'fr' | 'pt';

export const LANGUAGES: Array<{ id: Language; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Español' },
  { id: 'hi', label: 'हिन्दी' },
  { id: 'fr', label: 'Français' },
  { id: 'pt', label: 'Português' },
];

const KEY = 'clipper.language';
const DICTIONARIES: Record<Language, Record<string, string>> = { en: {}, es: ES, hi: HI, fr: FR, pt: PT };

function load(): Language {
  const saved = localStorage.getItem(KEY);
  if (LANGUAGES.some((l) => l.id === saved)) return saved as Language;
  // First run: the language of Windows, when it is one of ours.
  const system = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return LANGUAGES.some((l) => l.id === system) ? (system as Language) : 'en';
}

export const useLanguage = create<{ language: Language }>(() => ({ language: load() }));

export function applyLanguage(language: Language = useLanguage.getState().language): void {
  document.documentElement.lang = language;
}

export function setLanguage(language: Language): void {
  localStorage.setItem(KEY, language);
  useLanguage.setState({ language });
  applyLanguage(language);
}

/** The text in the chosen language. `{name}` placeholders are filled from `vars`; unknown text stays English. */
export function translate(language: Language, text: string, vars?: Record<string, string | number>): string {
  const out = DICTIONARIES[language][text] ?? text;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : out;
}

export type Translate = (text: string, vars?: Record<string, string | number>) => string;

/** `t('Settings')` for a component: it draws again when the language changes. */
export function useT(): Translate {
  const language = useLanguage((s) => s.language);
  return (text, vars) => translate(language, text, vars);
}
