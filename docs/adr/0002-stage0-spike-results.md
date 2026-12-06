# ADR 0002: Stage 0 spike results: ingest, playback, export, seek, Openverse

- Status: accepted
- Date: 2026-12-06
- Stage: 0

## Context

ROADMAP Stage 0 asks for measured proof that the risky parts of SPEC §8 work before the editor
is built on them. All numbers below come from the real app (`npm run bench`, `npm run
spike:ingest`) on the development PC: AMD Ryzen with **Radeon 780M** (integrated) plus an
**RTX 5060 Laptop GPU**, Windows 11, Electron 45.6.1 (Chromium 156). The integrated-GPU run
forces Chromium onto the 780M (`--bench-gpu=low`) and is the stand-in for the "basic laptop"
target.

Test media is synthetic (FFmpeg `testsrc2` plus noise, capped at 16 Mbit/s for 1080p), made by
`npm run fixtures`. Real footage from the user is still needed (see Follow-ups).

## 1. Ingest: ffprobe → classify → remux / optimize / VFR conform

22 files across 20 container/codec combinations, all imported with the expected plan and
re-probed as playable (`packages/media/src/ingest.integration.test.ts`):

| Result | Files | Time (5–10 s clips) |
| --- | --- | --- |
| Use original | H.264/AAC MP4, HEVC 10-bit MP4, VP9/Opus WebM, 4K H.264, rotated phone MP4, MP3/FLAC/WAV/M4A, PNG, 10-min 1080p | 0.06–0.44 s (probe + waveform) |
| Remux (copy video) | H.264 in MKV (AC-3 → AAC), AVI (MP3), FLV | 0.22–0.36 s |
| Optimize (x264 CRF 17, 1 s GOP) | ProRes/PCM MOV, MPEG-2, WMV2/WMA, Xvid AVI, H.264 High10, **VFR phone clip** (conformed to 30 fps), WMA audio → FLAC | 0.15–0.82 s |

Findings:
- Rotation metadata is read correctly (phones store portrait video sideways plus a flag). The
  compositor rotates in the shader; Chromium does **not** pre-rotate WebCodecs frames on
  upload. Checked visually: the exported frame matches FFmpeg's rotation-applied reference.
- VFR is detected from packet timestamps (first 600 packets, >2 % irregular intervals) and
  conformed to the nearest standard rate.
- HEVC is marked "needs decode check": it plays where the GPU decodes HEVC (true here).
  Otherwise the app offers to convert it.
- Optimizing long files runs at x264 *veryfast* speed (several times real time for 1080p on this
  CPU), in the background with progress.

## 2. Playback: Mediabunny + WebCodecs + WebGL2 compositor

Mediabunny reads MP4/MOV/WebM/MKV and the audio containers we need, with sample-accurate seeking
and a clean decoder API. **Decision: Mediabunny, no mp4box.js fallback needed.**

Test scene: 1080×1920 canvas (full export size, the worst case; the real preview canvas is
smaller), a blurred cover background plus fitted main video, two rounded and bordered PiP
insets, and a text overlay. Three 60 s 1080p30 H.264 sources, 15 s of playback:

| GPU | Layers | Video fps (source 30) | Dropped | JS time per frame p50 / p95 |
| --- | --- | --- | --- | --- |
| RTX 5060 (default) | 3 | **30.0** | **0** | 0.1 / 0.6 ms |
| RTX 5060 (default) | 1 | 29.9 | 0 | 0.1 / 0.3 ms |
| Radeon 780M (integrated) | 3 | **29.9** | **0** | 0.1 / 0.6 ms |
| Radeon 780M (integrated) | 1 | 30.0 | 0 | 0.1 / 0.3 ms |

The render loop runs at display refresh (144 Hz here) and never waits on decoding. It shows
the newest decoded frame for the clock time, uploads a texture only when the frame changes,
and skips redraws while paused.

## 3. Export through the compositor

60 s, 1080×1920, 30 fps, 3 layers, H.264 via WebCodecs `VideoEncoder` (hardware), MP4 muxed in
memory by Mediabunny, then verified with ffprobe (duration, frame count, codec, size):

| GPU | Time | Speed | Decode / render / encode-wait |
| --- | --- | --- | --- |
| RTX 5060 (default) | 6.7 s | **9.0× real time** | 0.1 / 0.7 / 5.8 s |
| Radeon 780M (integrated) | 14.5 s | **4.1× real time** | 0.5 / 0.8 / 13.2 s |

