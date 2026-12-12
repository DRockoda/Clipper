import {
  applyProfileToShort,
  canvasForProfile,
  applySlotValues,
  canFrame,
  createId,
  frameWithTemplate,
  insertText,
  instantiateTemplate,
  isCardItem,
  isFramed,
  isMediaValue,
  mediaInfo,
  needsFraming,
  setLayoutBackground,
  shortDuration,
  shortToTemplate,
  templateOverlay,
  unframeTemplate,
  type Canvas,
  type MediaLookup,
  type Profile,
  type Short,
  type SlotValues,
  type Template,
  type VideoItem,
  parseGradient,
} from '@clipper/core';
import { create } from 'zustand';
import { loadPeaks } from '../editor/timeline/peaks';
import {
  activeShort,
  addBuiltShort,
  addShort,
  commitProject,
  commitShort,
  mediaAsset,
  notify,
  replaceShort,
  setMode,
  setShortFinisher,
  useEditor,
} from './editor';
import { relayoutForCanvas } from './layout-edit';
import { shortTime } from './playback';
import { useContent } from './content';
import { activeProfile, applyProfile, ensureProfileMedia, profileSlotValues } from './profiles';
import { settings, updateSettings, useServices } from './services';

/**
 * Templates (SPEC §6.10) as the renderer uses them: the gallery's list (built-in packs plus the ones
 * the user saved), favourites, and the three things done with one — make a new short from it, change
 * the slots of a short that came from it, and save a short as a template.
 */

export type TemplateDialog =
  /** Fill the slots of a template to make a new short. */
  | { mode: 'new'; templateId: string }
  /** Change the slots of a short made from a template. */
  | { mode: 'edit'; templateId: string; shortId: string }
  /** Fill the slots a template still needs (a second clip, say) to put it on the short being edited. */
  | { mode: 'frame'; templateId: string; shortId: string }
  /** Name the current short and keep it as a template. */
  | { mode: 'save'; shortId: string };

interface TemplatesState {
  user: Template[];
  dialog: TemplateDialog | null;
}

export const useTemplates = create<TemplatesState>(() => ({ user: [], dialog: null }));

export function initTemplates(): void {
  void window.clipper.templates.list().then(
    (user) => useTemplates.setState({ user }),
    (err: unknown) => console.warn('templates unavailable', err),
  );
}

export function openTemplateDialog(dialog: TemplateDialog | null): void {
  useTemplates.setState({ dialog });
}

/** Every template the gallery shows: the packs', then the user's. */
export function allTemplates(user: Template[] = useTemplates.getState().user): Template[] {
  return [...useContent.getState().library.templates, ...user];
}

export function useAllTemplates(): Template[] {
  const packs = useContent((s) => s.library.templates);
  const user = useTemplates((s) => s.user);
  return [...packs, ...user];
}

export function findTemplate(id: string): Template | undefined {
  return allTemplates().find((t) => t.id === id);
}

export function useFavourites(): string[] {
  return useServices((s) => s.settings.favouriteTemplates);
}

export function toggleFavourite(id: string): Promise<void> {
  const now = settings().favouriteTemplates;
  // A look's light and dark versions are one tile, so they are one favourite.
  const look = (x: string): string => x.replace(/-(light|dark)$/, '');
  const others = now.filter((x) => look(x) !== look(id));
  return updateSettings({ favouriteTemplates: others.length < now.length ? others : [...now, id] });
}

/** Lengths and sizes of the files in the open project, as templates look them up. */
export const projectMedia: MediaLookup = (id) => {
  const asset = mediaAsset(id);
  return asset ? mediaInfo(asset) : undefined;
};

/** Slot values a template starts with in this project, under the active profile. */
export function startingValues(template: Template): SlotValues {
  return profileSlotValues(template, activeProfile());
}

const WAVE_SAMPLES = 160;

/**
 * Waveform cards draw the loudness of the audio under them. That is a property of the file, so it is
 * measured here from the peaks the importer made and written into the card.
 */
