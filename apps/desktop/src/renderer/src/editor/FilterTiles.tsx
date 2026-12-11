import { AUDIO_FILTERS, effectDef } from '@clipper/core';
import { useContent } from '../state/content';
import { activeShort, applyLook, applySoundFilter, useEditor } from '../state/editor';
import { shortTime } from '../state/playback';
import { FILTER_DRAG_TYPE, SOUND_FILTER_DRAG_TYPE } from './drag-types';
import { filterPainter } from './previews/painters';
import { PreviewTile } from './previews/PreviewTile';
import { effectSound, type SoundPicture } from './previews/sound';
import { SoundTile } from './previews/SoundTile';

/**
 * The colour filters and the sound's tone filters, the first group of the Effects list. Unlike other effects there is one
 * filter at a time per clip, and "None" takes it off.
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

const playhead = (): number => {
  const short = activeShort();
  return short ? shortTime(short.id) : 0;
};

/** The filter of the first picked clip of that kind, to ring its tile: undefined with none picked, null for no filter. */
function useCurrent(kind: 'video' | 'audio'): string | null | undefined {
  return useEditor((s) => {
    const picked = activeShort(s)
      ?.tracks.flatMap((t) => t.items)
      .find((i) => i.type === kind && s.selection.includes(i.id));
    if (!picked || (picked.type !== 'video' && picked.type !== 'audio')) return undefined;
    const filter = picked.effects.find((e) => e.type === (kind === 'video' ? 'filter' : 'audio-filter') && e.enabled);
    return filter ? String(filter.params['preset']) : null;
  });
}

export function ColourFilterTiles({ looks }: { looks: readonly FilterChoice[] }) {
  const current = useCurrent('video');
  return (
    <>
      <PreviewTile
        name="None"
        description="No filter"
        label="Remove the filter"
        paint={filterPainter(null)}
        active={current === null}
        onAdd={() => applyLook(null, playhead())}
      />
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
          onAdd={() => applyLook(l.value, playhead())}
        />
      ))}
    </>
  );
}

/** Kept per tone, so a tile isn't redrawn every time the list renders. */
const tones = new Map<string, () => Promise<SoundPicture>>();

function toneSound(preset: string | null): () => Promise<SoundPicture> {
  const key = preset ?? '';
  let hit = tones.get(key);
  if (!hit) {
    hit = () => effectSound(preset ? [{ type: 'audio-filter', params: { preset, intensity: 1 } }] : []);
    tones.set(key, hit);
  }
  return hit;
}

export function ToneFilterTiles({ tones: list }: { tones: readonly FilterChoice[] }) {
  const current = useCurrent('audio');
  return (
    <>
      <SoundTile
        name="None"
        description="The sound as it is"
        label="Remove the sound filter"
        sound={toneSound(null)}
        active={current === null}
        onAdd={() => applySoundFilter(null, playhead())}
      />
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
          onAdd={() => applySoundFilter(t.value, playhead())}
        />
      ))}
    </>
  );
}
