import { create } from 'zustand';

/** The "preview on a phone" window: whether it is open, which phone, and whether the picture fills the screen. */
interface PhonePreviewState {
  open: boolean;
  deviceId: string;
  /** What Play covers: the part between the anchors, or the whole short. */
  scope: 'region' | 'all';
}

const KEY = 'clipper.phonePreview';

function read(): PhonePreviewState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PhonePreviewState>;
    return {
      open: false,
      deviceId: typeof v.deviceId === 'string' ? v.deviceId : 'iphone-18-pro-max',
      scope: v.scope === 'all' ? 'all' : 'region',
    };
  } catch {
    return { open: false, deviceId: 'iphone-18-pro-max', scope: 'region' };
  }
}

/** Where the editor was when the window was opened from a short in the list, so closing it puts things back as they were. */
export const phoneReturn: { to: { mode: 'source' | 'timeline'; shortId: string | null } | null } = { to: null };

export const usePhonePreview = create<PhonePreviewState>(() => read());

export function setPhonePreview(patch: Partial<PhonePreviewState>): void {
  usePhonePreview.setState(patch);
  localStorage.setItem(KEY, JSON.stringify(usePhonePreview.getState()));
}

/** The link between the preview player and the phone panel: the player hands each drawn frame to `sink`. */
export const phoneBridge: { sink: ((canvas: HTMLCanvasElement) => void) | null; redraw: (() => void) | null } = {
  sink: null,
  redraw: null,
};
