import { Panel } from '@clipper/ui';
import { Upload } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Notices, UnsavedPrompt } from '../editor/Dialogs';
import { ExportDialog } from '../editor/ExportDialog';
import { Inspector } from '../editor/Inspector';
import { LibraryPanel } from '../editor/LibraryPanel';
import { PreviewPanel } from '../editor/PreviewPanel';
import { ShortsPanel } from '../editor/ShortsPanel';
import { handleShortcut, registerExportShortcut } from '../editor/shortcuts';
import { Timeline } from '../editor/timeline/Timeline';
import { importFiles, newProject, notify, useEditor } from '../state/editor';
import { useApp } from '../store';
import { WelcomeView } from './WelcomeView';

const TIMELINE_KEY = 'clipper.timelineHeight';
const MIN_TIMELINE = 160;
const MIN_TOP = 260;

/** The editor: welcome screen without a project, else library | preview | inspector over the timeline. */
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
      <UnsavedPrompt />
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
  const [timelineHeight, setTimelineHeight] = useState(() => Number(localStorage.getItem(TIMELINE_KEY)) || 300);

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
        style={{ gridTemplateColumns: '272px minmax(0,1fr) 300px', gridTemplateRows: `minmax(0,1fr) ${timelineHeight}px` }}
      >
        <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_minmax(0,232px)] gap-px">
          <LibraryPanel />
          <Panel title="Shorts">
            <ShortsPanel />
          </Panel>
        </div>
        <PreviewPanel />
        <Inspector />
        <Timeline />
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize timeline"
        onPointerDown={startResize}
        className="absolute inset-x-0 z-10 h-1.5 cursor-row-resize hover:bg-accent/40"
        style={{ bottom: timelineHeight - 3 }}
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
