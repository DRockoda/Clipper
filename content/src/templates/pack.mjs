/**
 * The template pack (SPEC §6.10): every v1 template as data. `npm run content` builds this into
 * content/packs/templates.json, which the app loads like any content pack.
 *
 * A template is a normal short plus slots. Items carry a handle (`slotId`); a slot's `targets`
 * say which handle and which property it fills. The helpers below keep the definitions short;
 * every template is checked against the real schema by `npm test` (content.test.ts), and each
 * one is filled and drawn there too.
 */

const S = 1_000_000;
let counter = 0;
const uid = (p) => `${p}${++counter}`;

// ---- items ----------------------------------------------------------------------------------

const tf = (x = 0.5, y = 0.5, scale = 1, extra = {}) => ({ x, y, scale, rotation: 0, opacity: 1, flipH: false, flipV: false, ...extra });
const vid = (h, o = {}) => ({
  id: uid('v'),
  type: 'video',
  slotId: h,
  start: 0,
  duration: 30 * S,
  mediaId: `slot:${h}`,
  sourceIn: 0,
  fit: 'fill',
  ...o,
});
const aud = (h, o = {}) => ({
  id: uid('a'),
  type: 'audio',
  slotId: h,
  start: 0,
  duration: 30 * S,
  mediaId: `slot:${h}`,
  sourceIn: 0,
  ...o,
});
/** A clip with its sound, linked. */
const clip = (h, o = {}) => {
  const linkGroupId = uid('lk');
  const { audio, ...video } = o;
  return [vid(h, { linkGroupId, ...video }), aud(h, { linkGroupId, ...(audio ?? {}) })];
};
const region = (dst, o = {}) => ({
  id: uid('r'),
  name: o.name ?? '',
  src: { x: 0, y: 0, width: 1, height: 1 },
  dst,
  radius: o.radius ?? 0,
  border: o.border ?? null,
  shadow: o.shadow ?? false,
});
const win = (dst, o = {}) => ({ mode: 'custom', regions: [region(dst, o)], background: { type: 'none' } });
const SHADOW = { color: '#000000aa', blur: 12, x: 0, y: 5 };
const text = (h, content, o = {}) => ({
  id: uid('t'),
  type: 'text',
  slotId: h,
  content,
  start: o.start ?? 0,
  duration: o.duration ?? 30 * S,
  transform: tf(o.x ?? 0.5, o.y ?? 0.5, o.scale ?? 1),
  style: { size: 76, strokes: [{ color: '#000000', width: 8 }], shadow: SHADOW, ...(o.style ?? {}) },
  animation: o.anim ?? { in: { type: 'pop', duration: 300_000 } },
});
const cardItem = (h, kind, data, content, o = {}) => ({
  id: uid('c'),
  type: 'text',
  slotId: h,
  content,
  card: { kind, data },
  start: o.start ?? 0,
  duration: o.duration ?? 30 * S,
  transform: tf(0.5, o.y ?? 0.5, o.scale ?? 1),
  animation: o.anim ?? { in: { type: 'pop', duration: 350_000 } },
});
const track = (kind, name, items) => ({ id: uid('trk'), kind, name, items, transitions: [] });
const shortOf = (tracks, bg = '#000000', size = { width: 1080, height: 1920 }) => ({
  id: uid('short'),
  name: 'Template',
  canvas: { ...size, fps: { num: 30, den: 1 }, background: bg },
  tracks,
});

// ---- slots ----------------------------------------------------------------------------------

const at = (item, path, extra = {}) => ({ item, path, ...extra });
const mediaSlot = (id, label, o = {}) => ({
  id,
  label,
  type: 'media',
  accept: o.accept ?? 'video',
  optional: !!o.optional,
  hint: o.hint,
  group: o.group ?? 'Media',
  targets: o.targets ?? [],
});
const textSlot = (id, label, def, targets, o = {}) => ({
  id,
  label,
  type: 'text',
  default: def,
  multiline: !!o.multiline,
  maxLength: o.maxLength ?? 280,
  hint: o.hint,
  group: o.group ?? 'Text',
  optional: !!o.optional,
  targets,
});
const linesSlot = (id, label, def, targets, o = {}) => ({
  id,
  label,
  type: 'lines',
  default: def,
  maxLines: o.maxLines ?? 14,
  hint: o.hint,
  group: o.group ?? 'Text',
  optional: false,
  targets,
});
const numSlot = (id, label, def, min, max, step, targets, o = {}) => ({
  id,
  label,
  type: 'number',
  default: def,
  min,
  max,
  step,
  unit: o.unit,
  hint: o.hint,
  group: o.group ?? 'Look',
  optional: false,
  targets,
});
const selSlot = (id, label, def, options, targets, o = {}) => ({
  id,
  label,
  type: 'select',
  default: def,
  options,
  hint: o.hint,
  group: o.group ?? 'Look',
  optional: false,
  targets,
});
const colorSlot = (id, label, def, targets, o = {}) => ({
  id,
  label,
  type: 'color',
  default: def,
  brand: o.brand,
  group: o.group ?? 'Look',
  optional: false,
  targets,
});
const toggleSlot = (id, label, def, targets, o = {}) => ({
  id,
  label,
  type: 'toggle',
  default: def,
  group: o.group ?? 'Look',
  optional: false,
  targets,
});

const THEME2 = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];
const THEME3 = [...THEME2, { value: 'dim', label: 'Dim' }];
const field = (item, f) => [at(item, `card.data.${f}`)];

const music = (o = {}) =>
  mediaSlot('music', 'Background music', {
    accept: 'audio',
    optional: true,
    group: 'Media',
    hint: 'Plays under the video and dips for speech.',
    ...o,
  });
const musicItem = () =>
  aud('music', {
    volumeDb: -20,
    fadeIn: 500_000,
    fadeOut: 1_500_000,
    duck: { enabled: true, amountDb: -12, thresholdDb: -30, attack: 150_000, release: 500_000 },
  });

const pack = [];
const add = (t) => pack.push({ version: 1, tags: [], description: '', needsVoice: false, thumbnailAt: 2 * S, ...t });
const mediaTiming = (slot, o = {}) => ({
  mode: 'media',
  slot,
  min: o.min ?? 5 * S,
  max: o.max ?? 60 * S,
  stretch: o.stretch ?? [slot],
  tail: o.tail ?? [],
});
const fixedTiming = (duration, o = {}) => ({ mode: 'fixed', duration, stretch: o.stretch ?? [], tail: o.tail ?? [] });

// =============================================================================================
// Social post cards
// =============================================================================================

const tweetSlots = (item) => [
  textSlot('name', 'Name', 'Alex Rivers', field(item, 'name'), { group: 'Post', maxLength: 40 }),
  textSlot('handle', 'Handle', '@alexrivers', field(item, 'handle'), { group: 'Post', maxLength: 30 }),
  textSlot('text', 'Post', 'Nobody told me that editing shorts could be this fast.', field(item, 'text'), {
    group: 'Post',
    multiline: true,
    maxLength: 280,
  }),
  textSlot('time', 'Time', '10:24 AM · Dec 6, 2026', field(item, 'time'), { group: 'Post', maxLength: 40 }),
  toggleSlot('verified', 'Verified badge', true, field(item, 'verified'), { group: 'Post' }),
  selSlot('theme', 'Theme', 'dark', THEME3, field(item, 'theme')),
  colorSlot('accent', 'Avatar colour', '#6e4fff', field(item, 'accent'), { brand: 0 }),
];
const tweetData = {
  name: 'Alex Rivers',
  handle: '@alexrivers',
  text: 'Nobody told me that editing shorts could be this fast.',
  verified: true,
  theme: 'dark',
  accent: '#6e4fff',
};

