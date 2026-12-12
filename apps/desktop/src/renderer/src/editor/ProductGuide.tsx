import { cn, IconButton } from '@clipper/ui';
import {
  Accessibility,
  AudioLines,
  Clapperboard,
  Film,
  FolderOpen,
  Gauge,
  Image as ImageIcon,
  Keyboard,
  Layers,
  LayoutTemplate,
  MousePointer2,
  Palette,
  Rocket,
  Scissors,
  Search,
  Settings as SettingsIcon,
  Share,
  Sparkles,
  Type,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../state/i18n';
import { guideImage } from './guide-images';

interface Card {
  title: string;
  body: string;
  isNew?: boolean;
  /** A picture from assets/guide (without ".jpg"). */
  image?: string;
  /** Where to find it, in a few words. */
  where?: string;
  /** Something you drag: what, and onto what. Shown as a small moving picture. */
  drag?: { from: string; to: string };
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
        drag: { from: 'A video in Explorer', to: 'The Clipper window' },
      },
      {
        title: '2. Cut it on the timeline',
        body: 'Drag media onto the timeline. Press S to split at the playhead, drag the ends of a clip to trim it, press Delete to remove it.',
        image: 'timeline',
        where: 'Bottom of the window',
        drag: { from: 'A clip in My library', to: 'A row of the timeline' },
      },
      {
        title: '3. Make it look good',
        body: 'Open the Text, Graphics, Effects and Layouts tabs and drag what you like onto the preview or the timeline. Click a clip to change it in Properties on the right.',
        image: 'properties',
        where: 'Right panel → Properties',
      },
      {
        title: '4. Export',
        body: 'Open File → Export (Ctrl+E). The preset already matches TikTok, Reels and Shorts, and the video is made on your computer.',
        image: 'filemenu',
        where: 'Top left → File → Export',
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
        title: 'Recycle bin on the home screen',
        body: 'The X on a recent project moves it to the Recycle bin instead of losing it. Open the bin (top right of Recent projects), tick projects or press Select all, then Restore or Delete. Deleting asks first, and the files go to the Windows recycle bin.',
        where: 'Home screen → Recycle bin',
        isNew: true,
      },
      {
        title: 'Play a short as it looks on a phone',
        body: 'The play button on a short in the Shorts tab opens the same phone preview as the Preview button at the top and plays that short. Close it and you are back where you were.',
        where: 'Left panel → Shorts → play',
        isNew: true,
      },
      {
        title: 'Rename the project',
        body: 'Click the project name at the top, type, then press Enter, click the tick or click away.',
        where: 'Top of the window',
        isNew: true,
      },
      {
        title: 'A Layout tab in Properties',
        body: 'Give a clip a layout, or put a preset on the short, and Properties gets a second tab, Layout, next to it. Everything about the windows, the arrangement, the preset and the background lives there, so Properties stays short. Without a layout or preset there is no such tab.',
        image: 'layouttab',
        where: 'Right panel → Layout',
        isNew: true,
      },
      {
        title: 'Window capsules',
        body: 'Each window of a layout is a round capsule in its own colour. Press one to work on that window; drag a capsule along the row to change which window is on top.',
        image: 'layouttab',
        isNew: true,
      },
      {
        title: 'Draw frames, then Done drawing',
        body: 'Draw frames shows the whole source and a box for each window. Switch between windows with the capsules at the bottom left of the preview; press Done drawing at the bottom right when you are finished. Clicking elsewhere does not end it.',
        image: 'drawframes',
        where: 'Layout tab → Draw frames',
        isNew: true,
      },
      {
        title: 'Rename your project',
        body: 'Click the project name at the top of the window, type a new name and press Enter.',
        image: 'topbar',
        where: 'Top of the window',
        isNew: true,
      },
      {
        title: 'Profiles live in the menu bar',
        body: 'The Profile menu sits next to File and Edit. Pick a profile, apply it to the short, edit it or bring in a friend’s file.',
        image: 'profile',
        where: 'Top left → Profile',
        isNew: true,
      },
      {
        title: 'One place for updates',
        body: 'Settings → Updates has one Check for updates button. It looks at the app, the link tools and the presets together. Update what you want, or everything at once.',
        image: 'updates',
        where: 'Settings → Updates',
        isNew: true,
      },
      {
        title: 'Speed and duration',
        body: 'Right-click a clip and choose Speed/Duration…, or press Ctrl+R. The length is shown as hours:minutes:seconds.',
        image: 'speed',
        where: 'Right-click a clip',
        isNew: true,
      },
      {
        title: 'Move a clip to a new row',
        body: 'Drag a clip up or down onto another row. Drop it on the empty row at the top to start a new one.',
        drag: { from: 'A clip', to: 'The empty row at the top' },
        isNew: true,
      },
      {
        title: 'Smoother sliders and panels',
        body: 'Sliders follow your pointer at once, and dragging the edge of a panel to resize it is smooth even on a long project.',
        isNew: true,
      },
    ],
  },
  {
    id: 'media',
    label: 'Media',
    icon: FolderOpen,
    intro: 'Getting video, sound and pictures into the app, and looking at them before you cut.',
    cards: [
      {
        title: 'Add files',
        body: 'Drag files from Explorer onto the window, press Ctrl+I, or use File → Import media. Videos, sound and pictures all work.',
        image: 'library',
        where: 'Left panel → My library',
        drag: { from: 'Files in Explorer', to: 'The Clipper window' },
      },
      {
        title: 'Import from a link',
        body: 'File → Import from a link (Ctrl+U) downloads a video from YouTube, Twitch and other sites. It can fetch only a section. The first time, the app downloads two small helper programs.',
        where: 'File → Import from a link',
      },
      {
        title: 'Source and Editor',
        body: 'The switch above the preview flips between your Source file and the short you are building. In Source, press I and O to mark the part you want, then add it to the short.',
        image: 'timeline',
        where: 'Above the preview',
      },
      {
        title: 'Your files stay put',
        body: 'The app never moves or copies your originals. If one goes missing, the library says so and lets you point to it again.',
      },
    ],
  },
  {
    id: 'timeline',
    label: 'Timeline',
    icon: Film,
    intro: 'Where the short is cut together.',
    cards: [
      {
        title: 'Put clips on the timeline',
        body: 'Drag a clip from My library onto a row, or press the + on a clip in the library. Picture and sound from one video go on together and move together.',
        image: 'timeline',
        drag: { from: 'A clip in My library', to: 'A row of the timeline' },
      },
      {
        title: 'Split, trim and move',
        body: 'Press S to split at the playhead. Drag the ends of a clip to trim it, drag the middle to move it. Press Delete to remove it, or Shift+Delete to close the gap it leaves.',
        where: 'Bottom of the window',
      },
      {
        title: 'Move a clip to another row',
        body: 'Drag a clip up or down onto another row of the same kind. Drop it on the empty row at the top to make a new row for it.',
        drag: { from: 'A clip', to: 'Another row, or the empty one' },
      },
      {
        title: 'The tools above the timeline',
        body: 'Select, Razor, Ripple and Roll trim, plus snapping, insert or overwrite, linking and zoom. In a narrow window the less used ones fold into the ⋯ button so nothing is cut off.',
        where: 'Toolbar of the timeline',
      },
      {
        title: 'Zoom and scroll',
        body: 'Hold Ctrl and scroll to zoom. The cyan bar under the timeline scrolls; drag its ends to zoom. Fit shows the whole short.',
      },
      {
        title: 'Right-click a clip',
        body: 'The menu has Speed/Duration, split, copy, link and unlink, and more. Right-click empty space for what you can do there.',
        image: 'speed',
      },
      {
        title: 'Resizable rows',
        body: 'Drag the bottom edge of a row header to make that row taller or shorter. Drag the edge above the timeline to give it more room.',
      },
    ],
  },
  {
    id: 'speed',
    label: 'Speed & duration',
    icon: Gauge,
    intro: 'Make a clip slower, faster or a set length.',
    cards: [
      {
        title: 'Open it',
        body: 'Right-click a clip and choose Speed/Duration…, or select it and press Ctrl+R.',
        image: 'speed',
        where: 'Right-click a clip',
      },
      {
        title: 'Speed or duration',
        body: 'Type a speed in percent or the length you want as hours:minutes:seconds (for example 0:00:12.5). Change one and the other follows. The buttons set the common speeds.',
      },
      {
        title: 'Move later clips',
        body: 'Leave “Move later clips to match” on to push the clips after it along, or turn it off to leave them where they are.',
      },
      {
        title: 'Several clips',
        body: 'Select more than one clip first and they all get the same speed. Linked sound follows its picture.',
      },
      {
        title: 'Ramps and freeze frames',
        body: 'The Speed part of Properties has ramps that speed up or slow down inside a clip, and a freeze frame that holds the picture at the playhead.',
        where: 'Properties → Speed',
      },
    ],
  },
  {
    id: 'shorts',
    label: 'Shorts',
    icon: Scissors,
    intro: 'A project can hold many shorts, each with its own timeline.',
    cards: [
      {
        title: 'New short',
        body: 'Press + at the top of the Shorts tab. Pick the shape (9:16, 16:9 or 1:1) above the preview.',
        image: 'shorts',
        where: 'Left panel → Shorts',
      },
      {
        title: 'Create short from a region',
        body: 'Set In and Out on the timeline, then press Create short. The part between them becomes a new short and you stay where you were.',
      },
      {
        title: 'Play, duplicate, delete',
        body: 'Each short has a play button that opens the phone preview and plays it from the list. Right-click for more.',
      },
      {
        title: 'Shorts inside shorts',
        body: 'Drag a short from the list onto the timeline to use it as a clip in another short.',
        drag: { from: 'A short in the list', to: 'The timeline' },
      },
    ],
  },
  {
    id: 'text',
    label: 'Text & graphics',
    icon: Type,
    intro: 'Titles, captions, shapes and ready-made cards.',
    cards: [
      {
        title: 'Add or drag text',
        body: 'Pick a style in the Text tab and click it, or drag it to the spot on the preview where you want it. Dropping on the timeline places it at the playhead.',
        image: 'text',
        where: 'Left panel → Text',
        drag: { from: 'A text style', to: 'The preview' },
      },
      {
        title: 'Edit on the canvas',
        body: 'Double-click text to type. Drag its corners to resize and the dot above to rotate. Everything else is in Properties.',
        image: 'properties',
      },
      {
        title: 'Your own styles',
        body: 'Save a look with “Save as style” and it appears under Your own text.',
      },
      {
        title: 'Graphics and shapes',
        body: 'The Graphics tab has social prompts, review cards, data cards and stories. Drag one onto the preview, or press the shape tool and draw on the canvas.',
        image: 'graphics',
        where: 'Left panel → Graphics',
        drag: { from: 'A graphic', to: 'The preview' },
      },
    ],
  },
  {
    id: 'effects',
    label: 'Effects & transitions',
    icon: Palette,
    intro: 'Looks, filters, motion and the moment between two clips.',
    cards: [
      {
        title: 'Put an effect on a clip',
        body: 'Open the Effects tab and drag a tile onto a clip. It appears under Effects in Properties, where each setting is a slider.',
        image: 'effects',
        where: 'Left panel → Effects',
        drag: { from: 'An effect tile', to: 'A clip on the timeline' },
      },
      {
        title: 'Animate with ◇',
        body: 'The ◇ at the right end of a row adds a keyframe at the playhead. Move the playhead, change the value and it animates between them. It is always in the right-hand column, and rows that cannot be animated leave it empty so everything lines up.',
        image: 'properties',
      },
      {
        title: 'Transitions',
        body: 'Drag a transition from the Transitions tab onto the cut between two clips, or onto the start or end of a clip. Click it on the timeline to change its length and look.',
        image: 'transitions',
        where: 'Left panel → Transitions',
        drag: { from: 'A transition', to: 'The cut between two clips' },
      },
      {
        title: 'Colour and looks',
        body: 'Colour correction has Auto, light, colour and detail sliders. Looks apply a ready-made grade; the eye button compares before and after.',
        image: 'properties',
      },
      {
        title: 'Masks',
        body: 'Hide part of a clip with a shape, then feather, expand or invert the edge. Draw one straight on the preview with the mask button.',
      },
      {
        title: 'Gradients everywhere',
        body: 'Anywhere a colour is asked for, switch from Solid to Gradient for two colours and an angle.',
      },
    ],
  },
  {
    id: 'layouts',
    label: 'Layouts & framing',
    icon: LayoutTemplate,
    intro: 'Show one video as several windows: two speakers stacked, a face cam over a game, a grid.',
    cards: [
      {
        title: 'Choose a layout',
        body: 'Open the Layouts tab and click a layout, or drag it onto a video clip. Face cam, split screen, one big and two small, and grids are there.',
        image: 'layouts',
        where: 'Left panel → Layouts',
        drag: { from: 'A layout', to: 'A video clip' },
      },
      {
        title: 'The Layout tab',
        body: 'Once a clip has a layout, Properties shows two tabs: Properties and Layout. The Layout tab has Draw frames, a capsule for each window, the arrangement (split, gap, corners) and the background.',
        image: 'layouttab',
        where: 'Right panel → Layout',
      },
      {
        title: 'Draw frames',
        body: 'Press Draw frames to see the whole source with a box per window. Drag each box over its speaker, pull a corner or edge to reshape it. Shift keeps the shape; Alt resizes from the centre.',
        image: 'drawframes',
        where: 'Layout tab → Draw frames',
      },
      {
        title: 'Switching between windows',
        body: 'The capsules at the bottom left of the preview pick which box you are working on, with its colour. The same capsules are in the Layout tab. Press Done drawing at the bottom right to finish.',
        image: 'drawframes',
      },
      {
        title: 'Move and zoom inside a window',
        body: 'Double-click a window on the preview to move and zoom the video inside it. Click away to set it.',
      },
      {
        title: 'Background',
        body: 'A blurred copy of the video, a colour, a gradient or nothing at all behind the windows.',
      },
      {
        title: 'Canvas and frame',
        body: 'With nothing selected, Properties sets the canvas: any width and height, frame rate, colour and guides.',
        image: 'canvas',
      },
    ],
  },
  {
    id: 'sound',
    label: 'Sound & music',
    icon: AudioLines,
    intro: 'Volume, fades, free music and sound effects.',
    cards: [
      {
        title: 'Volume and balance',
        body: 'Select a clip with sound. Properties has volume, left/right balance, fade in and fade out. The ◇ animates volume or balance.',
        image: 'audio',
        where: 'Properties → Audio',
      },
      {
        title: 'Duck under other audio',
        body: 'Turn on “Duck under other audio” for music that lowers itself while someone is talking.',
      },
      {
        title: 'Free music',
        body: 'The Music tab searches free tracks. Each card is the song and who made it. Press the round button to listen, drag the card onto the timeline, or press + to keep it in My library. Credits are kept for you.',
        image: 'music',
        where: 'Left panel → Music',
        drag: { from: 'A track', to: 'An audio row' },
      },
      {
        title: 'Sound effects',
        body: 'The Effects tab has an Audio side for sound effects, and the Properties of a sound clip lists the effects on it.',
        image: 'effects',
      },
    ],
  },
  {
    id: 'preview',
    label: 'Preview & canvas',
    icon: ImageIcon,
    intro: 'Watch the short, check the safe areas and see it as it will look on a phone.',
    cards: [
      {
        title: 'The preview',
        body: 'The buttons above it pick the shape (portrait, landscape, square), the quality while editing and the safe zones. Scroll to zoom, drag with the middle button to move.',
        image: 'timeline',
      },
      {
        title: 'Safe zones',
        body: 'Safe zones show where TikTok, Reels and Shorts cover the picture with buttons and captions. Keep text inside them. They are only drawn on the preview, never in the export.',
        where: 'Preview toolbar → safe zones',
      },
      {
        title: 'Preview on a phone',
        body: 'The Preview button at the top plays the short on a phone-shaped frame, as people will see it.',
        image: 'phone',
        where: 'Top of the window → Preview',
      },
      {
        title: 'Grids and guides',
        body: 'With nothing selected, Properties can show a grid, squares and vertical lines over the preview to help you line things up.',
        image: 'canvas',
      },
    ],
  },
  {
    id: 'export',
    label: 'Export & profiles',
    icon: Share,
    intro: 'Make the file, and keep your look in a profile.',
    cards: [
      {
        title: 'Export a short',
        body: 'Open File → Export (Ctrl+E), pick the shorts and a preset and press Export. The video is made on your computer and you can keep editing meanwhile.',
        image: 'export',
        where: 'File → Export',
      },
      {
        title: 'The export queue',
        body: 'While shorts export, the top of the window shows how far along they are. Click it to open the queue, pause or cancel.',
        image: 'topbar',
      },
      {
        title: 'Profiles',
        body: 'A profile holds your brand: colours, fonts, logo, music and caption style. Pick one in the Profile menu next to Edit, and apply it to a short.',
        image: 'profile',
        where: 'Top left → Profile',
      },
      {
        title: 'Names and folders',
        body: 'Settings → General chooses where exports go and how their files are named.',
        image: 'general',
      },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: SettingsIcon,
    intro: 'Edit → Settings. Changes apply at once.',
    cards: [
      {
        title: 'General',
        body: 'Language, theme, folders, backups of unsaved work and the file names of exports.',
        image: 'general',
        where: 'Settings → General',
      },
      {
        title: 'Performance',
        body: 'Choose how much memory the app may use with the slider (it applies after a restart), how sharp the preview is while editing, and the cache size.',
        image: 'performance',
        where: 'Settings → Performance',
      },
      {
        title: 'Updates',
        body: 'One button checks the app, the link tools and the presets. Update each one, or all at once.',
        image: 'updates',
        where: 'Settings → Updates',
      },
      {
        title: 'About and System info',
        body: 'About has the version. Help → System info lists your PC, graphics and tools, with a button to copy it for a bug report.',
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
      {
        title: 'Languages',
        body: 'Settings → General has English, Español, हिन्दी, Français and Português. Menus and buttons change at once; some long help text stays in English.',
      },
    ],
  },
  {
    id: 'tips',
    label: 'Shortcuts & tips',
    icon: Keyboard,
    intro: 'Faster ways to do the same things.',
    cards: [
      {
        title: 'Keyboard shortcuts',
        body: 'Press ? or F1 to see them all. Click a shortcut there to change it.',
        image: 'shortcuts',
        where: 'Help → Keyboard shortcuts',
      },
      {
        title: 'The ones you will use most',
        body: 'Space plays and pauses. S splits. Delete removes. Ctrl+Z and Ctrl+Shift+Z undo and redo. Ctrl+R sets speed. Ctrl+E exports. Ctrl+S saves.',
      },
      {
        title: 'Keep it fast',
        body: 'Lower the preview quality in the preview toolbar on a slow PC; exports are always full quality. Settings → Performance sets the memory limit and clears the cache.',
        image: 'performance',
      },
      {
        title: 'Lost your work?',
        body: 'The app backs up unsaved work every few minutes and offers it back after a crash. Edit → Undo goes back step by step.',
      },
      {
        title: 'Everything in one place',
        body: 'Right-click almost anything: clips, the preview, the timeline. The menu shows what you can do there and its shortcut.',
        image: 'timeline',
      },
    ],
  },
];

const ICON_FALLBACK = Clapperboard;

/** The small moving picture of something being dragged: what, onto what. */
function DragDemo({ from, to }: { from: string; to: string }) {
  return (
    <div
      className="flex items-center gap-2 border-b border-border bg-surface-3/60 px-4 py-3 text-[11px] text-text"
      aria-label={`Drag ${from} onto ${to}`}
      data-guide-drag
    >
      <span className="max-w-[34%] truncate rounded-md border border-border-strong bg-surface px-2 py-1 font-medium">{from}</span>
      <span className="relative h-6 min-w-10 flex-1" aria-hidden>
        <span className="absolute inset-x-0 top-1/2 border-t-2 border-dashed border-accent/60" />
        <span className="guide-drag-dot absolute top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full bg-accent text-accent-fg shadow">
          <MousePointer2 size={12} />
        </span>
      </span>
      <span className="max-w-[34%] truncate rounded-md border-2 border-dashed border-accent bg-accent-soft px-2 py-1 font-medium">
        {to}
      </span>
    </div>
  );
}

function GuideCard({ card, topic, onTopic }: { card: Card; topic?: string | undefined; onTopic?: () => void }) {
  const t = useT();
  const picture = guideImage(card.image);
  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface-2/50" data-guide-card>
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
      {card.drag && <DragDemo from={card.drag.from} to={card.drag.to} />}
      <div className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[13px] font-semibold">{card.title}</h3>
          {card.isNew && (
            <span className="rounded-full bg-accent/20 px-1.5 py-px text-[10px] font-semibold tracking-wide text-accent-text uppercase">
              {t('New')}
            </span>
          )}
          {topic && onTopic && (
            <button type="button" onClick={onTopic} className="rounded-full bg-surface-3 px-2 py-px text-[10px] text-muted hover:text-text">
              {t(topic)}
            </button>
          )}
        </div>
        {card.where && <p className="mt-0.5 text-[11px] text-subtle">{card.where}</p>}
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{card.body}</p>
      </div>
    </div>
  );
}

