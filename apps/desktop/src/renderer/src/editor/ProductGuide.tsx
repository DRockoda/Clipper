import { cn, IconButton } from '@clipper/ui';
import {
  Accessibility,
  Clapperboard,
  Film,
  Gauge,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Palette,
  Rocket,
  Scissors,
  Settings as SettingsIcon,
  Sparkles,
  Type,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useT } from '../state/i18n';
import { guideImage } from './guide-images';

interface Card {
  title: string;
  body: ReactNode;
  isNew?: boolean;
  /** A picture from assets/guide (without ".jpg"). */
  image?: string;
  /** Where to find it, in a few words. */
  where?: string;
}

interface Topic {
  id: string;
  label: string;
  icon: LucideIcon;
  intro: string;
  cards: Card[];
}

const TOPICS: Topic[] = [
  {
    id: 'start',
    label: 'Start here',
    icon: Rocket,
    intro: 'Make a short in four moves. Everything else in this guide is optional.',
    cards: [
      {
        title: '1. Bring in your video',
        body: 'Drop a file on the window, or open My library on the left and add media. Your files stay where they are; the app only remembers where they are.',
        image: 'library',
        where: 'Left panel → My library',
      },
      {
        title: '2. Cut it on the timeline',
        body: 'Drag media onto the timeline. Press S to split at the playhead, drag the ends of a clip to trim it, press Delete to remove it.',
        image: 'timeline',
        where: 'Bottom of the window',
      },
      {
        title: '3. Make it look good',
        body: 'Open the Text, Graphics, Effects and Layouts tabs and drag what you like onto the preview or the timeline. Click a clip to change it in Properties on the right.',
        image: 'properties',
        where: 'Right panel → Properties',
      },
      {
        title: '4. Export',
        body: 'Press Export (top right). The preset already matches TikTok, Reels and Shorts, and the video is made on your computer.',
        image: 'export',
        where: 'Top right → Export',
      },
    ],
  },
  {
    id: 'new',
    label: 'What’s new',
    icon: Sparkles,
    intro: 'The newest things, in the order you are most likely to want them.',
    cards: [
      {
        title: 'Speed and duration',
        body: 'Right-click a clip and choose Speed/Duration (or press Ctrl+R). Type a speed in percent or the length you want in seconds; the other follows. Pick whether the clips after it move to make room.',
        isNew: true,
        image: 'speed',
        where: 'Right-click a clip',
      },
      {
        title: 'GIFs',
        body: 'Graphics now has a GIFs tab. Search a word, click a GIF and it lands on the timeline at the playhead. Use Copy credits to get the names to thank in your description.',
        isNew: true,
        image: 'gifs',
        where: 'Left panel → Graphics → GIFs',
      },
      {
        title: 'Five languages',
        body: 'Pick English, Español, हिन्दी, Français or Português in Settings → General → Language. Menus and buttons change at once; long help text stays in English.',
        isNew: true,
        image: 'settings',
        where: 'Settings → General',
      },
      {
        title: 'System info',
        body: 'Help → System info shows your Windows version, processor, memory, graphics card, screens and free disk space. Copy it when you ask for help.',
        isNew: true,
        image: 'system',
        where: 'Help → System info',
      },
      {
        title: 'Move a clip to a new row',
        body: 'Drag a clip above the top row (or below the last sound row) and let go: a new row is made for it. Dragging between rows is a simple up or down move.',
        isNew: true,
        image: 'timeline',
        where: 'Timeline',
      },
      {
        title: 'Colour-blind modes that really show',
        body: 'Settings → Accessibility now changes the colours of the whole window, so you can see the difference at once. Your videos and exports are never changed.',
        isNew: true,
      },
      {
        title: 'Memory limit',
        body: 'Settings → Performance lets you choose the most memory the app may use, with a slider. The new limit applies after you restart.',
        isNew: true,
      },
      {
        title: 'Editor and Source',
        body: 'The switch at the top says Editor and Source. Source is for looking at a video; Editor is where you build the short.',
      },
      {
        title: 'Create short from a region',
        body: 'Set the yellow In and Out anchors (or click In and Out to jump them to the playhead), then press Create short. You stay on the short you are working on.',
      },
      {
        title: 'Drag text and graphics anywhere',
        body: 'Drag a text or graphic tile onto the preview to put it exactly where you let go. A click still adds it at the centre.',
      },
    ],
  },
  {
    id: 'timeline',
    label: 'Timeline',
    icon: Film,
    intro: 'Rows are layers: the higher a row, the nearer to the front.',
    cards: [
      {
        title: 'Rows',
        body: 'Each row is a layer. Video rows stack from the bottom up, so the top row covers the ones under it. Sound rows sit underneath.',
        image: 'timeline',
        where: 'Timeline',
      },
      {
        title: 'Adding rows',
        body: 'Drag media to the dashed “New row” zone, or press + on the empty row at the bottom for a video layer or an audio row.',
      },
      {
        title: 'Split, trim and move',
        body: 'S splits at the playhead. Drag a clip’s edge to trim. Drag the clip to move it; it snaps to other clips, markers and the playhead (hold Shift to turn snapping off for a moment).',
      },
      { title: 'Selected clip', body: 'The clip you picked has a thick cyan border and its name turns cyan, in light and dark mode.' },
      { title: 'Zoom and scroll', body: 'Hold Ctrl and scroll to zoom. The cyan bar under the timeline scrolls; drag its ends to zoom.' },
      { title: 'Link and group', body: 'Picture and sound from one video move together. Unlink them from the right-click menu.' },
      { title: 'Resizable rows', body: 'Drag the bottom edge of a row header to make that row taller or shorter.' },
    ],
  },
  {
    id: 'speed',
    label: 'Speed & duration',
    icon: Gauge,
    intro: 'Make a clip faster, slower or exactly as long as you need.',
    cards: [
      {
        title: 'Open it',
        body: 'Right-click a clip and choose Speed/Duration, or select it and press Ctrl+R. It works on pictures and sound from a file.',
        image: 'speed',
        where: 'Right-click a clip',
      },
      {
        title: 'Speed or duration',
        body: 'Speed 200% plays twice as fast and makes the clip half as long. Type either box and the other updates. The presets give 25%, 50%, 75%, 100%, 150%, 200% and 400%.',
      },
      {
        title: 'Move later clips',
        body: 'On: clips after this one slide earlier or later so nothing is left with a gap or overlaps. Off: they stay where they are.',
      },
      { title: 'Several clips', body: 'Select more than one clip first and they all get the same speed.' },
    ],
  },
  {
    id: 'shorts',
    label: 'Shorts',
    icon: Clapperboard,
    intro: 'A project can hold many shorts. They live in the Shorts tab on the left.',
    cards: [
      {
        title: 'New short',
        body: 'Press + in the Shorts panel. It makes a 9:16 short. Change the size later in Frame properties.',
        image: 'shorts',
        where: 'Left panel → Shorts',
      },
      { title: 'Play, duplicate, delete', body: 'Each short has a play button, so you can watch it right from the list.' },
      {
        title: 'Shorts inside shorts',
        body: 'Drag a short onto another short’s timeline to reuse it. Nothing is linked afterwards, so edit freely.',
      },
    ],
  },
  {
    id: 'text',
    label: 'Text & graphics',
    icon: Type,
    intro: 'Titles, captions, headlines and animated graphics.',
    cards: [
      {
        title: 'Add or drag',
        body: 'Click a tile to add it at the playhead, or drag it onto the preview or the timeline to place it where you want.',
        image: 'text',
        where: 'Left panel → Text',
      },
      { title: 'Edit on the canvas', body: 'Double-click text to type. Drag its corners to resize and the dot above to rotate.' },
      { title: 'Your own styles', body: 'Save a look with “Save as style” and it appears under Your own text.' },
      {
        title: 'Graphics and shapes',
        body: 'Arrows, shapes, stickers and cards are in the Graphics tab. Colours, borders and gradients are in Properties.',
        image: 'graphics',
        where: 'Left panel → Graphics',
      },
    ],
  },
  {
    id: 'gifs',
    label: 'GIFs',
    icon: ImageIcon,
    intro: 'Funny reactions and little animations, free to use.',
    cards: [
      {
        title: 'Find a GIF',
        body: 'Open Graphics, choose GIFs and type a word. Results appear as you stop typing. Press Show more for more.',
        image: 'gifs',
        where: 'Left panel → Graphics → GIFs',
      },
      {
        title: 'Use it',
        body: 'Click a GIF. The app downloads it once, turns it into a video clip and puts it on the timeline at the playhead. Resize and move it like any other clip.',
      },
      {
        title: 'Give credit',
        body: 'The GIFs come from Openverse and use Creative Commons licences, which ask you to name the maker. Press Copy credits and paste the lines in your video description.',
      },
    ],
  },
  {
    id: 'layouts',
    label: 'Layouts & framing',
    icon: LayoutTemplate,
    intro: 'Split, stack or pick out speakers from a wide video.',
    cards: [
      {
        title: 'Layouts',
        body: 'Pick a layout in the Layouts tab to stack two videos, put one in a corner or follow a speaker.',
        image: 'layouts',
        where: 'Left panel → Layouts',
      },
      {
        title: 'Draw frames',
        body: 'Choose “Draw frames”, then drag a box over each speaker. You can keep drawing as many as you like. Press Done drawing (bottom right, or in Properties) when finished.',
      },
      { title: 'Frame properties', body: 'Set any width and height, frame rate, canvas colour and guides in the Properties panel.' },
      {
        title: 'Grids and safe zones',
        body: 'Switch on a grid in Frame properties. The phone-shaped button above the preview shows or hides the parts of the screen an app covers with its buttons and captions.',
      },
    ],
  },
  {
    id: 'look',
    label: 'Colour & effects',
    icon: Palette,
    intro: 'Effects are drag-only: drop one on a clip.',
    cards: [
      {
        title: 'Effects and transitions',
        body: 'Drag an effect onto a clip, or a transition between two clips. Hover a tile to see it move.',
        image: 'effects',
        where: 'Left panel → Effects',
      },
      { title: 'Colour grading', body: 'Open a clip’s Properties for exposure, contrast, temperature and more.' },
      { title: 'Masks', body: 'Hide part of a clip with a shape, then feather or invert the edge.' },
      {
        title: 'Gradients everywhere',
        body: 'Every colour picker for fills and borders has Solid and Gradient tabs, with presets and an angle.',
      },
    ],
  },
  {
    id: 'export',
    label: 'Export',
    icon: Scissors,
    intro: 'Your video is made on your computer; nothing is uploaded.',
    cards: [
      {
        title: 'Export a short',
        body: 'Press Export, pick a preset and where to save, then Export. You can export many shorts at once.',
        image: 'export',
        where: 'Top right → Export',
      },
      {
        title: 'Preview on a phone',
        body: 'The Preview button shows the short in a phone frame. Pick a phone and whether to play the whole short or just the region.',
      },
      { title: 'Queue', body: 'Start an export and keep editing: it runs in the background and appears in the queue.' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: SettingsIcon,
    intro: 'Open with Ctrl+, or from the menu.',
    cards: [
      {
        title: 'General',
        body: 'Theme, language, and how the editor behaves.',
        image: 'settings',
        where: 'Settings → General',
      },
      { title: 'Performance', body: 'Choose how much memory the app may use with the slider, see the size of the cache and clear it.' },
      {
        title: 'Updates',
        body: 'Checks for a new version of the app and for the link tools it uses, and installs them. Turn on the weekly check if you like.',
      },
      { title: 'About', body: 'The version and links to the project.' },
      {
        title: 'Help and system info',
        body: 'The Help menu has this guide, the keyboard shortcuts, a check for updates, the logs folder and System info.',
        image: 'system',
        where: 'Help → System info',
      },
    ],
  },
  {
    id: 'access',
    label: 'Accessibility',
    icon: Accessibility,
    intro: 'Make the app easier to see and use. Find it in Settings → Accessibility.',
    cards: [
      {
        title: 'Colour vision',
        body: 'Pick Protanopia, Deuteranopia, Tritanopia or Greys only. The whole window changes, so the colours that were hard to tell apart become easier. Videos and exports are not changed.',
        image: 'access',
        where: 'Settings → Accessibility',
      },
      { title: 'Size and contrast', body: 'Make the whole interface bigger, add more contrast or roomier buttons.' },
      { title: 'Motion and focus', body: 'Turn off animation, or draw a thick outline on whatever the keyboard is on.' },
    ],
  },
];

/** A friendly tour of what the app does and what is new, opened from Help → Product guide. */
export function ProductGuide({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [topic, setTopic] = useState('start');
  const current = TOPICS.find((x) => x.id === topic) ?? TOPICS[0]!;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Product guide"
      data-product-guide
    >
      <div className="flex h-[min(88vh,760px)] w-[min(980px,96vw)] animate-rise overflow-hidden rounded-2xl border border-border bg-surface shadow-panel">
        <nav
          className="flex w-44 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-surface-2/60 p-3 md:w-56"
          aria-label="Guide topics"
        >
          <div className="mb-2 flex items-center gap-2 px-2 py-1.5">
            <Layers size={16} className="shrink-0 text-accent" aria-hidden />
            <span className="truncate text-sm font-semibold">{t('Product guide')}</span>
          </div>
          {TOPICS.map((tp) => (
            <button
              key={tp.id}
              type="button"
              data-guide-topic={tp.id}
              onClick={() => setTopic(tp.id)}
              className={cn(
                'flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors',
                tp.id === topic ? 'bg-accent/15 font-medium text-text' : 'text-muted hover:bg-surface-3 hover:text-text',
              )}
            >
              <tp.icon size={15} className={cn('shrink-0', tp.id === topic && 'text-accent')} aria-hidden />
              <span className="min-w-0 truncate">{t(tp.label)}</span>
            </button>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-4 px-5 pt-6 pb-3 sm:px-7">
            <div className="min-w-0">
              <h2 className="text-xl font-semibold tracking-[-0.01em]">{t(current.label)}</h2>
              <p className="mt-1 text-[13px] text-muted">{current.intro}</p>
            </div>
            <IconButton label="Close the guide (Esc)" size="sm" onClick={onClose}>
              <X size={15} />
            </IconButton>
          </div>
          <div
            className="grid min-h-0 flex-1 auto-rows-min content-start gap-3 overflow-y-auto px-5 pt-2 pb-7 sm:px-7 lg:grid-cols-2"
            data-guide-cards
          >
            {current.cards.map((c) => {
              const picture = guideImage(c.image);
              return (
                <div key={c.title} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface-2/50">
                  {picture && (
                    <img
                      src={picture}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      className="aspect-[16/9] w-full border-b border-border bg-surface-3 object-cover object-top"
                    />
                  )}
                  <div className="p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[13px] font-semibold">{c.title}</h3>
                      {c.isNew && (
                        <span className="rounded-full bg-accent/20 px-1.5 py-px text-[10px] font-semibold tracking-wide text-accent-text uppercase">
                          {t('New')}
                        </span>
                      )}
                    </div>
                    {c.where && <p className="mt-0.5 text-[11px] text-subtle">{c.where}</p>}
                    <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{c.body}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
