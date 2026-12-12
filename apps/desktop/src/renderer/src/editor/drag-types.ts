/** Drag-and-drop types for library items (the value is the effect/transition type or preset id). */
export const EFFECT_DRAG_TYPE = 'application/x-clipper-effect';
export const EFFECT_PRESET_DRAG_TYPE = 'application/x-clipper-effect-preset';
export const FILTER_DRAG_TYPE = 'application/x-clipper-filter';
export const SOUND_EFFECT_DRAG_TYPE = 'application/x-clipper-sound-effect';
export const SOUND_FILTER_DRAG_TYPE = 'application/x-clipper-sound-filter';
export const TRANSITION_DRAG_TYPE = 'application/x-clipper-transition';
/** A short from the Shorts list, dragged onto the timeline to reuse its clips. */
export const SHORT_DRAG_TYPE = 'application/x-clipper-short';

/** Text, headlines and graphics are dragged out of the Text and Graphics tabs: let go on the preview to put one where you drop it. */
export const ADD_DRAG_TYPE = 'application/x-clipper-add';

/** Where a dragged text or graphic was dropped: a spot on the frame (fractions), or a time on the timeline. */
export interface AddDrop {
  x?: number;
  y?: number;
  time?: number;
}

let pendingAdd: ((at: AddDrop) => void) | null = null;

export function startAddDrag(e: { dataTransfer: DataTransfer }, add: (at: AddDrop) => void): void {
  e.dataTransfer.setData(ADD_DRAG_TYPE, '1');
  e.dataTransfer.effectAllowed = 'copy';
  pendingAdd = add;
}

/** What is being dragged, once: it is taken, so a second drop does nothing. */
export function takeAddDrop(): ((at: AddDrop) => void) | null {
  const add = pendingAdd;
  pendingAdd = null;
  return add;
}

export function endAddDrag(): void {
  pendingAdd = null;
}
