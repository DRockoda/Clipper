import { useEffect, useState } from 'react';
import type { BenchConfig } from '../../shared/ipc';
import { BenchRunner } from './bench/BenchRunner';
import { TopBar } from './components/TopBar';
import { isTyping } from './editor/common';
import { ProductGuide } from './editor/ProductGuide';
import { ProfileDialog } from './editor/ProfileDialog';
import { SettingsDialog, ShortcutSheet } from './editor/SettingsDialog';
import { useApp } from './store';
import { EditorView } from './views/EditorView';
import { LabDialog } from './views/LabView';

/** Ctrl+, opens Settings; ? or F1 the shortcut sheet. Works in every view, project open or not. */
function onAppKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || isTyping(e.target) || document.querySelector('[aria-modal="true"]')) return;
  const { openDialog } = useApp.getState();
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && !e.shiftKey && !e.altKey && e.code === 'Comma') {
    e.preventDefault();
    openDialog('settings');
  } else if (!ctrl && !e.altKey && (e.key === '?' || e.key === 'F1')) {
    e.preventDefault();
    openDialog('shortcuts');
  }
}

export function App() {
  const dialog = useApp((s) => s.dialog);
  const openDialog = useApp((s) => s.openDialog);
  // undefined = still asking main; null = normal launch.
  const [bench, setBench] = useState<BenchConfig | null | undefined>(undefined);

  useEffect(() => {
    void window.clipper.bench.getConfig().then(setBench);
  }, []);

  useEffect(() => {
    // Capture phase: runs before the editor's own shortcut handler, which skips handled keys.
    window.addEventListener('keydown', onAppKey, true);
    return () => window.removeEventListener('keydown', onAppKey, true);
  }, []);

  if (bench === undefined) return null;
  if (bench) return <BenchRunner config={bench} />;

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <main className="min-h-0 flex-1">
        <EditorView />
      </main>
      <ProfileDialog />
      {dialog === 'settings' && <SettingsDialog onClose={() => openDialog(null)} />}
      {dialog === 'shortcuts' && <ShortcutSheet onClose={() => openDialog(null)} />}
      {dialog === 'guide' && <ProductGuide onClose={() => openDialog(null)} />}
      {dialog === 'lab' && <LabDialog onClose={() => openDialog(null)} />}
    </div>
  );
}
