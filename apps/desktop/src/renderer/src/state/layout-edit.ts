import { create } from 'zustand';

/**
 * Speaker-layout editing state (SPEC §6.6). While `sourceItemId` is set the preview shows that
 * clip's whole source frame and the overlay draws one rectangle per speaker; `regionId` is the
 * window being worked on, in the Inspector and on the canvas.
 */
interface LayoutEditState {
  /** The layout clip whose source rectangles are being drawn (null = the preview shows the canvas). */
  sourceItemId: string | null;
  regionId: string | null;
}

export const useLayoutEdit = create<LayoutEditState>(() => ({ sourceItemId: null, regionId: null }));

/** Switches the preview to the clip's source frame so a rectangle can be drawn round each speaker. */
export function editSourceRects(itemId: string, regionId?: string): void {
  useLayoutEdit.setState((s) => ({ sourceItemId: itemId, regionId: regionId ?? s.regionId }));
}

/** Back to the canvas. */
export function doneEditingSource(): void {
  useLayoutEdit.setState({ sourceItemId: null });
}

export function selectRegion(regionId: string | null): void {
  useLayoutEdit.setState({ regionId });
}
