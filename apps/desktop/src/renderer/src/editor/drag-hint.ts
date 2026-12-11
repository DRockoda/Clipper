import { notify, useEditor } from '../state/editor';
import { TRANSITION_DRAG_TYPE } from './drag-types';

/** Effects, filters and transitions are dragged onto the timeline; a click only says where to (once at a time). */
export function dragHint(dragType?: string): void {
  const text =
    dragType === TRANSITION_DRAG_TYPE
      ? 'Drag it onto a cut, or the start or end of a clip.'
      : 'Drag it onto a clip on the timeline to use it.';
  if (!useEditor.getState().notices.some((n) => n.text === text)) notify(text);
}
