# The Clipper: Staged Roadmap

> Companion to [SPEC.md](SPEC.md). Status: **draft for approval**, 2026-12-05.

Each stage ends with a release that is **usable on its own** and goes to friends through the app's own auto-update. Nobody reinstalls between stages. The installer and auto-update are built first, in Stage 0, so every later feature ships the same way.

```
Stage 0 ─► Stage 1 ──────────────► Stage 2 ──────────────────────► Stage 3 ────────────────────► v1.0
Foundations  Core editor             Layouts, masks,                AI, voice & music
& spikes     v0.1 · v0.2 · v0.3      templates, profiles            v0.7 · v0.8 · v0.9
(v0.0.x)                             v0.4 · v0.5 · v0.6
```

No calendar dates on purpose. Each milestone has **exit criteria** instead. It's done when those pass, not when time runs out.

---

## Stage 0: Foundations & technical spikes (v0.0.x, internal)

**Goal:** prove the risky parts work on a basic laptop before building on them, and get the update pipeline running.

**Build**
- Monorepo (npm workspaces) with the package layout from SPEC §8.4. TypeScript strict mode, lint/format, Vitest.
- Electron skeleton with security defaults (context isolation, sandbox, typed preload IPC, CSP).
- Design tokens and **dark + light themes**, base components (buttons, panels, inputs, sliders, tabs, menus).
- **Installer + auto-update end to end:** GitHub Actions builds `Setup.exe` → publishes to GitHub Releases → install v0.0.1 → publish v0.0.2 → the installed app updates itself.
- Local logs and crash dumps; "Open logs folder".

**Spikes (measured, written up as decision records in `docs/adr/`)**
1. **Ingest:** ffprobe → classify → remux / optimize / VFR conform on 10 real files of different formats.
2. **Playback:** Mediabunny (vs mp4box.js) + WebCodecs + WebGL2 compositor playing 3 layered 1080p streams with text.
3. **Export through the compositor:** 60 s 1080×1920 30 fps short with GPU encode, compared with the FFmpeg-encode fallback.
4. **Frame-accurate seek** and audio/video sync over a 1-hour source.
5. **Openverse:** confirm anonymous rate limits and audio download behaviour.

**Exit criteria** (results: [ADR 0002](adr/0002-stage0-spike-results.md))
- [x] A v0.0.2 update installs itself on a machine that has v0.0.1. *(local feed via `npm run test:update`; repeat on GitHub Releases once the repo exists)*
- [x] Preview holds **30 fps** with 3 layers + text on an integrated-GPU laptop. *(29.9 fps, 0 dropped, Radeon 780M)*
- [x] Export runs at **≥ 1× real time** for 1080×1920 30 fps (or a documented fallback that does). *(4.1× integrated, 9× RTX)*
- [x] Seek to any frame < 150 ms; no audio drift over 1 hour. *(seek passes with ≤ 2 s keyframe spacing; long-GOP sources get a seek copy; drift measured in Stage 1: none at 59:00, [ADR 0003](adr/0003-v0.1-editor.md))*
- [~] All 10 test files import and play. *(22 synthetic files across 20 formats pass; your real footage still to test)*

---

## Stage 1: Core editor (v0.1 → v0.3)

