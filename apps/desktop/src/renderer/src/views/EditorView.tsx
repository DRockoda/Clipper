import { cn } from '@clipper/ui';
import { Upload } from 'lucide-react';
import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ContextMenuHost } from '../editor/ContextMenu';
import { SpeedDialog } from '../editor/SpeedDialog';
import { Notices, UnsavedPrompt } from '../editor/Dialogs';
import { ExportDialog } from '../editor/ExportDialog';
import { ExportQueue } from '../editor/ExportQueue';
import { AddMediaDialog } from '../editor/AddMediaDialog';
import { PreviewPanel } from '../editor/PreviewPanel';
import { Inspector } from '../editor/Inspector';
import { RAIL_WIDTH, SidePanel, useLibraryOpen } from '../editor/SidePanel';
import { handleShortcut, registerExportShortcut } from '../editor/shortcuts';
import { TemplateDialogs } from '../editor/templates/TemplateDialogs';
import { Timeline } from '../editor/timeline/Timeline';
import { importFiles, newProject, notify, useEditor } from '../state/editor';
import { useApp } from '../store';
import { WelcomeView } from './WelcomeView';

const TIMELINE_KEY = 'clipper.timelineHeight';
const LEFT_KEY = 'clipper.libraryWidth';
const RIGHT_KEY = 'clipper.inspectorWidth';
const MIN_TIMELINE = 160;
const MIN_TOP = 260;
/** The library on the left (its icon rail included) and Properties on the right. */
const LEFT = { min: 300, def: 372, max: 600 };
const RIGHT = { min: 300, def: 340, max: 520 };
/** The preview in the middle never gets narrower than this. */
const MIN_PREVIEW = 340;

/** How long the library takes to slide shut or open, and the curve it follows. */
const SLIDE_MS = 240;
const SLIDE = 'duration-[240ms] ease-[cubic-bezier(0.4,0,0.2,1)]';

/** True for a moment after `open` changes: only then do the columns glide (dragging a separator must stay immediate). */
function useSliding(open: boolean): boolean {
  const [seen, setSeen] = useState(open);
  const [sliding, setSliding] = useState(false);
  if (seen !== open) {
    setSeen(open);
    setSliding(true);
  }
  useEffect(() => {
    if (!sliding) return;
    const timer = window.setTimeout(() => setSliding(false), SLIDE_MS);
    return () => window.clearTimeout(timer);
  }, [sliding, open]);
  return sliding;
}

const clamp = (v: number, min: number, max: number): number => Math.round(Math.min(max, Math.max(min, v)));
const saved = (key: string, fallback: number): number => Number(localStorage.getItem(key)) || fallback;

/**
 * The editor: welcome screen without a project, else the library on the left and Properties on the right (both over the
 * full height), with the preview and the timeline under it in the middle.
 */
export function EditorView() {
  const hasDoc = useEditor((s) => s.doc !== null);
  const dialog = useApp((s) => s.dialog);
  const openDialog = useApp((s) => s.openDialog);
  const dropping = useFileDrop();

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => handleShortcut(e);
    window.addEventListener('keydown', onKey);
    registerExportShortcut(() => {
      if (useEditor.getState().doc) useApp.getState().openDialog('export');
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      registerExportShortcut(null);
    };
  }, []);

  return (
    <>
      {hasDoc ? <Workspace /> : <WelcomeView />}
      {dialog === 'export' && hasDoc && <ExportDialog onClose={() => openDialog(null)} />}
      {dialog === 'link' && hasDoc && <AddMediaDialog onClose={() => openDialog(null)} />}
      {hasDoc && <TemplateDialogs />}
      <ContextMenuHost />
      {hasDoc && <SpeedDialog />}
      <UnsavedPrompt />
      <ExportQueue />
      <Notices />
      {dropping && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="flex items-center gap-2 rounded-lg border-2 border-dashed border-accent bg-surface px-6 py-4 text-sm font-medium">
            <Upload size={16} className="text-accent" /> Drop to import
          </div>
        </div>
      )}
    </>
  );
}

// The panels take their data from the stores, not from Workspace, so a column being dragged does not redraw them.
const MemoSidePanel = memo(SidePanel);
const MemoPreviewPanel = memo(PreviewPanel);
const MemoTimeline = memo(Timeline);
const MemoInspector = memo(Inspector);