{
  const main = clip('main');
  add({
    id: 'tweet-over-video',
    name: 'Tweet over video',
    category: 'social',
    description: 'A post card floating over your video.',
    tags: ['tweet', 'x', 'post', 'card', 'overlay'],
    timing: mediaTiming('main', { stretch: ['main', 'tweet'] }),
    short: shortOf([
      track('video', 'V1', [main[0]]),
      track('video', 'V2', [cardItem('tweet', 'tweet', tweetData, tweetData.text, { y: 0.3 })]),
      track('audio', 'A1', [main[1]]),
    ]),
    slots: [mediaSlot('main', 'Your video', { hint: 'The video behind the post.' }), ...tweetSlots('tweet')],
  });
}
{
  const main = clip('main', { layout: win({ x: 0, y: 0.4, width: 1, height: 0.6 }) });
  add({
    id: 'tweet-above-video',
    name: 'Tweet above video',
    category: 'social',
    description: 'The post sits on top, the video plays below it.',
    tags: ['tweet', 'x', 'post', 'card', 'split'],
    timing: mediaTiming('main', { stretch: ['main', 'tweet'] }),
    short: shortOf(
      [
        track('video', 'V1', [main[0]]),
        track('video', 'V2', [cardItem('tweet', 'tweet', tweetData, tweetData.text, { y: 0.2, scale: 0.98 })]),
        track('audio', 'A1', [main[1]]),
      ],
      '#0d0d12',
    ),
    slots: [mediaSlot('main', 'Your video'), ...tweetSlots('tweet')],
  });
}
{
  const redditData = {
    subreddit: 'r/AmItheAsshole',
    user: 'u/throwaway_8841',
    age: '5h',
    title: 'AITA for refusing to move my wedding for my cousin?',
    body: '',
    upvotes: '24.6K',
    comments: '3.1K',
    theme: 'dark',
    accent: '#ff4500',
  };
  const storyLines = [
    'So it started last spring.',
    'My cousin announced her own wedding for the exact same weekend as mine.',
    'Everyone told me to move mine.',
    'I said no. Then things got really messy.',
  ];
  add({
    id: 'reddit-story',
    name: 'Reddit story',
    category: 'social',
    description: 'The post card first, then the story in big text over gameplay. Add a voiceover if you have one.',
    tags: ['reddit', 'story', 'aita', 'voiceover'],
    needsVoice: true,
    timing: mediaTiming('bg', { min: 10 * S, max: 90 * S, stretch: ['bg', 'voiceover'], tail: ['story'] }),
    short: shortOf([
      track('video', 'V1', [vid('bg')]),
      track('video', 'V2', [
        cardItem('post', 'reddit', redditData, redditData.title, {
          y: 0.3,
          duration: 6 * S,
          anim: { in: { type: 'pop', duration: 350_000 }, out: { type: 'fade', duration: 300_000 } },
        }),
        cardItem(
          'story',
          'slides',
          { lines: storyLines, mode: 'one', size: 72, color: '#ffffff', accent: '#ffd400', box: true },
          storyLines[0],
          { start: 6 * S, duration: 24 * S, y: 0.5, anim: {} },
        ),
      ]),
      track('audio', 'A1', [aud('voiceover')]),
    ]),
    slots: [
      mediaSlot('bg', 'Background video', { hint: 'Gameplay or satisfying footage; its length sets the length.' }),
      mediaSlot('voiceover', 'Voiceover', { accept: 'audio', optional: true, hint: 'Your recording of the story.' }),
      textSlot('subreddit', 'Subreddit', 'r/AmItheAsshole', field('post', 'subreddit'), { group: 'Post' }),
      textSlot('user', 'User', 'u/throwaway_8841', field('post', 'user'), { group: 'Post' }),
      textSlot('title', 'Title', 'AITA for refusing to move my wedding for my cousin?', field('post', 'title'), {
        group: 'Post',
        multiline: true,
      }),
      textSlot('upvotes', 'Upvotes', '24.6K', field('post', 'upvotes'), { group: 'Post' }),
      textSlot('comments', 'Comments', '3.1K', field('post', 'comments'), { group: 'Post' }),
      linesSlot('story', 'The story', storyLines, field('story', 'lines'), {
        hint: 'One line per slide. The slides share the time after the post card.',
      }),
      colorSlot('accent', 'Accent', '#ff4500', field('post', 'accent'), { brand: 0 }),
    ],
  });
}
{
  const main = clip('main');
  add({
    id: 'comment-reply',
    name: 'Comment reply',
    category: 'social',
    description: 'A comment bubble over your video, TikTok, YouTube or Instagram style.',
    tags: ['comment', 'reply', 'tiktok', 'youtube', 'instagram'],
    timing: mediaTiming('main', { stretch: ['main'] }),
    short: shortOf([
      track('video', 'V1', [main[0]]),
      track('video', 'V2', [
        cardItem(
          'comment',
          'comment',
          {
            style: 'tiktok',
            name: 'sam.edits',
            text: 'wait until the end 😂',
            likes: '8,412',
            age: '2d',
            theme: 'light',
            accent: '#ff2d6a',
          },
          'sam.edits',
          {
            y: 0.26,
            start: 500_000,
            duration: 8 * S,
            anim: { in: { type: 'pop', duration: 350_000 }, out: { type: 'fade', duration: 300_000 } },
          },
        ),
      ]),
      track('audio', 'A1', [main[1]]),
    ]),
    slots: [
      mediaSlot('main', 'Your video'),
      selSlot(
        'style',
        'Style',
        'tiktok',
        [
          { value: 'tiktok', label: 'TikTok' },
          { value: 'youtube', label: 'YouTube' },
          { value: 'instagram', label: 'Instagram' },
        ],
        field('comment', 'style'),
        { group: 'Comment' },
      ),
      textSlot('name', 'Name', 'sam.edits', field('comment', 'name'), { group: 'Comment', maxLength: 30 }),
      textSlot('comment', 'Comment', 'wait until the end 😂', field('comment', 'text'), { group: 'Comment', multiline: true }),
      textSlot('likes', 'Likes', '8,412', field('comment', 'likes'), { group: 'Comment' }),
      selSlot('theme', 'Theme', 'light', THEME2, field('comment', 'theme')),
      colorSlot('accent', 'Avatar colour', '#ff2d6a', field('comment', 'accent'), { brand: 0 }),
    ],
  });
}
{
  const messages = [
    'hey are you up?',
    '>yeah, what happened?',
    'you will not believe this',
    '>tell me everything',
    'so… I found out who has been taking my lunch',
  ];
  add({
    id: 'chat-story',
    name: 'Text-message story',
    category: 'social',
    description: 'Messages appear one after another over gameplay.',
    tags: ['chat', 'text', 'messages', 'story', 'imessage', 'whatsapp'],
    needsVoice: true,
    timing: fixedTiming(24 * S, { stretch: ['bg', 'chat', 'voiceover'] }),
    short: shortOf(
      [
        track('video', 'V1', [vid('bg')]),
        track('video', 'V2', [
          cardItem(
            'chat',
            'chat',
            { style: 'imessage', contact: 'Jamie', messages, typing: true, theme: 'dark', accent: '#2f7bff' },
            'Jamie',
            { y: 0.5, anim: { in: { type: 'scale-up', duration: 350_000 } } },
          ),
        ]),
        track('audio', 'A1', [aud('voiceover')]),
      ],
      '#12121a',
    ),
    slots: [
      mediaSlot('bg', 'Background video', {
        accept: 'visual',
        optional: true,
        hint: 'Optional. Without it the story sits on a plain colour.',
      }),
      mediaSlot('voiceover', 'Voiceover', { accept: 'audio', optional: true }),
      selSlot(
        'style',
        'App look',
        'imessage',
        [
          { value: 'imessage', label: 'iMessage' },
          { value: 'whatsapp', label: 'WhatsApp' },
          { value: 'messenger', label: 'Messenger' },
        ],
        field('chat', 'style'),
        { group: 'Chat' },
      ),
      textSlot('contact', 'Contact name', 'Jamie', field('chat', 'contact'), { group: 'Chat', maxLength: 30 }),
      linesSlot('messages', 'Messages', messages, field('chat', 'messages'), {
        group: 'Chat',
        hint: 'One message per line. Start a line with > for messages you send.',
        maxLines: 20,
      }),
      toggleSlot('typing', 'Typing dots', true, field('chat', 'typing')),
      selSlot('theme', 'Theme', 'dark', THEME2, field('chat', 'theme')),
      colorSlot('accent', 'Your bubble colour', '#2f7bff', field('chat', 'accent'), { brand: 0 }),
      colorSlot('bg-color', 'Colour without a video', '#12121a', [at('@short', 'canvas.background')]),
    ],
  });
}

