import { contentGhostShort, frameShape, shortDuration, sourceViewShort, type Short } from '@clipper/core';
import {
  cn,
  IconButton,
  Menu,
  MenuCheckItem,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  Panel,
  Tooltip,
  Select,
} from '@clipper/ui';
import { Check, Maximize, RectangleHorizontal, RectangleVertical, Square } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { sourceShort, stableResolver } from '../engine/source-short';
import { TimelinePlayer } from '../engine/timeline-player';
import { loadAllFonts, loadBundledFonts } from '../fonts';
import { useContent } from '../state/content';
import { activeShort, mediaAsset, notify, setMode, useEditor, type EditorMode } from '../state/editor';
import { doneEditingSource, useLayoutEdit } from '../state/layout-edit';
import { phoneBridge, usePhonePreview } from '../state/phone-preview';
import { isMaskEditing, selectedVideo, stopMaskEditing, useMaskUi } from '../state/masks';
import {
  attachPlayer,
  reportTime,
  seek,
  setQuality,
  setSafeZoneId,
  setSafeZones,
  switchContext,
  togglePlay,
  usePlayback,
  type PlaybackQuality,
} from '../state/playback';
import { Segmented, useElementSize } from './common';
import { ADD_DRAG_TYPE, takeAddDrop } from './drag-types';
import { GuidesOverlay } from './GuidesOverlay';
import { LayoutWindows, SourceRects, useLayoutItem } from './LayoutOverlay';
import { WindowCapsules } from './inspector/LayoutSection';
import { MaskOverlay } from './MaskOverlay';
import { ShapeDrawLayer } from './shape-tool';
import { ShortNameTag } from './ShortNameTag';
import { useStageView } from './stage-view';
import { setShortFormat, showCanvasOptions } from '../state/templates';
import { openContextMenu, type ContextMenuItem } from './ContextMenu';
import { PhonePreview } from './PhonePreview';
import { PlaybackBar } from './PlaybackBar';
import { useColourUi, withoutGrade } from '../state/colour-ui';
import { hasSafeZoneLook, SafeZones } from './SafeZones';
import { TransformOverlay } from './TransformOverlay';

/** Room kept round a fitted canvas, in pixels (the top holds the short's name). */
const STAGE_PAD_X = 16;
const STAGE_PAD_TOP = 32;
const STAGE_PAD_BOTTOM = 12;
/** The fitted canvas sits this far under the stage's middle, to leave the name its room. */
const STAGE_SHIFT = (STAGE_PAD_TOP - STAGE_PAD_BOTTOM) / 2;

/** The short (or source clip) the preview shows, and the key its playhead is remembered under. */
export function usePreviewTarget(): { short: Short | null; key: string | null; mode: EditorMode } {
  const mode = useEditor((s) => s.mode);
  const short = useEditor((s) => activeShort(s));
  const media = useEditor((s) => mediaAsset(s.selectedMediaId, s));
  if (mode === 'source') return { short: media ? sourceShort(media) : null, key: media ? `source:${media.id}` : null, mode };
  return { short, key: short ? `short:${short.id}` : null, mode };
}

