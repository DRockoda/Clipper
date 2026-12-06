import { formatTimecode, shortDuration, type Rational } from '@clipper/core';
import { Button, IconButton, Tooltip } from '@clipper/ui';
import { ChevronFirst, ChevronLast, Clapperboard, Pause, Play, Plus, Redo2, SkipBack, SkipForward, Undo2 } from 'lucide-react';
import { activeShort, addSourceToShort, createShortFromSource, redo, setSourceRange, undo, useEditor } from '../state/editor';
import { seek, shortTime, stepFrames, togglePlay, usePlayback } from '../state/playback';
import { usePreviewTarget } from './PreviewPanel';

const DEFAULT_FPS: Rational = { num: 30, den: 1 };

/**
 * The row above the timeline: undo and redo on the left, playback in the middle, and in Source
 * mode the In / Out / Create short / Add to short buttons on the right.
 */
export function TransportBar() {
  const { short, mode } = usePreviewTarget();
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const mediaId = useEditor((s) => s.selectedMediaId);
  const range = useEditor((s) => (s.selectedMediaId ? s.sourceRanges[s.selectedMediaId] : undefined));
  const targetShort = useEditor((s) => activeShort(s));
  const history = useEditor((s) => s.history);
  const fps = short?.canvas.fps ?? DEFAULT_FPS;
  const duration = short ? shortDuration(short) : 0;
  const disabled = !short || duration === 0;

  return (
    <div className="grid h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-border bg-surface px-2">
      <div className="flex items-center gap-0.5">
        <IconButton
          label={history.undoLabel ? `Undo ${history.undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
          size="sm"
          disabled={!history.canUndo}
          onClick={undo}
        >
          <Undo2 size={15} />
        </IconButton>
        <IconButton
          label={history.redoLabel ? `Redo ${history.redoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
          size="sm"
          disabled={!history.canRedo}
          onClick={redo}
        >
          <Redo2 size={15} />
        </IconButton>
      </div>

      <div className="flex items-center gap-1">
        <IconButton label="Go to start (Home)" size="sm" disabled={disabled} onClick={() => seek(0)}>
          <SkipBack size={15} />
        </IconButton>
        <IconButton label="Previous frame (←)" size="sm" disabled={disabled} onClick={() => stepFrames(-1, fps)}>
          <ChevronFirst size={16} />
        </IconButton>
        <IconButton label={playing ? 'Pause (Space)' : 'Play (Space)'} disabled={disabled} onClick={togglePlay}>
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </IconButton>
        <IconButton label="Next frame (→)" size="sm" disabled={disabled} onClick={() => stepFrames(1, fps)}>
          <ChevronLast size={16} />
        </IconButton>
        <IconButton label="Go to end (End)" size="sm" disabled={disabled} onClick={() => seek(Math.max(0, duration - 1))}>
          <SkipForward size={15} />
        </IconButton>
        <span className="tabular ml-2 shrink-0 font-mono text-xs whitespace-nowrap text-muted">
          <span className="text-text">{formatTimecode(time, fps)}</span> / {formatTimecode(duration, fps)}
        </span>
      </div>

      <div className="flex items-center justify-end gap-1">
        {mode === 'source' && mediaId && (
          <>
            <Tooltip content="Mark In at the playhead (I)">
              <Button size="sm" variant={range?.in != null ? 'secondary' : 'ghost'} onClick={() => setSourceRange(mediaId, { in: time })}>
                In
              </Button>
            </Tooltip>
            <Tooltip content="Mark Out at the playhead (O)">
              <Button size="sm" variant={range?.out != null ? 'secondary' : 'ghost'} onClick={() => setSourceRange(mediaId, { out: time })}>
                Out
              </Button>
            </Tooltip>
            <Tooltip content="New short from the marked range (Ctrl+Shift+N)">
              <Button size="sm" icon={<Clapperboard size={13} />} onClick={() => createShortFromSource(mediaId)}>
                Create short
              </Button>
            </Tooltip>
            <Tooltip content={`Add the marked range to ${targetShort?.name ?? 'the current short'} at its playhead (,)`}>
              <Button
                size="sm"
                variant="primary"
                icon={<Plus size={13} />}
                onClick={() => addSourceToShort(mediaId, targetShort ? shortTime(targetShort.id) : 0)}
              >
                Add to short
              </Button>
            </Tooltip>
          </>
        )}
      </div>
    </div>
  );
}