export async function fillWaveforms(short: Short): Promise<Short> {
  const waves = short.tracks.flatMap((t) => t.items).filter((it) => isCardItem(it) && it.card.kind === 'waveform');
  if (!waves.length) return short;
  const audio = short.tracks.flatMap((t) => t.items).find((it) => it.type === 'audio' || (it.type === 'video' && !!it.linkGroupId));
  if (!audio || (audio.type !== 'audio' && audio.type !== 'video')) return short;
  const rt = useEditor.getState().media[audio.mediaId];
  const summary = rt?.summary;
  const url = summary?.peaks?.url;
  if (!summary || !url) return short;
  const perSecond = summary.peaksPerSecond;
  let peaks: Float32Array;
  try {
    peaks = await loadPeaks(url);
  } catch {
    return short;
  }
  const out = new Map<string, number[]>();
  for (const w of waves) {
    const from = audio.sourceIn / 1e6;
    const length = (Math.min(w.duration, audio.duration) / 1e6) * audio.speed;
    const values: number[] = [];
    for (let i = 0; i < WAVE_SAMPLES; i++) {
      const a = Math.floor((from + (i / WAVE_SAMPLES) * length) * perSecond);
      const b = Math.max(a + 1, Math.floor((from + ((i + 1) / WAVE_SAMPLES) * length) * perSecond));
      let m = 0;
      for (let j = Math.max(0, a); j < Math.min(peaks.length / 2, b); j++)
        m = Math.max(m, Math.abs(peaks[j * 2]!), Math.abs(peaks[j * 2 + 1]!));
      values.push(Math.round(Math.min(1, m) * 1000) / 1000);
    }
    out.set(w.id, values);
  }
  return {
    ...short,
    tracks: short.tracks.map((t) => ({
      ...t,
      items: t.items.map((it) => {
        const values = out.get(it.id);
        return values && it.type === 'text' && it.card ? { ...it, card: { ...it.card, data: { ...it.card.data, peaks: values } } } : it;
      }),
    })),
  };
}

/** A new short from a template: fills it, puts the active profile on it and opens it. */
export async function createShortFromTemplate(template: Template, values: SlotValues): Promise<void> {
  if (!useEditor.getState().doc) return;
  let short = instantiateTemplate(template, values, { media: projectMedia });
  short = await fillWaveforms(short);
  const profile = activeProfile();
  if (profile) {
    const media = await ensureProfileMedia(profile);
    short = applyProfileToShort(short, profile, media);
  }
  addBuiltShort(short, `New short from “${template.name}”`);
}

/** Shortest stretch a text template is fitted into when it is put over a clip. */
const MIN_OVERLAY = 500_000;

/**
 * Puts a template's text and cards straight on the open short at the playhead: no video is asked for, and the items
 * are ordinary text clips (drag them on the preview, change them in the inspector).
 */
export function addTemplateText(template: Template): void {
  const shortId = useEditor.getState().activeShortId;
  if (!shortId || !useEditor.getState().doc) return;
  const at = shortTime(shortId);
  const items = templateOverlay(template, startingValues(template), { media: projectMedia });
  if (!items.length) {
    notify('This template has no text to add on its own.');
    return;
  }
  setMode('timeline');
  commitShort('Add text template', (s) => {
    let next = s;
    const ids: string[] = [];
    // Over a clip that is there, the text stays within it (a ten-second card would otherwise make the short longer).
    const end = shortDuration(s);
    for (const it of items) {
      const start = it.start + at;
      const room = end - start;
      const duration = end > 0 && room >= MIN_OVERLAY ? Math.min(it.duration, room) : it.duration;
      const r = insertText(next, { ...it, start, duration });
      next = r.short;
      ids.push(r.id);
    }
    return { short: next, select: ids };
  });
}

/** The values a short was made with (what its fill form shows when it is opened again). */
export function shortValues(short: Short, template: Template): SlotValues {
  return { ...startingValues(template), ...(short.templateRef?.values ?? {}) };
}

