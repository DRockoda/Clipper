/**
 * Stand-ins for the native file dialogs, set only by the development capture run (dev-capture.ts,
 * unpackaged builds) so it can drive import, export and profiles through the real UI.
 */
export const devDialogs: {
  nextPick: string[] | null;
  exportDir: string | null;
  folder: string | null;
  /** File the next "add a file to the profile" dialog picks. */
  profileAsset: string | null;
  /** Where the next profile export is saved, and which .clipprofile the next import reads. */
  profileExport: string | null;
  profileImport: string | null;
  /** Where the next first save of a project goes. */
  projectSave: string | null;
} = {
  nextPick: null,
  exportDir: null,
  folder: null,
  profileAsset: null,
  profileExport: null,
  profileImport: null,
  projectSave: null,
};
