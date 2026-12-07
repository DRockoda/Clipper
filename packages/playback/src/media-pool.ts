import { openMedia, type OpenedMedia } from './media';

/**
 * Opens each media URL once and shares it between timeline items (a podcast cut into 30 clips is
 * still one open file). Images decode to an ImageBitmap instead.
 */
export class MediaPool {
  private readonly media = new Map<string, Promise<OpenedMedia>>();
  private readonly images = new Map<string, Promise<ImageBitmap>>();
  /** Called with a URL whose file has just been closed, so anything holding a decoder made from it lets go. */
  onClosed?: (url: string) => void;

  get(url: string): Promise<OpenedMedia> {
    let entry = this.media.get(url);
    if (!entry) {
      entry = openMedia(url);
      // A failed open shouldn't stay cached forever (the file may come back).
      entry.catch(() => this.media.delete(url));
      this.media.set(url, entry);
    }
    return entry;
  }

  image(url: string): Promise<ImageBitmap> {
    let entry = this.images.get(url);
    if (!entry) {
      entry = fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error(`Image request failed (${r.status})`);
          return r.blob();
        })
        .then((blob) => createImageBitmap(blob));
      entry.catch(() => this.images.delete(url));
      this.images.set(url, entry);
    }
    return entry;
  }

  /** Closes everything not in `keep`. */
  prune(keep: Set<string>): void {
    for (const [url, entry] of this.media) {
      if (keep.has(url)) continue;
      this.media.delete(url);
      this.onClosed?.(url);
      void entry.then((m) => m.dispose()).catch(() => undefined);
    }
    for (const [url, entry] of this.images) {
      if (keep.has(url)) continue;
      this.images.delete(url);
      void entry.then((b) => b.close()).catch(() => undefined);
    }
  }

  dispose(): void {
    this.prune(new Set());
  }
}