/** True when the short has a clip a template can be put around. */
export function canFrameShort(short: Short | null | undefined): boolean {
  return !!short && shortDuration(short) > 0 && short.tracks.some((t) => t.kind === 'video' && t.items.some((it) => it.type === 'video'));
}

/**
 * Puts a template on the short being edited: its clips are framed the way the template frames its video and the rest of the
 * template (card, background, music) goes around them. Taking it off (removeTemplateFrame) puts the short back.
 */
export function applyTemplateToShort(template: Template, values: SlotValues = startingValues(template)): boolean {
  const short = activeShort();
  if (!short) return false;
  if (!canFrame(template)) {
    notify('This preset has no space for a video.');
    return false;
  }
  setMode('timeline');
  // A preset frames the whole video and a layout splits it into windows: only one of them is on at a time.
  commitShort(`Put “${template.name}” on the short`, (s) =>
    frameWithTemplate(withoutLayouts(s), template, values, { media: projectMedia }),
  );
  showCanvasOptions();
  return true;
}

/** The short with the layouts taken off its clips. */
function withoutLayouts(short: Short): Short {
  if (!short.tracks.some((t) => t.items.some((i) => i.type === 'video' && i.layout))) return short;
  return {
    ...short,
    tracks: short.tracks.map((t) => ({
      ...t,
      items: t.items.map((it) => (it.type === 'video' && it.layout ? { ...it, layout: null } : it)),
    })),
  };
}

/** Takes the template off the short being edited. */
export function removeTemplateFrame(): void {
  commitShort('Take the canvas off', (s) => unframeTemplate(s));
  showCanvasOptions();
}

/** Nothing selected: the Inspector shows the canvas (its options, or the fill of "None"). Clicking the empty space round the preview does this. */
export function showCanvasOptions(): void {
  useEditor.setState({ selection: [], selectedMarkerId: null });
}

/** What fills the frame round a video that does not cover it, with no canvas on the short. */
export type CanvasFill = 'blur' | 'color' | 'crop';

const FILL_FIT = { blur: 'blur-fill', color: 'fit', crop: 'fill' } as const;

/** The video clips the fill is about (the ones a preset's slots do not own). */
const fillClips = (short: Short | null | undefined): VideoItem[] =>
  (short?.tracks ?? []).flatMap((t) => t.items.filter((it): it is VideoItem => it.type === 'video' && !it.slotId));

/** What fills the frame behind a clip: its fit when it is one picture, the background behind its windows when it has a layout. */
function clipFill(it: VideoItem): CanvasFill | null {
  if (it.layout) return it.layout.background.type === 'blur' ? 'blur' : it.layout.background.type === 'color' ? 'color' : null;
  return it.fit === 'blur-fill' ? 'blur' : it.fit === 'fit' ? 'color' : it.fit === 'fill' ? 'crop' : null;
}

/** The fill the short's clips have (null when they differ or there are none). Clips with a layout count by their background. */
export function canvasFillOf(short: Short | null | undefined): CanvasFill | null {
  const fills = new Set(fillClips(short).map(clipFill));
  if (fills.size !== 1) return null;
  return [...fills][0] ?? null;
}

/** Whether the short has a clip of one plain picture (Crop only means something for those) and one with a layout (windows). */
export function canvasClipKinds(short: Short | null | undefined): { plain: boolean; layouts: boolean } {
  const clips = fillClips(short);
  return { plain: clips.some((c) => !c.layout), layouts: clips.some((c) => !!c.layout) };
}

/**
 * "None" canvas: the video clips are shown with a blurred copy behind them, on a plain colour, or cropped to fill the frame. A
 * clip with a layout has its windows on the same blur or colour (a window moved away leaves the fill showing); Crop does not
 * apply to windows, which are cropped to their frames already.
 */