// =============================================================================================
// Gameplay & streamer
// =============================================================================================

/** Two clips stacked, the share of the top one set by a slider. */
function stackedTemplate({ id, name, description, tags, topSlot, topLabel, bottomSlot, bottomLabel, bottomSound, hint }) {
  const top = clip(topSlot, { layout: win({ x: 0, y: 0, width: 1, height: 0.5 }) });
  const bottom = bottomSound
    ? clip(bottomSlot, { layout: win({ x: 0, y: 0.5, width: 1, height: 0.5 }) })
    : [vid(bottomSlot, { layout: win({ x: 0, y: 0.5, width: 1, height: 0.5 }) })];
  add({
    id,
    name,
    category: 'gameplay',
    description,
    tags,
    timing: mediaTiming(topSlot, { stretch: [topSlot, bottomSlot] }),
    short: shortOf(
      [
        track('video', 'V1', [top[0]]),
        track('video', 'V2', [bottom[0]]),
        track('audio', 'A1', [top[1]]),
        ...(bottomSound ? [track('audio', 'A2', [bottom[1]])] : []),
      ],
      '#000000',
    ),
    slots: [
      mediaSlot(topSlot, topLabel, { hint }),
      mediaSlot(bottomSlot, bottomLabel),
      numSlot(
        'split',
        'Top share of the frame',
        0.5,
        0.3,
        0.7,
        0.01,
        [
          at(topSlot, 'layout.regions.0.dst.height'),
          at(bottomSlot, 'layout.regions.0.dst.y'),
          at(bottomSlot, 'layout.regions.0.dst.height', { mul: -1, add: 1 }),
        ],
        { hint: 'Drag to give one clip more room.' },
      ),
      colorSlot('bg-color', 'Colour behind', '#000000', [at('@short', 'canvas.background')]),
    ],
  });
}
stackedTemplate({
  id: 'gameplay-split',
  name: 'Gameplay split',
  description: 'Your content on top, gameplay underneath.',
  tags: ['gameplay', 'split', 'minecraft', 'subway', 'retention'],
  topSlot: 'content',
  topLabel: 'Content (top)',
  bottomSlot: 'gameplay',
  bottomLabel: 'Gameplay (bottom)',
  bottomSound: false,
  hint: 'The top clip sets the length and provides the sound.',
});
stackedTemplate({
  id: 'reaction-split',
  name: 'Reaction split',
  description: 'The clip you react to on top, your reaction below, sound from both.',
  tags: ['reaction', 'split', 'duet'],
  topSlot: 'clip',
  topLabel: 'Clip you react to (top)',
  bottomSlot: 'reaction',
  bottomLabel: 'Your reaction (bottom)',
  bottomSound: true,
});
{
  const game = clip('gameplay');
  const cam = clip('facecam', {
    layout: win({ x: 0.05, y: 0.66, width: 0.42, height: 0.23625 }, { radius: 36, border: { width: 6, color: '#ffffff' }, shadow: true }),
  });
  add({
    id: 'streamer-facecam',
    name: 'Streamer facecam + gameplay',
    category: 'gameplay',
    description: 'Gameplay full screen with your facecam in a corner.',
    tags: ['streamer', 'facecam', 'gameplay', 'twitch', 'pip'],
    timing: mediaTiming('gameplay', { stretch: ['gameplay', 'facecam'], max: 90 * S }),
    short: shortOf([
      track('video', 'V1', [game[0]]),
      track('video', 'V2', [cam[0]]),
      track('audio', 'A1', [game[1]]),
      track('audio', 'A2', [cam[1]]),
    ]),
    slots: [
      mediaSlot('gameplay', 'Gameplay'),
      mediaSlot('facecam', 'Facecam'),
      numSlot('cam-size', 'Facecam size', 0.42, 0.25, 0.6, 0.01, [
        at('facecam', 'layout.regions.0.dst.width'),
        at('facecam', 'layout.regions.0.dst.height', { mul: 0.5625 }),
      ]),
      numSlot('cam-x', 'Facecam from the left', 0.05, 0.02, 0.6, 0.01, [at('facecam', 'layout.regions.0.dst.x')]),
      numSlot('cam-y', 'Facecam from the top', 0.66, 0.05, 0.8, 0.01, [at('facecam', 'layout.regions.0.dst.y')]),
    ],
  });
}
{
  const a = clip('before', { layout: win({ x: 0, y: 0, width: 0.5, height: 1 }) });
  const b = clip('after', { layout: win({ x: 0.5, y: 0, width: 0.5, height: 1 }), audio: { volumeDb: -60 } });
  const label = (h, content, x) =>
    text(h, content, { x, y: 0.1, duration: 30 * S, style: { size: 64 }, anim: { in: { type: 'slide', duration: 300_000 } } });
  add({
    id: 'before-after',
    name: 'Before / after',
    category: 'gameplay',
    description: 'Two clips side by side with labels.',
    tags: ['before', 'after', 'compare', 'side by side'],
    timing: mediaTiming('before', { stretch: ['before', 'after', 'label-before', 'label-after'] }),
    short: shortOf([
      track('video', 'V1', [a[0]]),
      track('video', 'V2', [b[0]]),
      track('video', 'V3', [label('label-before', 'BEFORE', 0.25)]),
      track('video', 'V4', [label('label-after', 'AFTER', 0.75)]),
      track('audio', 'A1', [a[1]]),
      track('audio', 'A2', [b[1]]),
    ]),
    slots: [
      mediaSlot('before', 'Before clip', { hint: 'Sets the length and the sound.' }),
      mediaSlot('after', 'After clip'),
      textSlot('label-before', 'Left label', 'BEFORE', [at('label-before', 'content')], { maxLength: 16 }),
      textSlot('label-after', 'Right label', 'AFTER', [at('label-after', 'content')], { maxLength: 16 }),
      numSlot('split', 'Left share', 0.5, 0.3, 0.7, 0.01, [
        at('before', 'layout.regions.0.dst.width'),
        at('after', 'layout.regions.0.dst.x'),
        at('after', 'layout.regions.0.dst.width', { mul: -1, add: 1 }),
      ]),
    ],
  });
}
{
  const bg = vid('bg');
  const person = clip('person', {
    fit: 'fit',
    transform: tf(0.5, 0.62, 1.15),
    effects: [{ id: 'fx-key', type: 'chroma-key', enabled: true, params: {} }],
  });
  add({
    id: 'green-screen-reaction',
    name: 'Green-screen reaction',
    category: 'gameplay',
    description: 'You, filmed in front of a green screen, over a clip or picture.',
    tags: ['green screen', 'chroma key', 'reaction', 'react'],
    timing: mediaTiming('person', { stretch: ['person', 'bg'] }),
    short: shortOf([track('video', 'V1', [bg]), track('video', 'V2', [person[0]]), track('audio', 'A1', [person[1]])]),
    slots: [
      mediaSlot('person', 'You (green screen)', { hint: 'Sets the length and the sound.' }),
      mediaSlot('bg', 'Background', { accept: 'visual', hint: 'A picture or clip to stand in front of.' }),
      colorSlot('key', 'Key colour', '#00ff00', [at('person', 'effects.0.params.key')], { group: 'Green screen' }),
      numSlot('similarity', 'Similarity', 0.4, 0, 1, 0.01, [at('person', 'effects.0.params.similarity')], { group: 'Green screen' }),
      numSlot('person-y', 'Your height in the frame', 0.62, 0.3, 0.9, 0.01, [at('person', 'transform.y')]),
      numSlot('person-scale', 'Your size', 1.15, 0.5, 2.5, 0.01, [at('person', 'transform.scale')]),
    ],
  });
}

