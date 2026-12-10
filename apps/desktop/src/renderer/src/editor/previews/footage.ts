import { previewPhoto } from '../templates/preview-photos';
import type { Picture } from './engine';

/**
 * What the filter, effect and transition tiles show: two pictures, `a` and `b` (a filter or effect is shown on `a`; a
 * transition goes from `a` to `b`). Each is a short video, `assets/previews/clip.mp4` and `clip-b.mp4`, where there is
 * one (a file of the same name in `previews/mine` wins), and otherwise a preview photo.
 */
const clips = import.meta.glob(['../../assets/previews/clip*.{mp4,webm}', '../../assets/previews/mine/clip*.{mp4,webm}'], {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const clipUrl = (name: string): string | undefined =>
  Object.entries(clips)
    .filter(([path]) => path.split('/').at(-1)!.startsWith(`${name}.`))
    .sort(([a], [b]) => Number(a.includes('/mine/')) - Number(b.includes('/mine/')))
    .at(-1)?.[1];

/** Where in each clip a tile starts (and rests): the second one in its tunnel, which looks nothing like the first. */
const CLIPS = {
  a: { url: clipUrl('clip'), from: 1 },
  b: { url: clipUrl('clip-b'), from: 18 },
};

const PHOTOS: Array<[string, [string, string]]> = [
  ['preset-hook-viral', ['#3d6fa8', '#e0a458']],
  ['preset-comment-spotlight', ['#26344f', '#7fb2c9']],
];

async function photo(name: string, colours: [string, string]): Promise<ImageBitmap> {
  const url = previewPhoto(name);
  if (url) {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
      return await createImageBitmap(img);
    } catch {
      /* the drawn picture below */
    }
  }
  const c = new OffscreenCanvas(640, 360);
  const g = c.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 640, 360);
  sky.addColorStop(0, colours[0]);
  sky.addColorStop(1, colours[1]);
  g.fillStyle = sky;
  g.fillRect(0, 0, 640, 360);
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.beginPath();
  g.arc(220, 330, 150, 0, Math.PI * 2);
  g.fill();
  return createImageBitmap(c);
}

/** Loads a clip and waits for the frame it starts on. */
async function video({ url, from }: { url: string; from: number }): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.muted = true;
  v.loop = true;
  v.preload = 'auto';
  v.src = url;
  await new Promise<void>((done, fail) => {
    v.onloadeddata = () => done();
    v.onerror = () => fail(new Error('a preview clip could not be read'));
  });
  await new Promise<void>((done) => {
    v.onseeked = () => done();
    v.currentTime = Math.min(from, v.duration / 2);
  });
  return v;
}

export interface Footage {
  a: Picture;
  b: Picture;
}

type Side = keyof Footage;

let stills: Promise<Footage> | null = null;
const playing: Partial<Record<Side, Promise<HTMLVideoElement>>> = {};

const photos = async (): Promise<Footage> => {
  const [a, b] = await Promise.all(PHOTOS.map(([name, colours]) => photo(name, colours)));
  return { a: a!, b: b! };
};

/** The pictures the tiles rest on. */
export function stillFootage(): Promise<Footage> {
  stills ??= photos().then(async (footage) => {
    const frame = async (side: Side): Promise<Picture> => {
      const { url, from } = CLIPS[side];
      if (!url) return footage[side];
      return video({ url, from }).then(createImageBitmap, () => footage[side]);
    };
    const [a, b] = await Promise.all([frame('a'), frame('b')]);
    return { a, b };
  });
  return stills;
}

/** The pictures of the tile being hovered: the clips running (or the still pictures where there is no clip). */
export async function movingFootage(): Promise<Footage> {
  const still = await stillFootage();
  const running = async (side: Side): Promise<Picture> => {
    const { url, from } = CLIPS[side];
    if (!url) return still[side];
    try {
      const v = await (playing[side] ??= video({ url, from }));
      // Always from the same place, so the second clip is in its tunnel while it is looked at.
      v.currentTime = Math.min(from, v.duration / 2);
      await v.play().catch(() => undefined);
      return v;
    } catch {
      return still[side];
    }
  };
  const [a, b] = await Promise.all([running('a'), running('b')]);
  return { a, b };
}

export function pauseFootage(): void {
  for (const clip of Object.values(playing))
    void clip.then(
      (v) => v.pause(),
      () => undefined,
    );
}