**Decision:** export renders every frame through the same compositor as the preview (WYSIWYG)
and encodes with WebCodecs. An FFmpeg-encode fallback isn't needed for speed. FFmpeg stays
for formats WebCodecs can't make (GIF, ProRes) and for the final audio mux (Stage 1).

Colour: exports are tagged BT.709 (matrix and primaries), with the sRGB transfer that Chromium
writes for canvas frames. Untagged sources are read as BT.709 by Chromium. FFmpeg-made test
files are untagged BT.601, so they shift slightly. Real camera and phone footage is tagged.
Follow-up for Stage 3: rewrite the transfer tag to BT.709 at mux time, and honour untagged SD
sources as BT.601.

## 4. Frame-accurate seek

30 random exact-frame seeks (decode from the previous keyframe up to the target frame), 1080p30:

| GPU | File | p50 | p95 | max |
| --- | --- | --- | --- | --- |
| RTX 5060 (default) | 10 min, 4 s GOP | 50 ms | 71 ms | 79 ms |
| Radeon 780M (integrated) | 10 min, 4 s GOP | 106 ms | **162 ms** | 223 ms |
| RTX 5060 (default) | 3 min, 1 s GOP | 15 ms | 23 ms | 28 ms |
| Radeon 780M (integrated) | 3 min, 1 s GOP | 55 ms | **68 ms** | 75 ms |

Seek cost depends on **keyframe spacing (GOP)**, not file length: container indexes are
binary-searched, so a 1-hour file behaves like a 3-minute one. With a 4 s GOP the integrated
GPU just misses the 150 ms target at p95; with the 1 s GOP the app already uses for optimized
copies it's comfortably inside it.

**Decision:** ingest measures the keyframe interval (from packet flags, alongside the VFR
check). Sources with a GOP over 2 s get a background **seek-friendly copy** (1 s GOP, the same
encode as "optimize"). The editor uses it for scrubbing and preview, and the original for export.
While scrubbing fast, the preview shows the nearest keyframe at once and refines to the exact
frame when the playhead rests. Phone and camera footage usually has a 0.5–2 s GOP and is
unaffected; screen recordings and some downloads have long GOPs.

**Not yet measured:** audio/video drift over 1 hour. It needs the Stage 1 audio engine
(AudioContext as the master clock). It is a Stage 1 exit check instead. *(Measured in
[ADR 0003](0003-v0.1-editor.md): no drift at 59:00, in the preview or in exports.)*

## 5. Openverse (music search, no API key)

- Anonymous limits, from the response headers: **100 requests/min burst, 1,000/day sustained**
  per IP.
- Anonymous searches return at most 240 results (20 per page).
- `license_type=commercial` filtering works. Results seen so far are mostly Freesound (CC0 /
  CC BY), served as HQ MP3 previews over plain HTTPS with range support. No auth needed to
  download.
- **Decision:** search from the main process with caching (results 24 h, files permanently in
  the music cache), debounced search-as-you-type, and attribution text stored with each track.
  At personal use levels the daily cap isn't a concern. Show a friendly "try again in a minute"
  on HTTP 429.

## Exit criteria (ROADMAP Stage 0)

| Criterion | Result |
| --- | --- |
| v0.0.2 update installs itself over v0.0.1 | **Pass** (local feed; GitHub needs the repo, ADR 0001) |
| Preview 30 fps, 3 layers + text, integrated GPU | **Pass** (29.9 fps, 0 dropped, Radeon 780M) |
| Export ≥ 1× real time, 1080×1920 30 fps | **Pass** (4.1× integrated, 9.0× RTX) |
| Seek < 150 ms; no drift over 1 hour | Seek **pass** with ≤ 2 s GOP (long-GOP sources get a seek copy); drift moved to Stage 1 |
| All test files import and play | **Pass** (22 synthetic files); real footage pending |

## Follow-ups

- Repeat the benchmarks on real footage (two-person podcast, gameplay + facecam, phone clip) and
  on a genuinely low-end laptop if one is available.
- Repeat the update test against GitHub Releases once the repository exists.
- Stage 1: audio engine and the 1-hour drift test; GOP measurement and seek-friendly copies at
  ingest; per-frame GPU timing (`EXT_disjoint_timer_query`) in the stats overlay.
- The Radeon 780M is a strong integrated GPU. Older Intel UHD laptops will be slower, so the
  preview should drop to a smaller canvas and proxies when the stats show dropped frames
  (adaptive preview quality, SPEC §8 risks).