export function setCanvasFill(fill: CanvasFill, color?: string): void {
  commitShort('Change what fills the canvas', (s) => {
    const background = color ?? s.canvas.background;
    return {
      ...s,
      canvas: color ? { ...s.canvas, background: color } : s.canvas,
      tracks: s.tracks.map((t) => ({
        ...t,
        items: t.items.map((it) => {
          if (it.type !== 'video' || it.slotId) return it;
          if (!it.layout) return { ...it, fit: FILL_FIT[fill] };
          if (fill === 'blur') {
            const was = it.layout.background;
            return setLayoutBackground(it, {
              type: 'blur',
              dim: was.type === 'blur' ? was.dim : 0.25,
              amount: was.type === 'blur' ? was.amount : 0.5,
              zoom: was.type === 'blur' ? was.zoom : 1,
            });
          }
          if (fill === 'color') {
            // A gradient colour becomes the layout's own gradient (whose angle counts from the right, not from the top).
            const grad = parseGradient(background);
            return setLayoutBackground(
              it,
              grad
                ? { type: 'gradient', from: grad.from, to: grad.to, angle: (grad.angle + 270) % 360 }
                : { type: 'color', color: background },
            );
          }
          return it;
        }),
      })),
    };
  });
}

/** The blur and zoom of the blurred fill the short's clips have (the first clip's when they differ). */
export function canvasBlurOf(short: Short | null | undefined): { amount: number; zoom: number } {
  for (const it of fillClips(short)) {
    if (it.layout) {
      if (it.layout.background.type === 'blur') return { amount: it.layout.background.amount, zoom: it.layout.background.zoom };
    } else if (it.fit === 'blur-fill') return { amount: it.fillBlur, zoom: it.fillZoom };
  }
  return { amount: 0.5, zoom: 1 };
}

/** Sets how strongly the blurred fill is blurred and how far it is enlarged, on every clip that has one. */
export function withCanvasBlur(short: Short, patch: { amount?: number; zoom?: number }): Short {
  return {
    ...short,
    tracks: short.tracks.map((t) => ({
      ...t,
      items: t.items.map((it) => {
        if (it.type !== 'video' || it.slotId) return it;
        if (it.layout) {
          const bg = it.layout.background;
          return bg.type === 'blur' ? setLayoutBackground(it, { ...bg, ...patch }) : it;
        }
        if (it.fit !== 'blur-fill') return it;
        return {
          ...it,
          ...(patch.amount !== undefined ? { fillBlur: patch.amount } : {}),
          ...(patch.zoom !== undefined ? { fillZoom: patch.zoom } : {}),
        };
      }),
    })),
  };
}

/** Changes the space round the picture of the canvas on the short. */
export function setCanvasMargin(template: Template, margin: number): void {
  commitShort('Change the canvas margin', (s) => frameWithTemplate(s, template, shortValues(s, template), { media: projectMedia, margin }));
}

/** Changes the values of the template that is on the short being edited (the words, the colours, the theme). */
export function editTemplateFrame(template: Template, values: SlotValues): void {
  commitShort(`Edit “${template.name}”`, (s) => frameWithTemplate(s, template, values, { media: projectMedia }));
}

/**
 * Changes the frame of the short being edited (portrait, landscape, square). Everything is kept relative to the frame, and a
 * canvas that is on the short is fitted to the new shape again, so it works in every format.
 */
export function setShortFormat(width: number, height: number): void {
  const short = activeShort();
  if (!short || (short.canvas.width === width && short.canvas.height === height)) return;
  const template = framedTemplateOf(short);
  commitShort('Change the frame', (s) => {
    const applied = s.templateRef?.applied;
    const resized: Short = {
      ...s,
      canvas: { ...s.canvas, width, height },
      templateRef:
        s.templateRef && applied
          ? { ...s.templateRef, applied: { ...applied, canvas: { ...applied.canvas, width, height } } }
          : s.templateRef,
    };
    // The windows of a layout are drawn again for the new frame, so none of them ends up squashed or off the canvas.
    const relaid = relayoutForCanvas(resized, s.canvas);
    return template && s.templateRef ? frameWithTemplate(relaid, template, shortValues(relaid, template), { media: projectMedia }) : relaid;
  });
}

