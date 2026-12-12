import { cn, IconButton } from '@clipper/ui';
import {
  Accessibility,
  Clapperboard,
  Film,
  Layers,
  LayoutTemplate,
  Palette,
  Rocket,
  Scissors,
  Sparkles,
  Type,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

interface Topic {
  id: string;
  label: string;
  icon: LucideIcon;
  intro: string;
  cards: Array<{ title: string; body: ReactNode; isNew?: boolean }>;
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
        body: 'Drop a file on the window, or open My library on the left and add media. Your files stay where they are.',
      },
      {
        title: '2. Cut it on the timeline',
        body: 'Drag media onto the timeline. Press S to split at the playhead, drag the ends of a clip to trim it.',
      },
      {
        title: '3. Make it look good',
        body: 'Open the Text, Graphics, Effects and Layouts tabs and drag what you like onto the preview or the timeline.',
      },
      { title: '4. Export', body: 'Press Export (top right). The preset already matches TikTok, Reels and Shorts.' },
    ],
  },
  {
    id: 'new',
    label: 'What’s new',
    icon: Sparkles,
    intro: 'The newest things, in the order you are most likely to want them.',
    cards: [
      {
        title: 'Editor and Source',
        body: 'The switch at the top now says Editor and Source. Source is for looking at a video; Editor is where you build the short.',
        isNew: true,
      },
      {
        title: 'Create short from a region',
        body: 'Set the yellow In and Out anchors (or click In and Out to jump them to the playhead), then press Create short. You stay on the short you are working on.',
        isNew: true,
      },
      {
        title: 'Drag a short onto the timeline',
        body: 'Drag any short from the Shorts list onto the timeline: its clips and effects arrive exactly as they are, so you can reuse good parts.',
        isNew: true,
      },
      {
        title: 'Drag text and graphics anywhere',
        body: 'Drag a text or graphic tile onto the preview to put it exactly where you let go. A click still adds it at the centre.',
        isNew: true,
      },
      {
        title: 'Gradients everywhere',
        body: 'Every colour picker for fills and borders has Solid and Gradient tabs, with presets and an angle.',
        isNew: true,
      },
      {
        title: 'Grids and safe zones',
        body: 'In Frame properties, switch on a grid, squares or vertical lines. The phone-shaped button above the preview shows or hides app safe zones and picks the app.',
        isNew: true,
      },
      {
        title: 'Resizable rows',
        body: 'Drag the bottom edge of a row header on the timeline to make that row taller or shorter.',
        isNew: true,
      },
      {
        title: 'Accessibility',
        body: 'Settings has colour-blind modes, interface size, high contrast, reduced motion and a stronger focus outline.',
        isNew: true,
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
        title: 'Adding rows',
        body: 'Drag media to the dashed “New row” zone, or press + on the empty row at the bottom for a video layer or an audio row.',
      },
      { title: 'Selected clip', body: 'The clip you picked has a thick cyan border and its name turns cyan, in light and dark mode.' },
      { title: 'Zoom and scroll', body: 'Hold Ctrl and scroll to zoom. The cyan bar under the timeline scrolls; drag its ends to zoom.' },
      { title: 'Link and group', body: 'Picture and sound from one video move together. Unlink them from the right-click menu.' },
    ],
  },
  {
    id: 'shorts',
    label: 'Shorts',
    icon: Clapperboard,
    intro: 'A project can hold many shorts. They live in the Shorts tab on the left.',
    cards: [
      { title: 'New short', body: 'Press + in the Shorts panel. It makes a 9:16 short. Change the size later in Frame properties.' },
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
      },
      { title: 'Edit on the canvas', body: 'Double-click text to type. Drag its corners to resize and the dot above to rotate.' },
      { title: 'Your own styles', body: 'Save a look with “Save as style” and it appears under Your own text.' },
    ],
  },
  {
    id: 'layouts',
    label: 'Layouts & framing',
    icon: LayoutTemplate,
    intro: 'Split, stack or pick out speakers from a wide video.',
    cards: [
      { title: 'Layouts', body: 'Pick a layout in the Layouts tab to stack two videos, put one in a corner or follow a speaker.' },
      {
        title: 'Draw frames',
        body: 'Choose “Draw frames”, drag a box over each speaker and press Done drawing (bottom right) when finished.',
      },
      { title: 'Frame properties', body: 'Set any width and height, frame rate, canvas colour and guides in the Properties panel.' },
    ],
  },
  {
    id: 'look',
    label: 'Colour & effects',
    icon: Palette,
    intro: 'Effects are drag-only: drop one on a clip.',
    cards: [
      { title: 'Effects and transitions', body: 'Drag an effect onto a clip, or a transition between two clips.' },
      { title: 'Colour grading', body: 'Open a clip’s Properties for exposure, contrast, temperature and more.' },
      { title: 'Masks', body: 'Hide part of a clip with a shape, then feather or invert the edge.' },
    ],
  },
  {
    id: 'export',
    label: 'Export',
    icon: Scissors,
    intro: 'Your video is made on your computer; nothing is uploaded.',
    cards: [
      {
        title: 'Preview on a phone',
        body: 'The Preview button shows the short in a phone frame. Pick a phone and whether to play the whole short or just the region.',
      },
      { title: 'Queue', body: 'Start an export and keep editing: it runs in the background and appears in the queue.' },
    ],
  },
  {
    id: 'access',
    label: 'Accessibility',
    icon: Accessibility,
    intro: 'Make the app easier to see and use. Find it in Settings → Accessibility.',
    cards: [
      { title: 'Colour vision', body: 'Red-green, blue-yellow and greys-only modes keep clip colours apart.' },
      { title: 'Size and contrast', body: 'Make the whole interface bigger, add more contrast or roomier buttons.' },
      { title: 'Motion and focus', body: 'Turn off animation, or draw a thick outline on whatever the keyboard is on.' },
    ],
  },
];

