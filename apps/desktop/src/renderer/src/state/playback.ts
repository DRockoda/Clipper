import { frameDurationMicros, type Rational } from '@clipper/core';
import { create } from 'zustand';
import type { TimelinePlayer } from '../engine/timeline-player';

export type PlaybackQuality = 1 | 0.5 | 0.25;

interface PlaybackState {
  /** Position in the preview's current context, microseconds. */
  time: number;
  playing: boolean;
  /** Remembered positions per context ("short:<id>" or "source:<mediaId>"). */
  positions: Record<string, number>;
  contextKey: string | null;
  quality: PlaybackQuality;
  safeZones: boolean;
  /** Which platform's safe zones the overlay shows (per frame shape, the first one when this doesn't fit). */
  safeZoneId: string;
}

export const usePlayback = create<PlaybackState>(() => ({
  time: 0,
  playing: false,
  positions: {},
  contextKey: null,
  quality: readQuality(),
  safeZones: localStorage.getItem('clipper.safeZones') === '1',
  safeZoneId: localStorage.getItem('clipper.safeZone') ?? 'all-vertical',
}));

let player: TimelinePlayer | null = null;

export function attachPlayer(p: TimelinePlayer | null): void {
  player = p;
}

export function getPlayer(): TimelinePlayer | null {
  return player;
}

/** Called by the player as time advances. */
export function reportTime(time: number, playing: boolean): void {
  const key = usePlayback.getState().contextKey;
  usePlayback.setState((s) => ({ time, playing, positions: key ? { ...s.positions, [key]: time } : s.positions }));
}

/** Switches what the preview shows; returns the position to resume at. */
export function switchContext(key: string): number {
  const s = usePlayback.getState();
  if (s.contextKey === key) return s.time;
  const time = s.positions[key] ?? 0;
  usePlayback.setState({ contextKey: key, time, playing: false });
  return time;
}

export function seek(micros: number): void {
  const t = Math.max(0, Math.round(micros));
  if (player) player.seek(t);
  else reportTime(t, false);
}

/** Moves the playhead of a context: seeks if the preview shows it, else just remembers the position. */
export function setPosition(key: string, micros: number): void {
  const t = Math.max(0, Math.round(micros));
  if (usePlayback.getState().contextKey === key) seek(t);
  else usePlayback.setState((s) => ({ positions: { ...s.positions, [key]: t } }));
}

export function togglePlay(): void {
  player?.toggle();
}

export function pause(): void {
  player?.pause();
}

export function currentTime(): number {
  return player?.time ?? usePlayback.getState().time;
}

/** Playhead position of a short's timeline (even while the preview shows a source clip). */
export function shortTime(shortId: string): number {
  const s = usePlayback.getState();
  const key = `short:${shortId}`;
  return s.contextKey === key ? currentTime() : (s.positions[key] ?? 0);
}

export function stepFrames(frames: number, fps: Rational): void {
  pause();
  const frame = frameDurationMicros(fps);
  const now = currentTime();
  // Land exactly on the frame grid.
  const index = Math.round(now / frame) + frames;
  seek(Math.max(0, index) * frame);
}

export function setQuality(quality: PlaybackQuality): void {
  localStorage.setItem('clipper.quality', String(quality));
  usePlayback.setState({ quality });
}

export function setSafeZones(on: boolean): void {
  localStorage.setItem('clipper.safeZones', on ? '1' : '0');
  usePlayback.setState({ safeZones: on });
}

export function setSafeZoneId(id: string): void {
  localStorage.setItem('clipper.safeZone', id);
  usePlayback.setState({ safeZoneId: id });
}

function readQuality(): PlaybackQuality {
  const q = Number(localStorage.getItem('clipper.quality'));
  return q === 0.5 || q === 0.25 ? q : 1;
}
