# The Clipper

A free Windows desktop app for turning long videos into vertical shorts and reels: layouts for one or two
speakers, picture-in-picture, masks, text, effects, music, auto captions and fast GPU export.

> **Status: Stage 2, v0.5 "Masks" and v0.6 "Templates & Profiles" (app 0.7.0).** Masks: draw a pen, rectangle, rounded rectangle, ellipse, polygon or lasso shape on a clip, feather and animate it, and limit an effect to its inside or outside (spotlight or censor blur) or copy the area to a pop-out layer. 26 templates (post cards, gameplay, podcast, quiz, tier list and more) with a gallery, fill-in form and live preview; profiles that carry your logo, intro, outro, music, fonts and colours, shared as one `.clipprofile` file; Replace media; keyboard shortcuts you can change. Stack two speakers, show one, or put one in a corner (with a rectangle drawn
> round each speaker, a background, and a chroma key). Import from files or YouTube, Twitch and Kick links, Source mode, a
> multi-track timeline, styled and animated text, keyframes, effects, transitions, noise reduction and
> loudness normalization work. Export covers MP4 (H.264/H.265), MOV, WebM (VP9/AV1), GIF and audio-only,
> with platform presets, a target file size and a batch queue. Presets, looks and safe zones update
> through content packs. Captions come next. See [docs/ROADMAP.md](docs/ROADMAP.md) and
> [docs/SPEC.md](docs/SPEC.md).

## Getting started

Requirements: Windows 10/11 x64, Node.js 22.12 or newer (24 recommended), Git.

```powershell
npm install            # also downloads the Electron binary
npm run fetch:ffmpeg   # downloads FFmpeg 9.1 (BtbN GPL build, checksum-verified) into resources/bin
npm run dev            # starts the app with hot reload
```

## Scripts

| Command                 | What it does                                                                     |
| ----------------------- | -------------------------------------------------------------------------------- |
| `npm run dev`           | Run the app in development mode                                                  |
| `npm run check`         | Typecheck, lint and unit tests (what CI runs first)                              |
| `npm run fixtures`      | Generate test media in `fixtures/` (add `-- --skip-long` to skip the long files) |
| `npm run spike:ingest`  | Import every fixture through real FFmpeg and check the result                    |
| `npm run bench`         | Playback, seek and export benchmarks on the default and low-power GPU            |
| `npm run e2e`           | Drive the editor end to end; golden-frame and 1-hour A/V sync checks             |
| `npm run content`       | Rebuild the content packs and manifest from `content/src` (see content/README)   |
| `npm run dist`          | Build the Windows installer into `apps/desktop/release/<version>/`               |
| `npm run test:update`   | Install, auto-update and uninstall the app end to end using a local update feed  |
| `npm run icon`          | Re-render `apps/desktop/build/icon.png` from `icon.svg`                          |

### End-to-end check and screenshots

`npm run e2e` builds the app and walks the main flow through the real UI: new project, import,
In/Out in Source mode, create a short, play, export, then a jump cut with noise reduction, a
cross dissolve, markers, a hook title, a punch-in and music. It then checks the results:

- **Golden frames:** every effect, transition and text animation, rendered and compared with
  the references in `tests/golden/` (`-- --update-golden` to accept new ones). The paused
  preview and the exported frame at the same time must match too.
- **Exports:** each has H.264 video, AAC audio, the expected duration and −14 LUFS loudness. A
  batch export goes through the queue, and every format (H.265, MOV, VP9, AV1, GIF, M4A, MP3,
  WAV, a 1 MB size target, a cover image) is exported once and probed.
- **Content packs:** the built-in Essentials pack loads; a look changes the preview and the
  export the same way; a local test server offers a newer pack (installed) and a tampered and an
  off-site one (refused).
- **Settings and shortcuts:** `Ctrl+,` opens every Settings section, diagnostics leave out the
  home folder, and `?` opens the shortcut sheet.
- **1-hour A/V sync:** `fixtures/podcast_1h_sync.mp4` has a flash and a beep every 5 s. Three
  30–60 s shorts are cut from its start, middle and end. The flashes and beeps must line up in
  every export, and the preview must keep up with the audio clock while it plays.

Screenshots (both themes) and `capture-report.json` go to `bench-results/e2e/`. Add
`-- --skip-sync` to leave out the 1-hour file. `-- --link` also imports a 20 s section of a
YouTube video (Big Buck Bunny, CC BY; `--link=<url>` for another), and `-- --link-only` does
just that. Both download yt-dlp and Deno on first use. The same run can be started by hand:

```powershell
$env:CLIPPER_CAPTURE = "$PWD\bench-results\screens"; $env:CLIPPER_CAPTURE_MEDIA = "$PWD\fixtures\bench_a.mp4"; npx electron apps/desktop
```

## Project layout

```
apps/desktop        Electron app: main process, preload bridge, React renderer
packages/core       Project model, timeline edits, keyframes, effect/transition registries (no platform code)
packages/media      FFmpeg/FFprobe, export finishing, yt-dlp/Deno tools, link import, content packs, cache
packages/playback   WebCodecs decoding (Mediabunny), frame queue, playback clock
packages/render     WebGL2 compositor shared by preview and export: effects, transitions, LUTs, text
packages/ui         Design tokens (dark + light) and base components
content             Content packs: sources, built packs and the manifest installed apps check daily
scripts             FFmpeg download, fixtures, benchmarks, update test, icon
docs                Spec, roadmap and decision records (docs/adr)
```

## Releasing

1. Bump `version` in `apps/desktop/package.json`.
2. Commit, then tag and push: `git tag v0.1.0; git push --tags`.
3. The Release workflow builds the installer and publishes it on GitHub Releases. Installed copies
   download it in the background and offer **Restart to update**.

Installed copies get updates from this repository's Releases (it must stay public, since the app downloads
without a token). The installer is not code-signed yet, so Windows SmartScreen shows a warning on first run.

## Licences

The app bundles FFmpeg (GPL build by BtbN), run as a separate program; its licence ships in
`resources/bin/FFMPEG-LICENSE.txt`. yt-dlp (Unlicense) and Deno (MIT) aren't bundled: the app
downloads them from their official releases on first link import. Font licences are in
`resources/fonts`, and the Essentials content pack is CC0. Icons are from
[Lucide](https://lucide.dev) (ISC). Settings → About lists them all.
