import { CANVAS_PRESETS, shortDuration, type Short } from '@clipper/core';
import { Button, cn, IconButton, Tooltip } from '@clipper/ui';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { deleteShort, duplicateShort, setActiveShort, setMode, updateShort, useEditor } from '../state/editor';
import { openContextMenu } from './ContextMenu';
import { useApp } from '../store';
import { useActiveProfile } from '../state/profiles';
import { addShortWithProfile, newShortFromProfile } from '../state/templates';
import { formatDuration } from './common';

export function ShortsPanel() {
  const profile = useActiveProfile();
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
      <div className="border-t border-border p-2">
        {profile && (
          <Button
            size="sm"
            variant="primary"
            className="mb-2 w-full"
            icon={<Plus size={12} />}
            onClick={() => void newShortFromProfile(profile)}
          >
            New short from “{profile.name}”
          </Button>
        )}
        <div className="mb-1.5 text-[11px] text-subtle">New short</div>
        <div className="grid grid-cols-4 gap-1">
          {CANVAS_PRESETS.map((p) => (
            <Tooltip key={p.id} content={`${p.label} · ${p.width}×${p.height}`}>
              <Button
                size="sm"
                className="px-1"
                icon={<Plus size={12} />}
                onClick={() =>
                  void addShortWithProfile({ width: p.width, height: p.height, fps: { num: 30, den: 1 }, background: '#000000' })
                }
              >
                {p.id}
              </Button>
            </Tooltip>
          ))}
        </div>
      </div>
    </div>
  );
}

const EMPTY: Short[] = [];

function ShortRow({ short, active, current }: { short: Short; active: boolean; current: boolean }) {
  const [editing, setEditing] = useState(false);
  const preset = CANVAS_PRESETS.find((p) => p.width === short.canvas.width && p.height === short.canvas.height);
  const aspect = short.canvas.width / short.canvas.height;
  const clips = short.tracks.reduce((n, t) => n + (t.kind === 'video' ? t.items.length : 0), 0);

  return (
    <li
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
          {preset?.id ?? `${short.canvas.width}×${short.canvas.height}`} · {formatDuration(shortDuration(short))} · {clips} clip
          {clips === 1 ? '' : 's'}
        </div>
      </div>
      <div className="flex opacity-0 transition-opacity group-hover:opacity-100">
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
