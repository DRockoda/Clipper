import { create } from 'zustand';

/** The "preview on a phone" panel: whether it is open, which phone, and whether the picture fills the screen. */
interface PhonePreviewState {
  open: boolean;
  deviceId: string;
  /** Fill the screen like a feed does (the sides are cropped) instead of fitting the whole frame. */
  fill: boolean;
}

const KEY = 'clipper.phonePreview';

function read(): PhonePreviewState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PhonePreviewState>;
    return { open: v.open === true, deviceId: typeof v.deviceId === 'string' ? v.deviceId : 'iphone-18-pro-max', fill: v.fill !== false };
  } catch {
    return { open: false, deviceId: 'iphone-18-pro-max', fill: true };
  }
}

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