// =============================================================================================
// Talking & podcast
// =============================================================================================

{
  const main = clip('main', {
    layout: {
      mode: 'stack',
      regions: [
        {
          id: uid('r'),
          name: 'Speaker 1',
          src: { x: 0, y: 0, width: 0.5, height: 1 },
          dst: { x: 0, y: 0, width: 1, height: 0.5 },
          radius: 0,
          border: null,
          shadow: false,
        },
        {
          id: uid('r'),
          name: 'Speaker 2',
          src: { x: 0.5, y: 0, width: 0.5, height: 1 },
          dst: { x: 0, y: 0.5, width: 1, height: 0.5 },
          radius: 0,
          border: null,
          shadow: false,
        },
      ],
      background: { type: 'color', color: '#000000' },
    },
  });
  add({
    id: 'podcast-stack',
    name: 'Podcast two-speaker stack',
    category: 'talking',
    description: 'A two-person recording, one speaker above the other.',
    tags: ['podcast', 'interview', 'two speakers', 'stack'],
    thumbnailAt: 3 * S,
    timing: mediaTiming('main', { max: 90 * S, stretch: ['main', 'title'] }),
    short: shortOf([
      track('video', 'V1', [main[0]]),
      track('video', 'V2', [
        text('title', 'The one question nobody asks', {
          y: 0.5,
          duration: 4 * S,
          style: { size: 64 },
          anim: { in: { type: 'pop', duration: 300_000 }, out: { type: 'fade', duration: 300_000 } },
        }),
      ]),
      track('audio', 'A1', [main[1]]),
    ]),
    slots: [
      mediaSlot('main', 'Podcast video', {
        hint: 'One recording with both speakers side by side. Open Layout on the clip to pick each speaker.',
      }),
      textSlot('title', 'Title over the split', 'The one question nobody asks', [at('title', 'content')], {
        optional: true,
        maxLength: 80,
      }),
    ],
  });
}
{
  const punch = [
    [0, 1],
    [2.7, 1],
    [3, 1.16],
    [6.7, 1.16],
    [7, 1],
    [10.7, 1],
    [11, 1.16],
    [14.7, 1.16],
    [15, 1],
  ].map(([t, v]) => ({ t: Math.round(t * S), v, ease: 'ease-in-out' }));
  const main = clip('main', { keyframes: { 'transform.scale': punch } });
  const broll = (h, start) => vid(h, { start, duration: 3 * S, transform: tf(0.5, 0.5, 1), fit: 'fill' });
  add({
    id: 'talking-head',
    name: 'Talking head with punch-ins',
    category: 'talking',
    description: 'Slow zoom punch-ins to keep it moving, two B-roll spots and a hook.',
    tags: ['talking head', 'zoom', 'b-roll', 'punch-in', 'face'],
    timing: mediaTiming('main', { max: 60 * S, stretch: ['main', 'music'] }),
    short: shortOf([
      track('video', 'V1', [main[0]]),
      track('video', 'V2', [broll('broll-1', 4 * S), broll('broll-2', 11 * S)]),
      track('video', 'V3', [text('hook', 'Wait for it…', { y: 0.14, duration: 3 * S, style: { size: 72 } })]),
      track('audio', 'A1', [main[1]]),
      track('audio', 'A2', [musicItem()]),
    ]),
    slots: [
      mediaSlot('main', 'Talking-head video'),
      mediaSlot('broll-1', 'B-roll 1 (at 4 s)', { accept: 'visual', optional: true, hint: 'Shown for 3 seconds over you.' }),
      mediaSlot('broll-2', 'B-roll 2 (at 11 s)', { accept: 'visual', optional: true }),
      music(),
      textSlot('hook', 'Hook text', 'Wait for it…', [at('hook', 'content')], { optional: true, maxLength: 80 }),
    ],
  });
}
{
  const main = clip('main', { fit: 'blur-fill' });
  add({
    id: 'blur-fill',
    name: 'Blurred-background fill',
    category: 'talking',
    description: 'A landscape or square video centred on a blurred copy of itself.',
    tags: ['blur', 'landscape', 'fit', 'background'],
    timing: mediaTiming('main', { max: 90 * S, stretch: ['main', 'title'] }),
    short: shortOf([
      track('video', 'V1', [main[0]]),
      track('video', 'V2', [text('title', 'Your headline here', { y: 0.16, duration: 30 * S, style: { size: 72 } })]),
      track('audio', 'A1', [main[1]]),
    ]),
    slots: [
      mediaSlot('main', 'Your video'),
      textSlot('title', 'Headline', 'Your headline here', [at('title', 'content')], { optional: true, maxLength: 80 }),
    ],
  });
}
{
  const main = clip('main');
  add({
    id: 'hook-bar',
    name: 'Headline hook bar',
    category: 'talking',
    description: 'A bold headline bar over the top of your video.',
    tags: ['hook', 'headline', 'bar', 'title'],
    timing: mediaTiming('main', { stretch: ['main'] }),
    short: shortOf([
      track('video', 'V1', [main[0]]),
      track('video', 'V2', [
        text('hook', 'You are doing this wrong', {
          y: 0.17,
          duration: 30 * S,
          style: {
            size: 62,
            color: '#111111',
            strokes: [],
            shadow: null,
            box: { color: '#ffd400', opacity: 1, padding: 30, radius: 22 },
            maxWidth: 0.8,
          },
          anim: { in: { type: 'slide', duration: 350_000 } },
        }),
      ]),
      track('audio', 'A1', [main[1]]),
    ]),
    slots: [
      mediaSlot('main', 'Your video'),
      textSlot('hook', 'Headline', 'You are doing this wrong', [at('hook', 'content')], { maxLength: 100 }),
      colorSlot('bar', 'Bar colour', '#ffd400', [at('hook', 'style.box.color')], { brand: 0 }),
      colorSlot('bar-text', 'Text colour', '#111111', [at('hook', 'style.color')]),
      numSlot('hook-y', 'Height', 0.17, 0.08, 0.85, 0.01, [at('hook', 'transform.y')]),
    ],
  });
}
{
  const cover = vid('cover', { layout: win({ x: 0.2, y: 0.2, width: 0.6, height: 0.3375 }, { radius: 40, shadow: true }) });
  const song = aud('audio');
  add({
    id: 'audiogram',
    name: 'Audiogram',
    category: 'talking',
    description: 'A cover picture and a waveform that follows your audio.',
    tags: ['audiogram', 'waveform', 'podcast', 'music', 'audio'],
    timing: mediaTiming('audio', { min: 5 * S, max: 90 * S, stretch: ['audio', 'wave', 'cover', 'bg', 'title'] }),
    thumbnailAt: 3 * S,
    short: shortOf(
      [
        track('video', 'V1', [vid('bg')]),
        track('video', 'V2', [cover]),
        track('video', 'V3', [
          cardItem(
            'wave',
            'waveform',
            { style: 'bars', count: 48, color: '#ffffff', dim: '#ffffff55', height: 260, peaks: [] },
            'Waveform',
            { y: 0.66, anim: {} },
          ),
        ]),
        track('video', 'V4', [text('title', 'Episode 42: the title', { y: 0.78, duration: 30 * S, style: { size: 60 } })]),
        track('audio', 'A1', [song]),
      ],
      '#1b1030',
    ),
    slots: [
      mediaSlot('audio', 'Audio', { accept: 'audio', hint: 'Sets the length. The waveform is drawn from it.' }),
      mediaSlot('cover', 'Cover picture', { accept: 'image', optional: true }),
      mediaSlot('bg', 'Background picture', { accept: 'visual', optional: true }),
      textSlot('title', 'Title', 'Episode 42: the title', [at('title', 'content')], { optional: true, maxLength: 100 }),
      selSlot(
        'wave-style',
        'Waveform style',
        'bars',
        [
          { value: 'bars', label: 'Bars' },
          { value: 'mirror', label: 'Mirrored bars' },
          { value: 'line', label: 'Line' },
        ],
        field('wave', 'style'),
      ),
      colorSlot('wave-color', 'Waveform colour', '#ffffff', field('wave', 'color'), { brand: 0 }),
      colorSlot('bg-color', 'Background colour', '#1b1030', [at('@short', 'canvas.background')]),
    ],
  });
}
{
  const dialogue = [
    'Did you hear about the new update?',
    '>No, what changed?',
    'Everything. They moved all the buttons.',
    '>Why would they do that?',
    'Nobody knows. It is a mystery.',
  ];
  add({
    id: 'two-character-dialogue',
    name: 'Two-character dialogue',
    category: 'talking',
    description: 'Big speech bubbles between two characters over a background video.',
    tags: ['dialogue', 'conversation', 'two characters', 'story'],
    needsVoice: true,
    timing: fixedTiming(24 * S, { stretch: ['bg', 'chat', 'voice-a', 'voice-b'] }),
    short: shortOf(
      [
        track('video', 'V1', [vid('bg')]),
        track('video', 'V2', [
          cardItem(
            'chat',
            'chat',
            { style: 'dialogue', contact: 'Sam', messages: dialogue, typing: false, theme: 'dark', accent: '#7c5cff' },
            'Sam',
            { y: 0.5, anim: { in: { type: 'pop', duration: 300_000 } } },
          ),
        ]),
        track('audio', 'A1', [aud('voice-a')]),
        track('audio', 'A2', [aud('voice-b')]),
      ],
      '#14141c',
    ),
    slots: [
      mediaSlot('bg', 'Background video', { accept: 'visual', optional: true }),
      mediaSlot('voice-a', 'Voice of character 1', { accept: 'audio', optional: true }),
      mediaSlot('voice-b', 'Voice of character 2', { accept: 'audio', optional: true }),
      textSlot('contact', 'Character 1 name', 'Sam', field('chat', 'contact'), { group: 'Dialogue', maxLength: 24 }),
      linesSlot('messages', 'Dialogue', dialogue, field('chat', 'messages'), {
        group: 'Dialogue',
        hint: 'One line each. Lines starting with > are character 2.',
        maxLines: 20,
      }),
      colorSlot('accent', 'Character 2 colour', '#7c5cff', field('chat', 'accent'), { brand: 0 }),
      colorSlot('bg-color', 'Colour without a video', '#14141c', [at('@short', 'canvas.background')]),
    ],
  });
}