export function PreviewPanel() {
  const { short, key, mode } = usePreviewTarget();
  const runtime = useEditor((s) => s.media);
  const resolver = stableResolver(runtime);
  const quality = usePlayback((s) => s.quality);
  const safeZones = usePlayback((s) => s.safeZones);
  const safeZoneId = usePlayback((s) => s.safeZoneId);
  const allZones = useContent((s) => s.library.safeZones);
  const phoneOpen = usePhonePreview((s) => s.open);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<TimelinePlayer | null>(null);
  const lastKey = useRef<string | null>(null);
  const stage = useElementSize(stageRef);

  // Drawing speaker rectangles: the preview shows that clip's whole source frame instead of the layout.
  const layoutItem = useLayoutItem(mode === 'timeline' ? short : null);
  const sourceItemId = useLayoutEdit((s) => s.sourceItemId);
  const editingItem = layoutItem && layoutItem.id === sourceItemId ? layoutItem : null;
  const editingId = editingItem?.id ?? null;
  // The phone apps' buttons and captions only mean something on a tall frame: not on a square or wide one.
  const portrait = !!short && short.canvas.height > short.canvas.width;

  // Mask editing: the preview shows the selected clip's mask handles instead of its transform box.
  const maskEditing = useMaskUi(isMaskEditing);
  const maskId = useMaskUi((s) => s.maskId);
  const maskItem = useEditor((s) => (mode === 'timeline' ? selectedVideo(activeShort(s), s.selection) : null));
  const maskItemId = maskItem?.id ?? null;
  const maskStillThere = !!maskItem && (!maskId || maskItem.masks.some((m) => m.id === maskId));
  useEffect(() => {
    // The clip was deselected or the mask removed (undo, delete): leave mask editing.
    if (maskEditing && (!maskItemId || !maskStillThere)) stopMaskEditing();
  }, [maskEditing, maskItemId, maskStillThere]);
  const maskOverlay = maskEditing && !editingItem && maskItem && mode === 'timeline' ? maskItem : null;
  const editingMedia = useEditor((s) => (editingItem ? mediaAsset(editingItem.mediaId, s) : null));
  const sourceW = editingMedia?.width || 1920;
  const sourceH = editingMedia?.height || 1080;
  // Positioning the picture inside a window: the part of the video the window hides shows greyed around it.
  const contentItemId = useLayoutEdit((s) => s.contentEditItemId);
  const contentRegionId = useLayoutEdit((s) => s.regionId);
  const contentItem = layoutItem && layoutItem.id === contentItemId && !editingItem ? layoutItem : null;
  const contentMedia = useEditor((s) => (contentItem ? mediaAsset(contentItem.mediaId, s) : null));
  const compareId = useColourUi((s) => s.compareId);
  const arranged = useMemo(() => {
    if (short && editingId) return sourceViewShort(short, editingId, { width: sourceW, height: sourceH });
    if (short && contentItem && layoutItem) {
      const source = { width: contentMedia?.width || 1920, height: contentMedia?.height || 1080 };
      const local = Math.max(0, Math.min(layoutItem.duration, usePlayback.getState().time - layoutItem.start));
      const region = layoutItem.layout?.regions.find((r) => r.id === contentRegionId) ?? layoutItem.layout?.regions[0];
      return region ? contentGhostShort(short, layoutItem.id, region.id, local, source) : short;
    }
    return short;
  }, [short, editingId, sourceW, sourceH, contentItem, layoutItem, contentRegionId, contentMedia]);
  // Holding "compare" on a colour effect shows the clip without its colour changes.
  const shown = useMemo(() => (compareId && arranged ? withoutGrade(arranged, compareId) : arranged), [arranged, compareId]);
  useEffect(() => {
    if (sourceItemId && !editingItem) doneEditingSource();
  }, [sourceItemId, editingItem]);

  useEffect(() => {
    const player = new TimelinePlayer(canvasRef.current!);
    player.onTime = reportTime;
    player.onError = (m) => notify(m, 'error');
    playerRef.current = player;
    attachPlayer(player);
    // The phone panel gets every frame this preview draws.
    player.onPresent = (c) => phoneBridge.sink?.(c);
    phoneBridge.redraw = () => player.requestPresent();
    // Text drawn before the bundled fonts arrive used a fallback face: redraw it once they have.
    const redraw = (): void => {
      if (playerRef.current === player) player.invalidate();
    };
    void loadBundledFonts().then(redraw);
    void loadAllFonts().then(redraw);
    return () => {
      attachPlayer(null);
      phoneBridge.redraw = null;
      player.dispose();
      playerRef.current = null;
      lastKey.current = null;
    };
  }, []);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    player.setShort(shown, resolver);
    if (key && key !== lastKey.current) {
      lastKey.current = key;
      player.pause();
      player.seek(switchContext(key));
    }
  }, [shown, resolver, key]);

  // Fit the frame into the stage, with room above it for the short's name; zoom works on from there.
  const fit = useMemo(() => {
    if (!shown) return { width: 0, height: 0 };
    const aspect = shown.canvas.width / shown.canvas.height;
    const height = Math.max(0, Math.min(stage.height - STAGE_PAD_TOP - STAGE_PAD_BOTTOM, (stage.width - 2 * STAGE_PAD_X) / aspect));
    return { width: height * aspect, height };
  }, [shown, stage.width, stage.height]);
  const { view, moved, startPan, reset } = useStageView(stageRef, fit, key, STAGE_SHIFT);
  const display = { width: Math.round(fit.width * view.zoom), height: Math.round(fit.height * view.zoom) };
  const origin = {
    left: Math.round((stage.width - display.width) / 2 + view.x),
    top: Math.round((stage.height - display.height) / 2 + STAGE_SHIFT + view.y),
  };

  useEffect(() => {
    const player = playerRef.current;
    if (!player || !shown || display.width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.min(shown.canvas.width, display.width * dpr * quality);
    player.setOutputSize(w, (w * shown.canvas.height) / shown.canvas.width);
  }, [display.width, display.height, quality, shown]);

  const shapeZones = short ? allZones.filter((z) => z.aspect === frameShape(short.canvas) && hasSafeZoneLook(z)) : [];
  const zone = shapeZones.find((z) => z.id === safeZoneId) ?? shapeZones[0] ?? null;

  return (
    <Panel
      title={
        <Segmented<EditorMode>
          className="w-44 normal-case"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'source', label: 'Source', title: 'Watch a clip and mark In/Out (Shift+1)' },
            { value: 'timeline', label: 'Editor', title: 'The short you are editing (Shift+2)' },
          ]}
        />
      }
      actions={
        <div className="flex items-center gap-1">
          {short && mode === 'timeline' && <FormatButtons short={short} />}
          <Tooltip content="Playback resolution (lower is smoother on slow PCs; export is always full quality)">
            <Select
              className="h-7 rounded-md border border-border bg-surface-2 px-1.5 text-[11px] text-muted outline-none"
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value) as PlaybackQuality)}
              aria-label="Playback resolution"
            >
              <option value={1}>Full</option>
              <option value={0.5}>1/2</option>
              <option value={0.25}>1/4</option>
            </Select>
          </Tooltip>
          {portrait && mode === 'timeline' && <SafeZoneMenu zones={shapeZones} zoneId={zone?.id ?? null} on={safeZones} />}
        </div>
      }
    >
      <div
        ref={stageRef}
        className="relative min-h-0 flex-1 overflow-hidden bg-pasteboard"
        data-preview-stage
        data-zoom={view.zoom}
        // A text or graphic dragged from its tab lands where it is let go.
        onDragOver={(e) => {
          if (mode === 'timeline' && short && e.dataTransfer.types.includes(ADD_DRAG_TYPE)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes(ADD_DRAG_TYPE)) return;
          e.preventDefault();
          const box = canvasRef.current?.getBoundingClientRect();
          const add = takeAddDrop();
          if (!add || !box || box.width === 0) return;
          add({ x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height });
        }}
        onPointerDownCapture={startPan}
        // The empty space round the picture (as in Photoshop's pasteboard): clicking it opens the canvas settings.
        onPointerDown={(e) => {
          if (e.button === 0 && e.target === e.currentTarget && mode === 'timeline' && short) showCanvasOptions();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          openContextMenu(e.clientX, e.clientY, previewMenu(shapeZones, zone?.id ?? null, safeZones, quality, !!short));
        }}
      >
        {short && mode === 'timeline' && display.width > 0 && (
          <ShortNameTag
            short={short}
            left={Math.max(4, origin.left)}
            top={Math.max(2, origin.top - 28)}
            maxWidth={Math.max(180, display.width)}
          />
        )}
        <div className="absolute bg-canvas shadow-panel" style={{ ...origin, width: display.width, height: display.height }}>
          <canvas ref={canvasRef} data-preview className="block size-full" />
          {!short && (
            <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-xs text-white/60">
              {mode === 'source' ? 'Select a clip in My library to watch it here.' : 'No short yet.'}
            </div>
          )}
          {short && mode === 'timeline' && shortDuration(short) === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-xs text-white/60">
              Empty short. Open a clip in Source, mark In and Out, then add it here.
            </div>
          )}
          {short && mode === 'timeline' && safeZones && zone && portrait && !editingItem && (
            <SafeZones zone={zone} width={display.width} height={display.height} />
          )}
          {short && mode === 'timeline' && display.width > 0 && <GuidesOverlay width={display.width} height={display.height} />}
          {short && mode === 'timeline' && !editingItem && !maskOverlay && (
            <TransformOverlay short={short} width={display.width} height={display.height} />
          )}
          {short && maskOverlay && <MaskOverlay item={maskOverlay} width={display.width} height={display.height} />}
          {short && editingItem && <SourceRects short={short} item={editingItem} width={display.width} height={display.height} />}
          {short && layoutItem && !editingItem && !maskOverlay && (
            <LayoutWindows short={short} item={layoutItem} width={display.width} height={display.height} />
          )}
        </div>
        {short && mode === 'timeline' && !editingItem && !maskOverlay && (
          <ShapeDrawLayer shortId={short.id} canvas={short.canvas} picture={{ ...origin, ...display }} />
        )}
        {short && editingItem && (
          // While frames are drawn: the windows to switch between (bottom left) and the way out (bottom right), on the stage, clear of the picture.
          <>
            <div className="absolute bottom-3 left-3 z-20 max-w-[60%]" data-keep-edit data-stage-windows>
              <WindowCapsules item={editingItem} stage />
            </div>
            <button
              type="button"
              data-keep-edit
              data-done-drawing
              onClick={doneEditingSource}
              className="absolute right-3 bottom-3 z-20 flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-on-primary shadow-panel hover:brightness-95"
            >
              <Check size={14} aria-hidden /> Done drawing
            </button>
          </>
        )}
        {moved && (
          <button
            type="button"
            onClick={reset}
            title="Fit the canvas to the window again (scroll to zoom, drag with the middle button to move)"
            className={cn(
              'tabular absolute right-3 z-10 flex h-8 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 text-xs font-semibold text-text shadow-panel hover:bg-surface-3',
              editingItem ? 'bottom-16' : 'bottom-3',
            )}
            data-reset-view
          >
            <Maximize size={13} /> {Math.round(view.zoom * 100)}% · Reset
          </button>
        )}
      </div>
      {mode === 'source' && short && <SourceScrubber short={short} />}
      <PlaybackBar short={short} />
      {phoneOpen && <PhonePreview short={short} />}
    </Panel>
  );
}

