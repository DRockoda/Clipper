import type { Card, CardValue } from './schema/project';

/**
 * Card kinds (SPEC §6.10): the faces a text item can have besides plain text — post cards, chat
 * stories, quiz timers, rankings, audiograms. This registry says what each kind is made of (its
 * fields, which drive the Inspector and the template slots); the drawing lives in @clipper/render
 * (cards.ts), which registers a drawer per kind.
 */

export type CardFieldType = 'text' | 'longtext' | 'lines' | 'number' | 'select' | 'color' | 'toggle' | 'hidden';

export interface CardField {
  key: string;
  label: string;
  type: CardFieldType;
  default: CardValue;
  options?: ReadonlyArray<{ value: string; label: string }>;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
}

export interface CardDef {
  kind: string;
  name: string;
  description: string;
  fields: readonly CardField[];
  /** The picture changes with time (messages appear, a timer runs): it is drawn again as time passes. */
  dynamic: boolean;
  /** Natural width on a 1080-wide canvas, pixels. */
  width: number;
}

const THEMES = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
] as const;

const f = {
  text: (key: string, label: string, def: string, hint?: string): CardField => ({ key, label, type: 'text', default: def, hint }),
  long: (key: string, label: string, def: string, hint?: string): CardField => ({ key, label, type: 'longtext', default: def, hint }),
  lines: (key: string, label: string, def: string[], hint?: string): CardField => ({ key, label, type: 'lines', default: def, hint }),
  num: (key: string, label: string, def: number, min: number, max: number, step = 1, hint?: string): CardField => ({
    key,
    label,
    type: 'number',
    default: def,
    min,
    max,
    step,
    hint,
  }),
  select: (key: string, label: string, def: string, options: ReadonlyArray<{ value: string; label: string }>): CardField => ({
    key,
    label,
    type: 'select',
    default: def,
    options,
  }),
  color: (key: string, label: string, def: string): CardField => ({ key, label, type: 'color', default: def }),
  toggle: (key: string, label: string, def: boolean): CardField => ({ key, label, type: 'toggle', default: def }),
};

/** Fonts a post look can be set in: the ones that ship with the app and a few that every Windows PC has. */
export const POST_FONTS = [
  'Inter',
  'Montserrat',
  'Poppins',
  'Bebas Neue',
  'Oswald',
  'Roboto',
  'Open Sans',
  'Raleway',
  'Rubik',
  'Nunito',
  'Anton',
  'Archivo Black',
  'Playfair Display',
  'Russo One',
  'Caveat',
  'Georgia',
  'Segoe UI',
  'Consolas',
] as const;

/** The outlines the shape tool can draw. */
export const SHAPE_KINDS = [
  { value: 'rectangle', label: 'Rectangle' },
  { value: 'ellipse', label: 'Ellipse' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'diamond', label: 'Diamond' },
  { value: 'pentagon', label: 'Pentagon' },
  { value: 'hexagon', label: 'Hexagon' },
  { value: 'star', label: 'Star' },
  { value: 'heart', label: 'Heart' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'line', label: 'Line' },
  { value: 'bubble', label: 'Speech bubble' },
] as const;

/** The looks a headline card can have: each sets the fonts, sizes and decoration of its lines. */
export const HEADLINE_LOOKS = [
  { value: 'editorial', label: 'Editorial (serif, big middle line)' },
  { value: 'statement', label: 'Statement (condensed)' },
  { value: 'classic', label: 'Classic (words on colour bars)' },
  { value: 'stack', label: 'Stack (spaced, tall, small)' },
  { value: 'script', label: 'Script and bold' },
  { value: 'boxed', label: 'Boxed (on a white card)' },
] as const;

/** The two settings every whole-video look has besides its words: its font and the size of its main text. */
const lookFields = (): CardField[] => [
  f.select('font', 'Font', 'default', [
    { value: 'default', label: 'Default for this look' },
    ...POST_FONTS.map((n) => ({ value: n, label: n })),
  ]),
  f.num('textSize', 'Text size (%)', 100, 70, 130, 5, 'The main text, larger or smaller.'),
];

