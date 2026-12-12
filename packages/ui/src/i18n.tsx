import { Children, createContext, useContext, type ReactNode } from 'react';

/** Turns the app's English wording into the chosen language. The app provides it; without one, text stays as written. */
export type Translator = (text: string) => string;

const TranslateContext = createContext<Translator>((text) => text);

export const TranslateProvider = TranslateContext.Provider;

/** The translator in use: `const t = useTranslator(); t('Close')`. */
export function useTranslator(): Translator {
  return useContext(TranslateContext);
}

/**
 * Translates the plain text in `node` (a string, or the strings in a list of children); elements are left as they are.
 * Text that is not in the dictionary comes back unchanged.
 */
export function useTx(): (node: ReactNode) => ReactNode {
  const t = useContext(TranslateContext);
  return (node) => {
    if (typeof node === 'string') return t(node);
    if (Array.isArray(node)) return Children.map(node, (c) => (typeof c === 'string' ? t(c) : c));
    return node;
  };
}