function Workspace() {
  const container = useRef<HTMLDivElement>(null);
  const [timelineHeight, setTimelineHeight] = useState(() => saved(TIMELINE_KEY, 340));
  const [leftWidth, setLeftWidth] = useState(() => saved(LEFT_KEY, LEFT.def));
  const [rightWidth, setRightWidth] = useState(() => saved(RIGHT_KEY, RIGHT.def));
  const [boxWidth, setBoxWidth] = useState(() => window.innerWidth);
  const libraryOpen = useLibraryOpen();
  const sliding = useSliding(libraryOpen);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setBoxWidth(el.clientWidth));
    observer.observe(el);
    setBoxWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  // A narrow window gives the columns up before the preview in the middle.
  const room = Math.max(0, boxWidth - MIN_PREVIEW);
  // The width the library has when open: it keeps it while it slides shut, so nothing inside it reflows.
  const openLeft = clamp(leftWidth, LEFT.min, Math.max(LEFT.min, Math.min(LEFT.max, room - RIGHT.min)));
  const left = libraryOpen ? openLeft : RAIL_WIDTH;
  const right = clamp(rightWidth, RIGHT.min, Math.max(RIGHT.min, Math.min(RIGHT.max, room - left)));

  /**
   * Starts dragging a separator; `apply` turns the pointer position into the new size. The pointer reports far more often
   * than the screen draws, so the size follows it once per frame (and the panels, which do not depend on it, are not redrawn);
   * what is kept for next time is written when the separator is let go.
   */
  const startDrag =
    (apply: (ev: PointerEvent, box: DOMRect) => [key: string, size: number]) =>
    (e: ReactPointerEvent<HTMLDivElement>): void => {
      const box = container.current?.getBoundingClientRect();
      if (!box) return;
      e.preventDefault();
      const handle = e.currentTarget;
      handle.setPointerCapture(e.pointerId);
      let frame = 0;
      let latest: PointerEvent | null = null;
      let kept: [string, number] | null = null;
      const paint = (): void => {
        frame = 0;
        if (latest) kept = apply(latest, box);
      };
      const move = (ev: PointerEvent): void => {
        latest = ev;
        if (!frame) frame = requestAnimationFrame(paint);
      };
      const up = (): void => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        if (frame) cancelAnimationFrame(frame);
        paint();
        if (kept) localStorage.setItem(kept[0], String(kept[1]));
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    };

  const dragTimeline = startDrag((ev, box) => {
    const height = clamp(box.bottom - ev.clientY, MIN_TIMELINE, box.height - MIN_TOP);
    setTimelineHeight(height);
    return [TIMELINE_KEY, height];
  });
  const dragLeft = startDrag((ev, box) => {
    const width = clamp(ev.clientX - box.left, LEFT.min, Math.min(LEFT.max, box.width - right - MIN_PREVIEW));
    setLeftWidth(width);
    return [LEFT_KEY, width];
  });
  const dragRight = startDrag((ev, box) => {
    const width = clamp(box.right - ev.clientX, RIGHT.min, Math.min(RIGHT.max, box.width - left - MIN_PREVIEW));
    setRightWidth(width);
    return [RIGHT_KEY, width];
  });

  const grip = 'absolute z-10 hover:bg-accent/40';
  return (
    <div ref={container} className="relative h-full">
      <div
        className={cn('grid h-full gap-px bg-border', sliding && `transition-[grid-template-columns] ${SLIDE}`)}
        style={{
          gridTemplateColumns: `${left}px minmax(0,1fr) ${right}px`,
          gridTemplateRows: `minmax(0,1fr) ${timelineHeight}px`,
        }}
      >
        <div className="col-start-1 row-span-2 row-start-1 grid min-h-0 min-w-0">
          <MemoSidePanel panelWidth={openLeft - RAIL_WIDTH} />
        </div>
        <div className="col-start-2 row-start-1 grid min-h-0 min-w-0">
          <MemoPreviewPanel />
        </div>
        <div className="col-start-2 row-start-2 grid min-h-0 min-w-0">
          <MemoTimeline />
        </div>
        <div className="col-start-3 row-span-2 row-start-1 grid min-h-0 min-w-0">
          <MemoInspector />
        </div>
      </div>
      {libraryOpen && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize library"
          onPointerDown={dragLeft}
          className={`${grip} top-0 bottom-0 w-1.5 cursor-col-resize`}
          style={{ left: left - 3 }}
        />
      )}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize properties"
        onPointerDown={dragRight}
        className={`${grip} top-0 bottom-0 w-1.5 cursor-col-resize`}
        style={{ right: right - 3 }}
      />
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize timeline"
        onPointerDown={dragTimeline}
        className={cn(grip, 'h-1.5 cursor-row-resize', sliding && `transition-[left] ${SLIDE}`)}
        style={{ bottom: timelineHeight - 3, left, right }}
      />
    </div>
  );
}

/** Files dragged in from Explorer: shows the drop overlay and imports media files. */
function useFileDrop(): boolean {
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const onEnter = (e: DragEvent): void => {
      if (!hasFiles(e)) return;
      depth++;
      setDropping(true);
    };
    const onLeave = (e: DragEvent): void => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDropping(false);
    };
    const onOver = (e: DragEvent): void => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (e: DragEvent): void => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDropping(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      void (async () => {
        const paths = await window.clipper.media.droppedPaths(files);
        if (!paths.length) {
          notify("Those files aren't video, audio or images The Clipper can import.", 'error');
          return;
        }
        if (!useEditor.getState().doc) newProject();
        await importFiles(paths);
      })();
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  return dropping;
}
