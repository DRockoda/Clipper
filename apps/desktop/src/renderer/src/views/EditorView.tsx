import { Upload } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ContextMenuHost } from '../editor/ContextMenu';
import { Notices, UnsavedPrompt } from '../editor/Dialogs';
import { ReplaceMediaDialog } from '../editor/ReplaceMediaDialog';
import { ExportDialog } from '../editor/ExportDialog';
import { ExportQueue } from '../editor/ExportQueue';
import { LinkImportDialog } from '../editor/LinkImportDialog';
import { PreviewPanel } from '../editor/PreviewPanel';
import { SidePanel } from '../editor/SidePanel';
import { handleShortcut, registerExportShortcut } from '../editor/shortcuts';
import { TemplateDialogs } from '../editor/templates/TemplateDialogs';
import { Timeline } from '../editor/timeline/Timeline';
import { importFiles, newProject, notify, useEditor } from '../state/editor';
import { useApp } from '../store';
import { WelcomeView } from './WelcomeView';

const TIMELINE_KEY = 'clipper.timelineHeight';
const MIN_TIMELINE = 160;
const MIN_TOP = 260;
/** The right-hand tabbed panel (media, shorts, text, effects, transitions, inspector). */
const SIDE_WIDTH = 400;

/** The editor: welcome screen without a project, else the preview over the timeline on the left and one tabbed panel on the right. */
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
      {dialog === 'link' && hasDoc && <LinkImportDialog onClose={() => openDialog(null)} />}
      {hasDoc && <TemplateDialogs />}
      {hasDoc && <ReplaceMediaDialog />}
      <ContextMenuHost />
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

function Workspace() {
  const container = useRef<HTMLDivElement>(null);
  const [timelineHeight, setTimelineHeight] = useState(() => Number(localStorage.getItem(TIMELINE_KEY)) || 340);

  const startResize = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent): void => {
      const height = Math.round(Math.min(box.height - MIN_TOP, Math.max(MIN_TIMELINE, box.bottom - ev.clientY)));
      setTimelineHeight(height);
      localStorage.setItem(TIMELINE_KEY, String(height));
    };
    const up = (): void => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  return (
    <div ref={container} className="relative h-full">
      <div
        className="grid h-full gap-px bg-border"
        style={{ gridTemplateColumns: `minmax(0,1fr) ${SIDE_WIDTH}px`, gridTemplateRows: `minmax(0,1fr) ${timelineHeight}px` }}
      >
        <div className="col-start-1 row-start-1 grid min-h-0 min-w-0">
          <PreviewPanel />
        </div>
        <div className="col-start-1 row-start-2 grid min-h-0 min-w-0">
          <Timeline />
        </div>
        <div className="col-start-2 row-span-2 row-start-1 grid min-h-0 min-w-0">
          <SidePanel />
        </div>
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize timeline"
        onPointerDown={startResize}
        className="absolute left-0 z-10 h-1.5 cursor-row-resize hover:bg-accent/40"
        style={{ bottom: timelineHeight - 3, right: SIDE_WIDTH }}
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
