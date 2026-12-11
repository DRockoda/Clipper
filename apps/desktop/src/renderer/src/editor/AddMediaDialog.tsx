import { formatClock, parseClock } from '@clipper/core';
import { Badge, Button, cn, ProgressBar, Toggle } from '@clipper/ui';
import { CheckCircle2, Download, Flame, Link2, LoaderCircle, ShieldCheck, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { LinkChapter, LinkHeatPoint, LinkProbe, LinkQuality, LinkSite } from '../../../shared/ipc';
import { errorText, importFiles, notify } from '../state/editor';
import { updateSettings, useServices } from '../state/services';
import { useApp } from '../store';
import { Modal, Segmented, SectionTitle } from './common';

export const SITE_NAME: Record<LinkSite, string> = {
  youtube: 'YouTube',
  twitch: 'Twitch',
  kick: 'Kick',
  soundcloud: 'SoundCloud',
  vimeo: 'Vimeo',
  bandcamp: 'Bandcamp',
  mixcloud: 'Mixcloud',
  file: 'Web link',
};

/** Long videos open with "only a part" switched on. */
const SECTION_BY_DEFAULT_SEC = 10 * 60;
const DEFAULT_SECTION_SEC = 60;

interface Range {
  start: number;
  end: number;
}

/**
 * `audio`: the popup was opened to bring in sound, so links download as sound only. `link`: what is in the link field, kept
 * so that a link pasted before the tools were set up is still there after.
 */
const useAddMedia = create<{ audio: boolean; link: string }>(() => ({ audio: false, link: '' }));

export function openAddMedia(audio = false): void {
  useAddMedia.setState({ audio });
  useApp.getState().openDialog('link');
}

/**
 * Add media: choose or drop files, or paste a link, pick a quality and optionally a part of it, and queue the download.
 * The first time a link is used it shows the rights notice and installs yt-dlp and Deno.
 */
export function AddMediaDialog({ onClose }: { onClose: () => void }) {
  const audio = useAddMedia((s) => s.audio);
  const accepted = useServices((s) => s.settings.linkRightsAccepted);
  const tools = useServices((s) => s.tools);
  const ready = accepted && !!tools?.ready;
  const close = (): void => {
    useAddMedia.setState({ audio: false, link: '' });
    onClose();
  };

  // Files dropped anywhere are imported by the editor; the popup only has to get out of the way.
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const onDrop = (e: DragEvent): void => {
      if (e.dataTransfer?.types.includes('Files')) latest.current();
    };
    window.addEventListener('drop', onDrop);
    return () => window.removeEventListener('drop', onDrop);
  }, []);

  return ready ? <LinkLookup audio={audio} onClose={close} /> : <LinkSetup audio={audio} onClose={close} />;
}

/** The upload box and the "or paste a link" divider that open the popup. */
function UploadBox({ onClose }: { onClose: () => void }) {
  const [over, setOver] = useState(false);
  const choose = async (): Promise<void> => {
    const paths = await window.clipper.media.pick();
    if (!paths.length) return;
    onClose();
    await importFiles(paths);
  };
  return (
    <>
      <button
        type="button"
        data-upload
        onClick={() => void choose()}
        onDragEnter={() => setOver(true)}
        onDragLeave={() => setOver(false)}
        className={cn(
          'flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-7 text-center transition-colors',
          over ? 'border-accent bg-accent-soft' : 'border-border-strong bg-surface-2 hover:border-accent',
        )}
      >
        <span className="flex size-10 items-center justify-center rounded-full bg-accent text-accent-fg">
          <Upload size={18} aria-hidden />
        </span>
        <span className="text-[13px] font-semibold text-text">Upload or drag files here</span>
        <span className="text-[11px] text-subtle">Video, audio and pictures</span>
      </button>
      <div className="flex items-center gap-2 text-[11px] text-subtle">
        <span className="h-px flex-1 bg-border" />
        or paste a link
        <span className="h-px flex-1 bg-border" />
      </div>
    </>
  );
}

const linkPrompt = (audio: boolean): string =>
  audio ? 'Paste a YouTube, SoundCloud or audio file link' : 'Paste a YouTube, Twitch, Kick or video link';