export const CARD_DEFS: readonly CardDef[] = [
  {
    kind: 'tweet',
    name: 'Tweet / X post',
    description: 'A post with name, handle, text and counts.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('name', 'Name', 'Alex Rivers'),
      f.text('handle', 'Handle', '@alexrivers'),
      f.long('text', 'Post', 'Nobody told me that editing shorts could be this fast.'),
      f.toggle('verified', 'Verified badge', true),
      f.text('time', 'Time', '10:24 AM · Dec 6, 2026'),
      f.toggle('stats', 'Show counts', true),
      f.text('replies', 'Replies', '1.2K'),
      f.text('reposts', 'Reposts', '4.8K'),
      f.text('likes', 'Likes', '32K'),
      f.select('theme', 'Theme', 'dark', [...THEMES, { value: 'dim', label: 'Dim' }]),
      f.color('accent', 'Avatar colour', '#6e4fff'),
    ],
  },
  {
    kind: 'post-x',
    name: 'X post with media',
    description: 'An X post with a picture or video area, the time and a likes row. Light, dark or dim.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('name', 'Name', 'Alex Rivers'),
      f.text('handle', 'Handle', '@alexrivers'),
      f.toggle('verified', 'Verified badge', true),
      f.long('text', 'Post', 'Announcing our new app: edit an entire short in minutes.'),
      f.num('textLines', 'Space for the text (lines)', 3, 1, 8, 1, 'The video area sits under this much room.'),
      f.text('time', 'Time', '8:31 AM · Dec 6, 2026'),
      f.text('likes', 'Likes', '7.6K'),
      f.select('theme', 'Theme', 'light', [...THEMES, { value: 'dim', label: 'Dim' }]),
      f.toggle('flat', 'Flat on the background (no box)', false),
      f.color('accent', 'Avatar colour', '#6e4fff'),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-instagram',
    name: 'Instagram post',
    description: 'An Instagram post with a square picture or video, the icons, likes and caption. Light or dark.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('name', 'Username', 'alex.rivers'),
      f.text('location', 'Place', 'Lisbon, Portugal'),
      f.toggle('verified', 'Verified badge', true),
      f.long('text', 'Caption', 'Golden hour never gets old ✨ #shorts #editing'),
      f.num('textLines', 'Space for the caption (lines)', 2, 1, 6, 1, 'Room under the icons.'),
      f.text('likes', 'Likes', '12,481'),
      f.text('time', 'Time', '2 HOURS AGO'),
      f.select('theme', 'Theme', 'light', THEMES),
      f.color('accent', 'Avatar colour', '#ff2d6a'),
    ],
  },
  {
    kind: 'post-threads',
    name: 'Threads post',
    description: 'A Threads post with a picture or video area and the reply, repost and like icons. Light or dark.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('name', 'Username', 'alexrivers'),
      f.toggle('verified', 'Verified badge', true),
      f.long('text', 'Post', 'Three tricks that make a short feel twice as fast. Number two is my favourite.'),
      f.num('textLines', 'Space for the text (lines)', 3, 1, 8, 1, 'The video area sits under this much room.'),
      f.text('time', 'Time', '2h'),
      f.text('replies', 'Replies', '86'),
      f.text('likes', 'Likes', '1,204'),
      f.select('theme', 'Theme', 'light', THEMES),
      f.toggle('flat', 'Flat on the background (no box)', false),
      f.color('accent', 'Avatar colour', '#7c5cff'),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-linkedin',
    name: 'LinkedIn post',
    description: 'A LinkedIn post with a wide picture or video, the reactions and the action row. Light or dark.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('name', 'Name', 'Alex Rivers'),
      f.text('headline', 'Headline', 'Founder at Rivers Studio · 1st'),
      f.long('text', 'Post', 'We shipped a new editor this week. Here is what we learned from 10,000 short videos.'),
      f.num('textLines', 'Space for the text (lines)', 3, 1, 8, 1, 'The video area sits under this much room.'),
      f.text('time', 'Time', '3h'),
      f.text('reactions', 'Reactions', '1,204'),
      f.text('comments', 'Comments', '86 comments'),
      f.select('theme', 'Theme', 'light', THEMES),
      f.toggle('flat', 'Flat on the background (no box)', false),
      f.color('accent', 'Avatar colour', '#0a66c2'),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-hook',
    name: 'Viral hook',
    description: 'A badge, a handle and a punchy line above your video.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('badge', 'Badge', 'WAIT FOR IT'),
      f.text('handle', 'Handle', '@alexrivers'),
      f.long('text', 'Hook', 'Would you still start a business if you knew these 3 things?'),
      f.num('textLines', 'Space for the text (lines)', 2, 1, 8, 1, 'The video area sits under this much room.'),
      f.color('accent', 'Badge colour', '#ff2d2d'),
      f.select('theme', 'Theme', 'dark', THEMES),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-podcast',
    name: 'Podcast title card',
    description: 'Show and episode pills, the hosts and the episode title above your video.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('show', 'Show', 'THE FOUNDER SHOW'),
      f.text('episode', 'Episode', 'EPISODE #42'),
      f.text('hosts', 'Hosts', 'Hosted by Alex Rivera & Jordan Lee'),
      f.long('text', 'Title', 'How we bootstrapped to $10M ARR without taking any venture capital:'),
      f.num('textLines', 'Space for the text (lines)', 3, 1, 8, 1, 'The video area sits under this much room.'),
      f.color('accent', 'Episode colour', '#38bdf8'),
      f.select('theme', 'Theme', 'dark', THEMES),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-news',
    name: 'Breaking news',
    description: 'A breaking-news badge, the headline and a ticker bar around your video.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('badge', 'Badge', 'BREAKING NEWS'),
      f.text('kicker', 'Small label', 'LIVE'),
      f.long('text', 'Headline', 'New AI tools reach a million editors in a single week'),
      f.num('textLines', 'Space for the text (lines)', 2, 1, 8, 1, 'The video area sits under this much room.'),
      f.text('ticker', 'Ticker', 'MARKETS REACT AS NEW TOOLS REACH MILLIONS · MORE AT 9'),
      f.color('accent', 'Badge colour', '#e11d2e'),
      f.select('theme', 'Theme', 'dark', THEMES),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-quote',
    name: 'Cinema quote',
    description: 'A serif quote with big quote marks and its author above your video.',
    dynamic: false,
    width: 940,
    fields: [
      f.long('text', 'Quote', 'The best way to predict the future is to build it.'),
      f.num('textLines', 'Space for the text (lines)', 3, 1, 8, 1, 'The video area sits under this much room.'),
      f.text('author', 'Author', 'Alan Kay'),
      f.text('role', 'Role', 'Computer scientist'),
      f.color('accent', 'Accent colour', '#f5c542'),
      f.select('theme', 'Theme', 'dark', THEMES),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-phone',
    name: 'Smartphone frame',
    description: 'Your video on a phone screen, with the status bar, a caption and the home bar.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('time', 'Clock', '9:41'),
      f.long('text', 'Caption', 'Watch what happens next…'),
      f.num('textLines', 'Space for the text (lines)', 2, 1, 8, 1, 'The video area sits under this much room.'),
      f.color('accent', 'Screen colour', '#6d5bd0'),
      f.select('theme', 'Theme', 'dark', THEMES),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-glow',
    name: 'Studio glow card',
    description: 'A glowing glass card with a tag and text around your video.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('tag', 'Tag', 'creator studio'),
      f.long('text', 'Text', 'Three edits that doubled our watch time'),
      f.num('textLines', 'Space for the text (lines)', 2, 1, 8, 1, 'The video area sits under this much room.'),
      f.color('accent', 'Glow colour', '#a855f7'),
      f.color('accent2', 'Second glow colour', '#ec4899'),
      f.select('theme', 'Theme', 'dark', THEMES),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-terminal',
    name: 'Terminal window',
    description: 'A developer terminal: title bar, a command, the text and your video.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('title', 'Window title', 'creator@studio: ~/shorts'),
      f.text('command', 'Command', 'run viral.sh --boost'),
      f.long('text', 'Text', 'Three edits that doubled our watch time'),
      f.num('textLines', 'Space for the text (lines)', 2, 1, 8, 1, 'The video area sits under this much room.'),
      f.color('accent', 'Text colour', '#22d3ee'),
      f.select('theme', 'Theme', 'dark', THEMES),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-youtube',
    name: 'Shorts banner',
    description: 'A channel header with a Shorts tag and the hook above your video.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('channel', 'Channel', 'Rivers Studio'),
      f.text('handle', 'Handle', '@riversstudio'),
      f.text('badge', 'Tag', 'SHORTS'),
      f.long('text', 'Hook', 'This one trick makes every video feel twice as fast'),
      f.num('textLines', 'Space for the text (lines)', 2, 1, 8, 1, 'The video area sits under this much room.'),
      f.color('accent', 'Channel colour', '#ff0000'),
      f.select('theme', 'Theme', 'dark', THEMES),
      ...lookFields(),
    ],
  },
  {
    kind: 'post-comment',
    name: 'Comment spotlight',
    description: 'A viral comment sticker (avatar, name, likes) above your video.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('label', 'Label', 'REPLYING TO COMMENT'),
      f.text('name', 'Name', 'Marcus Vance'),
      f.toggle('verified', 'Verified badge', true),
      f.text('likes', 'Likes', '2.4K'),
      f.long('text', 'Comment', 'Can you break down how this strategy actually works in practice?'),
      f.num('textLines', 'Space for the text (lines)', 2, 1, 8, 1, 'The video area sits under this much room.'),
      f.color('accent', 'Avatar colour', '#3b82f6'),
      f.select('theme', 'Theme', 'dark', THEMES),
      ...lookFields(),
    ],
  },
  {
    kind: 'reddit',
    name: 'Reddit post',
    description: 'A post with subreddit, title, body and votes.',
    dynamic: false,
    width: 940,
    fields: [
      f.text('subreddit', 'Subreddit', 'r/AmItheAsshole'),
      f.text('user', 'User', 'u/throwaway_8841'),
      f.text('age', 'Age', '5h'),
      f.long('title', 'Title', 'AITA for refusing to move my wedding for my cousin?'),
      f.long('body', 'Body', ''),
      f.text('upvotes', 'Upvotes', '24.6K'),
      f.text('comments', 'Comments', '3.1K'),
      f.select('theme', 'Theme', 'dark', THEMES),
      f.color('accent', 'Accent', '#ff4500'),
    ],
  },
  {
    kind: 'comment',
    name: 'Comment reply',
    description: 'A comment bubble in TikTok, YouTube or Instagram style.',
    dynamic: false,
    width: 880,
    fields: [
      f.select('style', 'Style', 'tiktok', [
        { value: 'tiktok', label: 'TikTok' },
        { value: 'youtube', label: 'YouTube' },
        { value: 'instagram', label: 'Instagram' },
      ]),
      f.text('name', 'Name', 'sam.edits'),
      f.long('text', 'Comment', 'wait until the end 😂'),
      f.text('likes', 'Likes', '8,412'),
      f.text('age', 'Age', '2d'),
      f.select('theme', 'Theme', 'light', THEMES),
      f.color('accent', 'Avatar colour', '#ff2d6a'),
    ],
  },
  {
    kind: 'chat',
    name: 'Chat story',
    description: 'Text messages that appear one after another.',
    dynamic: true,
    width: 900,
    fields: [
      f.select('style', 'Style', 'imessage', [
        { value: 'imessage', label: 'iMessage' },
        { value: 'whatsapp', label: 'WhatsApp' },
        { value: 'messenger', label: 'Messenger' },
        { value: 'dialogue', label: 'Two characters' },
      ]),
      f.text('contact', 'Contact name', 'Jamie'),
      f.lines(
        'messages',
        'Messages',
        [
          'hey are you up?',
          '>yeah, what happened?',
          'you will not believe this',
          '>tell me everything',
          'so… I found out who has been taking my lunch',
        ],
        'One message per line. Start a line with > for messages you send.',
      ),
      f.toggle('typing', 'Typing dots before replies', true),
      f.select('theme', 'Theme', 'dark', THEMES),
      f.color('accent', 'Your bubble colour', '#2f7bff'),
    ],
  },
  {
    kind: 'quiz',
    name: 'Quiz with timer',
    description: 'A question, answers and a countdown that reveals the right one.',
    dynamic: true,
    width: 940,
    fields: [
      f.long('question', 'Question', 'Which planet has the most moons?'),
      f.lines('options', 'Answers', ['Jupiter', 'Saturn', 'Uranus', 'Neptune'], 'One answer per line, up to four.'),
      f.num('correct', 'Right answer (1–4)', 2, 1, 4),
      f.num('reveal', 'Reveal at (% of the time)', 75, 20, 95),
      f.color('accent', 'Accent', '#ffb020'),
      f.select('theme', 'Theme', 'dark', THEMES),
    ],
  },
  {
    kind: 'ranking',
    name: 'Ranking / Top N',
    description: 'A list that builds up one entry at a time, counting down or up.',
    dynamic: true,
    width: 940,
    fields: [
      f.text('title', 'Title', 'Top 5 snacks'),
      f.lines('items', 'Entries', ['Popcorn', 'Pretzels', 'Nachos', 'Chocolate', 'Chips'], 'First line is #1.'),
      f.select('order', 'Reveal', 'countdown', [
        { value: 'countdown', label: 'From the last to #1' },
        { value: 'down', label: 'From #1 down' },
      ]),
      f.color('accent', 'Accent', '#ff3d71'),
      f.select('theme', 'Theme', 'dark', THEMES),
    ],
  },
  {
    kind: 'tier',
    name: 'Tier list',
    description: 'Rows S to D filled one by one.',
    dynamic: true,
    width: 940,
    fields: [
      f.text('title', 'Title', 'Pizza toppings tier list'),
      f.lines(
        'tiers',
        'Tiers',
        ['S: Pepperoni, Mushroom', 'A: Sausage, Onion', 'B: Peppers', 'C: Olives', 'D: Pineapple'],
        'Letter, colon, then the entries.',
      ),
      f.select('theme', 'Theme', 'dark', THEMES),
    ],
  },
  {
    kind: 'versus',
    name: 'Would you rather',
    description: 'Two options with the votes shown at the end.',
    dynamic: true,
    width: 940,
    fields: [
      f.text('question', 'Question', 'Would you rather…'),
      f.long('a', 'Option A', 'Never use social media again'),
      f.long('b', 'Option B', 'Never watch another video'),
      f.num('aPercent', 'Votes for A (%)', 62, 0, 100),
      f.num('reveal', 'Reveal at (% of the time)', 55, 20, 95),
      f.color('colorA', 'Colour A', '#3f83f8'),
      f.color('colorB', 'Colour B', '#f0527a'),
    ],
  },
  {
    kind: 'waveform',
    name: 'Audio waveform',
    description: 'Moving bars that follow the sound.',
    dynamic: true,
    width: 900,
    fields: [
      f.select('style', 'Style', 'bars', [
        { value: 'bars', label: 'Bars' },
        { value: 'mirror', label: 'Mirrored bars' },
        { value: 'line', label: 'Line' },
      ]),
      f.num('count', 'Bars', 48, 12, 120),
      f.color('color', 'Colour', '#ffffff'),
      f.color('dim', 'Colour behind the playhead', '#ffffff55'),
      f.num('height', 'Height', 260, 80, 600),
      { key: 'peaks', label: 'Peaks', type: 'hidden', default: [] },
    ],
  },
  {
    kind: 'slides',
    name: 'Text slides',
    description: 'Lines of text shown one at a time.',
    dynamic: true,
    width: 900,
    fields: [
      f.text('heading', 'Heading', ''),
      f.lines(
        'lines',
        'Lines',
        ['Did you know?', 'Octopuses have three hearts.', 'Two pump blood to the gills.', 'The third feeds the body.'],
        'Each line gets an equal share of the time.',
      ),
      f.select('mode', 'Show', 'one', [
        { value: 'one', label: 'One line at a time' },
        { value: 'build', label: 'Build up line by line' },
      ]),
      f.num('size', 'Text size', 70, 30, 160),
      f.color('color', 'Text colour', '#ffffff'),
      f.color('accent', 'Heading colour', '#ffd400'),
      f.toggle('box', 'Dark box behind', false),
    ],
  },
  {
    kind: 'karaoke',
    name: 'Lyrics / karaoke',
    description: 'Lines with the current word lit up.',
    dynamic: true,
    width: 940,
    fields: [
      f.lines(
        'lines',
        'Lyrics',
        ['We were never meant to stay', 'but the night kept pulling us back', 'singing every word out loud', 'until the morning came'],
        'Each line gets an equal share of the time.',
      ),
      f.num('size', 'Text size', 78, 30, 160),
      f.color('color', 'Colour', '#ffffff'),
      f.color('accent', 'Lit-up colour', '#ffd400'),
      f.num('shown', 'Lines on screen', 3, 1, 5),
    ],
  },
  {
    kind: 'quote',
    name: 'Quote / fact card',
    description: 'A big quote or fact with an author line.',
    dynamic: false,
    width: 900,
    fields: [
      f.text('heading', 'Heading', ''),
      f.long('text', 'Text', 'The best way to predict the future is to invent it.'),
      f.text('author', 'Author', 'Alan Kay'),
      f.select('theme', 'Theme', 'dark', [...THEMES, { value: 'accent', label: 'Accent colour' }]),
      f.color('accent', 'Accent', '#7c5cff'),
    ],
  },
  {
    kind: 'headline',
    name: 'Headline',
    description: 'A headline of up to three lines, each in its own size.',
    dynamic: false,
    width: 900,
    fields: [
      f.select('variant', 'Look', 'editorial', HEADLINE_LOOKS),
      f.text('line1', 'Line 1', 'The', 'The small line above.'),
      f.long('line2', 'Line 2', 'beauty', 'The big line. A new line starts where you press Enter.'),
      f.text('line3', 'Line 3', 'of slowing down', 'The small line below.'),
      f.color('color', 'Text colour', '#ffffff'),
      f.color('accent', 'Accent colour', '#ff3d8b'),
      f.select('font', 'Font', 'default', [
        { value: 'default', label: 'Default for this look' },
        ...POST_FONTS.map((n) => ({ value: n, label: n })),
      ]),
      f.num('textSize', 'Text size (%)', 100, 60, 140, 5, 'All the lines, larger or smaller.'),
    ],
  },
  {
    kind: 'follow',
    name: 'Follow card',
    description: 'A profile chip with a follow button.',
    dynamic: false,
    width: 880,
    fields: [
      f.text('name', 'Name', 'Taylor Brooks'),
      f.text('handle', 'Handle', '@taylor.makes'),
      f.text('followers', 'Followers', '12.4K followers'),
      f.toggle('verified', 'Verified badge', true),
      f.select('state', 'Button', 'following', [
        { value: 'follow', label: 'Follow' },
        { value: 'following', label: 'Following' },
      ]),
      f.select('theme', 'Theme', 'dark', THEMES),
      f.color('accent', 'Avatar colour', '#8b5cf6'),
    ],
  },
  {
    kind: 'subscribe',
    name: 'Subscribe',
    description: 'A subscribe prompt: a channel card, a like-and-subscribe chip, a bar or a plain button.',
    dynamic: true,
    width: 880,
    fields: [
      f.select('variant', 'Look', 'card', [
        { value: 'card', label: 'Channel card' },
        { value: 'like', label: 'Like and subscribe' },
        { value: 'bar', label: 'Action bar' },
        { value: 'button', label: 'Button' },
      ]),
      f.text('channel', 'Channel', 'Studio Hollow'),
      f.text('subs', 'Subscribers', '84K subscribers'),
      f.text('label', 'Button text', 'SUBSCRIBE'),
      f.toggle('press', 'Press the button as it plays', true),
      f.select('theme', 'Theme', 'dark', THEMES),
      f.color('accent', 'Button colour', '#e5192b'),
    ],
  },
  {
    kind: 'review',
    name: 'Review',
    description: 'A customer review or testimonial with stars: a card, a speech bubble, a glass card or a big quote.',
    dynamic: false,
    width: 900,
    fields: [
      f.select('variant', 'Look', 'card', [
        { value: 'card', label: 'Testimonial card' },
        { value: 'bubble', label: 'Speech bubble' },
        { value: 'glass', label: 'Glass card' },
        { value: 'quote', label: 'Big quote' },
      ]),
      f.long('text', 'Review', 'Cut my editing time in half. The captions alone are worth it.'),
      f.text('name', 'Name', 'Dana Whitfield'),
      f.text('role', 'Role', 'Verified customer'),
      f.num('stars', 'Stars', 5, 0, 5, 1, '0 hides the stars.'),
      f.select('theme', 'Theme', 'dark', THEMES),
      f.color('accent', 'Accent colour', '#f5b301'),
    ],
  },
  {
    kind: 'bignumber',
    name: 'Big number',
    description: 'A number that counts up, with a label.',
    dynamic: true,
    width: 900,
    fields: [
      f.num('value', 'Number', 248, 0, 1_000_000_000, 1),
      f.text('prefix', 'Before the number', ''),
      f.text('suffix', 'After the number', 'K'),
      f.text('label', 'Label', 'new followers this week'),
      f.num('decimals', 'Decimals', 0, 0, 2, 1),
      f.num('seconds', 'Counts up for (seconds)', 1.4, 0, 6, 0.1, '0 shows the number at once.'),
      f.select('theme', 'Theme', 'dark', [...THEMES, { value: 'clear', label: 'No card' }]),
      f.color('accent', 'Number colour', '#37d67a'),
    ],
  },
  {
    kind: 'percent',
    name: 'Percent bar',
    description: 'A bar that fills to a percentage.',
    dynamic: true,
    width: 900,
    fields: [
      f.text('label', 'Label', 'viewers who watch to the end'),
      f.num('value', 'Percent', 72, 0, 100, 1),
      f.num('seconds', 'Fills over (seconds)', 1.4, 0, 6, 0.1),
      f.select('theme', 'Theme', 'dark', [...THEMES, { value: 'clear', label: 'No card' }]),
      f.color('accent', 'Bar colour', '#3b9cff'),
    ],
  },
  {
    kind: 'bars',
    name: 'Bar chart',
    description: 'Bars that grow to their values.',
    dynamic: true,
    width: 900,
    fields: [
      f.text('title', 'Title', 'Views per day'),
      f.lines('items', 'Bars', ['Mon: 40', 'Tue: 55', 'Wed: 38', 'Thu: 72', 'Fri: 96'], 'One bar per line: a label, a colon and a number.'),
      f.num('seconds', 'Grow over (seconds)', 1.4, 0, 6, 0.1),
      f.select('theme', 'Theme', 'dark', [...THEMES, { value: 'clear', label: 'No card' }]),
      f.color('accent', 'Bar colour', '#ff7a3d'),
    ],
  },
  {
    kind: 'gauge',
    name: 'Gauge',
    description: 'A dial that sweeps to a value.',
    dynamic: true,
    width: 800,
    fields: [
      f.text('label', 'Label', 'average retention'),
      f.num('value', 'Value', 86, 0, 100, 1),
      f.text('suffix', 'After the number', '%'),
      f.num('seconds', 'Sweeps over (seconds)', 1.4, 0, 6, 0.1),
      f.select('theme', 'Theme', 'dark', [...THEMES, { value: 'clear', label: 'No card' }]),
      f.color('accent', 'Dial colour', '#ffcc33'),
    ],
  },
  {
    kind: 'shape',
    name: 'Shape',
    description: 'A rectangle, circle, arrow, star and so on.',
    dynamic: false,
    // The width the shape is drawn at is its own "width" field.
    width: 360,
    fields: [
      f.select('shape', 'Shape', 'rectangle', SHAPE_KINDS),
      f.num('width', 'Width', 360, 4, 4000),
      f.num('height', 'Height', 360, 4, 4000),
      f.toggle('filled', 'Filled', true),
      f.color('fill', 'Fill colour', '#5657e8'),
      f.num('outline', 'Outline', 0, 0, 80),
      f.color('outlineColor', 'Outline colour', '#ffffff'),
      f.num('radius', 'Rounded corners', 0, 0, 500),
    ],
  },
];

