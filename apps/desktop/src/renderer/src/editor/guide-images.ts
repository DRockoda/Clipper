/**
 * Pictures for the product guide: real crops of the app, kept in assets/guide as `<name>.jpg`. A card names its picture;
 * a name with no file simply shows no picture, so the guide never breaks if one is missing.
 */
const found = import.meta.glob('../assets/guide/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

const byName = new Map<string, string>();
for (const [path, url] of Object.entries(found)) {
  const name = /([^/\\]+)\.jpg$/.exec(path)?.[1];
  if (name) byName.set(name, url);
}

export const guideImage = (name: string | undefined): string | undefined => (name ? byName.get(name) : undefined);
