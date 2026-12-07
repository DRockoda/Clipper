import { formatTimecode, shortDuration, type Rational, type Short } from '@clipper/core';
import { IconButton } from '@clipper/ui';
import { ChevronFirst, ChevronLast, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { seek, stepFrames, togglePlay, usePlayback } from '../state/playback';

const DEFAULT_FPS: Rational = { num: 30, den: 1 };

/** Under the preview: the time on the left, the total on the right and, exactly in the middle, go to start, previous frame, play / pause, next frame and go to end. */
export function PlaybackBar({ short }: { short: Short | null }) {
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const fps = short?.canvas.fps ?? DEFAULT_FPS;
  const duration = short ? shortDuration(short) : 0;
  const disabled = !short || duration === 0;

  return (
    <div
      data-playback-bar
      className="grid h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-t border-border bg-surface px-3"
    >
      <span className="tabular justify-self-start font-mono text-xs whitespace-nowrap text-text">{formatTimecode(time, fps)}</span>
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
      </div>
      <span className="tabular justify-self-end font-mono text-xs whitespace-nowrap text-muted">{formatTimecode(duration, fps)}</span>
    </div>
  );
}
