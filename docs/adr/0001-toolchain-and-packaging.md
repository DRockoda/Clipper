# ADR 0001: Toolchain, FFmpeg build and packaging

- Status: accepted
- Date: 2026-12-06
- Stage: 0

## Context

Stage 0 sets up the repository, the build and the installer every later release ships through
(SPEC §8–9). A few choices differ from the first draft of the spec and are recorded here.

## Decisions

### npm workspaces (not pnpm)

npm ships with Node, so contributors and CI need nothing extra. electron-builder also expects a
hoisted `node_modules`. electron-vite bundles all main-process and preload dependencies
(`build.externalizeDeps: false`), so the packaged app contains **no `node_modules`** and the
package manager doesn't affect what ships. Every dependency is a devDependency of
`apps/desktop`.

Consequences: Electron is hoisted to the root, so its version is pinned exactly (`45.6.1`) and
`electronVersion` is read from it in `electron-builder.config.cjs`. npm 11 doesn't run
dependency install scripts, so the root `postinstall` runs `install-electron` to fetch the
Electron binary.

### TypeScript 6.0, not 7

typescript-eslint 8.74 supports TypeScript below 6.1. TypeScript is pinned `~6.0.3` until
typescript-eslint supports the native TS 7 compiler.

### FFmpeg 9.1 GPL *shared* build from BtbN

The spec named FFmpeg 7.1, but BtbN's FFmpeg-Builds no longer publishes 7.1. 9.1 is the
current release series there. The **shared** build (DLLs plus small `ffmpeg.exe`/`ffprobe.exe`)
is used instead of the static one, because two static executables would each carry every
library. `scripts/fetch-ffmpeg.mjs` downloads the pinned series from the latest BtbN release,
checks it against the release's `checksums.sha256` and copies only `ffmpeg`, `ffprobe`, their
DLLs and the licence into `resources/bin` (187 MB unpacked).

GPL is fine while the app is free. FFmpeg runs as a separate program, and its licence ships
alongside it. If the app is ever sold, revisit (LGPL build plus a separately licensed H.264
encoder, or encode only through WebCodecs).

### Installer and updates

- electron-builder, **NSIS one-click, per-user** (no admin prompt). The install folder is
  `%LOCALAPPDATA%\Programs\the-clipper` (`extraMetadata.name` overrides the workspace name).
  Shortcuts go on the desktop and in the Start menu. User data is kept on uninstall.
- Only the `en-US` Chromium locale is shipped, since the UI is English-only.
- **Size:** `TheClipper-Setup-0.0.1.exe` is **164 MiB**, and 500 MB once installed. Most of
  that is FFmpeg; a slim FFmpeg build with only the decoders, encoders and filters we use is the
  main lever if the size matters later.
- **Updates:** electron-updater with GitHub Releases. Updates download in the background
  (differential via blockmap), then the app offers "Restart to update", or installs on quit. The
  source is the public repository `DRockoda/Clipper` (forks override it with
  `GITHUB_REPOSITORY` in CI or `CLIPPER_GH_OWNER`/`CLIPPER_GH_REPO`). No token is needed to
  download.
  Background-check errors (offline) are logged quietly. Only a failed download is shown.
- **Verified end to end** without GitHub (`npm run test:update`): it silently installs v0.0.1,
  serves a v0.0.2 build from a local HTTP feed, and the installed app fetched `latest.yml`, the
  blockmap and the installer. It updated itself to v0.0.2 on quit and was then uninstalled
  cleanly. The same check against real GitHub Releases needs the repository.
- **Not code-signed** yet (SPEC §9), so SmartScreen warns on first install. Azure Trusted
  Signing is the planned route; the config has a placeholder.

### Development aids

- **Bench mode** (`--bench=…`, `npm run bench`) runs the Stage 0 measurements in the real app
  and writes JSON to `bench-results/`.
- **Capture mode** (`CLIPPER_CAPTURE=<dir>`, unpackaged builds only) imports media, screenshots
  the main screens in both themes and quits. It's a quick visual check without clicking through
  the UI.