### v0.1 "Cut": make and export a basic short
Built; decisions and measurements in [ADR 0003](adr/0003-v0.1-editor.md). `npm run e2e` checks the main flow end to end.
- [x] Projects: new / open / save / recent, **autosave + crash recovery**, `.clipper` file with schema version.
- [x] **Local import** with the ingest pipeline (status badges, background optimizing, thumbnails, waveforms, cache management). Also drag and drop from Explorer. Each file shows a real percentage and can be cancelled on its own (or **Cancel all**); a cancelled import leaves nothing in the cache. `npm run e2e -- --import-only` covers it.
- [x] Media library; **Shorts list** (multiple shorts per project; any short uses any source).
- [x] **Source mode:** scrub, In/Out, *Create short from selection*, *Add to current short* (req #9).
- [x] **Timeline:** video/audio tracks, move/trim/split (`Ctrl+K`), razor, delete/ripple delete, **link/unlink** (`Ctrl+L`), snapping (`S`), zoom, multi-select, copy/paste, undo/redo (req #3). *(drag interactions still need hands-on testing; the e2e run doesn't drag)*
- [x] **Preview:** canvas presets (9:16 / 1:1 / 4:5 / 16:9), transform/crop handles, smart guides, **safe-zone overlays**, playback quality (req #4).
- [x] **Inspector:** Transform, Fit (fill / fit / blur-fill), Audio volume (req #5).
- [x] **Export:** MP4 H.264 + AAC, 1080p / 720p, quality slider with size estimate (req #13, basic).

**Exit:** from a 1-hour local podcast, make three 30–60 s shorts and export them; exports match the preview (golden-frame tests pass).
- [~] Passes on a synthetic 1-hour file: three shorts from its start, middle and end exported in sync; golden frame 1.02/255; preview keeps sync at 59:00. *(repeat with a real podcast)*

### v0.2 "Style": text, effects, transitions
Built; decisions and measurements in [ADR 0004](adr/0004-v0.2-style.md).
- [x] **Text:** presets library, placement presets, full styling, highlighted words, animations, save-as-preset, bundled fonts (req #14).
- [x] **Keyframes** in the Inspector for transform, opacity, crop, volume, pan and every effect parameter; keyframe markers on clips; the canvas handles set keyframes on animated properties. *(text style values such as size and colours aren't keyframed: text moves through its Transform and its animations)*
- [x] **Effects:** Gaussian/motion blur, fades, dip to colour, zoom punch-in, Ken Burns, shake, colour adjust, LUT filter presets, vignette, sharpen, grain, glitch/RGB split, flash, speed + freeze frame; effect stacks and presets (req #10). *(speed changes pitch; no time-stretch yet)*
- [x] **Transitions:** cross dissolve (default, `Ctrl+D`), dip, slide/push, wipe, zoom, whip pan, spin, blur dissolve, glitch, flash.
- [x] **Audio:** volume keyframes, fades, cross-fade, pan, manual-threshold ducking, noise reduction (cleaned audio copy), loudness normalization on export (−14 LUFS, −1 dBTP).
- [x] Timeline: markers, ripple edit (B) and rolling edit (N) tools. *(drags need hands-on testing; the e2e run doesn't drag)*
- [x] Effect and transition **registries** in place (SPEC §9.2). The Inspector builds its controls from parameter schemas.

**Exit:** recreate a typical "hook text + zoom punch-ins + cross dissolves + music" short entirely in the app; golden-frame tests cover every effect and transition.
- [x] `npm run e2e` builds that short through the app (hook title from the text library, punch-in, `Ctrl+D` dissolve, fades, music on A2) and exports it; 58 golden frames cover every effect, every video transition and every text animation. *(make one by hand with real footage too)*

### v0.3 "Ship": links, full export, polish
Built; decisions and measurements in [ADR 0005](adr/0005-v0.3-ship.md).
- [x] **Link import:** YouTube, Twitch, Kick. Section download, quality choice, YouTube heatmap/chapters saved, download queue, rights notice (req #2). *(e2e covers a YouTube section; Twitch and Kick need a hands-on try)*
- [x] **Tools manager:** yt-dlp + Deno downloaded on first use, checksum-verified, weekly auto-update, "Update now".
- [x] **Full export:** MP4 (H.264/H.265), MOV, WebM (VP9/AV1), GIF, audio-only; platform presets; resolution/fps; **target file size**; GPU encoder auto-detect with software fallback; cover image; **batch export queue** with filename patterns (req #13).
- [x] **Content-pack loader** (SPEC §9.4): safe-zone overlays, text/effect presets and LUTs now update without an app release. *(see [content/README.md](../content/README.md) for publishing a pack update)*
- [x] Settings screen (general, performance, cache, tools, updates, diagnostics).
- [x] UX polish pass on both themes; keyboard shortcut reference sheet (`?` or `F1`).

**Exit:** a friend installs from `Setup.exe`, imports a YouTube section, makes a short and batch-exports it. All without help.
- [~] `npm run e2e -- --link` does it through the app: imports a 20 s YouTube section, makes shorts and batch-exports them. *(the friend test needs a published v0.3.0 installer)*

---

## Stage 2: Layouts, masks, templates, profiles (v0.4 → v0.6)

### v0.4 "Layouts": speaker modes (req #7)
Built; decisions in [ADR 0006](adr/0006-v0.4-layouts.md).

- [x] **Layout clips:** 1 speaker, 2 speakers (stacked / side by side, split ratio, divider), picture-in-picture (corners, size, rounded, border, shadow), 3/4 grid, custom.
- [x] Draw **source rectangles** on the source frame; arrange **destination regions** on the canvas.
- [x] Background fill (blur / colour / gradient; an image or video goes on a track below with background "None"). Keyframeable regions.
- [x] **Layout switching** by splitting a layout clip and changing its mode.
- [x] Chroma key effect (for green-screen layouts).

- [x] **Frames of any shape** (see [ADR 0011](adr/0011-frames-and-text.md)): the picture-in-picture window can be dragged anywhere, stretched by an edge to any rectangle, rounded by a corner handle up to a circle, with Rectangle / Rounded / Circle buttons; the background fill is blur, colour or gradient.

**Exit:** a two-person podcast short that switches between 2-speaker and 1-speaker layouts at chosen moments.
- [x] `npm run e2e` does it through the UI: stacks two speakers, drags a rectangle and the divider, splits, switches to one speaker, exports and checks the pixels.

### v0.5 "Masks" (req #6)
Built (after v0.6, so the app that has it is 0.7.0); decisions in [ADR 0008](adr/0008-v0.5-masks.md).

- [x] Pen (Bézier), rectangle, rounded rectangle, ellipse, polygon, lasso, drawn and edited in the preview.
- [x] Feather, expansion, opacity, invert, multi-mask modes (add/subtract/intersect/difference).
- [x] **Keyframed** mask path and transform.
- [x] Effects **inside or outside** a mask (spotlight blur, censor blur); new Pixelate, Outline and Drop shadow effects.
- [x] **Copy masked area to new layer** (pop-out with default style) and **copy/paste mask shapes** (with or without keyframes).

**Exit:** a gameplay short with an animated pop-out zoom on a detail, plus a blurred-out face that follows the person with keyframes.
- [x] `npm run e2e -- --masks-only` does it through the app: draws a mask with the mouse, limits a blur to it, moves it by keyframes and measures the effect follow it in rendered frames, copies the area to a new layer with a zoom, outline and shadow, and exports. *(tracking a face automatically is not part of v1; the mask follows by keyframes)*

### v0.6 "Templates & Profiles" (req #8, #12)
Built; decisions in [ADR 0007](adr/0007-v0.6-templates-profiles.md).

- [x] **Template engine:** slots (video, image, text, audio, layout regions, post-card data), "fill slots" flow, save any short as a template.
- [x] **Gallery** with animated thumbnails, categories, search, favourites.
- [x] **All v1 templates** (SPEC §6.10): post cards (tweet/X, Reddit story, comment reply, chat story), gameplay & streamer, talking & podcast, text-driven (text story, facts, quote, top-N, tier list, would-you-rather, quiz with timer, POV, meme, lyric captions).
  - Templates that use voiceover or auto captions work with typed text in this stage. Stage 3 adds the AI voice and automatic captions to them.
- [x] **Template packs** delivered through content updates.
- [x] **Profiles:** everything listed in SPEC §6.11, profile switcher, **Replace media** keeping all settings, `.clipprofile` export/import.
- [x] Customizable keyboard shortcuts.
- [x] **Text templates straight onto the timeline** (no video asked for), "Text only" for the others, a **Custom text** button, 10 more fonts in groups, italic and underline ([ADR 0011](adr/0011-frames-and-text.md)).

**Exit:** set up a profile once, then produce three new shorts from three new videos by only swapping media; send the profile file to a friend and get an identical result on their PC.
- [x] **Posts with your video inside**: X, Instagram, Threads and LinkedIn post cards (light and dark) with a picture or video area; the video sits in a window on the card, whose place is fixed by "room for the text (lines)" (`core/post-cards.ts`, a test keeps the templates and the drawing in step). The play controls moved under the preview, and **Custom text** became the first tile of the Text tab.
- [x] **Templates re-frame the short you are editing** (like a theme): the clip goes into the template's window and the card, background and extras are added around it, with a switch to take it off and fields to edit in the panel (`core/template-frame.ts`). The text cards moved to the **Text** tab as tiles.
- [x] **Nine more frame templates**: Viral hook, Podcast studio, Breaking news, Cinema quote, Phone mockup, Creator glow, Dev terminal, YouTube Shorts banner and Comment spotlight, built like the post templates (fixed text lines, so the video window sits exactly on the card; a test checks all 17). New Broadcast and Aesthetic categories.
- [x] **The gallery is the same thirteen looks as YIZERGE**: Twitter / X (Light, Dark), LinkedIn, Threads, Viral hook, Podcast, Breaking news, Cinema quote, Phone mockup, Creator glow, Dev terminal, YouTube Shorts and Comment spotlight, drawn flat on the background. Every other template moved to the **Text** tab as a card (the layout-only ones are hidden).
- [x] **Settings for each look**: a font, a text size, the video's corner radius and a profile picture (a circle laid over the avatar), 40 px margins beside the video, and the Text tab now lists the text styles first with the cards and stories under them on the same backdrop.
- [x] **Templates became presets in the Layouts tab**: the tab is **Layouts** with two halves, **Presets** (no search, no buttons on the tiles, **None** first); settings (words, font, margin, spacing, profile picture; for None, a blur or colour fill) are in the Inspector when nothing is selected.
- [x] **Portrait, landscape and square buttons** above the preview change the short's real output size, and a canvas is fitted to each shape.
- [x] **Layouts tab, two halves** (Presets | Layouts): Normal, 2 stacked, 3 stacked and Picture in picture; only one of a preset and a layout is on at a time. Frames are placed on the preview with nothing to confirm, **Reset frame** / reset layout in the Inspector, Custom and the Shape buttons are gone (shapes come from the on-canvas handles), and changing the format draws the windows again so they never break in 1:1 or landscape. The mask section is not shown for clips a preset frames.
- [x] **Layouts, round two**: no filter chips over the presets; Custom and 2 side by side are tiles again; a layout opens the draw-speakers screen where a corner pulls a frame into any rectangle (Shift keeps the proportions) and Rectangle / Square / Circle make it that shape; a drag on the canvas moves the picture inside a window and **double-click** opens the frames for editing (handles, round dot, divider) until Done; safe-zone icons only on a portrait canvas; the main picture of a picture in picture grows back to the whole video when the canvas gets wider; a preset on a short with no video opens no dialog, switches the canvas and frames the video added later.
- [x] **Faster, honest imports**: the stages of an import (waveform, thumbnails, conversion) run side by side, each reports real progress (waveform by bytes read, thumbnails and conversion by ffmpeg's own progress) so the bar no longer sticks at 62 %, thumbnails are read from keyframes where that is accurate enough, and conversions try the GPU encoder first and fall back to the CPU one.
- [x] **Anchors keep your clips**: the parts outside are greyed out and skipped on playback, and Export asks for the selected region or the whole timeline. A scroll bar with an overview sits under the timeline.
- [x] **Reframing**: windows can be a rectangle, square, rounded or circle (by their on-canvas handles); Main window and speakers are picked in the Inspector; changes show live with Redraw frames and Reset, with nothing to confirm.
- [x] **Saved text styles**: the Text tab has Presets and Saved (save the selected text's style, delete it again).
- [x] **Bigger library, with search**: 23 more effects (zoom blur, tilt-shift, glow, VHS, halftone, wave, swirl, mirror, kaleidoscope…) and 12 more transitions (iris, clock wipe, barn door, blinds, checkerboard, pixelate, ripple…), all with golden frames; the Effects and Transitions tabs have a search box.
- [x] **Timeline handles**: draggable start and end **anchors** (with their times) cut the short; the playhead has a large flag to click, hold and drag, which keeps its grab point and scrolls the timeline at the edges.
- [x] `npm run e2e -- --templates-only` does it through the app: a profile with logo and music, three shorts from three videos that differ only in media, the logo in an exported frame, and a `.clipprofile` that imports back with identical files. The same file on a second PC is covered at the store level (pack on one root, unpack on another).

---

## Stage 3: AI, voice & music (v0.7 → v1.0)

### v0.7 "Captions"
- **AI model manager:** download on first use, checksum, sizes, delete; GPU (Vulkan/DirectML) with CPU fallback.
- **Transcription** (whisper.cpp, Fast / Balanced / Accurate), cached per source, ~100 languages.
- **Transcript view** in Source mode: click to seek, select text to set In/Out.
- **Auto captions:** caption track, style gallery, word-by-word animation, keyword highlight, optional emoji, caption editor, SRT/VTT export.
- Story/audiogram/lyric templates switch to automatic captions.

**Exit:** captions on a 60 s short in under a minute of user effort; ≥ 95% words correct on clear English speech; editing a word keeps timing.

### v0.8 "Smart edit"
- **Silence removal** (voice detection) and **filler-word removal** with review-before-apply.
- Auto-ducking driven by voice detection.
- **Face detection & tracking** → pre-filled speaker regions, **auto-follow (auto-reframe)** for 16:9 → 9:16.
- **Active-speaker estimate** → *Suggest layout switches* (ghost segments to accept/reject).

**Exit:** a raw 2-person podcast clip becomes a reframed, layout-switching, tightened short with no manual rectangles; filler detection catches most "um/uh" on test footage (measured).

### v0.9 "Find, voice & music"
- **Best-moments finder:** candidate clips scored on speech energy, excitement, laughter/applause, hook phrases, scene changes, faces and YouTube "most replayed" data; ranked list with reasons; one-click create. Scorer is a plug-in so a cloud AI can be added later.
- **Offline AI voices** (Kokoro default; Piper optional): voice picker, speed/pitch, word timings feed captions; wired into Reddit story, text story, facts and chat story templates.
- **Music & SFX browser (Openverse):** search, music/SFX categories, licence filter (commercial-safe by default), mood collections via content packs, preview, cache, **automatic credits** (req #11). **Built** (see [ADR 0009](adr/0009-v0.9-music-sfx.md) and, for the trending-songs source, [ADR 0010](adr/0010-trending-songs.md)); the finder and the voices wait for v0.7.

> Music is small and doesn't depend on the AI work. It can move earlier, e.g. into v0.3, if you want it sooner.

**Exit:** from a 1-hour video, the finder's top 10 suggestions include moments you'd actually clip; a Reddit-story short is made end to end with AI voice and auto captions; credits are copied for the description.

### v1.0 "Release"
- Performance pass against SPEC §10 targets on a basic laptop.
- Beta channel bug bash with friends; fix everything marked blocker.
- Onboarding: first-run tour, sample project, help tooltips.
- README / download page with install instructions (including the SmartScreen "Run anyway" step).
- Open-source licences screen and notices.

**Exit:** all SPEC §10 targets met; no known crash or data-loss bugs; friends complete the main workflow unaided.

---

## After v1.0: backlog (rough priority)

1. Automatic mask / subject tracking
2. AI background removal (no green screen needed)
3. Cloud AI plug-in (better best-moments, translation) once an API key is available
4. Code signing (removes the SmartScreen warning)
5. Direct upload to YouTube, then TikTok / Instagram
6. Speed ramps, reverse, stabilization
7. More link sites (TikTok, Instagram, X, Vimeo, Facebook)
8. Opt-in crash reporting service
9. Project packaging (collect all media into one folder/zip)
10. UI translations
11. Licensing/payments, if it ever goes public or paid
12. macOS build

---

## How each release is done

- **Definition of done:** feature works in both themes; unit tests and golden-frame tests added; any schema change has a migration with a test; spec updated if behaviour changed; changelog entry written.
- **Release flow:** merge → CI builds and tests → beta release → you (and friends on beta) try it → promote to stable.
- **Feedback:** each release adds a "What's new" dialog and a "Send feedback" link (opens a prefilled GitHub issue or email draft; nothing is sent automatically).

## Needed from you before Stage 0

1. **GitHub account** and a repository for the code and releases (public is simplest for auto-update).
2. **Test footage:** a two-person podcast clip, gameplay with a facecam, a phone recording, and anything in an unusual format you have.
3. **The PC you'll test on:** if it's different from the "basic laptop" target, its CPU/GPU/RAM.
4. Node.js LTS and Git on this PC (npm comes with Node).
5. The app name can wait, but before v0.3 (the first friends release) is ideal.
