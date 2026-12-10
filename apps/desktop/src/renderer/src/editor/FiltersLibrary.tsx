import { AUDIO_FILTERS, effectDef } from '@clipper/core';
import { useContent } from '../state/content';
import { activeShort, applyLook, applySoundFilter, useEditor } from '../state/editor';
import { shortTime } from '../state/playback';
import { FILTER_DRAG_TYPE, SOUND_FILTER_DRAG_TYPE } from './drag-types';
import { SideSwitch, useLibrarySide } from './LibrarySide';
import { filterPainter } from './previews/painters';
import { PreviewTile } from './previews/PreviewTile';
import { effectSound, type SoundPicture } from './previews/sound';
import { SoundTile } from './previews/SoundTile';

const playhead = (): number => {
  const short = activeShort();
  return short ? shortTime(short.id) : 0;
};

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

/** The tone filters for sound, each as a waveform that can be heard. */
function SoundFilters() {
  const current = useEditor((s) => {
    const picked = activeShort(s)
      ?.tracks.flatMap((t) => t.items)
      .find((i) => i.type === 'audio' && s.selection.includes(i.id));
    if (!picked || picked.type !== 'audio') return undefined;
    const filter = picked.effects.find((e) => e.type === 'audio-filter' && e.enabled);
    return filter ? String(filter.params['preset']) : null;
  });
  return (
    <>
      <p className="mb-2 px-0.5 text-[11px] text-subtle">
        Hover to listen. Click to put it on the selected sound, or on the one at the playhead, or drag it onto a clip.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <SoundTile
          name="None"
          description="The sound as it is"
          label="Remove the sound filter"
          sound={toneSound(null)}
          active={current === null}
          onAdd={() => applySoundFilter(null, playhead())}
        />
        {AUDIO_FILTERS.map(([value, label]) => (
          <SoundTile
            key={value}
            name={label}
            description={label}
            label={`Sound filter ${label}`}
            sound={toneSound(value)}
            active={current === value}
            dragType={SOUND_FILTER_DRAG_TYPE}
            dragValue={value}
            onAdd={() => applySoundFilter(value, playhead())}
          />
        ))}
      </div>
    </>
  );
}

export function FiltersLibrary() {
  const side = useLibrarySide('filters');
  return (
    <>
      <SideSwitch list="filters" />
      {side === 'video' ? <PictureFilters /> : <SoundFilters />}
    </>
  );
}

/** The colour filters, each as a tile showing what it does. One filter at a time per clip; "None" takes it off. */
function PictureFilters() {
  // Content packs bring their own looks, so the list is read again when they change.
  const revision = useContent((s) => s.revision);
  const preset = effectDef('filter')?.params.find((p) => p.key === 'preset');
  const looks = preset?.type === 'select' ? preset.options : [];
  // The filter of the first picked clip, to ring its tile.
  const current = useEditor((s) => {
    const picked = activeShort(s)
      ?.tracks.flatMap((t) => t.items)
      .find((i) => i.type === 'video' && s.selection.includes(i.id));
    if (!picked || picked.type !== 'video') return undefined;
    const filter = picked.effects.find((e) => e.type === 'filter' && e.enabled);
    return filter ? String(filter.params['preset']) : null;
  });

  return (
    <>
      <p className="mb-2 px-0.5 text-[11px] text-subtle">
        Hover to compare. Click to put it on the selected clip, or on the one at the playhead, or drag it onto a clip.
      </p>
      <div key={revision} className="grid grid-cols-2 gap-2">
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
      </div>
    </>
  );
}
