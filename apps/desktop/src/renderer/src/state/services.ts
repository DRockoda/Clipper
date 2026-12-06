import { create } from 'zustand';
import type { LinkJob, ToolsStatus } from '../../../shared/ipc';
import { DEFAULT_SETTINGS, type Settings } from '../../../shared/settings';

interface ServicesState {
  settings: Settings;
  tools: ToolsStatus | null;
  links: LinkJob[];
}

/** App settings, yt-dlp/Deno status and the link download queue, mirrored from main. */
export const useServices = create<ServicesState>(() => ({
  settings: DEFAULT_SETTINGS,
  tools: null,
  links: [],
}));

const listeners = new Set<(jobs: LinkJob[], previous: LinkJob[]) => void>();

/** Called with the queue whenever it changes (the editor imports finished downloads). */
export function onLinkJobs(listener: (jobs: LinkJob[], previous: LinkJob[]) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setJobs(jobs: LinkJob[]): void {
  const previous = useServices.getState().links;
  useServices.setState({ links: jobs });
  for (const l of listeners) l(jobs, previous);
}

export function initServices(): void {
  void window.clipper.settings.get().then((settings) => useServices.setState({ settings }));
  window.clipper.settings.onChange((settings) => useServices.setState({ settings }));
  void window.clipper.tools.status().then((tools) => useServices.setState({ tools }));
  window.clipper.tools.onStatus((tools) => useServices.setState({ tools }));
  void window.clipper.links.list().then(setJobs);
  window.clipper.links.onJobs(setJobs);
}

export function settings(): Settings {
  return useServices.getState().settings;
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  useServices.setState({ settings: await window.clipper.settings.update(patch) });
}