const BY_KIND = new Map(CARD_DEFS.map((d) => [d.kind, d]));

export function cardDef(kind: string): CardDef | undefined {
  return BY_KIND.get(kind);
}

export function defaultCardData(kind: string): Record<string, CardValue> {
  const def = cardDef(kind);
  const data: Record<string, CardValue> = {};
  for (const field of def?.fields ?? []) data[field.key] = (Array.isArray(field.default) ? [...field.default] : field.default) as CardValue;
  return data;
}

/** Card data with every field present and of the right type (unknown keys dropped, bad values reset). */
export function cardData(card: Card): Record<string, CardValue> {
  const def = cardDef(card.kind);
  if (!def) return { ...card.data };
  const out = defaultCardData(card.kind);
  for (const field of def.fields) {
    const v = card.data[field.key];
    if (v === undefined) continue;
    switch (field.type) {
      case 'number':
        if (typeof v === 'number' && Number.isFinite(v))
          out[field.key] = Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, v));
        break;
      case 'toggle':
        if (typeof v === 'boolean') out[field.key] = v;
        break;
      case 'lines':
        if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[field.key] = v;
        else if (typeof v === 'string') out[field.key] = v.split('\n');
        break;
      case 'hidden':
        if (Array.isArray(v)) out[field.key] = v;
        break;
      case 'select':
        if (typeof v === 'string' && field.options?.some((o) => o.value === v)) out[field.key] = v;
        break;
      default:
        if (typeof v === 'string') out[field.key] = v;
        else if (typeof v === 'number') out[field.key] = String(v);
    }
  }
  return out;
}