// =============================================================================================
// Text-driven
// =============================================================================================

/** A background that is optional, plus a colour for when there is none. */
const bgSlots = (color) => [
  mediaSlot('bg', 'Background', { accept: 'visual', optional: true, hint: 'Optional picture or video behind the text.' }),
  colorSlot('bg-color', 'Colour without a background', color, [at('@short', 'canvas.background')]),
];

function textCardTemplate({
  id,
  name,
  description,
  tags,
  kind,
  data,
  summary,
  slots,
  duration = 20 * S,
  bg = '#101018',
  y = 0.5,
  needsVoice = false,
  thumbnailAt,
  scale = 1,
  anim,
}) {
  add({
    id,
    name,
    category: 'text',
    description,
    tags,
    needsVoice,
    thumbnailAt: thumbnailAt ?? Math.round(duration * 0.7),
    timing: fixedTiming(duration, { stretch: ['bg', 'card', 'music'] }),
    short: shortOf(
      [
        track('video', 'V1', [vid('bg')]),
        track('video', 'V2', [cardItem('card', kind, data, summary, { y, scale, anim })]),
        track('audio', 'A1', [musicItem()]),
      ],
      bg,
    ),
    slots: [...slots, ...bgSlots(bg), music()],
  });
}

textCardTemplate({
  id: 'text-story',
  name: 'Text story',
  description: 'A short story told in big lines of text, one at a time.',
  tags: ['story', 'text', 'slides', 'storytime'],
  kind: 'slides',
  summary: 'Storytime',
  needsVoice: true,
  data: {
    heading: 'Storytime',
    lines: [
      'I was alone in the office.',
      'It was well past midnight.',
      'Then the printer started on its own.',
      'Page after page… with my name on it.',
    ],
    mode: 'one',
    size: 72,
    color: '#ffffff',
    accent: '#ffd400',
    box: false,
  },
  slots: [
    textSlot('heading', 'Heading', 'Storytime', field('card', 'heading'), { group: 'Story', optional: true, maxLength: 40 }),
    linesSlot(
      'lines',
      'The story',
      [
        'I was alone in the office.',
        'It was well past midnight.',
        'Then the printer started on its own.',
        'Page after page… with my name on it.',
      ],
      field('card', 'lines'),
      { group: 'Story', hint: 'Each line gets an equal share of the time.' },
    ),
    numSlot('size', 'Text size', 72, 30, 160, 1, field('card', 'size')),
    colorSlot('color', 'Text colour', '#ffffff', field('card', 'color')),
    colorSlot('accent', 'Heading colour', '#ffd400', field('card', 'accent'), { brand: 0 }),
    toggleSlot('box', 'Dark box behind the text', false, field('card', 'box')),
  ],
});
textCardTemplate({
  id: 'rapid-facts',
  name: 'Did-you-know / rapid facts',
  description: 'One fact after another, fast.',
  tags: ['facts', 'did you know', 'trivia', 'education'],
  kind: 'slides',
  summary: 'Did you know?',
  duration: 18 * S,
  data: {
    heading: 'Did you know?',
    lines: ['Honey never spoils.', 'Octopuses have three hearts.', 'Bananas are berries.', 'A day on Venus is longer than its year.'],
    mode: 'one',
    size: 76,
    color: '#ffffff',
    accent: '#ffd400',
    box: true,
  },
  slots: [
    textSlot('heading', 'Heading', 'Did you know?', field('card', 'heading'), { group: 'Facts', optional: true, maxLength: 40 }),
    linesSlot(
      'lines',
      'Facts',
      ['Honey never spoils.', 'Octopuses have three hearts.', 'Bananas are berries.', 'A day on Venus is longer than its year.'],
      field('card', 'lines'),
      { group: 'Facts', hint: 'One fact per line.' },
    ),
    selSlot(
      'mode',
      'Show',
      'one',
      [
        { value: 'one', label: 'One at a time' },
        { value: 'build', label: 'Build up' },
      ],
      field('card', 'mode'),
    ),
    colorSlot('accent', 'Heading colour', '#ffd400', field('card', 'accent'), { brand: 0 }),
    toggleSlot('box', 'Dark box behind the text', true, field('card', 'box')),
  ],
});
textCardTemplate({
  id: 'quote-card',
  name: 'Quote / fact card',
  description: 'A quote or fact on a clean card.',
  tags: ['quote', 'fact', 'card', 'motivation'],
  kind: 'quote',
  summary: 'The best way to predict the future is to invent it.',
  duration: 10 * S,
  thumbnailAt: 3 * S,
  data: { heading: '', text: 'The best way to predict the future is to invent it.', author: 'Alan Kay', theme: 'dark', accent: '#7c5cff' },
  slots: [
    textSlot('heading', 'Heading', '', field('card', 'heading'), { group: 'Quote', optional: true, maxLength: 40 }),
    textSlot('text', 'Quote', 'The best way to predict the future is to invent it.', field('card', 'text'), {
      group: 'Quote',
      multiline: true,
      maxLength: 260,
    }),
    textSlot('author', 'Author', 'Alan Kay', field('card', 'author'), { group: 'Quote', maxLength: 40 }),
    selSlot('theme', 'Card colour', 'dark', [...THEME2, { value: 'accent', label: 'Accent colour' }], field('card', 'theme')),
    colorSlot('accent', 'Accent', '#7c5cff', field('card', 'accent'), { brand: 0 }),
  ],
});
textCardTemplate({
  id: 'top-n-countdown',
  name: 'Top-N countdown',
  description: 'A ranked list that builds up from the last entry to number one.',
  tags: ['top 5', 'top 10', 'countdown', 'ranking', 'list'],
  kind: 'ranking',
  summary: 'Top 5 snacks',
  duration: 20 * S,
  data: {
    title: 'Top 5 snacks',
    items: ['Popcorn', 'Pretzels', 'Nachos', 'Chocolate', 'Chips'],
    order: 'countdown',
    accent: '#ff3d71',
    theme: 'dark',
  },
  slots: [
    textSlot('title', 'Title', 'Top 5 snacks', field('card', 'title'), { group: 'List', maxLength: 60 }),
    linesSlot('items', 'Entries', ['Popcorn', 'Pretzels', 'Nachos', 'Chocolate', 'Chips'], field('card', 'items'), {
      group: 'List',
      hint: 'The first line is number 1.',
      maxLines: 10,
    }),
    selSlot(
      'order',
      'Reveal',
      'countdown',
      [
        { value: 'countdown', label: 'From the last to #1' },
        { value: 'down', label: 'From #1 down' },
      ],
      field('card', 'order'),
    ),
    colorSlot('accent', 'Accent', '#ff3d71', field('card', 'accent'), { brand: 0 }),
    selSlot('theme', 'Theme', 'dark', THEME2, field('card', 'theme')),
  ],
});
textCardTemplate({
  id: 'tier-list',
  name: 'Tier list',
  description: 'Rows S to D that fill in one by one.',
  tags: ['tier list', 'ranking', 'S tier'],
  kind: 'tier',
  summary: 'Pizza toppings tier list',
  duration: 20 * S,
  data: {
    title: 'Pizza toppings tier list',
    tiers: ['S: Pepperoni, Mushroom', 'A: Sausage, Onion', 'B: Peppers', 'C: Olives', 'D: Pineapple'],
    theme: 'dark',
  },
  slots: [
    textSlot('title', 'Title', 'Pizza toppings tier list', field('card', 'title'), { group: 'Tier list', maxLength: 60 }),
    linesSlot(
      'tiers',
      'Tiers',
      ['S: Pepperoni, Mushroom', 'A: Sausage, Onion', 'B: Peppers', 'C: Olives', 'D: Pineapple'],
      field('card', 'tiers'),
      { group: 'Tier list', hint: 'Letter, a colon, then the entries separated by commas.', maxLines: 8 },
    ),
    selSlot('theme', 'Theme', 'dark', THEME2, field('card', 'theme')),
  ],
});
textCardTemplate({
  id: 'would-you-rather',
  name: 'Would you rather',
  description: 'Two options, then the votes.',
  tags: ['would you rather', 'poll', 'vote', 'choice'],
  kind: 'versus',
  summary: 'Would you rather…',
  duration: 14 * S,
  y: 0.5,
  data: {
    question: 'Would you rather…',
    a: 'Never use social media again',
    b: 'Never watch another video',
    aPercent: 62,
    reveal: 55,
    colorA: '#3f83f8',
    colorB: '#f0527a',
  },
  slots: [
    textSlot('question', 'Question', 'Would you rather…', field('card', 'question'), { group: 'Question', maxLength: 80 }),
    textSlot('a', 'Option A', 'Never use social media again', field('card', 'a'), { group: 'Question', multiline: true, maxLength: 120 }),
    textSlot('b', 'Option B', 'Never watch another video', field('card', 'b'), { group: 'Question', multiline: true, maxLength: 120 }),
    numSlot('a-percent', 'Votes for A', 62, 0, 100, 1, field('card', 'aPercent'), { unit: '%' }),
    colorSlot('color-a', 'Colour A', '#3f83f8', field('card', 'colorA')),
    colorSlot('color-b', 'Colour B', '#f0527a', field('card', 'colorB')),
  ],
});
textCardTemplate({
  id: 'quiz-timer',
  name: 'Quiz with timer',
  description: 'A question, four answers and a countdown that reveals the right one.',
  tags: ['quiz', 'trivia', 'timer', 'countdown'],
  kind: 'quiz',
  summary: 'Which planet has the most moons?',
  duration: 12 * S,
  thumbnailAt: 4 * S,
  data: {
    question: 'Which planet has the most moons?',
    options: ['Jupiter', 'Saturn', 'Uranus', 'Neptune'],
    correct: 2,
    reveal: 75,
    accent: '#ffb020',
    theme: 'dark',
  },
  slots: [
    textSlot('question', 'Question', 'Which planet has the most moons?', field('card', 'question'), {
      group: 'Quiz',
      multiline: true,
      maxLength: 140,
    }),
    linesSlot('options', 'Answers', ['Jupiter', 'Saturn', 'Uranus', 'Neptune'], field('card', 'options'), {
      group: 'Quiz',
      hint: 'One answer per line, up to four.',
      maxLines: 4,
    }),
    numSlot('correct', 'Right answer', 2, 1, 4, 1, field('card', 'correct'), { group: 'Quiz', hint: '1 is the first line.' }),
    numSlot('reveal', 'Reveal the answer at', 75, 20, 95, 1, field('card', 'reveal'), { unit: '%', group: 'Quiz' }),
    colorSlot('accent', 'Accent', '#ffb020', field('card', 'accent'), { brand: 0 }),
  ],
});
textCardTemplate({
  id: 'lyrics-karaoke',
  name: 'Lyric / karaoke captions',
  description: 'Lyrics with the current word lit up, over your picture or video.',
  tags: ['lyrics', 'karaoke', 'song', 'captions'],
  kind: 'karaoke',
  summary: 'We were never meant to stay',
  duration: 20 * S,
  data: {
    lines: ['We were never meant to stay', 'but the night kept pulling us back', 'singing every word out loud', 'until the morning came'],
    size: 78,
    color: '#ffffff',
    accent: '#ffd400',
    shown: 3,
  },
  slots: [
    linesSlot(
      'lines',
      'Lyrics',
      ['We were never meant to stay', 'but the night kept pulling us back', 'singing every word out loud', 'until the morning came'],
      field('card', 'lines'),
      { group: 'Lyrics', hint: 'Each line gets an equal share of the time. Add the song as music below.', maxLines: 24 },
    ),
    numSlot('size', 'Text size', 78, 30, 160, 1, field('card', 'size')),
    colorSlot('color', 'Colour', '#ffffff', field('card', 'color')),
    colorSlot('accent', 'Lit-up colour', '#ffd400', field('card', 'accent'), { brand: 0 }),
    numSlot('shown', 'Lines on screen', 3, 1, 5, 1, field('card', 'shown')),
  ],
});
{
  const main = clip('main');
  add({
    id: 'pov-hook',
    name: 'POV text hook',
    category: 'text',
    description: 'A POV line at the top of your video.',
    tags: ['pov', 'hook', 'text', 'trend'],
    timing: mediaTiming('main', { stretch: ['main'] }),
    short: shortOf([
      track('video', 'V1', [main[0]]),
      track('video', 'V2', [
        text('pov', 'POV: you finally understand how this works', {
          y: 0.2,
          style: { size: 62, strokes: [], shadow: null, box: { color: '#000000', opacity: 0.6, padding: 28, radius: 24 }, maxWidth: 0.82 },
          anim: { in: { type: 'fade', duration: 400_000 } },
        }),
      ]),
      track('audio', 'A1', [main[1]]),
    ]),
    slots: [
      mediaSlot('main', 'Your video'),
      textSlot('pov', 'POV line', 'POV: you finally understand how this works', [at('pov', 'content')], {
        maxLength: 120,
        multiline: true,
      }),
      numSlot('pov-y', 'Height', 0.2, 0.08, 0.85, 0.01, [at('pov', 'transform.y')]),
    ],
  });
}
{
  const main = clip('main');
  const meme = (h, content, y) =>
    text(h, content, {
      y,
      style: {
        font: 'Impact',
        weight: 400,
        size: 104,
        uppercase: true,
        strokes: [{ color: '#000000', width: 12 }],
        shadow: null,
        maxWidth: 0.94,
        lineHeight: 1.05,
      },
      anim: {},
    });
  add({
    id: 'meme-caption',
    name: 'Meme caption',
    category: 'text',
    description: 'Big white outlined text at the top and bottom of a picture or clip.',
    tags: ['meme', 'caption', 'impact', 'funny'],
    timing: mediaTiming('main', { max: 30 * S, stretch: ['main', 'top', 'bottom'] }),
    short: shortOf([
      track('video', 'V1', [main[0]]),
      track('video', 'V2', [meme('top', 'WHEN THE WIFI COMES BACK', 0.12)]),
      track('video', 'V3', [meme('bottom', 'AND YOU REMEMBER THE DOWNLOAD', 0.86)]),
      track('audio', 'A1', [main[1]]),
    ]),
    slots: [
      mediaSlot('main', 'Picture or clip', { accept: 'visual' }),
      textSlot('top', 'Top text', 'WHEN THE WIFI COMES BACK', [at('top', 'content')], { optional: true, maxLength: 80, multiline: true }),
      textSlot('bottom', 'Bottom text', 'AND YOU REMEMBER THE DOWNLOAD', [at('bottom', 'content')], {
        optional: true,
        maxLength: 80,
        multiline: true,
      }),
    ],
  });
}