/** What a click on a template does on the short being edited: put it on, ask for what it still needs, or make a new short. */
export function chooseTemplate(template: Template): void {
  // Never a dialog: a preset is the look of the whole short. Without a video the space for it stays blank, and so does the
  // space of a second clip; the video is framed when it is added.
  if (!activeShort()) {
    openTemplateDialog({ mode: 'new', templateId: template.id });
    return;
  }
  applyTemplateToShort(template, startingValues(template));
}

// A video added to a short that has a preset on it goes into the preset's window.
setShortFinisher((short) => {
  if (!needsFraming(short)) return short;
  const template = framedTemplateOf(short);
  return template ? frameWithTemplate(short, template, shortValues(short, template), { media: projectMedia }) : short;
});

/** The template that is on a short (put on it, not just made from), if it is still around. */
export function framedTemplateOf(short: Short | null | undefined): Template | undefined {
  return short && isFramed(short) ? templateOfShort(short) : undefined;
}

/** Writes new slot values into a short that came from a template. */
export async function editShortSlots(shortId: string, template: Template, values: SlotValues): Promise<void> {
  const short = useEditor.getState().doc?.project.shorts.find((s) => s.id === shortId);
  if (!short) return;
  if (isFramed(short)) {
    editTemplateFrame(template, values);
    return;
  }
  let next = applySlotValues(short, template, values, { media: projectMedia });
  next = await fillWaveforms(next);
  next = { ...next, templateRef: { id: template.id, version: template.version, values } };
  commitProject(`Edit “${template.name}”`, (p) => replaceShort(p, next));
}

/** Keeps a short as a template of the user's own. */
export async function saveShortAsTemplate(shortId: string, name: string, description: string): Promise<Template | null> {
  const short = useEditor.getState().doc?.project.shorts.find((s) => s.id === shortId);
  if (!short) return null;
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 36) || 'template';
  const template = shortToTemplate(short, {
    id: `${slug}-${createId()
      .slice(-6)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, 'x')}`,
    name,
    description,
    media: projectMedia,
  });
  const saved = await window.clipper.templates.save(template);
  useTemplates.setState((s) => ({ user: [...s.user.filter((t) => t.id !== saved.id), saved] }));
  notify(`Saved “${saved.name}” to My templates.`);
  return saved;
}

export async function deleteUserTemplate(id: string): Promise<void> {
  await window.clipper.templates.remove(id);
  useTemplates.setState((s) => ({ user: s.user.filter((t) => t.id !== id) }));
  if (settings().favouriteTemplates.includes(id)) await toggleFavourite(id);
}

/** The template an open short came from, if it is still around. */
export function templateOfShort(short: Short | null): Template | undefined {
  const id = short?.templateRef?.id;
  return id ? findTemplate(id) : undefined;
}

export function templateOfActiveShort(): Template | undefined {
  return templateOfShort(activeShort());
}

/** True when a value is a usable media pick. */
export const hasMedia = (v: unknown): boolean => isMediaValue(v as never);

/** A new empty short; with a profile in use it gets the profile's logo, music, intro and defaults. */
export async function addShortWithProfile(canvas?: Canvas): Promise<void> {
  const id = addShort(canvas);
  const profile = activeProfile();
  if (id && profile) await applyProfile(profile, id);
}

/**
 * "New short from profile": the profile's template filled in (the form opens with the profile's
 * values already in place), or an empty short in the profile's frame shape.
 */
export async function newShortFromProfile(profile: Profile): Promise<void> {
  const template = profile.templateId ? findTemplate(profile.templateId) : undefined;
  if (template) {
    openTemplateDialog({ mode: 'new', templateId: template.id });
    return;
  }
  await addShortWithProfile(canvasForProfile(profile, activeShort()?.canvas));
}
