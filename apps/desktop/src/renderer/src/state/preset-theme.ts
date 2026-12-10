import { activeShort } from './editor';
import { allTemplates, applyTemplateToShort, framedTemplateOf, shortValues, startingValues } from './templates';

/** Every look has a light and a dark version. */
export type PresetTheme = 'light' | 'dark';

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

/** True when the Presets list shows the template: the light twin of a look, and templates that have no twin. */
export function shownInGallery(t: { tags: string[] }): boolean {
  return themeOfTemplate(t) !== 'dark';
}

/** Swaps the look on the short for its twin in the other theme. The words the user typed stay. */
export function swapPresetTheme(theme: PresetTheme): void {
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
