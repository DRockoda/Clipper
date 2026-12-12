import { Button, IconButton, Tooltip } from '@clipper/ui';
import { hasRange } from '@clipper/core';
import { Clapperboard, Redo2, Undo2 } from 'lucide-react';
import {
  activeShort,
  createShortFromRegion,
  createShortFromSource,
  redo,
  setAnchorToPlayhead,
  setSourceRange,
  undo,
  useEditor,
} from '../state/editor';
import { shortTime, usePlayback } from '../state/playback';
import { usePreviewTarget } from './PreviewPanel';

/**
 * The row above the timeline: undo and redo on the left and a Create short button on the right (in Source mode it
 * makes a short from the clip, in Timeline mode from the part between the anchors). Playback (play, pause, frames) is under the preview, see PlaybackBar.
 */
export function TransportBar() {
  const { mode } = usePreviewTarget();
  const mediaId = useEditor((s) => s.selectedMediaId);
  const targetShort = useEditor((s) => activeShort(s));
  const history = useEditor((s) => s.history);
  const regionSet = !!targetShort && hasRange(targetShort);
  const time = usePlayback((s) => s.time);
  const sourceRange = useEditor((s) => (s.selectedMediaId ? s.sourceRanges[s.selectedMediaId] : undefined));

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
              <Button
                size="sm"
                variant={sourceRange?.in != null ? 'secondary' : 'ghost'}
                onClick={() => setSourceRange(mediaId, { in: time })}
              >
                In
              </Button>
            </Tooltip>
            <Tooltip content="Mark Out at the playhead (O)">
              <Button
                size="sm"
                variant={sourceRange?.out != null ? 'secondary' : 'ghost'}
                onClick={() => setSourceRange(mediaId, { out: time })}
              >
                Out
              </Button>
            </Tooltip>
          </>
        )}
        {mode === 'timeline' && targetShort && (
          <>
            <Tooltip content="Move the start anchor to the playhead (I)">
              <Button
                size="sm"
                variant={regionSet ? 'secondary' : 'ghost'}
                data-anchor-in
                onClick={() => setAnchorToPlayhead('in', shortTime(targetShort.id))}
              >
                In
              </Button>
            </Tooltip>
            <Tooltip content="Move the end anchor to the playhead (O)">
              <Button
                size="sm"
                variant={regionSet ? 'secondary' : 'ghost'}
                data-anchor-out
                onClick={() => setAnchorToPlayhead('out', shortTime(targetShort.id))}
              >
                Out
              </Button>
            </Tooltip>
          </>
        )}
        {mode === 'source' && mediaId && (
          <Tooltip content="New short from this clip (Ctrl+Shift+N)">
            <Button size="sm" icon={<Clapperboard size={13} />} onClick={() => createShortFromSource(mediaId)}>
              Create short
            </Button>
          </Tooltip>
        )}
        {mode === 'timeline' && targetShort && (
          <Tooltip
            content={
              regionSet
                ? 'New short from the part between the anchors. You stay on this short.'
                : 'Drag the amber anchors on the ruler to pick a part, then make a short from it'
            }
          >
            <Button
              size="sm"
              icon={<Clapperboard size={13} />}
              data-create-from-region
              disabled={!regionSet}
              onClick={() => createShortFromRegion(targetShort.id)}
            >
              Create short
            </Button>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