/** A short label for a card (timeline, list): its first filled text field. */
export function cardSummary(card: Card): string {
  const def = cardDef(card.kind);
  const data = cardData(card);
  if (card.kind === 'shape') return SHAPE_KINDS.find((s) => s.value === data['shape'])?.label ?? 'Shape';
  for (const field of def?.fields ?? []) {
    if (field.type !== 'text' && field.type !== 'longtext') continue;
    const v = data[field.key];
    if (typeof v === 'string' && v.trim()) return v.trim().replace(/\s+/g, ' ');
  }
  for (const field of def?.fields ?? []) {
    if (field.type !== 'lines') continue;
    const v = data[field.key];
    if (Array.isArray(v) && typeof v[0] === 'string' && v[0].trim()) return v[0].trim();
  }
  return def?.name ?? card.kind;
}

/** Splits a chat line into who sent it and the text ("> hi" is sent by you). */
export function parseChatLine(line: string): { sent: boolean; text: string } {
  const m = /^\s*>\s?(.*)$/.exec(line);
  return m ? { sent: true, text: m[1]! } : { sent: false, text: line.trim() };
}

/** "S: a, b" → { tier: 'S', entries: ['a','b'] }. */
export function parseTierLine(line: string): { tier: string; entries: string[] } {
  const i = line.indexOf(':');
  if (i < 0) return { tier: line.trim().slice(0, 2), entries: [] };
  return {
    tier: line.slice(0, i).trim().slice(0, 3),
    entries: line
      .slice(i + 1)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}
