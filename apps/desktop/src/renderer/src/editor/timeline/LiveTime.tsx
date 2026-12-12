import { formatTimecode, type Rational } from '@clipper/core';
import { usePlayback } from '../../state/playback';
import { PlayheadFlag } from './RulerHandles';

/**
 * The parts of the timeline that follow the playhead. They read the time themselves, so while a short plays only these
 * small pieces draw again every frame and not the whole timeline with all its rows and clips.
 */

/** The playhead position of a short's timeline, in microseconds. */
export const timeOf = (s: ReturnType<typeof usePlayback.getState>, key: string): number =>
  s.contextKey === key ? s.time : (s.positions[key] ?? 0);

/** The playhead position right now, for event handlers (nothing draws again because of it). */
export const timeNow = (key: string): number => timeOf(usePlayback.getState(), key);

export function useShortTime(key: string): number {
  return usePlayback((s) => timeOf(s, key));
}

export function LiveTimecode({ shortKey, fps }: { shortKey: string; fps: Rational }) {
  const time = useShortTime(shortKey);
  return <span className="tabular font-mono text-[11px] font-semibold text-text">{formatTimecode(time, fps)}</span>;
}

type FlagProps = Omit<Parameters<typeof PlayheadFlag>[0], 'x' | 'label'>;

export function LivePlayheadFlag({ shortKey, fps, pxPerSec, ...rest }: FlagProps & { shortKey: string; fps: Rational; pxPerSec: number }) {
  const time = useShortTime(shortKey);
  return <PlayheadFlag {...rest} x={(time / 1e6) * pxPerSec} label={formatTimecode(time, fps)} />;
}

export function LivePlayheadLine({ shortKey, pxPerSec, top }: { shortKey: string; pxPerSec: number; top: number }) {
  const time = useShortTime(shortKey);
  return <div className="absolute top-0 bottom-0 w-0.5 -translate-x-1/2 bg-highlight" style={{ left: (time / 1e6) * pxPerSec, top }} />;
}
