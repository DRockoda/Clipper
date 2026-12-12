import { CANVAS_PRESETS, shortDuration, shortRange, type Short } from '@clipper/core';
import { cn, IconButton, Menu, MenuContent, MenuItem, MenuTrigger, Tooltip } from '@clipper/ui';
import { Copy, Pause, Play, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { deleteShort, duplicateShort, setActiveShort, setMode, updateShort, useEditor } from '../state/editor';
import { openContextMenu } from './ContextMenu';
import { useApp } from '../store';
import { useActiveProfile } from '../state/profiles';
import { phoneReturn, setPhonePreview, usePhonePreview } from '../state/phone-preview';
import { addShortWithProfile, newShortFromProfile } from '../state/templates';
import { formatDuration } from './common';
import { SHORT_DRAG_TYPE } from './drag-types';
import { currentTime, pause, seek, togglePlay, usePlayback } from '../state/playback';

export function ShortsPanel() {
  const shorts = useEditor((s) => s.doc?.project.shorts ?? EMPTY);
  const active = useEditor((s) => s.activeShortId ?? s.doc?.project.shorts[0]?.id);
  const mode = useEditor((s) => s.mode);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-1.5">
        {shorts.map((s) => (
          <ShortRow key={s.id} short={s} active={s.id === active && mode === 'timeline'} current={s.id === active} />
        ))}
      </ul>
    </div>
  );
}

const EMPTY: Short[] = [];

function ShortRow({ short, active, current }: { short: Short; active: boolean; current: boolean }) {
  const [editing, setEditing] = useState(false);
  const preset = CANVAS_PRESETS.find((p) => p.width === short.canvas.width && p.height === short.canvas.height);
  const aspect = short.canvas.width / short.canvas.height;
  const playing = usePlayback((s) => s.playing && s.contextKey === `short:${short.id}`);

  return (
    <li
      draggable={!editing}
      onDragStart={(e) => {
        e.dataTransfer.setData(SHORT_DRAG_TYPE, short.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={() => setActiveShort(short.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        setActiveShort(short.id);
        openContextMenu(e.clientX, e.clientY, [
          {
            label: 'Open in the timeline',
            onSelect: () => {
              setActiveShort(short.id);
              setMode('timeline');
            },
          },
          { label: playing ? 'Pause' : 'Play', onSelect: () => playShort(short, playing) },
          { label: 'Rename', onSelect: () => setEditing(true) },
          { label: 'Duplicate', onSelect: () => duplicateShort(short.id) },
          { label: 'Export this short…', shortcut: 'Ctrl+E', separator: true, onSelect: () => useApp.getState().openDialog('export') },
          { label: 'Delete', danger: true, separator: true, onSelect: () => deleteShort(short.id) },
        ]);
      }}
      className={cn(
        'group flex cursor-default items-center gap-2 rounded-md border p-1.5 transition-colors',
        active ? 'border-accent bg-accent-soft' : current ? 'border-border bg-surface-2' : 'border-transparent hover:bg-surface-2',
      )}
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center">
        <div
          className="rounded-[3px] border-2"
          style={{ borderColor: short.color, width: aspect >= 1 ? 36 : 36 * aspect, height: aspect >= 1 ? 36 / aspect : 36 }}
        />
      </div>
      <div className="min-w-0 flex-1">
        {editing ? (
          <input
            autoFocus
            defaultValue={short.name}
            className="w-full rounded border border-accent bg-surface px-1 text-xs outline-none"
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => {
              const name = e.target.value.trim();
              setEditing(false);
              if (name && name !== short.name) updateShort(short.id, 'Rename short', (s) => ({ ...s, name }));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') setEditing(false);
            }}
          />
        ) : (
          <div className="truncate text-xs font-medium" onDoubleClick={() => setEditing(true)} title="Double-click to rename">
            {short.name}
          </div>
        )}
        <div className="tabular mt-0.5 text-[11px] text-subtle">
          {preset?.id ?? `${short.canvas.width}×${short.canvas.height}`} · {formatDuration(shortDuration(short))}
        </div>
      </div>
      <div className="flex opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <IconButton label={playing ? 'Pause' : 'Play'} size="sm" onClick={(e) => (e.stopPropagation(), playShort(short, playing))}>
          {playing ? <Pause size={13} /> : <Play size={13} />}
        </IconButton>
        <IconButton label="Duplicate" size="sm" onClick={(e) => (e.stopPropagation(), duplicateShort(short.id))}>
          <Copy size={13} />
        </IconButton>
        <IconButton label="Delete" size="sm" onClick={(e) => (e.stopPropagation(), deleteShort(short.id))}>
          <Trash2 size={13} />
        </IconButton>
      </div>
    </li>
  );
}

/**
 * The play button on a short: opens the phone preview on it, so the short is seen as it will look on a phone, and plays it
 * from the start of its range. Closing the window puts the editor back as it was.
 */
function playShort(short: Short, playing: boolean): void {
  if (playing) {
    pause();
    return;
  }
  const { start, end } = shortRange(short);
  const wasCurrent = usePlayback.getState().contextKey === `short:${short.id}`;
  const before = useEditor.getState();
  if (!usePhonePreview.getState().open) phoneReturn.to = { mode: before.mode, shortId: before.activeShortId };
  setActiveShort(short.id);
  setPhonePreview({ open: true });
  // The preview switches to the short on the next frames; playing starts once it has.
  const go = (tries: number): void => {
    const ready = usePlayback.getState().contextKey === `short:${short.id}`;
    if (!ready && tries > 0) {
      setTimeout(() => go(tries - 1), 40);
      return;
    }
    const now = currentTime();
    if (!wasCurrent || now < start || now >= end - 1) seek(start);
    togglePlay();
  };
  go(15);
}

const NEW_SHORT = { width: 1080, height: 1920, fps: { num: 30, den: 1 }, background: '#000000' };

/** The + at the top of the Shorts tab: a new 9:16 short (the shape can be changed later under Frame in Properties). */
export function NewShortButton() {
  const profile = useActiveProfile();
  const make = (): void => void addShortWithProfile(NEW_SHORT);
  if (!profile) {
    return (
      <Tooltip content="New short (9:16). Change its shape later under Frame in Properties">
        <IconButton label="New short" size="sm" onClick={make}>
          <Plus size={15} />
        </IconButton>
      </Tooltip>
    );
  }
  return (
    <Menu>
      <Tooltip content="New short">
        <MenuTrigger asChild>
          <IconButton label="New short" size="sm">
            <Plus size={15} />
          </IconButton>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="end">
        <MenuItem onSelect={make}>New short (9:16)</MenuItem>
        <MenuItem onSelect={() => void newShortFromProfile(profile)}>{`New short from “${profile.name}”`}</MenuItem>
      </MenuContent>
    </Menu>
  );
}
