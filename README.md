# The Clipper

A free Windows desktop app for turning long videos into vertical shorts and reels: layouts for one or two
speakers, picture-in-picture, masks, text, effects, music, auto captions and fast GPU export.

> **Status: Stage 0 (foundations).** The app shell, media import for most formats, GPU preview, export
> pipeline, installer and auto-update work. The editor itself (timeline, layouts, text, …) arrives from
> Stage 1. See [docs/ROADMAP.md](docs/ROADMAP.md) and [docs/SPEC.md](docs/SPEC.md).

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
| `npm run fixtures`      | Generate test media in `fixtures/` (add `-- --skip-long` to skip the 10-min file) |
| `npm run spike:ingest`  | Import every fixture through real FFmpeg and check the result                    |
| `npm run bench`         | Playback, seek and export benchmarks on the default and low-power GPU            |
| `npm run dist`          | Build the Windows installer into `apps/desktop/release/<version>/`               |
| `npm run test:update`   | Install, auto-update and uninstall the app end to end using a local update feed  |
| `npm run icon`          | Re-render `apps/desktop/build/icon.png` from `icon.svg`                          |

### UI screenshots without clicking

A development build can import media, take screenshots of the main screens in both themes and quit:

```powershell
$env:CLIPPER_CAPTURE = "$PWD\bench-results\screens"; $env:CLIPPER_CAPTURE_MEDIA = "$PWD\fixtures\bench_a.mp4"; npx electron apps/desktop
```

## Project layout

```
apps/desktop        Electron app: main process, preload bridge, React renderer
packages/core       Project model, time maths, schema migrations (no platform code)
packages/media      FFmpeg/FFprobe: probing, import plans, remux/optimize, waveform peaks
packages/playback   WebCodecs decoding (Mediabunny), frame queue, playback clock
packages/render     WebGL2 compositor shared by preview and export, text rasterizer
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
