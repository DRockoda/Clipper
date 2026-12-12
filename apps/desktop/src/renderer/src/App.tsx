import { lazy, Suspense, useEffect, useState } from 'react';
import type { BenchConfig } from '../../shared/ipc';
import { TopBar } from './components/TopBar';
import { isTyping } from './editor/common';
import { ProfileDialog } from './editor/ProfileDialog';
import { useApp } from './store';
import { EditorView } from './views/EditorView';

// Windows that are only sometimes opened load when first asked for, so they are not part of starting up.
const BenchRunner = lazy(() => import('./bench/BenchRunner').then((m) => ({ default: m.BenchRunner })));
const ProductGuide = lazy(() => import('./editor/ProductGuide').then((m) => ({ default: m.ProductGuide })));
const SettingsDialog = lazy(() => import('./editor/SettingsDialog').then((m) => ({ default: m.SettingsDialog })));
const ShortcutSheet = lazy(() => import('./editor/SettingsDialog').then((m) => ({ default: m.ShortcutSheet })));
const SystemInfoDialog = lazy(() => import('./editor/SystemInfoDialog').then((m) => ({ default: m.SystemInfoDialog })));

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
  if (bench)
    return (
      <Suspense fallback={null}>
        <BenchRunner config={bench} />
      </Suspense>
    );

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <main className="min-h-0 flex-1">
        <EditorView />
      </main>
      <ProfileDialog />
      <Suspense fallback={null}>
        {dialog === 'settings' && <SettingsDialog onClose={() => openDialog(null)} />}
        {dialog === 'shortcuts' && <ShortcutSheet onClose={() => openDialog(null)} />}
        {dialog === 'guide' && <ProductGuide onClose={() => openDialog(null)} />}
        {dialog === 'system' && <SystemInfoDialog onClose={() => openDialog(null)} />}
      </Suspense>
    </div>
  );
}
