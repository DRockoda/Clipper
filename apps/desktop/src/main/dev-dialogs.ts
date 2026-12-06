/**
 * Stand-ins for the native file dialogs, set only by the development capture run (dev-capture.ts,
 * unpackaged builds) so it can drive import and export through the real UI.
 */
export const devDialogs: { nextPick: string[] | null; exportDir: string | null; folder: string | null } = {
  nextPick: null,
  exportDir: null,
  folder: null,
};
