import { Button, IconButton, Tooltip } from '@clipper/ui';
import { Clapperboard, Plus, Redo2, Undo2 } from 'lucide-react';
import { activeShort, addSourceToShort, createShortFromSource, redo, setSourceRange, undo, useEditor } from '../state/editor';
import { shortTime, usePlayback } from '../state/playback';
import { usePreviewTarget } from './PreviewPanel';

/**
 * The row above the timeline: undo and redo on the left and, in Source mode, the In / Out / Create short /
 * Add to short buttons on the right. Playback (play, pause, frames) is under the preview, see PlaybackBar.
 */
export function TransportBar() {
  const { mode } = usePreviewTarget();
  const time = usePlayback((s) => s.time);
  const mediaId = useEditor((s) => s.selectedMediaId);
  const range = useEditor((s) => (s.selectedMediaId ? s.sourceRanges[s.selectedMediaId] : undefined));
  const targetShort = useEditor((s) => activeShort(s));
  const history = useEditor((s) => s.history);

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-2">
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
