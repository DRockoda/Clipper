/**
 * The photos the previews are made of, from `assets/previews`: `preset-<look>.jpg` is the video of one preset and
 * `layout-<tile>-<n>.jpg` the n-th window of one layout tile. Where a file is missing the drawn stand-in is shown instead.
 * A file of the same name in `assets/previews/mine` (kept out of git) is shown in place of the one that ships.
 */
const shipped = import.meta.glob('../../assets/previews/*.{jpg,jpeg,png,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;
const mine = import.meta.glob('../../assets/previews/mine/*.{jpg,jpeg,png,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const named = (files: Record<string, string>): Array<[string, string]> =>
  Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1).replace(/\.\w+$/, ''), url]);

const byName = new Map([...named(shipped), ...named(mine)]);

export function previewPhoto(name: string): string | null {
  return byName.get(name) ?? null;
}
