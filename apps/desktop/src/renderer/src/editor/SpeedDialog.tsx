import {
  expandLinked,
  findItem,
  formatDuration,
  frameDurationMicros,
  MAX_SPEED,
  MIN_SPEED,
  parseClock,
  setSpeed,
  type Item,
} from '@clipper/core';
import { Button, cn, Toggle } from '@clipper/ui';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { activeShort, commitShort, useEditor } from '../state/editor';
import { useT } from '../state/i18n';
import { Modal } from './common';

const useSpeedDialog = create<{ ids: string[] | null }>(() => ({ ids: null }));

/** Right-click → Speed/Duration…: opens the dialog for these clips. */
export function openSpeedDialog(ids: string[]): void {
  useSpeedDialog.setState({ ids });
}

/** Whether a clip has a speed to change: pictures and sound from a file, not held frames, text or shapes. */
export function hasSpeed(item: Item): boolean {
  return (item.type === 'video' || item.type === 'audio') && !(item.type === 'video' && item.freeze);
}

const PRESETS = [25, 50, 75, 100, 150, 200, 400];

/**
 * Speed/Duration, as in a video editor: one clip's speed as a percentage and its length, tied together (the part of the
 * source that plays stays the same, so faster is shorter), and whether the clips after it move to make room or close up.
 */
export function SpeedDialog() {
  const ids = useSpeedDialog((s) => s.ids);
  if (!ids) return null;
  return <SpeedBody ids={ids} onClose={() => useSpeedDialog.setState({ ids: null })} />;
}

function SpeedBody({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const t = useT();
  const short = useEditor((s) => activeShort(s));
  const refs = short ? ids.flatMap((id) => findItem(short, id) ?? []).filter((r) => hasSpeed(r.item)) : [];
  // Picture and sound of one video are one clip to the person using it.
  const clips = new Set(refs.map((r) => r.item.linkGroupId ?? r.item.id)).size;
  const first = (refs.find((r) => r.item.type === 'video') ?? refs[0])?.item;
  const many = clips > 1;
  const speed0 = first && 'speed' in first ? first.speed : 1;
  const [percent, setPercent] = useState(String(Math.round(speed0 * 10000) / 100));
  const [seconds, setSeconds] = useState(first ? formatDuration(first.duration / 1e6) : '0:00:00');
  const [ripple, setRipple] = useState(true);

  useEffect(() => {
    if (!first) onClose();
  }, [first, onClose]);
  if (!short || !first) return null;

  const sourceSeconds = (first.duration * speed0) / 1e6;
  const pct = Number.parseFloat(percent);
  const valid = Number.isFinite(pct) && pct / 100 >= MIN_SPEED && pct / 100 <= MAX_SPEED;

  const setBoth = (p: number): void => {
    setPercent(String(Math.round(p * 100) / 100));
    if (!many) setSeconds(formatDuration(sourceSeconds / (p / 100)));
  };
  const onPercent = (v: string): void => {
    setPercent(v);
    const p = Number.parseFloat(v);
    if (!many && Number.isFinite(p) && p > 0) setSeconds(formatDuration(sourceSeconds / (p / 100)));
  };
  const onSeconds = (v: string): void => {
    setSeconds(v);
    const s = parseClock(v);
    if (s !== null && Number.isFinite(s) && s > 0) setPercent(String(Math.round((sourceSeconds / s) * 10000) / 100));
  };
  const apply = (): void => {
    if (!valid) return;
    const frame = frameDurationMicros(short.canvas.fps);
    commitShort('Speed', (s) =>
      setSpeed(
        s,
        expandLinked(
          s,
          refs.map((r) => r.item.id),
        ),
        pct / 100,
        frame,
        ripple,
      ),
    );
    onClose();
  };

  const field =
    'h-9 w-full rounded-lg border border-transparent bg-surface-3 px-2.5 text-right text-[13px] text-text outline-none focus:border-accent focus:bg-surface';
  return (
    <Modal
      title={t('Clip speed')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" disabled={!valid} onClick={apply} data-speed-ok>
            {t('OK')}
          </Button>
        </>
      }
    >
      <div className="space-y-4" data-speed-dialog>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs text-muted">{t('Speed')}</span>
            <span className="relative block">
              <input
                aria-label={t('Speed in percent')}
                data-speed-percent
                className={cn(field, 'pr-7', !valid && 'border-danger')}
                inputMode="decimal"
                value={percent}
                onFocus={(e) => e.target.select()}
                onChange={(e) => onPercent(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') apply();
                }}
              />
              <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-subtle">%</span>
            </span>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">
              {t('Duration')} <span className="text-subtle">(h:mm:ss)</span>
            </span>
            <span className="relative block">
              <input
                aria-label={t('Duration (hours:minutes:seconds)')}
                data-speed-seconds
                className={cn(field, 'tabular')}
                inputMode="text"
                placeholder="0:00:00"
                disabled={many}
                value={many ? '—' : seconds}
                onFocus={(e) => e.target.select()}
                onChange={(e) => onSeconds(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') apply();
                }}
              />
            </span>
          </label>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setBoth(p)}
              className={cn(
                'tabular h-7 rounded-md px-2.5 text-xs',
                Math.round(pct) === p ? 'bg-tab-active font-semibold text-tab-active-fg' : 'bg-surface-3 text-muted hover:text-text',
              )}
            >
              {p}%
            </button>
          ))}
        </div>
        <p className="text-[11px] leading-snug text-subtle">
          {t('Under 100% plays slower and makes the clip longer. Over 100% plays faster and makes it shorter. Linked sound follows.')}
        </p>
        <Toggle label={t('Move later clips to match')} checked={ripple} onChange={setRipple} className="justify-between">
          <span className="flex-1 text-xs text-text">{t('Move later clips to match')}</span>
        </Toggle>
        {many && <p className="text-[11px] text-subtle">{t('The speed is set on all {n} selected clips.', { n: clips })}</p>}
        {!valid && (
          <p className="text-[11px] text-danger">
            {t('Speed has to be between {a}% and {b}%.', { a: MIN_SPEED * 100, b: MAX_SPEED * 100 })}
          </p>
        )}
      </div>
    </Modal>
  );
}
