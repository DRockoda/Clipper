import { createTrack, findItem, itemEnd, tracksOfKind, withTracks, type Short, type Track } from '@clipper/core';
import {
  addDefaultTransitionsAt,
  addMarkerAt,
  copyEffects,
  copySelection,
  hasCopiedEffects,
  pasteEffects,
  cutSelection,
  deleteSelection,
  hasClipboard,
  paste,
  splitAtTime,
  toggleLinkSelection,
  updateShort,
  useEditor,
} from '../../state/editor';
import { shortTime } from '../../state/playback';
import type { ContextMenuItem } from '../ContextMenu';

/** What the right-click menus of the timeline offer. The keys named beside the entries do the same. */

/** A clip (or several selected ones). `extra` are entries only the timeline knows how to do (replace media, masks). */
export function clipMenu(short: Short, id: string, extra: ContextMenuItem[] = []): ContextMenuItem[] {
  const at = shortTime(short.id);
  const { selection } = useEditor.getState();
  const ids = selection.includes(id) ? selection : [id];
  const items = ids.flatMap((i) => {
    const ref = findItem(short, i);
    return ref ? [ref.item] : [];
  });
  const canSplit = items.some((it) => at > it.start && at < itemEnd(it));
  const linked = items.some((it) => it.linkGroupId);
  const canLink = linked || items.length > 1;
  const many = items.length > 1;
  return [
    { label: 'Split at the playhead', shortcut: 'Ctrl+K', disabled: !canSplit, onSelect: () => splitAtTime(at) },
    { label: many ? 'Copy clips' : 'Copy', shortcut: 'Ctrl+C', separator: true, onSelect: () => void copySelection() },
    { label: many ? 'Cut clips' : 'Cut', shortcut: 'Ctrl+X', onSelect: cutSelection },
    { label: 'Paste at the playhead', shortcut: 'Ctrl+V', disabled: !hasClipboard(), onSelect: () => paste(at) },
    { label: 'Copy effects and colour', shortcut: 'Ctrl+Alt+C', separator: true, onSelect: () => copyEffects() },
    { label: 'Paste effects and colour', shortcut: 'Ctrl+Alt+V', disabled: !hasCopiedEffects(), onSelect: () => pasteEffects() },
    {
      label: linked ? 'Unlink video and sound' : 'Link selected clips',
      shortcut: 'Ctrl+L',
      disabled: !canLink,
      onSelect: toggleLinkSelection,
    },
    {
      label: 'Cross dissolve at the playhead',
      shortcut: 'Ctrl+D',
      separator: true,
      onSelect: () => addDefaultTransitionsAt(at, ['video']),
    },
    ...extra,
    { label: many ? 'Delete clips' : 'Delete', shortcut: 'Del', danger: true, separator: true, onSelect: () => deleteSelection(false) },
    { label: 'Delete and close the gap', shortcut: 'Shift+Del', danger: true, onSelect: () => deleteSelection(true) },
  ];
}

/** Empty space on a lane or the ruler: `time` is where it was clicked. */
export function laneMenu(short: Short, time: number, zoomToFit: () => void): ContextMenuItem[] {
  return [
    { label: 'Paste here', shortcut: 'Ctrl+V', disabled: !hasClipboard(), onSelect: () => paste(time) },
    { label: 'Add a marker here', shortcut: 'M', separator: true, onSelect: () => addMarkerAt(time) },
    { label: 'Add a video track', separator: true, onSelect: () => addTrack(short.id, 'video') },
    { label: 'Add an audio track', onSelect: () => addTrack(short.id, 'audio') },
    { label: 'Zoom to fit the short', shortcut: 'Shift+Z', separator: true, onSelect: zoomToFit },
  ];
}

/** The V1 / A1 label at the start of a lane. */
export function trackMenu(short: Short, track: Track): ContextMenuItem[] {
  const toggle = (label: string, patch: Partial<Track>): void =>
    updateShort(short.id, label, (s) => ({ ...s, tracks: s.tracks.map((x) => (x.id === track.id ? { ...x, ...patch } : x)) }));
  const sameKind = tracksOfKind(short, track.kind).length;
  const n = track.items.length;
  return [
    {
      label: track.locked ? 'Unlock track' : 'Lock track',
      onSelect: () => toggle(track.locked ? 'Unlock track' : 'Lock track', { locked: !track.locked }),
    },
    track.kind === 'video'
      ? {
          label: track.hidden ? 'Show track' : 'Hide track',
          onSelect: () => toggle(track.hidden ? 'Show track' : 'Hide track', { hidden: !track.hidden }),
        }
      : {
          label: track.muted ? 'Unmute track' : 'Mute track',
          onSelect: () => toggle(track.muted ? 'Unmute track' : 'Mute track', { muted: !track.muted }),
        },
    {
      label: track.kind === 'video' ? 'Add a video track' : 'Add an audio track',
      separator: true,
      onSelect: () => addTrack(short.id, track.kind),
    },
    {
      label: n ? `Delete track and its ${n} clip${n === 1 ? '' : 's'}` : 'Delete track',
      danger: true,
      separator: true,
      disabled: sameKind <= 1,
      onSelect: () => removeTrack(short.id, track.id),
    },
  ];
}

/** A new track on top of the others of its kind (video) or after them (audio). */
export function addTrack(shortId: string, kind: Track['kind']): void {
  updateShort(shortId, kind === 'video' ? 'Add video track' : 'Add audio track', (s) => {
    const n = tracksOfKind(s, kind).length + 1;
    const tracks = [...s.tracks];
    if (kind === 'video') {
      const lastVideo = tracks.map((t) => t.kind).lastIndexOf('video');
      tracks.splice(lastVideo + 1, 0, createTrack('video', `V${n}`));
    } else {
      tracks.push(createTrack('audio', `A${n}`));
    }
    return withTracks(s, tracks);
  });
}

/** Takes a track away with whatever is on it (one Undo brings it back). */
export function removeTrack(shortId: string, trackId: string): void {
  updateShort(shortId, 'Delete track', (s) => {
    const track = s.tracks.find((t) => t.id === trackId);
    if (!track || tracksOfKind(s, track.kind).length <= 1) return s;
    // The tracks of a kind keep their names in order (V1, V2…), so the ones above close up.
    const rest = s.tracks.filter((t) => t.id !== trackId);
    const prefix = track.kind === 'video' ? 'V' : 'A';
    let k = 0;
    return withTracks(
      s,
      rest.map((t) => (t.kind === track.kind && /^[VA]\d+$/.test(t.name) ? { ...t, name: `${prefix}${++k}` } : t)),
    );
  });
  useEditor.setState({ selection: [] });
}
