import { useEffect, useState } from 'react';
import type { BenchConfig } from '../../shared/ipc';
import { BenchRunner } from './bench/BenchRunner';
import { TopBar } from './components/TopBar';
import { useApp } from './store';
import { EditorView } from './views/EditorView';
import { LabView } from './views/LabView';

export function App() {
  const view = useApp((s) => s.view);
  // undefined = still asking main; null = normal launch.
  const [bench, setBench] = useState<BenchConfig | null | undefined>(undefined);

  useEffect(() => {
    void window.clipper.bench.getConfig().then(setBench);
  }, []);

  if (bench === undefined) return null;
  if (bench) return <BenchRunner config={bench} />;

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <main className="min-h-0 flex-1">{view === 'editor' ? <EditorView /> : <LabView />}</main>
    </div>
  );
}
