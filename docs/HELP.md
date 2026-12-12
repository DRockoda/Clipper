# The Clipper: help guide

A free Windows editor for turning long videos into vertical shorts and reels. This guide covers everything in the app so far (version 0.7.0) and how to use it. It is written for someone using the app, not building it.

**Contents**

1. [The basics](#1-the-basics)
2. [Bringing in video](#2-bringing-in-video)
3. [Making a short](#3-making-a-short)
4. [Editing on the timeline](#4-editing-on-the-timeline)
5. [The preview and Properties](#5-the-preview-and-properties)
6. [Keyframes (animating anything)](#6-keyframes-animating-anything)
7. [Text](#7-text)
8. [Effects](#8-effects)
9. [Transitions](#9-transitions)
10. [Audio](#10-audio)
11. [Layouts: one or two speakers](#11-layouts-one-or-two-speakers)
12. [Masks](#12-masks)
13. [Templates](#13-templates)
14. [Profiles](#14-profiles)
15. [Exporting](#15-exporting)
16. [Settings, updates and content packs](#16-settings-updates-and-content-packs)
17. [Keyboard shortcuts](#17-keyboard-shortcuts)
18. [Tips and troubleshooting](#18-tips-and-troubleshooting)

---

## 1. The basics

**What the screen is made of**

- **Top bar:** the menus (**File**, **Edit**, **Profile**, **Help**), the project name (click it to rename the project; press Enter, click the tick or click away to keep the new name), **Preview** and update notices. To export, use **File → Export** (`Ctrl+E`). Settings are in **Edit → Settings**. Keyboard shortcuts (which you can also change) and the **Product guide**, a tour of what the app does and what is new, are in the **Help** menu, with the app version at its top.
- **Library** down the left: a column of icons for **My library**, **Shorts**, **Templates**, **Text**, **Effects**, **Transitions** and **Music**. Click one to open it beside the icons. The library is as tall as the window; to give the preview and timeline more room, click the open tool again, or the panel button at the very bottom of the column. The same button, or any tool, opens it again.
- **Preview** in the middle, with the **Source** and **Editor** switch above it. In the Editor the short's **name** sits over the canvas: click it for the canvas settings, double-click it to rename the short.
- **Properties** down the right, always there: it shows the settings of whatever is selected, or of the short when nothing is.
- **Timeline** under the preview: video tracks on top, audio tracks below. Drag the bottom edge of a row's label to make that row taller or shorter. A clip shows its name in a small rounded tag on top of its picture, and the clip you picked has a thick cyan border so it is easy to find in light and dark. Scrolling sideways uses the cyan bar under the timeline (drag its ends to zoom); it and the vertical bar are rounded and cyan everywhere in the app.

Drag the thin lines between the library, the preview, Properties and the timeline to resize them. The app remembers the sizes.

The app starts in its light look; the dark one is in Settings under **Theme**.

**Zoom and move the canvas.** Turn the mouse wheel over the preview to zoom in or out about the pointer, and drag with the middle button to move the picture. The button at the bottom right shows the size; click it to fit the canvas again.

**Shapes.** The **Shape** button in the bar above the timeline offers rectangles, circles, lines, arrows, stars, hearts, speech bubbles and more. Click it to use the last shape, or **right-click or hold it** to pick another, then drag on the canvas to draw it (hold `Shift` for equal sides, or for a line in steps of 15°; a click puts one down at its usual size; `Esc` cancels). A shape is a clip of its own on the timeline: drag it to move, pull a side to change its width or height (`Alt`: from the middle), a corner to scale it. Properties has its kind, size, fill, outline and rounded corners, with the same animations as text.

**Two modes.**

- **Source** (`Shift+1`) is for watching a clip from your library and choosing the part you want.
- **Editor** (`Shift+2`) is for the short you are building.

**A project** holds your library of media and every short you make. A short is one vertical video you will export. You can make many shorts in one project, and any short can use any source.

**Projects**

- `Ctrl+N` new, `Ctrl+O` open, `Ctrl+S` save, `Ctrl+Shift+S` save as. The home screen has **New project** and **Open project** at the top; **Upload a video**, **Paste a link** and **Pick a layout** start a new project at that first step. Unsaved work from last time shows as one line (**Show all** lists the rest). Your recent projects are under it, as picture tiles or as a list (the two buttons beside the search box switch), and the search box finds one by name or folder. A project gets its picture when you save or close it. The **X** on a tile moves the project to the **Recycle bin** (button at the right of the heading): it only leaves the list, the file is not touched. In the bin, tick projects (or **Select all**), then **Restore** them to the list or **Delete** them: the app asks first and the files go to the Windows recycle bin, so they can still be got back from there.
- The app **autosaves** and offers to **recover** your work after a crash.
- Undo and redo (`Ctrl+Z`, `Ctrl+Y`) cover almost everything, including mask and keyframe edits. A drag counts as one undo step.

---

## 2. Bringing in video

**My library** has three tabs: **All** (pictures included), **Videos** and **Audio**. The **+** at the top opens **Add media**: a box to click (or drop files on) for uploading, and under it a field to paste a link.

**From files.** `Ctrl+I`, the box in **Add media**, or drag files from Explorer onto the window at any time. Imported files show a status badge while the app checks them. Awkward files (variable frame rate, long-GOP, phone rotation) are converted in the background so that seeking is fast and exact. Thumbnails and waveforms are made for you.

**Progress and cancel.** While files come in, each one shows a row at the top of My library with a percentage and the current step (Checking, Converting, Waveform, Thumbnails). Files wait their turn and say **Waiting**. Click the **×** on a row to cancel that file: it stops at once, and anything half-made is cleaned up so nothing is left in the cache. With several files importing, **Cancel all** at the top stops the lot. Files that already finished stay in your project.

**From a link.** `Ctrl+U`, or the **+** in My library, then paste a link under the upload box and press **Look up**. It works with YouTube, Twitch, Kick, Vimeo, SoundCloud, Bandcamp, Mixcloud and links that point straight at a video or sound file. Opened from the **Audio** tab, a link downloads as sound only.

1. Paste the link. The app looks it up and shows the title and length.
2. Choose a **section** (start and end) and the **quality**. Downloading only the section is much faster than the whole video.
3. Start the download. Progress shows in the downloads list, and the clip lands in My library when done.

Things to know:

- YouTube **chapters** and the "most replayed" **heatmap** are kept with the clip, so you can see where the good parts are.
- The first time you use a link, the app downloads its helper tools (yt-dlp and Deno), checks them, and keeps them up to date weekly. **Settings → Updates** has **Check for updates** for them.
- Only download what you have the right to use. The app shows a rights notice.

---

## 3. Making a short

**The quick way (Source mode)**

1. In **Media**, select a clip. The preview switches to Source.
2. Scrub to the start and press **I** (In), to the end and press **O** (Out). The range shows on the scrubber.
3. Press **Create short** (or `Ctrl+Shift+N`). A new short opens in the Timeline.

To add more to a short you already have, drag a clip from My library onto the timeline, or right-click it in My library and pick **Add to current short**.

**A new short from part of a short.** While you work on a short, drag the amber anchors on the ruler to pick a part, then press **Create short** above the timeline on the right. The **In** and **Out** buttons next to it move the amber anchors to where the playhead is, which is quicker than dragging (`I` and `O` do the same). The part becomes a short of its own, with its clips, effects and transitions as they are, and you stay on the short you were working on.

**Shorts list.** The **Shorts** tab lists every short in the project. Each row shows the shape and length. Start a new 9:16 short with the **+** button at the top of the list (change its size later in **Frame properties**), double-click a name to rename it, and use the buttons on each row to play, duplicate or delete it. **Play** opens the short and plays it right there. **Drag a short onto the timeline** to reuse it: all its clips, effects, transitions and layers arrive as they are (only the part between its anchors, if it has them), starting where you let go. They go on free rows, or new ones, so nothing already there is changed.

**Canvas shape.** With nothing selected, Properties shows the short's name, its preset and its **Frame**. Once a preset is on the short, its options move to a **Layout** tab next to **Properties** (the name, Frame and Template stay in Properties); with no preset there is no such tab. Number fields and dropdowns in Properties all end at the same edge, with the keyframe diamonds in a column to the right of them:

- **Frame:** 9:16 (default), 1:1, 4:5 or 16:9 from the **Size** list, or type your own **width** and **height** in the two boxes above the preview (even numbers from 16 to 7680).
- **Frame rate** and a **Background** colour.
- **Template:** save this short as a template (see [Templates](#13-templates)).

**Safe zones.** The grid button above the preview lays a stand-in of the app on top of your video: for TikTok, Instagram Reels or YouTube Shorts you see the tabs along the top, the like, comment and share buttons down the right, the name, caption and sound at the bottom left, and the bar along the bottom, drawn with the real kind of icons and sample words. Keep your text and faces clear of those. Pick which app to show next to the button, or right-click the preview.

**Preview.** The **Preview** button in the top bar opens a window that shows your short on a phone, with the real shape of the screen, its camera cutout, status bar and bezel. The player has icon buttons: a play / pause button, a slider and the time. Pick the phone from the list: iPhone 18 Pro Max (shown with the 17 Pro Max screen until Apple publishes its own), iPhone 16 Pro, iPhone SE, Galaxy S25 Ultra, Galaxy A16 and Pixel 9 Pro. The whole frame always shows (it fits the phone's width, with bars above and below on a taller screen). **Play** (in the panel beside the phone) plays the **Region** (the part between the start and end anchors on the timeline, offered once you have moved them) or the **Whole short**; the slider under the phone moves through it. **Safe zones** can be turned on there and set to TikTok, Instagram Reels or YouTube Shorts: the app's tabs, buttons, caption and bar are laid over the whole phone screen, under that phone's status bar and above its gesture bar or home button, with icons at the size a phone shows them, so a narrow phone looks more crowded than a wide one. `Space` plays and pauses, `Esc` closes. It is only a view: edit in the preview as usual.

**Play and pause.** The play controls (start, previous frame, play / pause, next frame, end, and the time) sit centred right under the preview. `Space` works anywhere. Undo and redo, and the In / Out buttons that move the anchors, are in the bar above the timeline.

**Playback quality.** The Full / 1/2 / 1/4 menu above the preview lowers the preview resolution if playback stutters. Export is always full quality.

---

## 4. Editing on the timeline

**Select, move, trim.** Click a clip to select it. Drag it to move it, drag its edges to trim. Clips **snap** to edges and the playhead (press `S` to turn snapping on or off). Drag a box over empty space to select several.

**Split.** Put the playhead where you want the cut and press `Ctrl+K`, or use the Razor tool (`C`) and click the clip.

**Delete.** `Delete` removes the clip and leaves a gap. `Shift+Delete` is a **ripple delete** that closes the gap.

**Link and unlink.** A video clip and its sound move together while linked. `Ctrl+L` toggles the link, so you can slide the audio on its own.

**Tools**

| Key | Tool | What it does |
| --- | --- | --- |
| `V` | Select | Normal selecting and moving |
| `C` | Razor | Click a clip to cut it |
| `B` | Ripple edit | Trimming an edge moves everything after it |
| `N` | Rolling edit | Trimming an edge moves the cut between two clips |

**Insert or overwrite.** The mode switch in the timeline toolbar decides whether a new clip pushes the rest along (insert) or replaces what is under it (overwrite). A video dragged from the library onto the timeline always lands at the beginning of the track you drop it on (to put a different video in a window, just add it to the timeline; there is no Replace media).

**Layers.** Pictures and sound live on separate rows, and a row only ever holds one kind: video on V1, V2, V3… (the higher the row, the more it is on top) and sound on A1, A2… (two sounds can share a row when they do not overlap in time). While you drag media from the library over the timeline, one empty **New row** appears (at the top for anything with a picture, at the bottom for sound alone). Let go on it and the app sorts the media out: the picture goes on a new layer and its sound on a new audio row, so three videos can sit in three layers that all start at the beginning. Let go on an existing row to put it there, as before. The row goes away when you drop or cancel the drag.

**Markers.** `M` adds a marker at the playhead. Name them to find places again. `Shift+M` and `Ctrl+Shift+M` jump to the next and previous marker.

**Zoom.** `=` and `-` zoom in and out. `\` fits the whole short.

**Adding a row.** The empty row at the very bottom of the timeline has a **+** at its left end. It adds a video layer or an audio row.

**Colours.** Clips are coloured by what they are: video, pictures, sound, music, text, graphics cards, shapes and presets each have their own. Each shows its name on a strip along its top, over the pictures (music from the library shows title and artist), and sound is drawn as bars. While you drag an effect, filter, sound or transition over a clip, the clip and its row light up to show where it will go.

**The playhead.** The playhead is the line (and the arrow-shaped flag on the ruler) that shows where you are. **Click and hold the flag and drag** to scrub through the short; the grab area is wide, the flag stays under your pointer as you move, a small label shows the time, and the timeline scrolls along when you hold it near the edge. Clicking or dragging anywhere on the ruler does the same, and clips, markers and the ends of the short are snapped to (hold `Shift` to turn snapping off for the drag).

**The short's start and end anchors.** The ruler has an amber **anchor** at the start and one at the end of the short, each with its time on top. Drag them to choose the part of the short that plays: everything outside them is **greyed out** on the timeline (the clips stay exactly where they are) and only the part between them stays in colour, which makes it easy to move around. Drag an anchor back out and the greyed part is in colour again: nothing is ever deleted. Playback runs from the start anchor to the end anchor. When you export, you are asked whether to export the **selected region** or the **whole timeline**. `Esc` cancels a drag, and the move is one Undo step.

**The scroll bar.** Under the timeline is a plain cyan scroll bar with rounded ends. Drag it to scroll, click the track to jump there, and drag its ends to zoom in and out.

**Speed and freeze.** A clip's **Speed** section in Properties sets its speed. Speed changes the pitch of its sound. For the quick way, **right-click the clip and choose Speed/Duration…** (or press `Ctrl+R`). Type a **Speed** in percent (200% is twice as fast) or the **Duration** you want in hours:minutes:seconds (for example `0:01:15` or `0:00:12.5`): the other one follows. The presets give 25%, 50%, 75%, 100%, 150%, 200% and 400%. **Move later clips to match** slides the clips after it earlier or later so there is no gap or overlap; switch it off to leave them where they are. With several clips selected they all get the same speed.

**Moving a clip to another row.** Drag a clip up or down and it lands on the row under the pointer. To make a **new row** for it, drag a picture clip above the top row (or a sound clip below the last sound row) and let go. A **freeze frame** holds one picture for as long as you choose.

**Speed ramps.** Under **Speed**, **Speed ramp** makes the "velocity" look: **Montage** (quick, slow, quick), **Hero moment** (slows right down in the middle), **Bullet time**, **Jumpy**, **Fast in** and **Fast out**. The clip is cut into ten pieces, each with its own speed, so the change is in steps rather than one smooth curve. The pieces are ordinary clips: change any piece's speed, or press **Undo** to get the clip back.

**Copy, cut, paste.** `Ctrl+C`, `Ctrl+X`, `Ctrl+V` work on clips. Pasted clips go to the playhead.

**Copy effects and colour.** `Ctrl+Alt+C` copies the selected clip's effects, colour and blend mode (not the clip). Select other clips and press `Ctrl+Alt+V` to give them the same, in place of their own. Both are also in the right-click menu and in the **+** menu of the Effects section, which can put a clip's effects on **every clip** at once.

**Right-click menus.** Right-click almost anywhere to get the options for what is under the pointer. The keys shown beside an entry do the same thing.

- **A clip:** Split at the playhead, Copy, Cut, Paste, Link or unlink video and sound, Cross dissolve, **Copy masked area to new layer** on a clip with masks, Delete, and Delete and close the gap.
- **Empty space on the timeline or the ruler:** Paste here, Add a marker here, add a video or an audio track, and Zoom to fit.
- **A track label (V1, A1…):** Lock, Hide or Mute, add a track, and delete the track (with its clips; one Undo brings it back).
- **A file in My library:** Open in Source, Add to the short at the playhead, Make a new short from it, Show in folder, Relink, and Remove from the project.
- **A short in the Shorts tab:** Open in the timeline, Play, Rename, Duplicate, Export and Delete. **Play** opens the phone preview window on that short and plays it, so you see it as it will look on a phone; closing the window puts the editor back as it was.
- **The preview:** Play, back to the start, safe zones on or off and for which app, and the playback resolution.
- **A text style in the Text tab:** Add at the playhead, and Delete for your own styles.

---

## 5. The preview and Properties

**Moving a clip in the preview.** Select a clip and drag it. Handles on its corners scale it and the top handle rotates it. Smart guides show when it lines up with the centre and edges of the frame. Crop handles trim the sides.

**Frame properties** (select nothing, or click the short's name over the canvas) hold the size of the short: pick a preset, or type any **W** and **H**; the frame rate; and **Guides on the preview**: a **Grid** (thirds), **Squares** and **Vertical lines**, to line things up. Guides are only drawn on the preview, never in the export. The phone-shaped button above the preview turns the app **safe zones** on or off and chooses which app to leave room for.

**Colours.** Every fill and outline colour has two tabs: **Solid** (a palette, or any colour you type) and **Gradient** (two colours, an angle and a few ready-made looks). Pick a colour stop (Start or End) to change it.

**Dropdowns** are rounded lists that open under the button and show a tick on the current choice; they are narrow so a setting's name is never cut off.

**Properties** shows the controls of whatever is selected. It is made of sections that fold away (click a title; the app remembers). A small **i** beside a title or setting explains it: point at it. Sliders have a box you can type a value into, and a changed one offers a small arrow to put it back. The six buttons at the top **align** the selected clips on the canvas: left, centre, right, top, middle and bottom.

For a video clip you will see, top to bottom:

- **Layout** (pick it in the Layouts tab; see [Layouts](#11-layouts-one-or-two-speakers)): **Draw frames** and reset the frames.
- **Position and size:** the **Fit** list, X, Y, Scale, Rotate, Opacity, Blend and Flip.
  - **Fill** covers the whole frame and crops the sides.
  - **Fit** shows the whole picture with bars.
  - **Blur fill** shows the whole picture over a blurred copy of itself. Two sliders set how strong the blur is (**Blur**) and how far the copy is enlarged (**Zoom**, 100% to 300%). The same two sliders are in the layout's **Background** and in the canvas's **Fill with Gaussian blur**.
  - **Blend** sets how the clip mixes with what is under it: Normal, Screen, Multiply, Overlay, Soft light, Lighten, Darken, Add or Difference. It is how light leaks and textures filmed on black are laid over a video (Screen).
- **Crop:** Left, Right, Top, Bottom.
- **Masks** (see [Masks](#12-masks)).
- **Effects** (see [Effects](#8-effects)).
- **Speed:** speed and freeze.
- **Audio:** volume, fades, pan and ducking, then **Sound effects** (clean-up tools included).

Fields can be typed into or **scrubbed** (drag across the label). Every animatable field has a ◇ button next to it (see below).

---

## 6. Keyframes (animating anything)

Almost every value in Properties can change over time: position, scale, rotation, opacity, crop, volume, pan, every effect setting, layout windows and mask shapes.

1. Move the playhead to where the change should start.
2. Click the **◇** next to a value. It turns into a diamond marking a keyframe, and the value is now animated.
3. Move the playhead, then change the value. A new keyframe is set automatically at the playhead.

Details:

- A **filled** diamond means a keyframe sits at the playhead. Clicking it again removes it.
- **Alt+click** a diamond to stop animating, keeping the current value.
- Below an animated group you get **◀ ▶** arrows to jump between keyframes and an **Easing** menu (Linear, Ease in-out, Ease out, Ease in, Hold) for the keyframe at the playhead.
- Keyframes appear as small marks on the selected clip in the timeline.
- Dragging a clip's handles in the preview on an animated property sets keyframes too.

Text style values such as size and colour are not keyframed. Text moves through its Transform and its animations.

---

## 7. Text

**Click or drag.** In the Text and Graphics tabs, click a tile to add it at the playhead (in the middle of the frame), or **drag it onto the preview** to put it exactly where you let go; drag it onto the timeline to start it at that time instead.

Open the **Text** tab. It has two parts: **Presets** (**Custom text** first, then **Headlines**, then the styles that come with the app as compact font cards) and **Saved** (your own, empty until you save one). The first tile of **Presets**, **Custom text**, adds your own words at the playhead (then type them and pick the font, size and look in Properties). **Save the selected text's style** keeps the font, size, colours, outline and animation of the text you have selected as a tile in **Saved** (saving from the bookmark in Properties opens **Saved** too), where **right-click, Delete** (or the bin on the tile) removes it again. In **Presets**, pick one of the **presets** to add that look instead. They are small cards, two to a row, and each plays its animation while you look at it: hook titles, subtitles, lower thirds and name tags (a tag, a bar, a label, spaced caps, a poster name, a place pin), callouts, animated text, **Serif and editorial** (a coloured serif line, a quote card, script) and **Impact and glow** (a big word, a quoted word, an underlined word, a two-tone title, a glass pill). Every style is different from the others: if two would look alike, only one is there. **Headlines** are multi-line titles in which each line has its own size, kept as one clip: **Editorial** (a small line, a huge serif word, a small line), **Statement** (condensed, big second line), **Classic** (each line on its own colour bar), **Stack** (spaced small caps, a tall word, a small line), **Script and bold** and **Boxed** (on a white card). Click a headline, then change its lines, colours, font and size in Properties. The animations include Zoom slam, Rise, Cascade, Drop and Squeeze besides the older ones.

**Graphics.** The **Graphics** tab, next to Text, holds the cards that are more than lettering. **Social**: a **Follow card** (a profile chip with a Follow or Following button), **Subscribe** prompts (a channel card, a like-and-subscribe chip, an action bar and a plain button; the button is pressed as it plays and the bell rings), **Reviews and quotes** (a testimonial card with stars, a review speech bubble, a glass review and a big quote), **Data** (a **Counter card** and a **Big number** without a card, both counting up to the number you type; a **Percent bar** that fills; a **Bar chart** that grows; a **Gauge** that sweeps) and then the cards and stories and the post cards described next. Click a graphic to put it on the timeline at the playhead; it is an ordinary clip that moves, scales, animates in and out and takes effects. Select it and Properties shows its form: the names, words, numbers, colours, light or dark, and how long the count-up or the fill takes. A counter always ends on the number you typed (with at least as many decimals as you typed, so 1.8 stays 1.8).

With a text clip selected, Properties offers:

- The **words**, with **highlighted words** in a different colour.
- Font, size, weight, **italic**, **underline**, all caps, colour, outline, shadow, background box, alignment. The font list is grouped (Clean, Bold and headline, Serif, Handwriting and fun, and the fonts on your Windows PC) and has 27 fonts, among them Roboto, Open Sans, Montserrat, Poppins, Raleway, Playfair Display, Anton, Bebas Neue, Pacifico and Caveat. Italic works for every font.
- **Placement**: pick a spot (top, middle, lower third and so on) from **Move to**, or drag it in the preview.
- **Animation** in and out: Fade, Pop, Bounce, Slide up, Scale up, Typewriter, Word by word, Wave.
- **Save as preset** to reuse your style later.

**Words as cards.** The end of the **Text** tab has the cards that are mostly lettering: Text story, Lyric captions, POV hook, Meme caption and the headline hook bar. They work like the cards below.

**Cards and stories.** The **Graphics** tab also has **Cards and stories** (Did-you-know facts, Quote / fact card, Top-N countdown, Tier list, Would you rather, Quiz with timer and others) and **Posts and chats** (Tweet / X post, Reddit post and story, Comment reply, Text-message story, Two-character dialogue). They are tiles that move when you point at them. Click one (or right-click, Add at the playhead) to put it on the timeline at the playhead, cut to the length of the clip it goes over. They are ordinary text clips: drag them around the preview and change their words in Properties. Selecting a card shows a form with its fields instead of the normal text controls.

Templates that frame your whole video (a post with your video inside, a split screen and so on) are in the **Layouts** tab (Presets); see section 13.

---

## 8. Effects

**Video or Audio.** The **Effects** and **Transitions** tabs each have a **Video** and an **Audio** switch at the top. Video tiles show the result on gameplay footage; audio tiles show a waveform of a made-up sample voice run through the same processing your export uses. Hover a video tile to watch it; audio tiles don't play.

**Dragging them on.** Effects and filters are added by dragging their tile onto a clip on the timeline (and [transitions](#9-transitions) onto a cut); a click alone changes nothing. If several clips are selected and you drop on one of them, they all get it.

**Filters.** Under **Video**, the first group in the **Effects** tab holds the colour looks, each as a tile: Cinematic, Teal & orange, Warm, Cool, B&W, Vintage, Vivid, Faded, Clean, Fresh, Cream, Film stock, Game pop, Neon night, Sunset, Silver and Noir, plus any a content pack brings. Hover a tile to see the picture without the filter and then with it. A clip has one filter at a time, so dragging another onto it replaces it; to take it off, use the bin beside **Filter (LUT)** in Properties, where you can also set how strong it is (**Intensity**).

Open the **Effects** tab for the library, or use the **+** in the Effects section of Properties. Hover a tile to watch the effect, and drag it onto a clip to use it. Starter presets and your own presets have tiles too. The **search box** at the top of the tab finds effects by name, group or what they do (try "glow", "retro" or "blur"); `Esc` clears it.

| Group | Effects |
| --- | --- |
| Motion | Zoom punch-in, Ken Burns, Camera shake, Zoom pulse, Swing, Float, Spin round |
| Fades | Fade in/out, Dip to colour, Flash, Strobe |
| Blur | Gaussian blur, Motion blur, Zoom blur, Tilt-shift, Pixelate |
| Colour | Colour adjust (exposure, brightness, contrast, saturation, temperature, tint, hue), Filter (LUT) looks, Invert, Sepia, Duotone, Colourize, Posterize, Black & white cut-out, Washed out |
| Stylize | Vignette, Sharpen, Film grain, Glow, Chromatic aberration, Scanlines, VHS tape, Halftone, Edges / sketch, Emboss, Flicker, Cinema bars, Glitch / RGB split, Outline, Drop shadow, Spotlight |
| Distort | Wave, Swirl, Bulge / pinch, Mirror, Kaleidoscope, Repeat grid |
| Keying | Chroma key (for green screens) |
| Weather and film | Snow, Rain, Sparkles, Light leak, Old film, TV static |
| Advanced | Colour correction, Colour wheels, Curves, HSL, LUT (see [Advanced colour](#advanced-colour)) |

**Using the stack.** A clip's effects run top to bottom. Each one has an on/off switch, up/down arrows to reorder, and a remove button. Click its name to open the settings. Effect settings can be keyframed.

**Presets.** Save the whole stack as a preset with the bookmark button. The **Add effect** menu also offers your presets and a few starter presets.

**Limiting an effect to part of the picture.** On a clip with masks, each effect shows **Applies to**: whole clip, inside the masks, or outside the masks. See [Masks](#12-masks).

Notes: Outline and Drop shadow follow the shape of a mask, so they need a mask (or a layout window) to have an edge to draw around. They are clipped at the edge of the clip's own picture.

### Advanced colour

The colour tools are effects, in the **Advanced** group under **Video**. Drag one onto a clip: only then do its controls appear, inside that effect in the **Effects** section of Properties. Each works on top of any filter, in the preview and in the export. A clip has at most one of each, and they always run in the order below, ahead of the other effects.

| Effect | What it does |
| --- | --- |
| Colour correction | **Light:** Exposure, Contrast, Highlights, Shadows, Whites, Blacks. **Colour:** Temperature, Tint, Saturation, Vibrance (lifts dull colours more than strong ones), Hue. **Detail:** Sharpen, Clarity (punch in the midtones), Vignette, Fade. Double-click a slider to reset it. **Auto** (the wand) reads the frame at the playhead and sets exposure, contrast and white balance |
| Colour wheels | **Shadows**, **Midtones** and **Highlights**: drag the dot toward the colour to push those tones to, and set their level with the slider. Double-click a wheel to centre it |
| Curves | One curve for all channels and one each for red, green and blue. Press on the line to add a point, drag it, double-click it to remove it. **Contrast**, **Matte**, **Brighter** and **Darker** are ready-made curves |
| HSL | Pick one of eight colours and change only its hue, saturation or lightness (for example a bluer sky) |
| LUT | Import a `.cube` look made in another editor and set its strength. It is saved inside the project |

The buttons at the top of each: hold the **eye** to see the clip without the colour tools; **use on every clip** copies them to all video clips; **reset** puts that tool back to doing nothing. Slider values can be keyframed with their ◇ buttons. The switch and the bin on the effect turn it off or remove it.

### Sound effects and sound filters

Switch the **Effects** tab to **Audio**; the sound filters are its first group. Drag a tile onto an audio clip, or onto a video clip that has sound.

| Group | Sound effects |
| --- | --- |
| Voice | Chipmunk, Deep voice, Robot, Megaphone |
| Echo and space | Echo, Reverb, Underwater, 8D audio (circles between your ears; use headphones) |
| Wobble | Chorus, Tremolo, Vibrato |
| Advanced | Noise reduction, Noise gate, Auto gain, De-esser, Hum removal, Wind and rumble filter, Equaliser, Compressor, Limiter, Stereo width |

**Advanced sound tools.** Add one and its settings appear in Properties under **Sound effects**. A clip has at most one of each.

| Effect | What it does | Settings |
| --- | --- | --- |
| Noise reduction | Takes out steady hiss, fans and room noise | Light (keeps the voice natural) or Strong (noisy rooms, can sound a little processed) |
| Noise gate | Quietens what is left between words (breaths, keyboard, room) | Light, Medium, Strong |
| Auto gain | Evens out the volume, so quiet and loud parts sit close together | Gentle, Strong |
| De-esser | Softens sharp s and sh sounds | Light, Strong |
| Hum removal | Removes the low buzz from mains electricity | 50 Hz (most of the world) or 60 Hz (the Americas) |
| Wind and rumble filter | Cuts wind, traffic and handling noise below the voice | Light, Strong |
| Equaliser | Turns parts of the sound up or down | Bass, Low mids, Presence, Treble |
| Compressor | Holds loud parts down so the whole clip can be louder | Threshold, Ratio, Output |
| Limiter | Makes the sound louder without letting it pass a ceiling | Boost, Ceiling |
| Stereo width | From mono, through as recorded, to wider (no change on a mono recording) | Width |

The first six are made as a cleaned copy of the file in the background; Properties shows the progress, the clip plays its original sound until the copy is ready, and export waits for it. They run in a fixed order (hum, rumble, noise reduction, gate, de-esser, auto gain), whatever order you add them in. The other four are heard at once and run in the order of the list.

**Sound filters** change the tone: Voice clarity, Bass boost, Bright, Warm, Punchy, Muffled, Phone call, Old radio and Lo-fi. A clip has one at a time; remove it with the bin beside **Sound filter** in Properties.

A sound clip's effects are listed in Properties under **Sound effects**, with the same switches, order arrows and settings as picture effects. Echo and reverb ring on for a moment after the clip ends.

---

## 9. Transitions

Open the **Transitions** tab (under **Video**, hover a tile to watch the transition from one gameplay clip to another) and drag a tile onto a cut; a click alone adds nothing. Or put the playhead on a cut and press:

- `Ctrl+D` for a **cross dissolve** on the picture.
- `Ctrl+Shift+D` for an audio **cross-fade**.
- `Shift+D` for both.

Available: Cross dissolve, Dip to colour, Slide / push, Slide and fade, Wipe, Diagonal wipe, Clock wipe, Iris, Barn door, Blinds, Checkerboard, Pixelate, Zoom, Cross zoom, Whip pan, Spin, Swirl, Ripple, Light fade, Blur dissolve, Glitch, Flash, **Wink** (a lid closes and opens on the next clip), **Stretch** (the picture is pulled into a smear), **Flip** (the clip turns like a card), **Film burn** (a warm light leak across the cut), **Liquid**, **Page turn**, **Shutter**, **Colour split**, **Shake cut**, **Cube**, **Squeeze**, **Heart wipe**, **Star wipe**, **Diamond wipe**, **Dreamy** and **Bounce**. The **search box** at the top of the tab narrows the list. Drop one on a cut, or click the transition on the timeline to change its length and settings in Properties.

**Sound transitions** are under **Audio**; drag one onto a cut between two sounds:

- **Cross-fade:** one sound fades into the other at an even loudness.
- **Straight fade:** a plain linear cross-fade; dips slightly in the middle.
- **Smooth fade:** a slow start and a quick finish on each side.
- **Fade out, fade in:** the first sound ends before the next begins.
- **Muffle sweep:** the first sound goes dull as it leaves, and the next opens up.
- **Echo out:** the first sound echoes away while the next comes in.

**At the start or end of a clip.** A transition does not need a second clip. Drop one on the **start** or the **end** of a clip (or put the playhead near it and press `Ctrl+D`) and the picture comes in from nothing, or goes out to nothing: a dissolve is a fade in or fade out, a wipe or slide reveals or hides the clip, and on a clip above another track whatever lies under it shows through. The same goes for sound: a cross-fade at the start of an audio clip is a fade in, at the end a fade out. Such a transition sits inside the clip (at its start it begins with the clip, at its end it finishes with it), and you change its length by dragging its inner edge or in Properties; the clip's own edge can still be trimmed. It goes away if another clip is put against that edge, because it is then a cut.

---

## 10. Audio

Select a clip with sound and use the **Audio** section of Properties (for voice changers, echo and tone filters see [Sound effects and sound filters](#sound-effects-and-sound-filters)):

- **Volume** (dB) and **pan**, both keyframeable.
- **Fade in** and **fade out**.
- **Ducking:** lower music under speech by a manual threshold.
- **Clean-up and mixing** (noise reduction, noise gate, auto gain, equaliser, compressor and more) are effects: **Effects → Audio → Advanced**.
- On export you can turn on **loudness normalization** (about −14 LUFS), which makes your short as loud as other platform videos.

To add **music** from your own files, import an audio file and drag it to an audio track under your video. The tracks are shown as A1, A2 and so on. For free music and sound effects, use the **Music** tab (next).

### Music and sound effects (the Music tab)

The **Music** tab in the library on the left has one search box. It looks through a free library (Openverse) and, for music, popular songs on Audius. It needs an internet connection but no account.

Only tracks you can use are listed: ones whose artist allows use in a video that earns money, and cutting and mixing (CC0, public domain, CC BY, CC BY-SA). Songs the artist has not allowed anyone to reuse are left out.

1. Choose **Music** or **Sound effects** and type what you want ("upbeat piano", "whoosh").
2. Each card is just the song and who made it. Press the round **play** button to listen. The track downloads once (then it is kept on your computer) and, where the source has one, its outline appears; click the outline to jump around. Starting the timeline stops the preview.
3. **Drag the card onto the timeline** to put the track where you let go, on a free audio track (a new one if needed). Music is set quieter than speech (−14 dB), fades out at the end and is cut where your short ends; a sound effect plays at full level. One **Undo** takes it away again. The **+** on the card adds the track to **My library** only. Hold the pointer over a card to see its length and licence.
4. At the bottom, **Copy credits** copies a line for each track the open short uses, for example `Music: "Title" by Artist (CC BY 4.0) https://…`. Paste it into your video description. Tracks under CC0 or public domain need no credit, but the line is still included so you can see where a track came from.

If a source asks you to slow down you will see "Try again in a minute"; wait a little and search again. Results you have seen are remembered for a day.

---

## 11. Layouts: one or two speakers

For a podcast or reaction video, open the **Layouts** tab in the library on the left. It has two halves, **Layouts** (shown first) and **Presets**, and only one of them is on at a time: choosing a layout takes a preset off, and choosing a preset takes the layout off.

In the **Layouts** half, click a tile to put it on your video (on the clips you have selected, or on all of them):

| Layout | Use it for |
| --- | --- |
| Normal | The picture as it is |
| 2 stacked | Two people, one above the other |
| Face cam + screen | A streamer or screen recording: your camera on top (it starts on the bottom right corner of the picture), the game or screen below |
| 2 side by side | Two people next to each other |
| 3 stacked | Three people, one above the other |
| 1 big + 2 | One person large on top, two below |
| 4 grid | Four people in a 2 × 2 grid |
| Picture in picture | A small window over the main picture |
| Custom | Windows you add, move and shape yourself |

A layout needs a video to go on. A **preset** does not: choose it on a short with no video yet and the canvas switches to it (nothing opens), the space for the video stays blank, and the video you add later is framed by it.

**Drawing frames keeps going until you say you are done.** In **Draw frames** you can add and change as many frames as you like; clicking on the empty preview does not end it. Press **Done drawing** (bottom right of the preview stage) or **Done drawing** in the Layout tab when you are finished. The windows are the round **capsules** below the preview and in the Layout tab: click one to choose which frame you are drawing, **+** adds a window and the bin removes it.

**The Layout tab.** As soon as a clip has a layout, Properties gets a second tab, **Layout**, next to **Properties**. It holds everything about the layout: the big **Draw frames** button, the window capsules, the window's position and size, the arrangement (corner, size, margin, corners, border and shadow) and the background. Everything else about the clip stays in **Properties**.

**Choosing who is where.** After picking a layout the preview shows the whole **source frame** with a frame for each window. Drag each frame over its speaker, **pull a corner or a side (the arrows) to reshape it into any rectangle** and use the **round dot** inside the top left corner to round the corners. The main window can be resized too; when you press the floating **Done drawing** button at the bottom right of the preview, it is fitted into the canvas, bottom aligned, and the space above it is filled with the background. The short instructions at the top go away as soon as you start moving a frame. Changes show in the preview at once and **there is nothing to confirm**. Once you press **Done drawing** the result shows on the canvas; from then on the corners can no longer be rounded, only resized. The picture inside a window is never stretched. The frame just reshapes to match. **Draw frames** in Properties opens this view again.

**Moving the window, or the video inside it.** On the canvas a drag on a window **moves the whole window** (with the picture in it) and the four corner handles of the selected one resize it without changing its shape (the shape is set in **Draw frames**). To move or zoom the **video inside** a window, like in Premiere Pro, **double-click** the window: the whole video shows as a dashed outline and the part the window hides is greyed out around it, so you can see what is cut off. Drag to pan, and pull one of the four **dots beside the window's corners** to zoom. **Click anywhere outside the window** to set it (`Enter` or `Esc` do the same); after that a drag moves the whole window again.

**Stacking the windows.** Like layers in Adobe's apps, the windows in the list under the layout buttons (Main window, Small window, Window 3…) are stacked: the later in the list, the higher it is drawn. **Drag a window along the list** to bring it forward or send it back. The **main window always stays first** (at the bottom) and cannot be moved or covered up by a reorder. Windows keep their places on the canvas; only which one is on top changes (a preset becomes a custom layout).

**Outside the canvas.** A window you have selected shows its border and handles even where it sticks out past the canvas, so you can always grab and resize it. The same goes for the dots while you move the picture inside a window (double-click it).

**Filling what shows behind the windows.** If you move or shrink a window, the background may show. Click the empty space round the preview (the white area) to open the **Canvas** settings in Properties, where **Fill with** (Gaussian blur or Solid colour) applies to every clip, layouts included. Each layout also has its own **Background** setting when you select the clip.

**Arranging the windows.** While editing the frames, drag the **divider** between two windows to change the split. In picture in picture, drag the small window anywhere: it stays where you drop it, unless you drop it close to its corner, which it goes back to (**Snap to corner** in Properties does that too). Dragging a window of the other layouts makes the layout hand-made (shown as "2 stacked (edited)").

**Any shape of window.** Properties lists the windows (**Main window**, then the speakers or sections); click one to work on it. On the preview the selected window has a handle on each corner: drag one to make the window bigger or smaller. Its shape never changes this way, so a circle stays a circle and a rectangle keeps its proportions; to change the shape, use **Draw frames**, where the frames can be pulled into any rectangle and rounded with the round dot (pull it all the way and the frame becomes a perfect circle, whatever shape it was; a window that is a circle stays a perfect circle when you resize it afterwards). While you pull a handle, hold `Alt` to resize from the centre, so the opposite side moves the same distance the other way. On the canvas, `Ctrl` turns the snapping to the frame's edges and centre off.

**Frame sizes.** Every frame starts at the best size for its window: the largest one of the window's shape inside the speaker's share of the picture (several speakers never overlap, and the small window of a picture in picture starts as a small frame at the bottom right, where a face camera usually is). Switching between layouts keeps where each frame is but sizes it again, so frames never get smaller and smaller.

**Reset.** **Reset main window** (or the name of the window you picked) in Properties puts that frame back where its layout has it, with the picture it shows. The circular arrow next to the title **Layout** resets every frame.

**Portrait, landscape and square.** Changing the format (the buttons, or your own width and height) keeps the arrangement and its proportions: it is fitted into the new canvas, bottom aligned, and the layout's background (blur or a colour you choose in Properties) fills the rest. Change back and the original arrangement is exactly as it was. Picking the layout again makes it fill the new canvas. The phone-app **safe zones** (TikTok and the others) are drawn only on a portrait canvas; in landscape and square there is nothing on top of the preview.

**Presets in light or dark.** Every look (X, LinkedIn, Threads, the hook, podcast, news, quote, phone, glow, terminal, YouTube and comment looks) comes in light and dark. The tiles show the light version. Put one on your short and the **Theme** list at the top of Properties swaps it to dark and back, keeping your words.

**Looks.** The Layout section in Properties sets gaps, corner radius, border, shadow, and the **background**: whatever the windows don't cover is filled with a blurred copy of the video, a colour or a gradient.

**Switching speaker at a chosen moment.** Put the playhead where it should change, press the split button in the timeline bar (or `Ctrl+K`), then pick a different layout for the second part. The sound stays continuous.

Window positions can be keyframed.

---

## 12. Masks

A mask limits a clip to a shape, or limits an effect to a shape. Masks follow the clip: if you move or zoom the clip, they go with it.

### Drawing a mask

1. Select a video clip (or put the playhead over one).
2. **Right-click or hold the mask button** in the bar above the timeline and pick a tool (a click uses the last one; the **+** in the **Masks** section of Properties does the same), then draw in the preview:

| Tool | How |
| --- | --- |
| Rectangle | Drag a box. `Shift` makes a square, `Alt` draws from the centre. |
| Rounded rectangle | Same, with rounded corners. |
| Ellipse | Drag an oval. `Shift` makes a circle, `Alt` draws from the centre. |
| Polygon | Click the corners. Click the first point, or press `Enter`, to close it. `Backspace` removes the last point. |
| Pen | Click for a corner, click and drag for a curve. Close it like a polygon. |
| Lasso | Press and draw freehand around the area, then let go. |

`Esc` cancels while drawing. A clip can have up to 8 masks.

### Editing a mask

With a mask selected, the preview shows handles:

- **Drag a point** to move it. **Drag its round handles** to bend the curve (`Alt` moves one side only).
- **Double-click a point** to switch it between smooth and sharp.
- **Alt+click a point** to delete it. `Delete` removes the selected point, or the whole mask if no point is selected. It never removes the clip.
- **Double-click the outline** to add a point.
- **Drag inside** to move the mask, the **corner boxes** to scale it and the **knob** to rotate it (`Shift` snaps to 15°).
- `Esc` steps back out. **Done** leaves mask editing.

### Mask settings

In the Masks section, click a mask's name to edit it. Each mask has an on/off switch.

- **Mode:** Add, Subtract, Intersect, Difference. Masks combine from top to bottom.
- **Invert:** use everything outside the shape.
- **Cut out the clip:** on (default) the clip only shows inside the masks. Off, the whole clip stays and the masks only decide where effects apply.
- **Feather** (soft edge), **Expand** (grow or shrink), **Opacity**, **Scale**, **X**, **Y**, **Rotate**. All can be keyframed.

### Two common recipes

**Blur a face (censor).**
1. Draw an ellipse over the face.
2. Turn **Cut out the clip** off.
3. In Effects, add **Gaussian blur** (or **Pixelate**) and set **Applies to** to **Inside the masks**.

**Spotlight.**
1. Draw a shape around the subject, feather it a little.
2. Turn **Cut out the clip** off.
3. Add a blur and set **Applies to** to **Outside the masks**.

### Making a mask follow a person

1. Draw the mask at the start. Put the playhead on the first frame.
2. Click the **◇** next to **X** (and **Y**) to animate the position.
3. Move the playhead a little, then drag the mask in the preview to follow the person. A keyframe is set each time.
4. Use **Animate shape** / **Key shape** if the outline itself has to change (for example a person turning). Then drag its points at different times.

The app does not track faces automatically yet. The mask follows by the keyframes you set.

### Copy masked area to new layer (pop-out)

Select a mask and click **Copy masked area to new layer** in the Masks section, or right-click the clip and choose it. Set the **Zoom** percentage first if you want more than the default 110%.

The area appears on a new track above the clip, zooming in over about 0.3 seconds, with an outline and a drop shadow. These are ordinary effects, so you can edit or remove any of them. The original clip keeps its other masks.

### Copy and paste masks

- **Copy** copies the shape and settings. **Copy with keyframes** also copies how it moves.
- **Paste** puts a copy on the selected clip (it can be a different clip), starting at the playhead.
- **Duplicate** copies a mask on the same clip.

---

## 13. Templates

A **canvas** (what used to be called a template) is a finished look for your video: a post card, a news bar, a phone with your video inside, with fields you fill in.

**Using one on your video.** Open the **Layouts** tab (its **Presets** half), open the short you want, and click a preset. There is nothing else to press: it **re-frames the short you are editing** and shows in the preview at once, and it takes any layout off. Your clip moves into the preset's window (the video area of a post, the top half of a split and so on) and the card, background and extras are added around it. Nothing is made as a new short and nothing of your clips is lost. The first tile, **None**, is the plain canvas (your video as it is); clicking it takes any preset or layout off and puts the short back as it was. Clicking another preset swaps it.

**The preset in Properties.** When nothing is selected (click an empty part of the preview or the timeline), Properties shows the canvas. With a canvas on, you can change its words, **font**, **text size**, the **margin** round the picture, the **space for the text (lines)**, the **profile picture**, the **Theme** (light or dark) and colours. With **None** you choose what fills the frame round your video: **Gaussian blur** (a blurred copy of the video), **Solid colour** (pick the colour) or **Crop** (the video is enlarged to cover the frame).

**Portrait, landscape and square.** Above the preview, three buttons set the frame of the short: **Portrait** (9:16), **Landscape** (16:9) and **Square** (1:1). The short is exported in that shape, and a canvas is fitted to it: its card and video window are made smaller (never larger) so everything fits with a margin all round and is centred, with the background filling the rest. Switch back anytime.

**As a new short.** **Save current short as template** (under the tiles) keeps a short as a canvas of your own in **My templates**. When the open short has no video yet, clicking a canvas opens a form that makes a new short from it; a canvas that needs a second clip (for example Gameplay split) asks for it too.

**Cards and text.** Everything that is not one of the thirteen looks below (the tweet, Reddit, chat, Instagram and other post cards, quotes, quizzes, rankings, lyrics, hooks and so on) is in the **Graphics** tab as a tile. A tile shows the card on the same dark backdrop as the text styles, and one click puts it on the timeline (see section 7). The gameplay, talking-head and other layout-only templates are no longer shown in the gallery.

**What is in the gallery (13 looks).** They are flat: the text sits straight on the background, with your video under it, 40 px from each side and with rounded corners. Every look has the same settings under its words and colours:

- **Font**: eighteen fonts (Inter, Montserrat, Poppins, Bebas Neue, Playfair Display, Consolas and more); each look starts in its own.
- **Text size**: its main text from 70 % to 130 %.
- **Video corner radius**: from square to round.
- **Profile picture** (the X, LinkedIn, Threads, YouTube Shorts and Comment looks): pick or drop a picture and it covers the avatar in a circle. Without one, the initial on a colour is used.
- **Room for the text (lines)**: moves the video down for longer text.
- **Theme**, **colours** and a **background** picture or colour, where the look has them.

- *Social posts:* **Twitter / X (Light)**, **Twitter / X (Dark)**, **LinkedIn Post (Pro)**, **Threads Minimalist** and **YouTube Shorts Banner**. The **Theme** list in Properties changes light and dark.
- *Viral hooks:* **Viral TikTok / Reel Hook** (badge, handle and a punchy question) and **Viral Comment Spotlight** (a pinned comment above your video).
- *Podcasts:* **Podcast / Studio Show** (show, episode and hosts).
- *Broadcast:* **Breaking News Broadcast** (a news bar and a ticker under the video).
- *Aesthetic & tech:* **Minimalist Cinema Quote**, **Smartphone Mockup Frame**, **Creator Studio Glow** and **Dev / Hacker Terminal**.

(Templates that would use a voiceover or automatic captions work with typed text for now.)

**Making your own.** In the Layouts tab (Presets), **Save current short as template**. New packs can arrive through content updates.

---

## 14. Profiles

A profile stores your brand so every short starts the same: **logo**, **intro**, **outro**, **music**, **fonts**, **colours**, and default texts, plus a preferred shape and template.

- Use the **Profile** menu in the top bar, beside **File** and **Edit**. **No profile** turns it off. The profile manager is in the same menu.
- Create a profile once, add your files, and choose the options. With a profile active, new shorts and templates start with your logo and music and use your colours.
- **Export** a profile to a single **.clipprofile** file and send it to someone. Importing it on their PC gives the same result, files included.

---

## 15. Exporting

Choose **File → Export** (`Ctrl+E`).

- **Which shorts:** tick one, several or **All**. Several shorts go through a **batch queue** that you can watch and cancel.
- **Format:** MP4 (H.264 or H.265), MOV, WebM (VP9 or AV1), GIF, or **audio only**.
- **What to export** (shown when you moved the anchors): the **selected region** (between the anchors) or the **whole timeline**.
- **Presets** for TikTok, Reels, Shorts, X
- **Resolution**, **frame rate** and a **quality** slider with an estimated file size. Or set a **target file size** and the app picks the quality to fit.
- **Cover image:** save a still from your short, for example from the playhead.
- **Loudness normalization** and the **filename pattern** for batches.
- The app uses your **GPU encoder** when it can and falls back to software when it cannot. Exports match the preview.

Finished files go to the export folder shown in the dialog. Change it in **Settings**. Exports are listed in the queue, where **Show in folder** takes you to the file.

---

## 16. Settings, updates and content packs

Open Settings with `Ctrl+,` or **Edit → Settings**. Sections:

- **General:** theme, **Language** (English, Español, हिन्दी, Français or Português: menus, buttons and labels change at once; some long help text stays in English), folders and file names.
- **Performance:** playback and export options, **the most memory the app may use** (a slider from 2 GB up to the memory of your PC, or **Automatic**; it applies the next time the app starts), and the **cache** (see its size, set a limit, clear what the app stores such as thumbnails, converted copies and cleaned audio).
- **Accessibility:** colour-vision modes (**Protanopia**, **Deuteranopia**, **Tritanopia** or **Greys only**). They change how colours look on the whole window, so the colours that are hard to tell apart become easier; your videos and exports are not changed. Also **Interface size** (90% to 150%), **High contrast**, **Roomy controls**, **Reduce motion** and a **Strong focus outline**. They apply at once.
- **Updates:** one **Check for updates** button looks at the app, the link tools (the helpers used to import from a link) and the presets, looks and safe zones together. If something is new it tells you which, and you can update each one on its own or press **Update everything**. A background check can be switched off, and there is a Stable / Beta channel.
- **About:** version, and the **logs folder** and diagnostics for when something goes wrong.

**Help → System info** shows your Windows version, processor, memory, graphics card, screens and free disk space, with a **Copy** button to paste into a message when you ask for help. It never includes your name, files or folders.

**App updates.** The installed app updates itself from GitHub Releases. You are told when a new version is ready.

**Content packs.** Safe-zone overlays, text presets, effect presets, colour looks and templates arrive as small packs, without a new app version. They are checked for a matching fingerprint before use.

---

## 17. Keyboard shortcuts

Press `?` or `F1` in the app for the live list. Click any shortcut in that list to change it. The same list is in **Help → Keyboard shortcuts**.

**Project:** `Ctrl+N` new · `Ctrl+O` open · `Ctrl+S` save · `Ctrl+Shift+S` save as · `Ctrl+I` import · `Ctrl+U` add media or paste a link · `Ctrl+E` export

**Playback:** `Space` play/pause · `K` pause · `←` `→` one frame · `Shift+←` `Shift+→` one second · `↑` `↓` previous / next cut · `Home` `End` start / end

**Source:** `Shift+1` Source mode · `Shift+2` Editor mode · `I` `O` mark In / Out · `Ctrl+Shift+N` create a short from In–Out · `,` insert · `.` overwrite

**Editing:** `Ctrl+Z` undo · `Ctrl+Y` or `Ctrl+Shift+Z` redo · `Ctrl+K` split · `Ctrl+L` link / unlink · `Ctrl+A` select all · `Ctrl+C` `Ctrl+X` `Ctrl+V` copy, cut, paste · `Delete` delete · `Shift+Delete` ripple delete · `Esc` clear selection

**Tools:** `V` select · `C` razor · `B` ripple edit · `N` rolling edit · `S` snapping

**Markers and transitions:** `M` add marker · `Shift+M` next marker · `Ctrl+Shift+M` previous marker · `Ctrl+D` cross dissolve · `Ctrl+Shift+D` audio cross-fade · `Shift+D` both

**Timeline view:** `=` zoom in · `-` zoom out · `\` or `Shift+Z` fit

**While editing a mask:** `Enter` close the shape · `Backspace` remove the last point · `Delete` remove the point or mask · `Esc` cancel, then step back, then leave

---

## 18. Tips and troubleshooting

- **A sensible first short:** import a long video, mark a 30 to 60 second part in Source, Create short, add a hook title from the Text tab, a **Zoom punch-in** on the second half, a `Ctrl+D` dissolve at any cut, music underneath, and export with the TikTok preset.
- **Preview stutters:** lower the playback quality above the preview (1/2 or 1/4). Export is unaffected.
- **Is my PC fast enough?** Open **Help > System info** to see your processor, memory and graphics card. If the preview stutters, lower the playback quality above the preview; exports are always full quality.
- **A clip shows a red striped pattern:** its source file is missing or moved. Use **Relink: find the file** on the item in My library to point the app at it again.
- **Seeking is slow on a clip:** the app converts difficult files in the background. Wait for its badge to finish.
- **A mask hides the whole clip:** the masks are set to **Cut out the clip**. If you only wanted to limit an effect, turn it off.
- **An effect on a masked clip does nothing:** check **Applies to** (whole clip, inside or outside) and that the mask is switched on.
- **Delete removed my mask, not my clip:** that is intended while a mask is being edited. Press `Esc` to leave mask editing first.
- **Something broke:** Settings → About has **Open logs folder**. Send the log with your report.

**Not in yet (coming later):** automatic captions, AI voiceover, automatic speaker and face following, music search and the Stage 3 AI features. See `docs/ROADMAP.md`.