function LinkSetup({ audio, onClose }: { audio: boolean; onClose: () => void }) {
  const accepted = useServices((s) => s.settings.linkRightsAccepted);
  const tools = useServices((s) => s.tools);
  const link = useAddMedia((s) => s.link);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const working = starting || tools?.state === 'installing' || tools?.state === 'checking';
  const failed = error ?? (tools?.state === 'error' ? tools.message : null);
  const current = tools?.tools.find((t) => t.id === tools.current);

  const start = async (): Promise<void> => {
    setError(null);
    setStarting(true);
    try {
      if (!accepted) await updateSettings({ linkRightsAccepted: true });
      if (!tools?.ready) await window.clipper.tools.ensure();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setStarting(false);
    }
  };

  return (
    <Modal
      title="Add media"
      size="lg"
      onClose={onClose}
      footer={
        <Button variant="ghost" onClick={onClose}>
          {working ? 'Close' : 'Cancel'}
        </Button>
      }
    >
      <div className="space-y-4">
        <UploadBox onClose={onClose} />
        <label className="flex h-8 items-center gap-2 rounded-md border border-border bg-surface-2 px-2 focus-within:border-accent">
          <Link2 size={14} className="shrink-0 text-subtle" />
          <input
            aria-label="Link"
            placeholder={linkPrompt(audio)}
            className="h-full min-w-0 flex-1 bg-transparent text-text outline-none"
            value={link}
            onChange={(e) => useAddMedia.setState({ link: e.target.value })}
          />
        </label>
        <p className="text-xs">The first link needs the set-up below, once.</p>
        {!accepted && (
          <section className="flex gap-3 rounded-md border border-border bg-surface-2 p-3">
            <ShieldCheck size={18} className="mt-0.5 shrink-0 text-accent-text" />
            <div className="space-y-1.5">
              <p className="font-medium text-text">Only use videos you have the right to use</p>
              <p>
                Download videos you made, have permission to use, or that are licensed for reuse (for example Creative Commons). Downloading
                can be against a site&apos;s terms, and reposting someone else&apos;s work can break copyright law. You are responsible for
                what you download and post.
              </p>
            </div>
          </section>
        )}
        <section>
          <SectionTitle>Two free tools, downloaded once</SectionTitle>
          <p className="mb-2">
            Link import uses yt-dlp and Deno (about 65 MB in all). They come from their official GitHub releases, are checked against the
            published checksums, and update once a week. You can change this in Settings.
          </p>
          <ul className="divide-y divide-border rounded-md border border-border">
            {(tools?.tools ?? []).map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-3 py-2 text-xs">
                <div className="min-w-0 flex-1">
                  <span className="font-medium text-text">{t.name}</span>
                  <span className="ml-2 text-subtle">{t.purpose}</span>
                </div>
                <span className="text-[11px] text-subtle">{t.licence}</span>
                {t.version ? (
                  <span className="flex items-center gap-1 text-[11px] text-success">
                    <CheckCircle2 size={12} /> {t.version}
                  </span>
                ) : (
                  <span className="text-[11px] text-subtle">Not installed</span>
                )}
              </li>
            ))}
          </ul>
        </section>
        {working && (
          <div className="space-y-1.5">
            <p className="text-xs">{current ? `Downloading ${current.name}…` : (tools?.message ?? 'Getting ready…')}</p>
            <ProgressBar value={tools?.fraction ?? -1} label="Setting up link tools" />
          </div>
        )}
        {failed && !working && <p className="text-xs text-danger">{failed}</p>}
        <Button variant="primary" className="w-full" disabled={working} onClick={() => void start()}>
          {failed ? 'Try again' : accepted ? 'Set up' : 'Agree and set up'}
        </Button>
      </div>
    </Modal>
  );
}

