import { describe, expect, it } from 'vitest';
import { createShort, newTextItem, newVideoItem } from './project';
import { registerBuiltins, textAnimationDef } from './registry';
import { cardDef, defaultCardData } from './cards';
import { GRAPHIC_GROUPS, GRAPHIC_PRESETS, graphicItem } from './graphics';
import {
  headlineItem,
  HEADLINE_PRESETS,
  insertText,
  placementFor,
  PresetsFileSchema,
  safeArea,
  safeMaxWidth,
  TEXT_CATEGORIES,
  TEXT_PRESETS,
  textItemFromPreset,
} from './text-presets';

registerBuiltins();
const vertical = { width: 1080, height: 1920 };
const square = { width: 1080, height: 1080 };

describe('text placement', () => {
  it('keeps every placement inside the safe area of a vertical frame', () => {
    const s = safeArea(vertical);
    for (const id of ['top', 'upper-third', 'center', 'lower-third', 'bottom'] as const) {
      const p = placementFor(id, vertical);
      expect(p.x).toBe(0.5);
      expect(p.y).toBeGreaterThan(s.top);
      expect(p.y).toBeLessThan(1 - s.bottom);
    }
    expect(placementFor('top', vertical).y).toBeLessThan(placementFor('bottom', vertical).y);
    // Subtitles sit just above the app caption area.
    expect(placementFor('bottom', vertical).y).toBeGreaterThan(0.7);
  });

  it('narrows wrapping on vertical frames for the button column', () => {
    expect(safeMaxWidth(vertical)).toBeCloseTo(0.72);
    expect(safeMaxWidth(square)).toBeCloseTo(0.9);
  });
});

describe('text library', () => {
  it('has presets in every category, with known animations', () => {
    for (const c of TEXT_CATEGORIES) expect(TEXT_PRESETS.some((p) => p.category === c.id)).toBe(true);
    for (const p of TEXT_PRESETS) {
      for (const slot of ['in', 'out'] as const) {
        const a = p.animation?.[slot];
        if (a) expect(textAnimationDef(a.type)?.slots, `${p.id} ${slot}`).toContain(slot);
      }
      if (p.animation?.loop) expect(textAnimationDef(p.animation.loop.type)?.slots, p.id).toContain('loop');
    }
  });

  it('makes a placed, valid item from a preset', () => {
    const preset = TEXT_PRESETS.find((p) => p.id === 'sub-clean')!;
    const item = textItemFromPreset(preset, { start: 1_000_000, canvas: vertical, content: 'hello' });
    expect(item.content).toBe('hello');
    expect(item.start).toBe(1_000_000);
    expect(item.transform.y).toBe(placementFor('bottom', vertical).y);
    expect(item.style.maxWidth).toBeLessThanOrEqual(0.72);
    expect(item.style.font).toBe('Inter');
  });
});

describe('insertText', () => {
  it('uses the top video track when it is free', () => {
    const short = createShort();
    const text = newTextItem({ start: 0, duration: 1_000_000, content: 'Hi' });
    const r = insertText(short, text);
    expect(r.short.tracks[1]!.items.map((i) => i.id)).toEqual([text.id]);
  });

  it('adds a new top video track when text would land under a clip', () => {
    const short = createShort();
    short.tracks[1] = { ...short.tracks[1]!, items: [newVideoItem({ start: 0, duration: 2_000_000, mediaId: 'm', sourceIn: 0 })] };
    const text = newTextItem({ start: 500_000, duration: 1_000_000, content: 'Hi' });
    const r = insertText(short, text);
    expect(r.short.tracks).toHaveLength(5);
    expect(r.short.tracks[2]).toMatchObject({ kind: 'video', name: 'V3' });
    expect(r.short.tracks[2]!.items[0]!.id).toBe(text.id);
    // Audio tracks stay after the video tracks.
    expect(r.short.tracks.slice(3).every((t) => t.kind === 'audio')).toBe(true);
  });
});

describe('presets file', () => {
  it('fills defaults and rejects bad entries', () => {
    expect(PresetsFileSchema.parse({})).toEqual({ version: 1, effects: [], text: [] });
    const ok = PresetsFileSchema.parse({
      effects: [{ id: 'p', name: 'Punchy', effects: [{ type: 'punch-in', params: { amount: 1.2 } }] }],
    });
    expect(ok.effects[0]!.effects[0]!.enabled).toBe(true);
    expect(() => PresetsFileSchema.parse({ effects: [{ id: 'p', name: '', effects: [] }] })).toThrow();
  });
});

describe('headlines', () => {
  it('comes in several looks that each make a card text item', () => {
    expect(HEADLINE_PRESETS.length).toBeGreaterThanOrEqual(6);
    for (const h of HEADLINE_PRESETS) {
      const item = headlineItem(h, { start: 0, canvas: { width: 1080, height: 1920 } });
      expect(item.card?.kind).toBe('headline');
      expect(item.card?.data['variant']).toBe(h.data['variant']);
      expect(item.duration).toBeGreaterThan(0);
    }
    expect(new Set(HEADLINE_PRESETS.map((h) => h.id)).size).toBe(HEADLINE_PRESETS.length);
  });
});

describe('graphics', () => {
  it('has a card for every graphic, with its own look, and puts it on the timeline as one item', () => {
    expect(GRAPHIC_PRESETS.length).toBeGreaterThanOrEqual(15);
    expect(new Set(GRAPHIC_PRESETS.map((g) => g.id)).size).toBe(GRAPHIC_PRESETS.length);
    for (const g of GRAPHIC_PRESETS) {
      expect(cardDef(g.kind)).toBeDefined();
      expect(GRAPHIC_GROUPS.some((x) => x.id === g.group)).toBe(true);
      const item = graphicItem(g, { start: 0, canvas: { width: 1080, height: 1920 } });
      expect(item.card?.kind).toBe(g.kind);
      expect(item.duration).toBe(g.duration);
    }
  });

  it('gives each graphic of one kind a different look, so no two tiles are the same picture', () => {
    const looks = GRAPHIC_PRESETS.map((g) => JSON.stringify([g.kind, { ...defaultCardData(g.kind), ...g.data }]));
    expect(new Set(looks).size).toBe(looks.length);
  });

  it('keeps the text styles distinct: no two share a font, weight, size, colour and animation', () => {
    const seen = new Set<string>();
    for (const p of TEXT_PRESETS) {
      const s = p.style;
      const key = JSON.stringify([
        s.font,
        s.weight,
        s.size,
        s.color,
        s.uppercase,
        s.italic,
        !!s.box,
        s.strokes?.length ?? 0,
        p.animation?.in?.type,
      ]);
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });
});
