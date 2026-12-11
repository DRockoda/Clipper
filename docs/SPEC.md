# The Clipper: Product & Technical Spec

> Working name. The final name is still open (see [Open items](#16-open-items)).
> Status: **draft for approval**, 2026-12-05. Staging and milestones live in [ROADMAP.md](ROADMAP.md).

---

## 1. What we're building

A Windows desktop app, installed from a `Setup.exe`, for turning long videos into vertical shorts and reels for TikTok, Instagram Reels and YouTube Shorts.

You load one or more long videos (local files, or YouTube / Twitch / Kick links), pick the moments you want, arrange them with layouts, text, captions, masks and effects, and export many shorts at once. Profiles remember your whole setup, so the next batch takes only swapping in new videos.

**Principles**

1. **Easy by default, powerful when needed.** Presets and templates get a good short in a few clicks. The timeline, keyframes and masks are there when you want control.
2. **What you see is what you export.** The preview and the export use the same rendering engine, so they never drift apart.
3. **Offline and free to run.** All AI runs on the user's PC. No accounts, API keys or servers in v1.
4. **Easy to grow.** Features are self-contained modules. Templates, styles and presets are downloadable data, so new ones ship without reinstalling. The app updates itself.

## 2. Audience & constraints

| Decision | Value |
|---|---|
| Audience | The owner and friends. Free, no accounts or license keys. Code structured so licensing can be added later. |
| Platform | Windows 10/11 64-bit. Other platforms are not planned, but nothing Windows-only goes into core code. |
| Minimum PC | Basic laptop: integrated graphics, 8 GB RAM, 4-core CPU. Must edit 1080p smoothly. 4K works through preview copies. |
| Network | Needed only for link import, music search, model/tool downloads and updates. Editing and export work offline. |
| UI language | English, with all strings in translation files so other languages can be added. |
| Theme | Dark and light from v1, plus "follow Windows". |
| Code signing | Not in v1 (users click "More info → Run anyway"). The build pipeline has a switch to turn signing on later. |

## 3. Requirements traceability

Each of the original 14 requirements, and where it is specified:

| # | Requirement | Section |
|---|---|---|
| 1 | Support most video and audio types | [6.1](#61-importing-media-req-1-2) |
| 2 | YouTube URL or local files | [6.1](#61-importing-media-req-1-2) |
| 3 | Clean timeline, separate video/audio, link/unlink | [6.3](#63-timeline-req-3) |
| 4 | Clean preview panel | [6.4](#64-preview-panel-req-4) |
| 5 | Right vertical panel for all options | [5](#5-ui-layout), [6.5](#65-inspector-right-panel-req-5) |
| 6 | Masking: pen tool, shapes, pop-out, copy | [6.7](#67-masks-req-6) |
| 7 | Speaker modes: PiP, 1-speaker, 2-speaker, custom | [6.6](#66-speaker-layouts-req-7) |
| 8 | Reel templates (tweet, X post, gameplay, more) | [6.10](#610-templates-req-8) |
| 9 | Pick start/end of a reel from a long video | [6.2](#62-projects-sources-and-picking-moments-req-9) |
| 10 | Popular effects (blur, fades, …) | [6.8](#68-effects-and-transitions-req-10) |
| 11 | Popular music library that auto-updates | [6.13](#613-music--sound-effects-req-11) |
| 12 | Profiles that remember settings | [6.11](#611-profiles-req-12) |
| 13 | Export in popular formats with quality/size | [6.14](#614-export-req-13) |
| 14 | Text with presets and free placement | [6.9](#69-text-req-14) |
| + | Auto captions, auto-reframe, silence/filler removal, best-moments finder, AI voiceover | [7](#7-ai-features-all-local) |

---

## 4. Glossary

- **Source**: a long video or audio file imported into a project.
- **Short**: one vertical output video. A project contains many shorts.
- **Track / clip**: timeline rows and the pieces on them.
- **Layout clip**: a special clip that shows one or more regions of a source, such as two speakers stacked (see 6.6).
- **Slot**: a placeholder in a template ("drop gameplay here", "post text").
- **Profile**: a saved setup (template, styles, brand assets, export settings) applied to new shorts.
- **Optimized media / proxy**: copies of a source made in the background so the preview can play anything smoothly. Export always reads the best available full-quality version.

---

## 5. UI layout

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  ☰  Project name ▾    ↶ ↷        Profile: [My Podcast ▾]      ◐   [ Export ▾ ]│  top bar
├───────────────┬──────────────────────────────────────────┬───────────────────┤
│ LIBRARY       │                                          │ INSPECTOR         │
│ [Media]       │                                          │ (context-aware)   │
│ [Shorts]      │          PREVIEW (9:16 canvas)           │                   │
│ [Templates]   │      safe-zone overlay · handles         │ Transform         │
│ [Text]        │                                          │ Layout / Mode     │
│ [Captions]    │                                          │ Mask              │
│ [Music & SFX] │   ◀◀  ▶  ▶▶   00:12.40 / 00:45.00   [⛶]  │ Effects           │
│ [Effects]     │   Source | Short    Fit ▾   Safe zones ▾ │ Text / Captions   │
│               │                                          │ Audio · Speed     │
├───────────────┴──────────────────────────────────────────┴───────────────────┤
│ TIMELINE   ▸ tools: Select(V) Razor(C) Ripple(B) Roll(N) │ Snap(S) Link │ zoom ─●─ │
│  V3 ▕ text  ▕▔▔▔▔▔▕                                                          │
│  V2 ▕ overlay       ▕▔▔▔▔▔▔▔▔▕                                               │
│  V1 ▕▔▔▔▔ clip ▔▔▔▔▕⧓▕▔▔▔▔ clip ▔▔▔▔▔▕   (⧓ = transition)                      │
│  A1 ▕∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿▕∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿▕                                        │
│  A2 ▕ music ∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿▕                                   │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Left, Library:** where things come from (media, shorts in this project, templates, text presets, caption styles, music, effects/transitions). Drag onto the timeline or preview.
- **Center, Preview:** shows the current short, or a source in **Source mode** for picking moments.
- **Right, Inspector:** every option for whatever is selected. With nothing selected, it shows the short's settings (canvas size, fps, background, export defaults).
- **Bottom, Timeline:** Premiere-style multi-track editing.
- All panels are resizable and collapsible. The layout persists per user.
- **Visual style:** minimal, plenty of spacing, one accent colour, consistent 8px grid, subtle motion, and a clear visible focus state for keyboard users. Theme tokens are shared by both themes.

---

## 6. Features

### 6.1 Importing media (req #1, #2)

**Local files:** drag and drop, file picker, or a whole folder.

| Kind | Containers / formats | Codecs |
|---|---|---|
| Video | MP4, MOV, MKV, WebM, AVI, WMV, FLV, M4V, MPG/MPEG, TS/MTS/M2TS, 3GP, OGV, MXF | H.264, H.265/HEVC, AV1, VP8/VP9, ProRes, DNxHD/HR, MPEG-2/4, Xvid/DivX, WMV/VC-1, and anything else FFmpeg decodes |
| Audio | MP3, WAV, AAC/M4A, FLAC, OGG/Opus, WMA, AIFF, AC3/E-AC3, ALAC | |
| Images | PNG, JPG, WebP, GIF (animated), BMP, TIFF | (HEIC later) |

**How "everything plays" works (the ingest pipeline):**

1. `ffprobe` reads the file: streams, codecs, resolution, fps, duration, rotation, whether the frame rate is variable.
2. The file is sorted into one of four cases:
   - **Plays natively** (H.264/HEVC/AV1/VP9 in MP4/MOV/WebM): used as is.
   - **Good codec, unsupported container** (e.g. H.264 in MKV/AVI/FLV): **lossless remux** to MP4, which takes seconds.
   - **Unsupported codec** (ProRes, DNxHD, MPEG-2, WMV…): background transcode to visually lossless H.264 "optimized media".
   - **Variable frame rate** (common in phone and OBS recordings): conformed to constant frame rate during optimization, to prevent audio drifting out of sync.
3. **Proxies (optional):** for sources above 1080p, or when the user turns on "Smooth preview", a light 720p/1080p copy is used for the preview only.
4. **Derived data, generated in the background and cached:** thumbnail filmstrip, audio waveform peaks, and later the transcript, face tracks and scene cuts.
5. Each item shows a status badge (Analyzing → Optimizing 42% → Ready). You can start working while it processes.

Cached files live in `%LOCALAPPDATA%\TheClipper\cache`, keyed by a file fingerprint. Settings has a size limit, automatic cleanup of the oldest files, and a "Clear cache" button.

**Links (YouTube, Twitch, Kick):**
- A "paste a link" field in the Add media popup of My library (the **+**).
- Shows the title, duration and thumbnail, plus quality options (Best / 1080p / 720p / audio only).
- **Download only a section** (e.g. 1:02:00–1:10:00 of a 4-hour stream), so you don't have to download the whole thing.
- For YouTube, the "most replayed" heatmap and chapters are saved when available. They feed the best-moments finder.
- Downloads run in a queue with progress, pause/cancel and retry.
- A one-time notice: "Only download content you own or have permission to use."
- Uses **yt-dlp** with a JavaScript runtime (**Deno**), which yt-dlp needs for YouTube since late 2025. Both are downloaded on first use of link import, keeping the installer small, and update on their own schedule. See [9.3](#93-tools-updates-yt-dlp-deno-ffmpeg).

### 6.2 Projects, sources and picking moments (req #9)

- **A project** (`.clipper` file) holds **many sources** and **many shorts**. Any short can use footage from any source.
- **Shorts list** (Library → Shorts): create, duplicate, rename, reorder, colour-tag, and select several for batch export.
- **Source mode** in the preview, for picking moments from a long video:
  - a scrub bar with a waveform and the YouTube heatmap when available
  - In (`I`) / Out (`O`) points
  - **transcript view**: once captions are generated, click a word to jump there, or drag-select text to set In/Out
  - scene-cut markers
  - "**Create short from selection**": makes a new short from the range, applying the active profile
  - "Add to current short": inserts the range at the playhead
- **Best-moments suggestions** (Stage 3) appear as a ranked list. Each has a score, a short reason ("high energy, laughter, strong hook") and one-click "Create short".

### 6.3 Timeline (req #3)

Premiere-style: free placement, with **light snapping** instead of forced magnetism.

- **Tracks:** unlimited video tracks (V1…Vn, higher tracks draw on top) and audio tracks (A1…An). Text, captions and layout clips live on video tracks. Tracks can be added, removed, renamed, locked, muted, soloed or hidden, and their height changed.
- **Clips:** move, trim, split, delete, copy/paste, duplicate (Alt-drag), multi-select (box and Ctrl/Shift-click), colour label.
- **Link / unlink:** video and its audio import linked and move or trim together. `Ctrl+L` unlinks or relinks. Alt-click selects just one side. Out-of-sync offsets are shown on the clip ("−12f").
- **Edit tools:** Select (V), Razor (C), Ripple edit (B), Rolling edit (N). Split at playhead (`Ctrl+K`). Ripple delete (`Shift+Delete`). A "Close gaps" command.
- **Snapping** (`S` toggles) to the playhead, clip edges, markers and In/Out points. A snap line shows what it snapped to.
- **Zoom:** `Ctrl+scroll`, `+`/`−`, a zoom slider, `\` to fit the whole short. Zooms down to single frames.
- **Transitions between clips:** drag from Library → Effects onto a cut, or `Ctrl+D` for the default (cross dissolve). Drag its edges to change the duration. See 6.8.
- **Visuals:** a thumbnail filmstrip on video clips, waveforms on audio clips, keyframe markers on clips, and badges for clips with effects, masks or speed changes.
- **Markers** (`M`) with names and colours.
- **Undo/redo** without limit within a session (`Ctrl+Z` / `Ctrl+Shift+Z`), plus a history panel.
- **Autosave** every 30 seconds and on idle. Crash recovery restores unsaved work. The last 20 autosaves are kept.
- **Playback:** `Space`, `J/K/L` shuttle, `←/→` frame step, `Shift+←/→` 5 frames, `Home/End`.
- All shortcuts follow Premiere's defaults where they exist, and can be customized (Stage 2+).

### 6.4 Preview panel (req #4)

- The canvas shows the short at its aspect ratio (default 9:16, 1080×1920. Also 1:1, 4:5, 16:9).
- **Direct manipulation:** select a clip in the preview and drag to move it, use corner handles to scale, the top handle to rotate, and edge handles to crop. Smart guides snap to the centre and to other layers.
- **Safe-zone overlays:** TikTok, Reels, Shorts or "All platforms", toggleable, showing where the platform's buttons and captions cover the frame. The overlays come from downloadable content packs because platform UIs change.
- Playback quality: Full / Half / Quarter / Auto.
- Loop In→Out, fullscreen, and a frame-accurate timecode readout.
- **Source / Short** switch (see 6.2).
- Drawing tools for masks and speaker regions appear here when those features are active.

### 6.5 Inspector (right panel, req #5)

Context-sensitive sections, each collapsible, and each property **keyframeable** (◇ toggle, with previous/next keyframe buttons):

| Selected | Sections |
|---|---|
| Video/image clip | Transform (position, scale, rotation, opacity, crop, flip), Fit (fill/fit/blur-fill), Mask, Effects, Speed, Blend mode |
| Layout clip | Mode, Regions, Background fill, Dividers/frames, Auto-follow faces |
| Text / caption | Content, Font & style, Box/background, Stroke & shadow, Animation, Placement presets |
| Audio clip | Volume (dB, keyframes), Fade in/out, Pan, Ducking, Sound effects (clean-up tools included), Normalize |
| Transition | Type, Duration, Alignment, Parameters |
| Nothing | Short settings: canvas, fps, background colour, safe-zone platform, export defaults |

The inspector UI for effects is **generated from each effect's parameter definition** (see 9.2), so new effects get a UI automatically.

### 6.6 Speaker layouts (req #7)

A **layout clip** shows one or more **regions** of a source on the canvas. Each region has a **source rectangle** (the part of the video, e.g. around a speaker's face) and a **destination rectangle** (where it goes on the canvas).

**Modes**

| Mode | What it does |
|---|---|
| **1 speaker** | One region fills the canvas, e.g. one person cropped out of a wide podcast shot. |
| **2 speakers** | Two regions stacked top/bottom (default) or side by side. Adjustable split ratio, gap and divider style. |
| **Picture-in-picture** | A main region fills the canvas, with a small inset region. Corner presets, size, rounded corners, border and shadow. |
| **3 / 4 grid** | For panel podcasts. |
| **Custom** | Any number of regions, each placed freely. |

**Workflow**
1. Pick a mode in the Inspector. The preview switches to the source frame.
2. **Draw a rectangle around each speaker.** With face detection (Stage 3), the rectangles come pre-filled and you adjust them.
3. The preview switches back to the canvas. Resize and move each destination region, and drag the divider to change the split.
4. **Background fill** for empty areas: blurred copy of the source, solid colour, gradient or image.
5. Region rectangles are keyframeable. With **Auto-follow faces** on (Stage 3), the crop follows the speaker smoothly, with smoothing and a dead zone so small movements don't make it jitter.

**Changing layout during a short:** split the layout clip and pick a different mode for each part, e.g. 2-speaker → 1-speaker on whoever is talking. With analysis available (Stage 3), "**Suggest layout switches**" proposes segments based on who is talking. They appear as ghost segments you accept or reject one by one, or all at once.

### 6.7 Masks (req #6)

- **Tools** (shown in the preview when a clip is selected): Pen (Bézier, with point add/delete/convert), Rectangle, Rounded rectangle, Ellipse, Polygon, Lasso (freehand).
- **Per mask:** feather, expansion, opacity, invert, and mode when stacking several masks on a clip (add / subtract / intersect / difference).
- **Keyframes** for the mask path (shape) and the mask transform (position, scale, rotation), so masks can follow a subject by hand. Automatic tracking comes after v1.0.
- **Effects inside or outside a mask:** e.g. blur everything *outside* the mask (spotlight), or blur *inside* it (hide a face or licence plate).
- **"Copy masked area to new layer"** (pop-out): creates a new clip on the track above, with the same source and timing and the mask applied, plus a default pop-out style (110% scale, outline, drop shadow; all editable). Used for zooming into a face, a product, or a detail in gameplay.
- **Copy/paste mask shapes** between clips, or to another time on the same clip, with or without keyframes.

### 6.8 Effects and transitions (req #10)

**Video effects (v1)**
- Gaussian blur (whole clip or masked), directional/motion blur
- Fade in/out (opacity), dip to black/white
- Zoom punch-in, Ken Burns (slow pan/zoom), camera shake
- Colour: brightness, contrast, saturation, temperature/tint, exposure; **filter presets** (LUTs): cinematic, warm, cool, B&W, vintage, vivid
- Vignette, sharpen, film grain, RGB split / glitch, flash
- Chroma key (green screen), used by the green-screen reaction template
- Speed: constant 0.1×–10×, freeze frame

**Transitions (v1)**
Cross dissolve (default), dip to black/white, slide/push (4 directions), wipe, zoom in/out, whip pan (with motion blur), spin, blur dissolve, glitch, flash.

**Audio**
Volume with keyframes, fade in/out, audio cross-fade, pan, **auto-ducking** (music dips under speech; uses voice detection in Stage 3, or a manual threshold before that), **noise reduction**, **loudness normalization** on export (about −14 LUFS, true peak −1 dBTP).

Noise reduction and other heavy audio processing produce a cleaned copy of the audio in the background. Preview and export both use that copy, so they always sound the same.

Effects stack in order on a clip (drag to reorder), each with an on/off toggle. Any effect stack can be saved as a preset.

**Later (backlog):** speed ramps, reverse, AI background removal (no green screen needed), stabilization.

### 6.9 Text (req #14)

- **Text presets** in Library → Text, grouped as: Hook titles, Subtitles, Lower thirds, Callouts/labels, Animated. Click or drag to add.
- **Placement presets:** top hook zone, centre, lower third, caption zone. These respect the chosen platform's safe zone. Or drag anywhere, with snapping guides.
- **Style:** font, size, weight, colour or gradient, **highlighted words** (pick words for a different colour or style), multiple outlines, shadow, background box (rounded, padding, opacity), letter spacing, line height, alignment, uppercase, emoji support.
- **Animations:** in / out / loop. Pop, bounce, typewriter, slide, fade, wave, scale-up, word-by-word.
- **Save as preset**, so your own styles appear in the library.
- **Fonts:** a bundled set of popular open-licensed fonts (e.g. Montserrat, Poppins, Anton, Bebas Neue, Oswald, Inter, Bangers, Luckiest Guy, Lilita One, Archivo Black). System fonts are also available, and font packs can be added through content updates.

### 6.10 Templates (req #8)

**Templates are layouts only.** They come with **editable placeholder slots** and ship **no footage or music**. Users drop their own media into slots.

**Slot types:** video, image, text, audio, layout regions, and **post-card data** (e.g. name, handle, avatar, post text, like/reply counts).

**v1 template set**

| Group | Templates |
|---|---|
| Social post cards | Tweet/X post card (over or above video), Reddit story (post card → text over background + voiceover), Comment-reply bubble (TikTok / YouTube / Instagram style), Text-message chat story (bubbles appear in sequence, optional voiceover) |
| Gameplay & streamer | Gameplay split (content top / gameplay bottom, adjustable ratio), Streamer facecam + gameplay, Reaction split / before-after, Green-screen reaction (person over an image, screenshot or article) |
| Talking & podcast | Podcast two-speaker stack, Talking head with zoom punch-ins + B-roll slots, Blurred-background fill (horizontal video in vertical frame), Headline hook bar, Audiogram (waveform + cover + captions), Two-character dialogue (same person on both sides) |
| Text-driven | Text story (line-by-line over background), Did-you-know / rapid facts, Quote/fact card, Top-N countdown, Tier list / ranking, Would-you-rather, Quiz/trivia with countdown timer, POV text hook, Meme caption (top/bottom), Lyric/karaoke captions |

- **Template gallery:** animated thumbnails, categories, search, favourites.
- **Using one:** pick a template → the app asks for each slot (or auto-fills from selected media) → you get a ready short to tweak.
- Post-card renderers draw cards from the data you type in, with light/dark variants. Platform logos aren't bundled; drop one into the logo slot if you want it.
- **New templates ship as content packs** (see 9.4), with no app update needed.
- A template is a normal short document plus slot metadata, so any short can be **saved as a template**.

### 6.11 Profiles (req #12)

A profile remembers:
- template/layout and slot defaults
- caption style
- text presets
- fonts and brand colours
- logo/watermark (position, size, opacity)
- intro and outro clips
- default music (track, volume, ducking)
- default transition and effects
- safe-zone platform
- voiceover voice
- export preset(s)

- **Profile switcher** in the top bar. "New short" and "Create short from selection" apply it.
- **Reusing a look:** a preset frames the video that is on the timeline, so to "keep the format, swap the videos" add the new video to the timeline (it always lands at the start) and choose the preset again. (The separate Replace media command was removed in v0.7.)
- **Export/import profiles** as a single `.clipprofile` file: a zip containing JSON plus the logo, intro/outro and fonts it uses. Send it to a friend; they import it and get the identical setup.
- Profiles are stored per user (`%APPDATA%\TheClipper\profiles`) and versioned, so old profile files keep importing after updates.

### 6.12 Captions

Auto captions are an AI feature (see 7.1). The caption *editing and styling* side:
- A caption track appears on the timeline, with one clip per caption line.
- **Caption styles gallery**, modelled on popular creator looks: bold uppercase with highlighted keywords, karaoke word highlight, boxed word pop, minimal subtitle, thick comic outline, and more via content packs.
- Words per line / max characters, position (safe-zone aware), animation, highlight colour, emoji (optional automatic keyword→emoji).
- **Caption editor:** fix words, merge/split lines, adjust timing by dragging. Changes keep word timing.
- Export burned-in, or as **SRT/VTT** files.

### 6.13 Music & sound effects (req #11)

- **Source: Openverse** (open-licensed audio from Jamendo, Freesound, Wikimedia and others). No account or key needed.
- Search by keyword, filter by category (**music** / **sound effects**), duration and licence. **Default licence filter: allows commercial use and modification** (CC0, CC BY, CC BY-SA), so your videos stay monetizable. Non-commercial licences can be shown with a warning.
- **Mood collections** (Upbeat, Chill, Lo-fi, Cinematic, Dramatic, Funny…), plus SFX sets (whoosh, pop, ding, riser, boom…). These are saved searches in content packs, so they update with no app release. Search results are live, so the library is always current.
- Preview playback, waveform, add to timeline at the playhead.
- Downloaded tracks are cached locally. **Credits are generated automatically** ("Music: Title by Artist (CC BY 4.0)"), with a "Copy credits" button for video descriptions.
- Import your own audio any time.
- Openverse rate-limits anonymous use, so results and downloads are cached and requests are paced. Exact limits are to be confirmed in Stage 0.
- No trending-songs list (decided). Can be revisited later.

### 6.14 Export (req #13)

| Option | Values |
|---|---|
| Format | MP4 (H.264, H.265), MOV (H.264), WebM (VP9, AV1), GIF, audio only (MP3, WAV, M4A) |
| Platform presets | TikTok, Instagram Reels, YouTube Shorts, X, Square post, Landscape, Custom |
| Resolution | 720p, 1080p (default), 1440p, 4K, or custom; any aspect |
| Frame rate | Match project, 24, 25, 30, 50, 60 |
| Quality | Slider Low → Maximum, mapped to encoder quality settings |
| Size | **Target file size** mode (e.g. "under 50 MB"): bitrate calculated from duration, re-encoded if over |
| Hardware | Auto: uses the GPU encoder (NVIDIA / Intel / AMD) when available, otherwise software |
| Extras | Burn-in captions on/off, SRT/VTT sidecar, cover image (PNG of a chosen frame), loudness normalize on/off |

- **Batch export:** select shorts → one queue, with progress and estimated time per item, a cancel button and "open folder".
- **Filename pattern**, e.g. `{project}_{short}_{date}`.
- Remembers the last export folder. Export presets can be saved and are part of profiles.
- Export runs in the background, so you can keep editing other shorts.

### 6.15 Settings

General (theme, autosave interval, default folders), Performance (preview quality, proxies, GPU on/off, cache size/location), AI models (manager: download/delete, sizes, model choice), Tools (yt-dlp/Deno versions, update now), Shortcuts, Updates (channel: stable/beta, check now), About/diagnostics ("Open logs folder", "Copy diagnostics").

---

## 7. AI features (all local)

All AI runs on the PC. Models are **downloaded the first time a feature is used**, verified by checksum, and managed in Settings. They run in a background process so the UI never freezes. Where possible they use the GPU, including integrated GPUs, with a CPU fallback.

| Feature | Engine (planned) | Model size (approx.) |
|---|---|---|
| Speech → text (captions, transcript) | whisper.cpp (Vulkan GPU build + CPU fallback) | Fast ≈ 60 MB · Balanced ≈ 190 MB (default) · Accurate ≈ 550 MB |
| Voice detection (silence, ducking) | Silero VAD (ONNX) | ≈ 2 MB |
| Face detection & tracking | YuNet or similar (ONNX) + tracker | < 5 MB |
| Audio events (laughter, applause) | YAMNet-class classifier (ONNX) | ≈ 4–15 MB |
| Scene cuts | FFmpeg scene detection | none |
| Voiceover (TTS) | Kokoro (ONNX, Apache-2.0) as the default. Piper as an optional extra voice pack (licence to confirm) | ≈ 90–330 MB |

ONNX models run through ONNX Runtime with DirectML (GPU) where available.

### 7.1 Auto captions
- Transcribe a source once. The transcript is cached and reused by every short that uses that source.
- **Word-level timestamps** drive word-by-word caption animation, transcript-based selection (6.2) and filler detection.
- Language auto-detected, or chosen manually. Supports ~100 languages.
- Generates a caption track styled with the profile's caption style (6.12).

### 7.2 Auto-reframe & face detection
- Detects and tracks faces through a source.
- **Pre-fills speaker regions** for layout modes (6.6).
- **Auto-follow:** keeps each region centred on its face, smoothed so it doesn't jitter, with optional manual keyframes overriding it.
- **Active-speaker estimate:** combines voice activity with mouth movement per face. Used for "Suggest layout switches".

### 7.3 Silence & filler removal
- Finds silences (voice detection, adjustable minimum length and padding) and filler words ("um", "uh", "erm", optional "like", "you know") from the transcript.
- Shows proposed cuts on the timeline before applying them. Accept all, or review one by one. Undoable.
- **Known risk:** Whisper tends to leave out filler words. Mitigations: a transcription prompt that encourages verbatim output, and checking the audio between words for filler sounds. If quality isn't good enough, use a verbatim-tuned model.

### 7.4 Best-moments finder (no cloud AI)
1. Splits each source into candidate clips (15–90 s, configurable) that start and end on sentence boundaries.
2. Scores each candidate on signals the app can measure on its own:
   - speech energy and pace
   - loudness and pitch variation (excitement)
   - laughter/applause
   - **hook phrases** in the first seconds (questions, numbers, "nobody tells you", "the secret is"…)
   - emotional words
   - scene changes
   - faces present
   - **YouTube "most replayed" heatmap**, when the source came from YouTube
3. Shows a ranked list with a reason for each and one-click "Create short".
4. The scoring is a **plug-in interface**, so a cloud language model can be added later, as an option, once an API key is available.

### 7.5 AI voiceover
- Used by story templates (Reddit story, text story, did-you-know, chat story), or added anywhere from the Audio menu.
- Pick a voice, speed and pitch. The text is read aloud and placed on the timeline with word timings, so captions sync automatically.

---

## 8. Architecture

### 8.1 Stack

| Layer | Choice |
|---|---|
| App shell | **Electron** (latest stable) with **electron-vite** build tooling |
| Language | **TypeScript** everywhere |
| UI | **React**, **Tailwind CSS** + **Radix UI** primitives (shadcn/ui-style components), lucide icons |
| State | **Zustand** + **Immer** (patches give undo/redo), **zod** schemas for every saved file |
| Timeline UI | Custom **canvas-rendered** timeline (fast with hundreds of clips and thumbnails); React for the surrounding controls |
| Compositor | **WebGL2** (widest support on integrated GPUs; WebGPU possible later) |
| Decode/encode in app | **WebCodecs** (hardware decode/encode) + **Mediabunny** for reading/writing MP4/WebM (mp4box.js as fallback; confirm in Stage 0) |
| Audio | **Web Audio** for preview; the same graph rendered offline for export |
| Media tools | **FFmpeg / ffprobe** (bundled): probe, remux, optimize, proxies, thumbnails, waveforms, scene detection, audio cleanup, final encode/mux for formats WebCodecs can't make |
| Links | **yt-dlp** + **Deno** (downloaded on first use) |
| AI | **whisper.cpp** sidecar; **onnxruntime-node** (DirectML/CPU) for VAD, faces, audio events, TTS |
| Packaging | **electron-builder** → NSIS `Setup.exe` (per-user install, no admin needed), file associations for `.clipper` and `.clipprofile` |
| Updates | **electron-updater** + GitHub Releases (differential downloads, stable/beta channels) |
| Logging | electron-log to `%APPDATA%\TheClipper\logs`, Electron crash dumps kept locally |
| Tests | Vitest (unit), golden-frame render tests, Playwright for Electron (end-to-end smoke tests), GitHub Actions CI |

### 8.2 Processes

```
┌───────────────────────── Electron main process (Node) ─────────────────────────┐
│ windows · menus · file system · project load/save · settings · auto-updater    │
│ JOB QUEUE ──► spawns sidecars (no shell, argument arrays only)                  │
│     ├─ ffmpeg / ffprobe      (ingest, proxies, waveforms, audio cleanup, mux)   │
│     ├─ yt-dlp (+ Deno)       (link import)                                      │
│     └─ whisper.cpp           (transcription)                                    │
│ UTILITY PROCESS: AI worker (onnxruntime: VAD, faces, audio events, TTS,         │
│                  best-moments scoring)                                          │
└──────────────▲────────────────────────────────────────────▲────────────────────┘
               │ typed IPC (preload bridge, validated)      │
┌──────────────┴───────────── Renderer: editor window ──────┴────────────────────┐
│ React UI · Zustand project store · undo/redo                                    │
│ PLAYBACK ENGINE: Mediabunny demux → WebCodecs decode → frame cache              │
│ COMPOSITOR (WebGL2): renderFrame(short, time) → layers, masks, effects, text    │
│ AUDIO ENGINE (Web Audio): mix, fades, ducking; audio clock drives playback      │
└─────────────────────────────────────────────────────────────────────────────────┘
┌──────────────── Renderer: hidden export window(s) ──────────────────────────────┐
│ same COMPOSITOR + AUDIO ENGINE, stepping frame by frame                         │
│ → WebCodecs VideoEncoder (GPU when available) → Mediabunny mux                  │
│ → OfflineAudioContext mix → FFmpeg loudness normalize + final mux/transcode     │
└─────────────────────────────────────────────────────────────────────────────────┘
```

**Why one compositor for preview and export:** every effect, mask, transition and text style is written once, as a WebGL shader or draw step, so the export always matches the preview. FFmpeg's job is to *prepare* inputs (so the compositor only sees codecs WebCodecs decodes) and to *finish* outputs (loudness, muxing, formats like GIF). It is not a second renderer.

**Security:** context isolation on, renderer sandboxed, no Node in the renderer, a strict content security policy. All IPC goes through a typed preload API with validated arguments. Every external process is spawned with argument arrays, never through a shell, so a pasted URL or filename can't inject commands.

### 8.3 Data model (simplified)

```ts
Project {
  id, schemaVersion, name, createdAt, updatedAt
  settings: { defaultCanvas, fps, proxyMode, ... }
  media: MediaAsset[]
  shorts: Short[]
}

MediaAsset {
  id, kind: 'video' | 'audio' | 'image'
  origin: { type: 'file', path, relPath } | { type: 'url', url, site, section? }
  fingerprint                         // size + partial hash, for relinking moved files
  probe: { duration, width, height, fps, vfr, rotation, streams[] }
  derived: { optimized?, proxy?, peaks?, filmstrip?, transcript?, faces?, scenes?, heatmap? }
}

Short {
  id, name, color
  canvas: { width, height, fps, background }
  tracks: Track[]
  markers: Marker[]
  templateRef?, profileRef?
}

Track { id, kind: 'video' | 'audio', name, locked, muted, solo, hidden, items: Item[] }

Item =                                // all share: id, start, duration, linkGroupId?, slotId?
  | MediaItem   { mediaId, sourceIn, speed, transform: Keyframed<Transform>, masks: Mask[], effects: Effect[], audio? }
  | LayoutItem  { mediaId, sourceIn, mode, regions: Region[], background }
  | TextItem    { content, style, animation, transform }
  | CaptionItem { words: Word[], style }
  | ShapeItem / CardItem (post cards) / AdjustmentItem

Region     { sourceRect: Keyframed<Rect>, destRect: Rect, followFaceId?, style }
Mask       { shape: 'pen' | 'rect' | 'roundrect' | 'ellipse' | 'polygon' | 'lasso',
             path: Keyframed<Path>, transform: Keyframed<Transform>,
             feather, expansion, opacity, invert, mode }
Effect     { type /* registry key */, enabled, params: Record<string, Keyframed<Value>> }
Transition { type, duration, alignment, params }   // stored on a track between two items
```

- **Time** is stored as integer microseconds, snapped to the short's frame grid, to avoid floating-point drift.
- **Saved files** (`.clipper` projects, `.clipprofile` profiles, templates) are JSON validated by zod. Each has a `schemaVersion`, and a chain of **migrations** upgrades old files automatically on open.
- **Media relinking:** if a source moved, the app searches by relative path and fingerprint, then asks the user.

### 8.4 Code layout (monorepo, npm workspaces)

```
the-clipper/
├─ apps/desktop/          Electron main, preload, renderer (editor UI)
├─ packages/
│  ├─ core/               project model, zod schemas, commands, undo/redo, migrations (pure TS, no Electron)
│  ├─ render/             WebGL2 compositor, effect/transition/mask/text renderers, registries
│  ├─ playback/           demux/decode, frame cache, audio engine, clock
│  ├─ media/              ffmpeg/ffprobe wrappers, ingest pipeline, job queue, tools manager
│  ├─ ai/                 whisper, onnx models, VAD, faces, highlights, TTS (runs in utility process)
│  ├─ templates/          template + profile schemas, slot system, built-in templates
│  ├─ content/            content-pack loader (remote manifest, cache, verification)
│  └─ ui/                 design system: tokens, themes, components
├─ content-packs/         source for downloadable templates, caption styles, presets, safe zones, mood collections
└─ docs/                  this spec, roadmap, architecture decision records
```

`core`, `render` and `templates` have no Electron dependency, so they're unit-testable and reusable on another platform later.

---

## 9. Scalability: shipping updates and new features

### 9.1 App updates
- Every release is built by GitHub Actions on Windows and published to **GitHub Releases**.
- Installed apps check on start and every few hours. Updates download in the background (differential, only changed blocks), then show "**Restart to update**". Never forced mid-edit.
- **Channels:** *stable* (default) and *beta* (opt-in in Settings) for trying new features with friends first.
- **Feature flags:** new features can ship switched off, then get enabled for beta, then for everyone.

### 9.2 Adding features without touching the rest (registries)
Most new capabilities are a single new file registered in a list:

| Registry | One entry defines |
|---|---|
| Effects | id, name, category, parameter schema (types, ranges, defaults, keyframeable), shader / draw step |
| Transitions | id, parameters, two-input shader |
| Mask shapes | id, drawing tool, path generator |
| Text animations | id, per-character/word/line timing function |
| Caption styles | style definition (data) |
| Template slot types | id, editor UI, renderer |
| Export formats | id, options schema, encoder pipeline |
| Importers | which files it handles, ingest steps |
| AI scorers | interface for best-moments scoring (local now; cloud language model later) |

The Inspector builds its controls from the parameter schema, so a new effect is fully usable once it's registered.

### 9.3 Tools updates (yt-dlp, Deno, FFmpeg)
- **yt-dlp and Deno** are downloaded to `%LOCALAPPDATA%\TheClipper\tools` on first link import, checked against published checksums, and **updated on their own weekly schedule** (plus "Update now" in Settings). When YouTube changes, a fix arrives without an app release.
- **FFmpeg** is bundled and pinned per app release; it updates with the app. Currently **FFmpeg 9.1**, the GPL *shared* build from BtbN (FFmpeg-Builds), downloaded and checksum-verified by `scripts/fetch-ffmpeg.mjs`.

### 9.4 Content packs (templates, styles, presets, without an app release)
- A `content-manifest.json` hosted on GitHub lists packs: templates, caption styles, text presets, effect presets, LUT filters, safe-zone overlays, music mood collections, font packs.
- Each entry has an id, version, minimum app version, size and checksum.
- The app checks daily, downloads new or updated packs in the background, verifies them and caches them for offline use. Built-in packs ship with the installer, so the app works on first launch with no internet.

### 9.5 Keeping old files working
Versioned schemas plus migrations for projects, profiles and templates. Every migration has a test with real old files.

### 9.6 Quality gates
- Unit tests for the project model, commands and migrations.
- **Golden-frame tests:** render chosen frames of fixture projects and compare against reference images, so a change can't silently alter how effects look.
- Playwright smoke test of import → edit → export on every pull request.
- Performance budget checks: preview fps and export speed on a reference project.

---

## 10. Performance targets (basic laptop)

| Metric | Target |
|---|---|
| App cold start | < 3 s to the home screen |
| Preview, 1080p source, 3 layers + text + 1 effect | 30 fps sustained |
| Scrub/seek to any frame | < 150 ms |
| Export 1080×1920 30 fps, 60 s short | ≤ 60 s (1× real time) with GPU encode |
| Lossless remux on import | < 10 s for a 1-hour file |
| Transcription, Balanced model | ≤ 0.5× source duration with GPU; slower on CPU only (shown as an estimate) |
| UI responsiveness | No main-thread task > 50 ms during playback |

## 11. Installer & footprint

- `TheClipper-Setup-x.y.z.exe`, per-user install (no admin prompt), Start menu + optional desktop shortcut, file associations, uninstaller.
- Installer target **≈ 150–200 MB** (Electron + FFmpeg + built-in fonts and content packs).
- Downloaded on demand: yt-dlp + Deno (≈ 120 MB, first link import) and AI models (60 MB – 1 GB depending on choices).
- Until code signing is turned on, Windows shows a SmartScreen warning on first run. The download page/readme explains "More info → Run anyway".

## 12. Privacy & legal

- No telemetry. Crash logs stay local. Opt-in crash reporting can be added later; users would be asked first.
- Link import shows a rights notice. The app is meant for content the user owns or has permission to use.
- Music comes only from openly licensed sources, with automatic attribution. Licences that forbid commercial use are filtered out by default.
- Templates ship no third-party footage, music or platform logos.
- **Third-party licences:** FFmpeg (GPL build, shipped as a separate executable), yt-dlp (Unlicense), Deno (MIT), whisper.cpp (MIT), ONNX Runtime (MIT), model licences (per model). An "Open-source licences" screen lists them, and the repo includes the required notices. If the app ever becomes paid, review the FFmpeg build choice (GPL vs LGPL).

## 13. Out of scope for v1.0 (backlog)

Automatic mask/subject tracking · AI background removal · cloud AI plug-in (language-model best moments, translation) · direct upload to YouTube/TikTok/Instagram · trending-songs list · Jamendo/licensed music catalogs · speed ramps, reverse, stabilization · nested sequences · more link sites (TikTok, Instagram, X…) · code signing · opt-in crash reporting service · UI translations · macOS/Linux · licensing/payments · plugin SDK for third parties · project packaging (collect media into one folder/zip).

## 14. Key risks

| Risk | Impact | Mitigation |
|---|---|---|
| Preview too slow on integrated GPUs with several layers | Core experience | Stage 0 spike with measured targets; proxies; adaptive preview quality; frame cache |
| Export through the compositor slower than real time | Waiting on exports | GPU encode via WebCodecs; measure in Stage 0; fall back to FFmpeg encode from raw frames if faster |
| YouTube breaks yt-dlp | Link import fails for a while | Separate weekly tool updates + "Update now"; clear error message suggesting it |
| Whisper drops filler words | Weaker filler removal | Verbatim prompt, audio check between words, verbatim-tuned model option |
| Openverse limits or uneven music quality | Smaller, less polished library | Caching, paced requests, curated mood collections; licensed catalog in backlog |
| Scope is large for one release | Long wait for anything usable | Staged releases ([ROADMAP.md](ROADMAP.md)), each one usable on its own |
| SmartScreen warning scares friends | Install friction | Clear instructions now; signing switch ready for later |

## 15. Decisions log (2026-12-05 Q&A)

| # | Question | Decision |
|---|---|---|
| 1 | Audience | Me and friends, free |
| 2 | Language | TypeScript |
| 3 | Name | Decide later ("The Clipper" placeholder) |
| 4 | Minimum PC | Basic laptop |
| 5 | AI extras in v1 | Auto captions, auto-reframe/face detection, silence & filler removal, best-moments finder |
| 6 | AI location | All local; no API keys for now |
| 7 | Workflow | Many long sources per project, many shorts per project, batch export |
| 8 | Timeline | Premiere-style, lightly magnetic, zoomable, transitions between clips |
| 9 | Mask motion | Keyframes now, tracking later |
| 10 | Mask "copy" | Both: copy masked area to a new layer and copy/paste mask shapes |
| 11 | Layout switching | Manual + auto suggestions |
| 12 | Music | Openverse only, no keys, no trending list |
| 13 | Link sites | YouTube, Twitch, Kick |
| 14 | Templates | All groups + extra researched formats |
| 15 | Voiceover | Offline AI voices |
| 16 | Template content | Layout-only templates with placeholder slots; no bundled footage |
| 17 | Profiles | Exportable/importable files |
| 18 | Direct upload | Not in v1 |
| 19 | Code signing | Skip for now |
| 20 | Update hosting | GitHub Releases |
| 21 | Crash reports | Local log; optional sending later |
| 22 | Languages | English UI, captions in any language |
| 23 | Theme | Dark + light from v1 |

## 16. Open items

1. **App name** (affects installer name, app ID and data folder; cheap to change before the first public release, awkward after).
2. **GitHub account and repository** for code and releases (public repo is simplest for auto-update).
3. **Test footage:** a few real videos of your own (podcast with two people, gameplay with facecam, a phone recording) for testing and performance checks.
4. Confirm in Stage 0: Openverse anonymous rate limits, Mediabunny vs mp4box.js, export speed on a basic laptop, Piper voice licences.