/** A link straight to a sound file. */
const SOUND_FILE = /\.(?:mp3|m4a|aac|wav|ogg|opus|flac)(?:$|[?#])/i;

function qualityOptions(probe: LinkProbe): Array<{ value: LinkQuality; label: string; title?: string; disabled?: boolean }> {
  const top = probe.heights[0] ?? 0;
  return [
    { value: 'best', label: top ? `Best (${top}p)` : 'Best', disabled: !top && !probe.hasAudio },
    { value: '1080', label: '1080p', disabled: top < 1080, title: top < 1080 ? 'Not offered for this video' : undefined },
    { value: '720', label: '720p', disabled: top < 720, title: top < 720 ? 'Not offered for this video' : undefined },
    { value: 'audio', label: 'Audio only', disabled: !probe.hasAudio, title: probe.hasAudio ? undefined : 'This video has no sound' },
  ];
}

function pickQuality(preferred: LinkQuality, probe: LinkProbe): LinkQuality {
  const options = qualityOptions(probe);
  return (options.find((o) => o.value === preferred && !o.disabled) ?? options.find((o) => !o.disabled))?.value ?? 'best';
}

/** The stretch YouTube viewers replay most, skipping the opening (which always peaks). */
function mostReplayed(heatmap: LinkHeatPoint[], duration: number): Range | null {
  const skip = duration * 0.03;
  const peak = heatmap
    .filter((h) => h.start >= skip)
    .reduce<LinkHeatPoint | null>((best, h) => (!best || h.value > best.value ? h : best), null);
  if (!peak) return null;
  return around((peak.start + peak.end) / 2, DEFAULT_SECTION_SEC, duration);
}

function around(center: number, length: number, duration: number): Range {
  const len = Math.min(length, duration);
  const start = Math.round(Math.min(Math.max(0, center - len / 2), duration - len));
  return { start, end: Math.min(duration, start + len) };
}

function LinkLookup({ audio, onClose }: { audio: boolean; onClose: () => void }) {
  const preferred = useServices((s) => s.settings.linkQuality);
  const folder = useServices((s) => s.settings.downloadsFolder);
  const url = useAddMedia((s) => s.link);
  const setUrl = (link: string): void => useAddMedia.setState({ link });
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<LinkProbe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quality, setQuality] = useState<LinkQuality>(preferred);
  const [sectionOn, setSectionOn] = useState(false);
  const [range, setRange] = useState<Range>({ start: 0, end: DEFAULT_SECTION_SEC });
  const [submitting, setSubmitting] = useState(false);
  const request = useRef(0);

  const duration = probe?.durationSec ?? null;

  const lookUp = async (): Promise<void> => {
    const link = url.trim();
    if (!link || probing) return;
    const id = ++request.current;
    setProbing(true);
    setError(null);
    setProbe(null);
    try {
      const p = await window.clipper.links.probe(link);
      if (id !== request.current) return;
      setProbe(p);
      // A link with no picture, or any link when sound is what is wanted, downloads as sound.
      const soundOnly = p.hasAudio && (p.site === 'file' ? SOUND_FILE.test(link) : audio || p.heights.length === 0);
      setQuality(soundOnly ? 'audio' : pickQuality(preferred, p));
      const d = p.durationSec;
      setSectionOn(d !== null && d > SECTION_BY_DEFAULT_SEC);
      setRange(
        d === null
          ? { start: 0, end: DEFAULT_SECTION_SEC }
          : (mostReplayed(p.heatmap, d) ?? around(DEFAULT_SECTION_SEC / 2, DEFAULT_SECTION_SEC, d)),
      );
    } catch (err) {
      if (id === request.current) setError(errorText(err));
    } finally {
      if (id === request.current) setProbing(false);
    }
  };

  const download = async (): Promise<void> => {
    if (!probe) return;
    setSubmitting(true);
    setError(null);
    try {
      await window.clipper.links.enqueue(url.trim(), quality, sectionOn ? range : null);
      // The quality to start with next time is the one chosen for a video.
      if (quality !== preferred && quality !== 'audio') void updateSettings({ linkQuality: quality });
      notify(`Downloading “${probe.title}”. It is added to the project when it finishes.`);
      onClose();
    } catch (err) {
      setError(errorText(err));
      setSubmitting(false);
    }
  };

  const sectionLength = range.end - range.start;

  return (
    <Modal
      title="Add media"
      size="lg"
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto self-center text-[11px] text-subtle">Saves to {folder ?? 'Videos › The Clipper'}</span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={<Download size={14} />} disabled={!probe || submitting} onClick={() => void download()}>
            {sectionOn && probe ? `Download ${formatClock(sectionLength)}` : 'Download'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <UploadBox onClose={onClose} />
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void lookUp();
          }}
        >
          <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-surface-2 px-2.5 focus-within:border-accent">
            <Link2 size={14} className="shrink-0 text-subtle" />
            <input
              autoFocus
              className="min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-subtle"
              placeholder={linkPrompt(audio)}
              value={url}
              spellCheck={false}
              onChange={(e) => {
                setUrl(e.target.value);
                if (probe) setProbe(null);
              }}
              aria-label="Link"
            />
          </label>
          <Button
            type="submit"
            disabled={!url.trim() || probing}
            icon={probing ? <LoaderCircle size={14} className="animate-spin" /> : undefined}
          >
            {probing ? 'Looking up' : 'Look up'}
          </Button>
        </form>

        {error && <p className="text-xs text-danger">{error}</p>}
        {probing && <p className="text-xs">Asking the site about this video. This can take a few seconds.</p>}

        {probe && (
          <>
            <VideoCard probe={probe} />
            <section>
              <SectionTitle>Quality</SectionTitle>
              <Segmented value={quality} options={qualityOptions(probe)} onChange={setQuality} />
              {quality === 'audio' && <p className="mt-1.5 text-[11px] text-subtle">Saved as M4A sound only.</p>}
            </section>
            <section>
              <SectionTitle
                action={
                  <Toggle checked={sectionOn} onChange={setSectionOn} label="Only download a part">
                    Only a part
                  </Toggle>
                }
              >
                Section
              </SectionTitle>
              {sectionOn ? (
                <SectionPicker probe={probe} duration={duration} range={range} onChange={setRange} />
              ) : (
                <p className="text-xs">
                  The whole video{duration !== null ? ` (${formatClock(duration)})` : ''}. Switch on “Only a part” to download just the
                  stretch you need, which is much faster for long streams.
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}

function VideoCard({ probe }: { probe: LinkProbe }) {
  return (
    <div className="flex gap-3 rounded-md border border-border bg-surface-2 p-2">
      <div className="relative h-[68px] w-[120px] shrink-0 overflow-hidden rounded bg-black">
        {probe.thumbnail && <img src={probe.thumbnail} alt="" className="size-full object-cover" />}
        {probe.durationSec !== null && (
          <span className="tabular absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[10px] text-white">
            {formatClock(probe.durationSec)}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[13px] font-medium text-text" title={probe.title}>
          {probe.title}
        </p>
        {probe.uploader && <p className="mt-0.5 truncate text-xs">{probe.uploader}</p>}
        <div className="mt-1.5 flex flex-wrap gap-1">
          <Badge>{SITE_NAME[probe.site]}</Badge>
          {probe.chapters.length > 0 && <Badge>{probe.chapters.length} chapters</Badge>}
          {probe.heatmap.length > 0 && (
            <Badge tone="accent" className="gap-1">
              <Flame size={10} /> Most replayed
            </Badge>
          )}
          {probe.heights.length === 0 && probe.hasAudio && <Badge>Sound only</Badge>}
        </div>
      </div>
    </div>
  );
}

function SectionPicker({
  probe,
  duration,
  range,
  onChange,
}: {
  probe: LinkProbe;
  duration: number | null;
  range: Range;
  onChange: (range: Range) => void;
}) {
  const max = duration ?? Infinity;
  const len = range.end - range.start;
  const setStart = (v: number): void => {
    const start = Math.max(0, Math.min(v, max - 1));
    onChange(start < range.end ? { start, end: range.end } : { start, end: Math.min(max, start + len) });
  };
  const setEnd = (v: number): void => {
    const end = Math.max(1, Math.min(v, max));
    onChange(end > range.start ? { start: range.start, end } : { start: Math.max(0, end - len), end });
  };
  const peak = duration !== null ? mostReplayed(probe.heatmap, duration) : null;

  return (
    <div className="space-y-2.5">
      {duration !== null && duration > 0 && (
        <SectionBar duration={duration} range={range} heatmap={probe.heatmap} chapters={probe.chapters} onChange={onChange} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <TimeInput label="Start" value={range.start} onCommit={setStart} />
        <TimeInput label="End" value={range.end} onCommit={setEnd} />
        <span className="tabular text-xs">Length {formatClock(len)}</span>
        {peak && (
          <Button size="sm" variant="ghost" className="ml-auto" icon={<Flame size={13} />} onClick={() => onChange(peak)}>
            Most replayed minute
          </Button>
        )}
      </div>
      {probe.chapters.length > 0 && (
        <ul className="max-h-36 overflow-y-auto rounded-md border border-border" aria-label="Chapters">
          {probe.chapters.map((c, i) => (
            <ChapterRow
              key={i}
              chapter={c}
              active={c.start === range.start && c.end === range.end}
              onPick={() => onChange({ start: c.start, end: c.end })}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function ChapterRow({ chapter, active, onPick }: { chapter: LinkChapter; active: boolean; onPick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        className={cn(
          'flex w-full items-center gap-2 px-2.5 py-1 text-left text-xs hover:bg-surface-2',
          active && 'bg-accent-soft text-accent-text',
        )}
      >
        <span className="tabular w-14 shrink-0 text-subtle">{formatClock(chapter.start)}</span>
        <span className="min-w-0 flex-1 truncate text-text">{chapter.title || 'Untitled chapter'}</span>
        <span className="tabular text-subtle">{formatClock(chapter.end - chapter.start)}</span>
      </button>
    </li>
  );
}

/** The video's length as a bar: the heatmap behind, chapter ticks, and the section to drag (edges resize, middle moves). */
function SectionBar({
  duration,
  range,
  heatmap,
  chapters,
  onChange,
}: {
  duration: number;
  range: Range;
  heatmap: LinkHeatPoint[];
  chapters: LinkChapter[];
  onChange: (range: Range) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: 'start' | 'end' | 'move' | 'new'; anchor: number; origin: Range; moved: boolean } | null>(null);
  const pct = (sec: number): string => `${(sec / duration) * 100}%`;
  const at = (clientX: number): number => {
    const rect = ref.current!.getBoundingClientRect();
    return Math.min(duration, Math.max(0, ((clientX - rect.left) / rect.width) * duration));
  };
  const snap = (sec: number): number => Math.min(duration, Math.max(0, Math.round(sec)));

  const path = (() => {
    if (!heatmap.length) return null;
    const points = heatmap.map((h) => `${(((h.start + h.end) / 2 / duration) * 1000).toFixed(1)},${(100 - h.value * 92).toFixed(1)}`);
    return `M0,100 L${points.join(' L')} L1000,100 Z`;
  })();

  return (
    <div>
      <div
        ref={ref}
        className="relative h-12 cursor-crosshair touch-none overflow-hidden rounded-md bg-surface-2 select-none"
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          const near = (sec: number): boolean => Math.abs(e.clientX - (rect.left + (sec / duration) * rect.width)) <= 6;
          const t = at(e.clientX);
          const mode = near(range.end) ? 'end' : near(range.start) ? 'start' : t > range.start && t < range.end ? 'move' : 'new';
          drag.current = { mode, anchor: t, origin: range, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const t = at(e.clientX);
          d.moved = true;
          const o = d.origin;
          if (d.mode === 'start') onChange({ start: Math.min(snap(t), o.end - 1), end: o.end });
          else if (d.mode === 'end') onChange({ start: o.start, end: Math.max(snap(t), o.start + 1) });
          else if (d.mode === 'move') {
            const length = o.end - o.start;
            const start = Math.min(Math.max(0, Math.round(o.start + t - d.anchor)), duration - length);
            onChange({ start, end: start + length });
          } else {
            const a = snap(Math.min(d.anchor, t));
            const b = snap(Math.max(d.anchor, t));
            if (b - a >= 1) onChange({ start: a, end: b });
          }
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          // A click outside the section moves it there, keeping its length.
          if (d && d.mode === 'new' && !d.moved) {
            const length = d.origin.end - d.origin.start;
            const start = Math.min(snap(d.anchor), Math.max(0, duration - length));
            onChange({ start, end: Math.min(duration, start + length) });
          }
        }}
        aria-label="Section of the video to download"
      >
        {path && (
          <svg className="absolute inset-0 size-full" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
            <path d={path} className="fill-accent/25 stroke-accent/60" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          </svg>
        )}
        {chapters.map((c, i) =>
          c.start > 0 ? (
            <div key={i} className="absolute inset-y-0 w-px bg-border-strong" style={{ left: pct(c.start) }} title={c.title} />
          ) : null,
        )}
        <div
          className="absolute inset-y-0 cursor-grab border-x-2 border-accent bg-accent/20"
          style={{ left: pct(range.start), width: `max(4px, ${pct(range.end - range.start)})` }}
        />
      </div>
      <div className="tabular mt-1 flex justify-between text-[10px] text-subtle">
        <span>0:00</span>
        {heatmap.length > 0 && <span>Graph: how often each part is replayed</span>}
        <span>{formatClock(duration)}</span>
      </div>
    </div>
  );
}

function TimeInput({ label, value, onCommit }: { label: string; value: number; onCommit: (value: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = (): void => {
    if (text === null) return;
    const v = parseClock(text);
    setText(null);
    if (v !== null) onCommit(v);
  };
  return (
    <label className="flex h-7 items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2 text-xs focus-within:border-accent">
      <span className="text-subtle">{label}</span>
      <input
        className="tabular w-16 bg-transparent text-right text-text outline-none"
        value={text ?? formatClock(value)}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          else if (e.key === 'Escape') {
            e.stopPropagation();
            setText(null);
          }
        }}
        aria-label={`Section ${label.toLowerCase()} (h:mm:ss)`}
      />
    </label>
  );
}
