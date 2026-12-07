import { describe, expect, it } from 'vitest';
import { buildRemap, comboOfEvent, formatCombo, normalizeCombo, parseCombo, remapEvent } from './shortcut-map';

const key = (code: string, mods: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({
  code,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

describe('shortcut combinations', () => {
  it('parses and writes the combinations used in the shortcut list', () => {
    for (const text of ['Ctrl+Shift+S', 'Space', 'K', ',', 'Shift+1', 'Shift+←', 'Home', 'Esc', 'Delete', '\\', 'Ctrl+Alt+Shift+F5']) {
      const c = parseCombo(text);
      expect(c, text).not.toBeNull();
      expect(formatCombo(c!)).toBe(text);
    }
  });

  it('rejects nonsense', () => {
    expect(parseCombo('')).toBeNull();
    expect(parseCombo('Ctrl+')).toBeNull();
    expect(parseCombo('Ctrl+Banana')).toBeNull();
    expect(parseCombo('Super+K')).toBeNull();
    expect(normalizeCombo('Shift+Ctrl+K')).toBe('Ctrl+Shift+K');
  });

  it('names a key press the same way', () => {
    expect(comboOfEvent(key('KeyK', { ctrlKey: true }))).toBe('Ctrl+K');
    expect(comboOfEvent(key('KeyK', { metaKey: true, shiftKey: true }))).toBe('Ctrl+Shift+K');
    expect(comboOfEvent(key('ShiftLeft', { shiftKey: true }))).toBeNull();
    expect(comboOfEvent(key('Comma'))).toBe(',');
  });
});

describe('remap', () => {
  const defaults = new Map([
    ['split', 'Ctrl+K'],
    ['razor', 'C'],
    ['snapping', 'S'],
  ]);

  it('is empty without overrides', () => {
    const r = buildRemap({}, defaults);
    expect(remapEvent(r, key('KeyK', { ctrlKey: true }))).toBeNull();
  });

  it('turns the chosen key into the default one and frees the old key', () => {
    const r = buildRemap({ split: 'Ctrl+B' }, defaults);
    expect(remapEvent(r, key('KeyB', { ctrlKey: true }))).toEqual({ combo: { code: 'KeyK', ctrl: true, alt: false, shift: false } });
    expect(remapEvent(r, key('KeyK', { ctrlKey: true }))).toBe('ignore');
    expect(remapEvent(r, key('KeyC'))).toBeNull();
  });

  it('lets two commands swap keys', () => {
    const r = buildRemap({ razor: 'S', snapping: 'C' }, defaults);
    expect(remapEvent(r, key('KeyS'))).toEqual({ combo: { code: 'KeyC', ctrl: false, alt: false, shift: false } });
    expect(remapEvent(r, key('KeyC'))).toEqual({ combo: { code: 'KeyS', ctrl: false, alt: false, shift: false } });
  });

  it('ignores unknown ids, unreadable combinations and no-op changes', () => {
    const r = buildRemap({ nope: 'Ctrl+B', split: 'Banana', razor: 'C' }, defaults);
    expect(r.to.size).toBe(0);
    expect(r.freed.size).toBe(0);
  });
});
