import { create } from 'zustand';
import { activeShort } from './editor';
import { allTemplates, applyTemplateToShort, framedTemplateOf, shortValues, startingValues } from './templates';

/** Which half of the looks the Presets list shows: every look has a light and a dark version. */
export type PresetTheme = 'light' | 'dark';

const KEY = 'clipper.presetTheme';

function stored(): PresetTheme {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export const usePresetTheme = create<{ theme: PresetTheme }>(() => ({ theme: stored() }));

/** The look a template is the light or dark twin of: "post-x-light" and "post-x-dark" share "post-x", "hook-viral" and "hook-viral-light" share "hook-viral". */
export function familyOf(id: string): string {
  return id.replace(/-(light|dark)$/, '');
}

/** Which theme a template is in, or null for one that has no twin (the user's own, say). */
export function themeOfTemplate(t: { tags: string[] }): PresetTheme | null {
  if (t.tags.includes('light mode')) return 'light';
  if (t.tags.includes('dark mode')) return 'dark';
  return null;
}

/** True when the template is shown for this theme (a template with no theme shows under both). */
export function shownIn(t: { tags: string[] }, theme: PresetTheme): boolean {
  const own = themeOfTemplate(t);
  return own === null || own === theme;
}

/**
 * Switches the Presets list to light or dark. A look that is on the short is swapped for its twin in the other theme, and the
 * words the user typed stay.
 */
export function setPresetTheme(theme: PresetTheme): void {
  usePresetTheme.setState({ theme });
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* the choice just isn't remembered */
  }
  const short = activeShort();
  const on = framedTemplateOf(short);
  if (!short || !on || themeOfTemplate(on) === null || themeOfTemplate(on) === theme) return;
  const twin = allTemplates().find((t) => familyOf(t.id) === familyOf(on.id) && t.id !== on.id && themeOfTemplate(t) === theme);
  if (!twin) return;
  const { theme: _theme, 'bg-color': _bg, ...kept } = shortValues(short, on);
  void _theme;
  void _bg;
  const keep = Object.fromEntries(Object.entries(kept).filter(([k]) => twin.slots.some((s) => s.id === k)));
  applyTemplateToShort(twin, { ...startingValues(twin), ...keep });
}