/** Every card whose words include all the words typed (in its title, text, where to find it or topic). */
export function searchGuide(query: string): Array<{ topic: Topic; card: Card }> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: Array<{ topic: Topic; card: Card }> = [];
  for (const topic of TOPICS)
    for (const card of topic.cards) {
      const hay =
        `${card.title} ${card.body} ${card.where ?? ''} ${card.drag ? `${card.drag.from} ${card.drag.to} drag drop` : ''} ${topic.label}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) hits.push({ topic, card });
    }
  return hits;
}

/** A friendly tour of what the app does and what is new, with a search, opened from Help → Product guide. */
export function ProductGuide({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [topic, setTopic] = useState('start');
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const current = TOPICS.find((x) => x.id === topic) ?? TOPICS[0]!;
  const hits = useMemo(() => searchGuide(query), [query]);
  const searching = query.trim().length > 0;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        search.current?.focus();
      }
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
      <div className="flex h-[min(88vh,780px)] w-[min(1000px,96vw)] animate-rise overflow-hidden rounded-2xl border border-border bg-surface shadow-panel">
        <nav
          className="flex w-44 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-surface-2/60 p-3 md:w-56"
          aria-label="Guide topics"
        >
          <div className="mb-1 flex items-center gap-2 px-2 py-1.5">
            <Layers size={16} className="shrink-0 text-accent" aria-hidden />
            <span className="truncate text-sm font-semibold">{t('Product guide')}</span>
          </div>
          {TOPICS.map((tp) => {
            const Icon = tp.icon ?? ICON_FALLBACK;
            const on = tp.id === topic && !searching;
            return (
              <button
                key={tp.id}
                type="button"
                data-guide-topic={tp.id}
                onClick={() => {
                  setQuery('');
                  setTopic(tp.id);
                }}
                className={cn(
                  'flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors',
                  on ? 'bg-accent/15 font-medium text-text' : 'text-muted hover:bg-surface-3 hover:text-text',
                )}
              >
                <Icon size={15} className={cn('shrink-0', on && 'text-accent')} aria-hidden />
                <span className="min-w-0 truncate">{t(tp.label)}</span>
              </button>
            );
          })}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-3 px-5 pt-5 pb-2 sm:px-7">
            <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-transparent bg-surface-3 px-3 focus-within:border-accent focus-within:bg-surface">
              <Search size={14} className="shrink-0 text-subtle" aria-hidden />
              <input
                ref={search}
                data-guide-search
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Escape') {
                    if (query) setQuery('');
                    else onClose();
                  }
                }}
                placeholder={t('Search the guide: speed, layout, export, drag…')}
                aria-label={t('Search the guide')}
                className="min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-subtle"
              />
              {query && (
                <button
                  type="button"
                  aria-label={t('Clear the search')}
                  onClick={() => setQuery('')}
                  className="text-subtle hover:text-text"
                >
                  <X size={13} />
                </button>
              )}
            </label>
            <IconButton label="Close the guide (Esc)" size="sm" onClick={onClose}>
              <X size={15} />
            </IconButton>
          </div>
          <div className="px-5 pt-3 pb-3 sm:px-7">
            {searching ? (
              <>
                <h2 className="text-xl font-semibold tracking-[-0.01em]">{t('Search')}</h2>
                <p className="mt-1 text-[13px] text-muted" data-guide-count>
                  {hits.length === 1 ? t('1 result') : `${hits.length} ${t('results')}`}
                </p>
              </>
            ) : (
              <>
                <h2 className="text-xl font-semibold tracking-[-0.01em]">{t(current.label)}</h2>
                <p className="mt-1 text-[13px] text-muted">{current.intro}</p>
              </>
            )}
          </div>
          <div
            className="grid min-h-0 flex-1 auto-rows-min content-start gap-3 overflow-y-auto px-5 pt-2 pb-7 sm:px-7 lg:grid-cols-2"
            data-guide-cards
          >
            {searching
              ? hits.map(({ topic: tp, card }) => (
                  <GuideCard
                    key={`${tp.id}:${card.title}`}
                    card={card}
                    topic={tp.label}
                    onTopic={() => {
                      setQuery('');
                      setTopic(tp.id);
                    }}
                  />
                ))
              : current.cards.map((c) => <GuideCard key={c.title} card={c} />)}
            {searching && hits.length === 0 && (
              <p className="col-span-full py-8 text-center text-[13px] text-muted">{t('Nothing found. Try another word.')}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
