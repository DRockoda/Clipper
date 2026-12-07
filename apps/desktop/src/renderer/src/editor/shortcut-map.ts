/**
 * Customizable keyboard shortcuts. The key handler (shortcuts.ts) is written against the default
 * keys; a remap translates what was pressed back into the default combination of the command the
 * user bound it to, so the handler itself never changes. Pure, so it's tested without a browser.
 */

export interface Combo {
  /** KeyboardEvent.code, e.g. "KeyS", "Comma", "ArrowLeft". */
  code: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

/** What a key is called in the shortcut list and in saved settings, and the code behind it. */
const NAMED: Array<[string, string]> = [
  ['Space', 'Space'],
  [',', 'Comma'],
  ['.', 'Period'],
  ['=', 'Equal'],
  ['-', 'Minus'],
  ['\\', 'Backslash'],
  ['/', 'Slash'],
  ['[', 'BracketLeft'],
  [']', 'BracketRight'],
  [';', 'Semicolon'],
  ["'", 'Quote'],
  ['`', 'Backquote'],
  ['Delete', 'Delete'],
  ['Backspace', 'Backspace'],
  ['Home', 'Home'],
  ['End', 'End'],
  ['Enter', 'Enter'],
  ['Tab', 'Tab'],
  ['PageUp', 'PageUp'],
  ['PageDown', 'PageDown'],
  ['Esc', 'Escape'],
  ['←', 'ArrowLeft'],
  ['→', 'ArrowRight'],
  ['↑', 'ArrowUp'],
  ['↓', 'ArrowDown'],
];
const CODE_BY_NAME = new Map(NAMED);
const NAME_BY_CODE = new Map(NAMED.map(([name, code]) => [code, name]));

export function codeOfKey(name: string): string | null {
  const named = CODE_BY_NAME.get(name);
  if (named) return named;
  if (/^[A-Z]$/.test(name)) return `Key${name}`;
  if (/^[0-9]$/.test(name)) return `Digit${name}`;
  if (/^F([1-9]|1[0-2])$/.test(name)) return name;
  return null;
}

export function nameOfCode(code: string): string | null {
  const named = NAME_BY_CODE.get(code);
  if (named) return named;
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1]!;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1]!;
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  return null;
}

/** "Ctrl+Shift+S" → its parts. Null for text that isn't a key combination. */
export function parseCombo(text: string): Combo | null {
  const parts = text.split('+');
  // A "+" key would split into two empty parts; none of the keys we support is "+".
  const key = parts.pop();
  if (!key) return null;
  const code = codeOfKey(key);
  if (!code) return null;
  const combo: Combo = { code, ctrl: false, alt: false, shift: false };
  for (const p of parts) {
    if (p === 'Ctrl') combo.ctrl = true;
    else if (p === 'Alt') combo.alt = true;
    else if (p === 'Shift') combo.shift = true;
    else return null;
  }
  return combo;
}

export function formatCombo(c: Combo): string {
  const key = nameOfCode(c.code);
  if (!key) return '';
  return [c.ctrl ? 'Ctrl' : '', c.alt ? 'Alt' : '', c.shift ? 'Shift' : '', key].filter(Boolean).join('+');
}

/** Normal form of a combination ("Ctrl+Alt+Shift+Key"), or null when it can't be written that way. */
export function normalizeCombo(text: string): string | null {
  const c = parseCombo(text);
  return c ? formatCombo(c) || null : null;
}

export interface KeyLike {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** The combination a key press is, in its written form; null for a modifier alone or a key we don't name. */
export function comboOfEvent(e: KeyLike): string | null {
  return formatCombo({ code: e.code, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, shift: e.shiftKey }) || null;
}

export interface Remap {
  /** A combination the user chose → the default combination of the command it now triggers. */
  to: Map<string, Combo>;
  /** Default combinations that were moved away and now do nothing. */
  freed: Set<string>;
}

/**
 * `overrides` maps a command id to the combination the user chose; `defaults` maps the id to its
 * default combination. Entries for unknown ids or unreadable combinations are ignored.
 */
export function buildRemap(overrides: Record<string, string>, defaults: ReadonlyMap<string, string>): Remap {
  const to = new Map<string, Combo>();
  const freed = new Set<string>();
  for (const [id, chosen] of Object.entries(overrides)) {
    const def = defaults.get(id);
    const target = def ? parseCombo(def) : null;
    const user = normalizeCombo(chosen);
    if (!def || !target || !user || user === def) continue;
    to.set(user, target);
    freed.add(def);
  }
  // A freed combination that another command now uses is not "nothing": it was reassigned.
  for (const used of to.keys()) freed.delete(used);
  return { to, freed };
}

/** What to do with a key press: handle it as the default combination `combo`, ignore it, or leave it alone. */
export function remapEvent(remap: Remap, e: KeyLike): { combo: Combo } | 'ignore' | null {
  const text = comboOfEvent(e);
  if (!text) return null;
  const target = remap.to.get(text);
  if (target) return { combo: target };
  return remap.freed.has(text) ? 'ignore' : null;
}
