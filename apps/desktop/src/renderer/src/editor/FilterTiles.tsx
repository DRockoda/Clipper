import { AUDIO_FILTERS, effectDef } from '@clipper/core';
import { useContent } from '../state/content';
import { activeShort, useEditor } from '../state/editor';
import { FILTER_DRAG_TYPE, SOUND_FILTER_DRAG_TYPE } from './drag-types';
import { filterPainter } from './previews/painters';
import { PreviewTile } from './previews/PreviewTile';
import { effectSound, type SoundPicture } from './previews/sound';
import { SoundTile } from './previews/SoundTile';

/**
 * The colour filters and the sound's tone filters, the first group of the Effects list. They are dragged onto a clip; unlike
 * other effects there is one filter at a time per clip, and it is taken off in the clip's properties.
 */

export interface FilterChoice {
  value: string;
  label: string;
}

/** Every colour look: the built-in ones and any a content pack brings. */
export function useColourLooks(): readonly FilterChoice[] {
  // Content packs bring their own looks, so the list is read again when they change.
  useContent((s) => s.revision);
  const preset = effectDef('filter')?.params.find((p) => p.key === 'preset');
  return preset?.type === 'select' ? preset.options : [];
}

export const toneChoices: readonly FilterChoice[] = AUDIO_FILTERS.map(([value, label]) => ({ value, label }));

/** The filter of the first picked clip of that kind, to ring its tile. */
function useCurrent(kind: 'video' | 'audio'): string | undefined {
  return useEditor((s) => {
    const picked = activeShort(s)
      ?.tracks.flatMap((t) => t.items)
      .find((i) => i.type === kind && s.selection.includes(i.id));
    if (!picked || (picked.type !== 'video' && picked.type !== 'audio')) return undefined;
    const filter = picked.effects.find((e) => e.type === (kind === 'video' ? 'filter' : 'audio-filter') && e.enabled);
    return filter ? String(filter.params['preset']) : undefined;
  });
}

export function ColourFilterTiles({ looks }: { looks: readonly FilterChoice[] }) {
  const current = useCurrent('video');
  return (
    <>
      {looks.map((l) => (
        <PreviewTile
          key={l.value}
          name={l.label}
          description={l.label}
          label={`Filter ${l.label}`}
          paint={filterPainter(l.value)}
          active={current === l.value}
          dragType={FILTER_DRAG_TYPE}
          dragValue={l.value}
        />
      ))}
    </>
  );
}

/** Kept per tone, so a tile isn't redrawn every time the list renders. */
const tones = new Map<string, () => Promise<SoundPicture>>();

function toneSound(preset: string): () => Promise<SoundPicture> {
  let hit = tones.get(preset);
  if (!hit) {
    hit = () => effectSound([{ type: 'audio-filter', params: { preset, intensity: 1 } }]);
    tones.set(preset, hit);
  }
  return hit;
}

export function ToneFilterTiles({ tones: list }: { tones: readonly FilterChoice[] }) {
  const current = useCurrent('audio');
  return (
    <>
      {list.map((t) => (
        <SoundTile
          key={t.value}
          name={t.label}
          description={t.label}
          label={`Sound filter ${t.label}`}
          sound={toneSound(t.value)}
          active={current === t.value}
          dragType={SOUND_FILTER_DRAG_TYPE}
          dragValue={t.value}
        />
      ))}
    </>
  );
}
