import { create } from 'zustand';
import { Segmented } from './common';

/** The Filters, Effects and Transitions lists each have a picture half and a sound half; each remembers which was open. */
export type LibrarySide = 'video' | 'audio';
export type SidedList = 'filters' | 'effects' | 'transitions';

const KEY = 'clipper.librarySide.';

const read = (list: SidedList): LibrarySide => {
  try {
    return localStorage.getItem(KEY + list) === 'audio' ? 'audio' : 'video';
  } catch {
    return 'video';
  }
};

const useSides = create<Record<SidedList, LibrarySide>>(() => ({
  filters: read('filters'),
  effects: read('effects'),
  transitions: read('transitions'),
}));

export const useLibrarySide = (list: SidedList): LibrarySide => useSides((s) => s[list]);

export function SideSwitch({ list }: { list: SidedList }) {
  const side = useLibrarySide(list);
  return (
    <Segmented<LibrarySide>
      className="mb-2"
      value={side}
      options={[
        { value: 'video', label: 'Video' },
        { value: 'audio', label: 'Audio' },
      ]}
      onChange={(value) => {
        useSides.setState({ [list]: value });
        try {
          localStorage.setItem(KEY + list, value);
        } catch {
          /* the choice just isn't remembered */
        }
      }}
    />
  );
}