const FORMATS = [
  { id: 'portrait', label: 'Portrait 9:16', width: 1080, height: 1920, icon: RectangleVertical },
  { id: 'landscape', label: 'Landscape 16:9', width: 1920, height: 1080, icon: RectangleHorizontal },
  { id: 'square', label: 'Square 1:1', width: 1080, height: 1080, icon: Square },
] as const;

/** Above the preview: the shape of the frame. The short is exported in it, and a canvas on it is fitted to it. */
function FormatButtons({ short }: { short: Short }) {
  return (
    <div
      className="mr-1 flex items-center gap-0.5 rounded-md border border-border p-0.5"
      role="radiogroup"
      aria-label="Frame shape"
      data-format-buttons
    >
      {FORMATS.map((f) => {
        const on = short.canvas.width === f.width && short.canvas.height === f.height;
        return (
          <Tooltip key={f.id} content={f.label}>
            <button
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={f.label}
              data-format={f.id}
              onClick={() => setShortFormat(f.width, f.height)}
              className={cn(
                'grid size-6 place-items-center rounded',
                on ? 'bg-accent text-accent-fg' : 'text-muted hover:bg-surface-2 hover:text-text',
              )}
            >
              <f.icon size={14} />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** Scrub bar for Source mode, showing the In/Out range. */
function SourceScrubber({ short }: { short: Short }) {
  const time = usePlayback((s) => s.time);
  const mediaId = useEditor((s) => s.selectedMediaId);
  const range = useEditor((s) => (s.selectedMediaId ? s.sourceRanges[s.selectedMediaId] : undefined));
  const barRef = useRef<HTMLDivElement>(null);
  const duration = Math.max(1, shortDuration(short));
  const pct = (t: number): string => `${(Math.min(duration, Math.max(0, t)) / duration) * 100}%`;

  const seekFromPointer = (clientX: number): void => {
    const rect = barRef.current!.getBoundingClientRect();
    seek(((clientX - rect.left) / rect.width) * duration);
  };

  return (
    <div className="shrink-0 px-3 pb-1">
      <div
        ref={barRef}
        className="relative h-6 cursor-pointer rounded bg-surface-2"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          seekFromPointer(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1) seekFromPointer(e.clientX);
        }}
      >
        {mediaId && (range?.in != null || range?.out != null) && (
          <div
            className="absolute inset-y-0 rounded bg-accent-soft ring-1 ring-accent/60 ring-inset"
            style={{ left: pct(range?.in ?? 0), right: `calc(100% - ${pct(range?.out ?? duration)})` }}
          />
        )}
        <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-accent" style={{ left: pct(time) }} />
      </div>
    </div>
  );
}

/** Right-click on the preview: play, the safe-zone overlay and which app it imitates, and the playback resolution. */
function previewMenu(
  zones: Array<{ id: string; name: string }>,
  zoneId: string | null,
  safeZonesOn: boolean,
  quality: PlaybackQuality,
  hasShort: boolean,
): ContextMenuItem[] {
  const tick = (on: boolean): string => (on ? '✓ ' : '    ');
  const items: ContextMenuItem[] = [
    { label: 'Play / pause', shortcut: 'Space', disabled: !hasShort, onSelect: togglePlay },
    { label: 'Back to the start', shortcut: 'Home', disabled: !hasShort, onSelect: () => seek(0) },
    { label: safeZonesOn ? 'Hide safe zones' : 'Show safe zones', separator: true, onSelect: () => setSafeZones(!safeZonesOn) },
  ];
  for (const z of zones) {
    items.push({
      label: `${tick(safeZonesOn && z.id === zoneId)}Safe zones: ${z.name}`,
      onSelect: () => {
        setSafeZoneId(z.id);
        setSafeZones(true);
      },
    });
  }
  for (const [value, label] of [
    [1, 'Full'],
    [0.5, '1/2'],
    [0.25, '1/4'],
  ] as const) {
    items.push({
      label: `${tick(quality === value)}Playback resolution: ${label}`,
      separator: value === 1,
      onSelect: () => setQuality(value),
    });
  }
  return items;
}

/** A phone showing what an app lays over the video: the button column on the right and the caption lines at the bottom. */
function SafeZoneIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="5" y="2" width="14" height="20" rx="3" />
      <circle cx="15.5" cy="9" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="12.6" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="16.2" r="0.9" fill="currentColor" stroke="none" />
      <path d="M8 15.5h4M8 18h2.6" />
    </svg>
  );
}

/** The safe zones in one place: a switch to show them on the preview, and which app they follow. */
function SafeZoneMenu({ zones, zoneId, on }: { zones: Array<{ id: string; name: string }>; zoneId: string | null; on: boolean }) {
  return (
    <Menu>
      <Tooltip content="Safe zones: keep text clear of the app's buttons and captions">
        <MenuTrigger asChild>
          <IconButton label="Safe zones" size="sm" active={on} data-safe-zone-menu>
            <SafeZoneIcon />
          </IconButton>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="end" className="w-64">
        <MenuLabel>Safe zones</MenuLabel>
        <MenuCheckItem checked={on} onCheckedChange={setSafeZones} data-safe-zone-switch>
          Show on the preview
        </MenuCheckItem>
        {zones.length > 0 && (
          <>
            <MenuSeparator />
            <MenuLabel>Leave room for</MenuLabel>
            <MenuRadioGroup
              value={zoneId ?? ''}
              onValueChange={(id) => {
                setSafeZoneId(id);
                setSafeZones(true);
              }}
            >
              {zones.map((z) => (
                <MenuRadioItem key={z.id} value={z.id} data-safe-zone-app={z.id}>
                  {z.name}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
