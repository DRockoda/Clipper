# The Clipper

A free Windows desktop app for turning long videos into vertical shorts and reels: layouts for one or two
speakers, picture-in-picture, masks, text, effects, music, auto captions and fast GPU export.

> **Status: Stage 1, v0.2 "Style".** Import, Source mode, a multi-track timeline, MP4 export, styled and
> animated text, keyframes, effects, transitions, noise reduction and loudness normalization work.
> Link import, more export formats and settings come in v0.3; layouts and captions after that. See
> [docs/ROADMAP.md](docs/ROADMAP.md) and [docs/SPEC.md](docs/SPEC.md).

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
- **Exports:** each has H.264 video, AAC audio, the expected duration and −14 LUFS loudness.
- **1-hour A/V sync:** `fixtures/podcast_1h_sync.mp4` has a flash and a beep every 5 s. Three
  30–60 s shorts are cut from its start, middle and end. The flashes and beeps must line up in
  every export, and the preview must keep up with the audio clock while it plays.

Screenshots (both themes) and `capture-report.json` go to `bench-results/e2e/`. Add
`-- --skip-sync` to leave out the 1-hour file. The same run can be started by hand:

```powershell
$env:CLIPPER_CAPTURE = "$PWD\bench-results\screens"; $env:CLIPPER_CAPTURE_MEDIA = "$PWD\fixtures\bench_a.mp4"; npx electron apps/desktop
```

## Project layout

```
apps/desktop        Electron app: main process, preload bridge, React renderer
packages/core       Project model, timeline edits, keyframes, effect/transition registries (no platform code)
packages/media      FFmpeg/FFprobe: probing, import plans, remux/optimize, peaks, noise reduction, loudness
packages/playback   WebCodecs decoding (Mediabunny), frame queue, playback clock
packages/render     WebGL2 compositor shared by preview and export: effects, transitions, LUTs, text
packages/ui         Design tokens (dark + light) and base components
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
`resources/bin/FFMPEG-LICENSE.txt`. Icons are from [Lucide](https://lucide.dev) (ISC).
