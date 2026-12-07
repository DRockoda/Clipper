import {
  applyProfileToShort,
  profileFiles,
  slotDefaults,
  type MediaAsset,
  type Profile,
  type ProfileMedia,
  type SlotValues,
  type Template,
} from '@clipper/core';
import { create } from 'zustand';
import { activeShort, assetForPath, commitProject, importPaths, notify, replaceShort, useEditor } from './editor';
import { settings, updateSettings, useServices } from './services';

/**
 * Profiles (SPEC §6.11) as the renderer uses them: the list main keeps on disk, the one that is
 * active (top bar), and what applying one does to a short — its logo, intro, outro and music need
 * to be project media first, so they are imported on demand.
 */

interface ProfilesState {
  list: Profile[];
  /** The profile manager is open (on this profile). */
  managing: string | null | false;
}

export const useProfiles = create<ProfilesState>(() => ({ list: [], managing: false }));

const loadedFonts = new Set<string>();

export function initProfiles(): void {
  const apply = (list: Profile[]): void => {
    useProfiles.setState({ list });
    for (const p of list) void loadProfileFonts(p);
  };
  window.clipper.profiles.onChange(apply);
  void window.clipper.profiles.list().then(apply, (err: unknown) => console.warn('profiles unavailable', err));
}

/** The profile chosen in the top bar. */
export function activeProfile(): Profile | null {
  const id = settings().activeProfile;
  return id ? (useProfiles.getState().list.find((p) => p.id === id) ?? null) : null;
}

export function useActiveProfile(): Profile | null {
  const id = useServices((s) => s.settings.activeProfile);
  return useProfiles((s) => (id ? (s.list.find((p) => p.id === id) ?? null) : null));
}

export function setActiveProfile(id: string | null): Promise<void> {
  return updateSettings({ activeProfile: id });
}

export function openProfileManager(id: string | null = null): void {
  useProfiles.setState({ managing: id });
}

export function closeProfileManager(): void {
  useProfiles.setState({ managing: false });
}

/** Registers a profile's fonts with the page so text styles that name them draw with them. */
export async function loadProfileFonts(profile: Profile): Promise<void> {
  for (const font of profile.fonts) {
    const key = `${profile.id}:${font.file}:${font.family}`;
    if (loadedFonts.has(key)) continue;
    loadedFonts.add(key);
    try {
      const data = await window.clipper.profiles.readAsset(profile.id, font.file);
      const face = new FontFace(font.family, data, { display: 'block' });
      await face.load();
      document.fonts.add(face);
    } catch (err) {
      loadedFonts.delete(key);
      console.warn(`font ${font.family} didn't load`, err);
    }
  }
}

/**
 * Slot values a template starts with under a profile: the profile's values for this template, then
 * its values for any slot of that id, then its brand colours, then the template's own defaults.
 */
export function profileSlotValues(template: Template, profile: Profile | null): SlotValues {
  const out = slotDefaults(template);
  if (!profile) return out;
  for (const slot of template.slots) {
    if (slot.type === 'media') continue;
    const own = profile.templateDefaults[template.id]?.[slot.id];
    const general = profile.slotDefaults[slot.id];
    const brand = slot.type === 'color' && slot.brand !== undefined ? profile.brandColors[slot.brand] : undefined;
    const value = own ?? general ?? brand;
    if (value !== undefined) out[slot.id] = value;
  }
  return out;
}

/** Puts the profile's logo, intro, outro and music into the project (once) and returns them. */
export async function ensureProfileMedia(profile: Profile): Promise<ProfileMedia> {
  const files = profileFiles(profile).filter((f) => !profile.fonts.some((x) => x.file === f));
  const paths = new Map<string, string>();
  for (const rel of files) paths.set(rel, await window.clipper.profiles.assetPath(profile.id, rel));
  const imported = await importPaths([...paths.values()]);
  const by = (rel: string | undefined): MediaAsset | undefined => {
    const path = rel ? paths.get(rel) : undefined;
    return (path ? assetForPath(path) : null) ?? imported.find((a) => a.name === rel) ?? undefined;
  };
  return {
    logo: by(profile.logo?.file),
    intro: by(profile.intro?.file),
    outro: by(profile.outro?.file),
    music: by(profile.music?.file),
  };
}

/** Applies a profile to a short already in the project (replacing an earlier apply). */
export async function applyProfile(profile: Profile, shortId?: string): Promise<void> {
  const target = shortId ?? activeShort()?.id;
  if (!target) return;
  const media = await ensureProfileMedia(profile);
  commitProject(`Apply profile “${profile.name}”`, (p) => {
    const short = p.shorts.find((s) => s.id === target);
    return short ? replaceShort(p, applyProfileToShort(short, profile, media)) : p;
  });
  notify(`Applied “${profile.name}”.`);
}

export async function saveProfile(profile: Profile): Promise<Profile> {
  const saved = await window.clipper.profiles.save(profile);
  await window.clipper.profiles.prune(saved.id);
  return saved;
}

export async function createProfile(name: string): Promise<Profile> {
  const profile = await window.clipper.profiles.create(name);
  await setActiveProfile(profile.id);
  return profile;
}

export async function deleteProfile(id: string): Promise<void> {
  await window.clipper.profiles.remove(id);
  if (settings().activeProfile === id) await setActiveProfile(null);
}

/** Does a short in the open project already have a given profile applied? */
export function profileApplied(shortId: string): string | null {
  return useEditor.getState().doc?.project.shorts.find((s) => s.id === shortId)?.profileRef ?? null;
}

/** Keeps the look of the selected text clip as a text preset of the active profile. */
export async function addSelectedTextToProfile(name: string): Promise<boolean> {
  const profile = activeProfile();
  const s = useEditor.getState();
  const short = activeShort(s);
  const item = short?.tracks.flatMap((t) => t.items).find((it) => s.selection.includes(it.id) && it.type === 'text' && !it.card);
  if (!profile || !item || item.type !== 'text') return false;
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 30) || 'style';
  await saveProfile({
    ...profile,
    textPresets: [
      ...profile.textPresets,
      {
        id: `${slug}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        category: 'callout' as const,
        content: item.content || 'Your text',
        style: item.style,
        animation: item.animation,
        placement: 'center' as const,
        duration: Math.min(60_000_000, Math.max(100_000, item.duration)),
      },
    ].slice(-30),
  });
  notify(`Added “${name}” to ${profile.name}.`);
  return true;
}

export async function removeProfileTextPreset(id: string): Promise<void> {
  const profile = activeProfile();
  if (profile) await saveProfile({ ...profile, textPresets: profile.textPresets.filter((p) => p.id !== id) });
}