/** A friendly tour of what the app does and what is new, opened from Help → Product guide. */
export function ProductGuide({ onClose }: { onClose: () => void }) {
  const [topic, setTopic] = useState('new');
  const current = TOPICS.find((t) => t.id === topic) ?? TOPICS[0]!;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-black/55 p-6 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Product guide"
      data-product-guide
    >
      <div className="flex h-[min(86vh,720px)] w-[min(900px,96vw)] animate-rise overflow-hidden rounded-2xl border border-border bg-surface shadow-panel">
        <nav className="flex w-56 shrink-0 flex-col gap-1 border-r border-border bg-surface-2/60 p-3" aria-label="Guide topics">
          <div className="mb-2 flex items-center gap-2 px-2 py-1.5">
            <Layers size={16} className="text-accent" aria-hidden />
            <span className="text-sm font-semibold">Product guide</span>
          </div>
          {TOPICS.map((t) => (
            <button
              key={t.id}
              type="button"
              data-guide-topic={t.id}
              onClick={() => setTopic(t.id)}
              className={cn(
                'flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors',
                t.id === topic ? 'bg-accent/15 font-medium text-text' : 'text-muted hover:bg-surface-3 hover:text-text',
              )}
            >
              <t.icon size={15} className={t.id === topic ? 'text-accent' : ''} aria-hidden />
              {t.label}
            </button>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-4 px-7 pt-6 pb-3">
            <div>
              <h2 className="text-xl font-semibold tracking-[-0.01em]">{current.label}</h2>
              <p className="mt-1 text-[13px] text-muted">{current.intro}</p>
            </div>
            <IconButton label="Close the guide (Esc)" size="sm" onClick={onClose}>
              <X size={15} />
            </IconButton>
          </div>
          <div
            className="grid min-h-0 flex-1 auto-rows-min content-start gap-3 overflow-y-auto px-7 pt-2 pb-7 sm:grid-cols-2"
            data-guide-cards
          >
            {current.cards.map((c) => (
              <div key={c.title} className="rounded-xl border border-border bg-surface-2/50 p-4">
                <div className="flex items-center gap-2">
                  <h3 className="text-[13px] font-semibold">{c.title}</h3>
                  {c.isNew && (
                    <span className="rounded-full bg-accent/20 px-1.5 py-px text-[10px] font-semibold tracking-wide text-accent-text uppercase">
                      New
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{c.body}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