// =============================================================================================
// Social posts with your video inside
// =============================================================================================

/**
 * A post card with a media area, your video playing inside it (like an embedded post), in light and dark.
 * The card reserves "lines" of room for its text, so where its media area is does not depend on the words: the
 * video window below sits on it. These numbers are the same ones as postGeometry() in core/post-cards.ts (a test
 * checks they agree): the card is centred, so the window's top moves with the number of lines.
 */
const POST_PLAN = {
  'post-x': { fixed: 858, perLine: 60, mediaTop: 180, mediaPerLine: 60, x: 40, width: 860, height: 484, radius: 28 },
  'post-instagram': { fixed: 1296, perLine: 46, mediaTop: 120, mediaPerLine: 0, x: 0, width: 940, height: 940, radius: 0 },
  'post-threads': { fixed: 865, perLine: 50, mediaTop: 108, mediaPerLine: 50, x: 136, width: 764, height: 573, radius: 28 },
  'post-linkedin': { fixed: 873, perLine: 52, mediaTop: 182, mediaPerLine: 52, x: 0, width: 940, height: 529, radius: 0 },
};

const POST_APPS = {
  'post-x': {
    label: 'X',
    tags: ['x', 'twitter', 'tweet', 'post', 'embed'],
    themes: THEME3,
    lines: 3,
    data: {
      name: 'Alex Rivers',
      handle: '@alexrivers',
      verified: true,
      text: 'Announcing our new app: edit an entire short in minutes.',
      time: '8:31 AM · Dec 6, 2026',
      likes: '7.6K',
      accent: '#6e4fff',
    },
    slots: (h) => [
      textSlot('name', 'Name', 'Alex Rivers', field(h, 'name'), { group: 'Post', maxLength: 40 }),
      textSlot('handle', 'Handle', '@alexrivers', field(h, 'handle'), { group: 'Post', maxLength: 30 }),
      toggleSlot('verified', 'Verified badge', true, field(h, 'verified'), { group: 'Post' }),
      textSlot('text', 'Post', 'Announcing our new app: edit an entire short in minutes.', field(h, 'text'), {
        group: 'Post',
        multiline: true,
        maxLength: 280,
      }),
      textSlot('time', 'Time', '8:31 AM · Dec 6, 2026', field(h, 'time'), { group: 'Post', maxLength: 40 }),
      textSlot('likes', 'Likes', '7.6K', field(h, 'likes'), { group: 'Post', maxLength: 10 }),
    ],
  },
  'post-instagram': {
    label: 'Instagram',
    tags: ['instagram', 'insta', 'ig', 'post', 'embed'],
    themes: THEME2,
    lines: 2,
    data: {
      name: 'alex.rivers',
      location: 'Lisbon, Portugal',
      verified: true,
      text: 'Golden hour never gets old ✨ #shorts #editing',
      likes: '12,481',
      time: '2 HOURS AGO',
      accent: '#ff2d6a',
    },
    slots: (h) => [
      textSlot('name', 'Username', 'alex.rivers', field(h, 'name'), { group: 'Post', maxLength: 30 }),
      textSlot('location', 'Place', 'Lisbon, Portugal', field(h, 'location'), { group: 'Post', optional: true, maxLength: 40 }),
      toggleSlot('verified', 'Verified badge', true, field(h, 'verified'), { group: 'Post' }),
      textSlot('text', 'Caption', 'Golden hour never gets old ✨ #shorts #editing', field(h, 'text'), {
        group: 'Post',
        multiline: true,
        maxLength: 200,
      }),
      textSlot('likes', 'Likes', '12,481', field(h, 'likes'), { group: 'Post', maxLength: 10 }),
      textSlot('time', 'Time', '2 HOURS AGO', field(h, 'time'), { group: 'Post', maxLength: 24 }),
    ],
  },
  'post-threads': {
    label: 'Threads',
    tags: ['threads', 'meta', 'post', 'embed'],
    themes: THEME2,
    lines: 3,
    data: {
      name: 'alexrivers',
      verified: true,
      text: 'Three tricks that make a short feel twice as fast. Number two is my favourite.',
      time: '2h',
      replies: '86',
      likes: '1,204',
      accent: '#7c5cff',
    },
    slots: (h) => [
      textSlot('name', 'Username', 'alexrivers', field(h, 'name'), { group: 'Post', maxLength: 30 }),
      toggleSlot('verified', 'Verified badge', true, field(h, 'verified'), { group: 'Post' }),
      textSlot('text', 'Post', 'Three tricks that make a short feel twice as fast. Number two is my favourite.', field(h, 'text'), {
        group: 'Post',
        multiline: true,
        maxLength: 280,
      }),
      textSlot('time', 'Time', '2h', field(h, 'time'), { group: 'Post', maxLength: 12 }),
      textSlot('replies', 'Replies', '86', field(h, 'replies'), { group: 'Post', maxLength: 10 }),
      textSlot('likes', 'Likes', '1,204', field(h, 'likes'), { group: 'Post', maxLength: 10 }),
    ],
  },
  'post-linkedin': {
    label: 'LinkedIn',
    tags: ['linkedin', 'professional', 'post', 'embed'],
    themes: THEME2,
    lines: 3,
    data: {
      name: 'Alex Rivers',
      headline: 'Founder at Rivers Studio · 1st',
      text: 'We shipped a new editor this week. Here is what we learned from 10,000 short videos.',
      time: '3h',
      reactions: '1,204',
      comments: '86 comments',
      accent: '#0a66c2',
    },
    slots: (h) => [
      textSlot('name', 'Name', 'Alex Rivers', field(h, 'name'), { group: 'Post', maxLength: 40 }),
      textSlot('headline', 'Headline', 'Founder at Rivers Studio · 1st', field(h, 'headline'), { group: 'Post', maxLength: 60 }),
      textSlot('text', 'Post', 'We shipped a new editor this week. Here is what we learned from 10,000 short videos.', field(h, 'text'), {
        group: 'Post',
        multiline: true,
        maxLength: 300,
      }),
      textSlot('time', 'Time', '3h', field(h, 'time'), { group: 'Post', maxLength: 12 }),
      textSlot('reactions', 'Reactions', '1,204', field(h, 'reactions'), { group: 'Post', maxLength: 10 }),
      textSlot('comments', 'Comments', '86 comments', field(h, 'comments'), { group: 'Post', maxLength: 20 }),
    ],
  },
};

