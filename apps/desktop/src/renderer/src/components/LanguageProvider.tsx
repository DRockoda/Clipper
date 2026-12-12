import { TranslateProvider } from '@clipper/ui';
import { useMemo, type ReactNode } from 'react';
import { translate, useLanguage } from '../state/i18n';

/** Gives every button, menu, tooltip and label in the shared UI the chosen language. */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const language = useLanguage((s) => s.language);
  const t = useMemo(() => (text: string) => translate(language, text), [language]);
  return <TranslateProvider value={t}>{children}</TranslateProvider>;
}