function postTemplate(kind, theme) {
  const app = POST_APPS[kind];
  const plan = POST_PLAN[kind];
  const lines = app.lines;
  const light = theme === 'light';
  const bg = light ? '#2b3a67' : '#e6eaf2';
  const yMul = (plan.mediaPerLine - plan.perLine / 2) / 1920;
  const yAdd = (960 - plan.fixed / 2 + plan.mediaTop) / 1920;
  const main = clip('main', {
    layout: win(
      { x: (70 + plan.x) / 1080, y: yAdd + yMul * lines, width: plan.width / 1080, height: plan.height / 1920 },
      { radius: plan.radius },
    ),
  });
  const data = { ...app.data, textLines: lines, theme };
  add({
    id: kind + '-' + theme,
    name: app.label + ' post (' + theme + ')',
    category: 'social',
    description:
      'Your video plays inside an ' +
      app.label +
      ' post card, like an embedded post. ' +
      (light ? 'Light' : 'Dark') +
      ' mode; switch the theme in the fields.',
    tags: [...app.tags, theme + ' mode'],
    timing: mediaTiming('main', { stretch: ['main', 'post', 'bg', 'music'] }),
    short: shortOf(
      [
        track('video', 'V1', [vid('bg')]),
        track('video', 'V2', [cardItem('post', kind, data, data.name, { y: 0.5, anim: { in: { type: 'fade', duration: 350_000 } } })]),
        track('video', 'V3', [main[0]]),
        track('audio', 'A1', [main[1]]),
        track('audio', 'A2', [musicItem()]),
      ],
      bg,
    ),
    slots: [
      mediaSlot('main', 'Your video', { hint: 'Plays inside the post. Sets the length and the sound.' }),
      ...app.slots('post'),
      numSlot(
        'lines',
        'Room for the text (lines)',
        lines,
        1,
        8,
        1,
        [at('post', 'card.data.textLines'), at('main', 'layout.regions.0.dst.y', { mul: yMul, add: yAdd })],
        { group: 'Post', hint: 'More lines for a longer text. The video moves down with it.' },
      ),
      selSlot('theme', 'Theme', theme, app.themes, field('post', 'theme')),
      colorSlot('accent', 'Avatar colour', app.data.accent, field('post', 'accent'), { brand: 0 }),
      ...bgSlots(bg),
      music(),
    ],
  });
}
for (const kind of Object.keys(POST_APPS)) for (const theme of ['light', 'dark']) postTemplate(kind, theme);

export default {
  format: 1,
  id: 'templates',
  name: 'Templates',
  version: 2,
  minAppVersion: '0.6.0',
  description:
    'Social post cards (also X, Instagram, Threads and LinkedIn posts with your video inside, light and dark), gameplay and streamer layouts, podcast and talking-head formats, and text-driven shorts.',
  templates: pack,
};
