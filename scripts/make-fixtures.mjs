#!/usr/bin/env node
/**
 * Generates synthetic test media in many formats into fixtures/ (git-ignored) using the bundled
 * FFmpeg. Used by the ingest integration test and the playback/export benchmarks.
 *
 * Usage: node scripts/make-fixtures.mjs [--skip-long] [--force]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'fixtures');
const FFMPEG = join(ROOT, 'resources', 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const skipLong = process.argv.includes('--skip-long');
const force = process.argv.includes('--force');

if (!existsSync(FFMPEG)) {
  console.error('FFmpeg not found. Run `npm run fetch:ffmpeg` first.');
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });

/** Video test pattern with a little noise so bitrates look like real footage. */
const video = (size, rate, duration, extra = '') => [
  '-f',
  'lavfi',
  '-i',
  `testsrc2=size=${size}:rate=${rate}:duration=${duration}${extra ? ',' + extra : ''}`,
];
const tone = (duration, freq = 440) => ['-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=48000:duration=${duration}`];
const noisy = 'noise=alls=8:allf=t';

const fixtures = [
  // name, args (without output), long?
  [
    'h264_aac.mp4',
    [
      ...video('1920x1080', 30, 10, noisy),
      ...tone(10),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-maxrate',
      '16M',
      '-bufsize',
      '32M',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
    ],
  ],
  [
    'h264_ac3.mkv',
    [
      ...video('1920x1080', 30, 10),
      ...tone(10),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'ac3',
      '-shortest',
    ],
  ],
  [
    'h264_mp3.avi',
    [
      ...video('1280x720', 25, 10),
      ...tone(10),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-bf',
      '0',
      '-c:a',
      'libmp3lame',
      '-shortest',
    ],
  ],
  [
    'h264_aac.flv',
    [
      ...video('1280x720', 30, 10),
      ...tone(10),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
    ],
  ],
  [
    'hevc_10bit.mp4',
    [
      ...video('1920x1080', 30, 10),
      ...tone(10),
      '-c:v',
      'libx265',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p10le',
      '-tag:v',
      'hvc1',
      '-c:a',
      'aac',
      '-shortest',
    ],
  ],
  [
    'vp9_opus.webm',
    [
      ...video('1280x720', 30, 10),
      ...tone(10),
      '-c:v',
      'libvpx-vp9',
      '-deadline',
      'realtime',
      '-cpu-used',
      '8',
      '-b:v',
      '2M',
      '-c:a',
      'libopus',
      '-shortest',
    ],
  ],
  ['prores_pcm.mov', [...video('1920x1080', 25, 5), ...tone(5), '-c:v', 'prores_ks', '-profile:v', '2', '-c:a', 'pcm_s16le', '-shortest']],
  ['mpeg2.mpg', [...video('1280x720', 25, 10), ...tone(10), '-c:v', 'mpeg2video', '-b:v', '6M', '-c:a', 'mp2', '-shortest']],
  ['wmv2_wma.wmv', [...video('1280x720', 30, 10), ...tone(10), '-c:v', 'wmv2', '-b:v', '4M', '-c:a', 'wmav2', '-shortest']],
  [
    'mpeg4_xvid.avi',
    [...video('1280x720', 30, 10), ...tone(10), '-c:v', 'mpeg4', '-vtag', 'xvid', '-q:v', '4', '-c:a', 'libmp3lame', '-shortest'],
  ],
  [
    'h264_high10.mp4',
    [
      ...video('1920x1080', 30, 5),
      ...tone(5),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p10le',
      '-c:a',
      'aac',
      '-shortest',
    ],
  ],
  [
    'h264_4k.mp4',
    [
      ...video('3840x2160', 30, 5),
      ...tone(5),
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
    ],
  ],
  // Variable frame rate: 60 fps for one second, 30 fps the next, like a phone under changing light.
  [
    'vfr_phone.mp4',
    [
      ...video('1280x720', 60, 10),
      ...tone(10),
      '-vf',
      "select='if(lt(mod(t\\,2)\\,1)\\,1\\,not(mod(n\\,2)))'",
      '-fps_mode',
      'vfr',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
    ],
  ],
  ['tone.mp3', [...tone(10), '-c:a', 'libmp3lame']],
  ['tone.flac', [...tone(10, 660), '-c:a', 'flac']],
  ['tone.wav', [...tone(10, 330), '-c:a', 'pcm_s16le']],
  ['tone.m4a', [...tone(10, 550), '-c:a', 'aac']],
  ['tone.wma', [...tone(10, 220), '-c:a', 'wmav2']],
  ['still.png', ['-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:duration=1', '-frames:v', '1']],
  // Benchmarks: three 60 s 1080p layers (one portrait) and a 10-minute file with a 4 s GOP for seek tests.
  [
    'bench_a.mp4',
    [
      ...video('1920x1080', 30, 60, noisy),
      ...tone(60),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-maxrate',
      '16M',
      '-bufsize',
      '32M',
      '-pix_fmt',
      'yuv420p',
      '-g',
      '60',
      '-c:a',
      'aac',
      '-shortest',
    ],
  ],
  [
    'bench_b.mp4',
    [
      ...video('1920x1080', 30, 60, `hue=h=120,${noisy}`),
      ...tone(60, 523),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-maxrate',
      '16M',
      '-bufsize',
      '32M',
      '-pix_fmt',
      'yuv420p',
      '-g',
      '60',
      '-c:a',
      'aac',
      '-shortest',
    ],
  ],
  [
    'bench_c_portrait.mp4',
    [
      ...video('1080x1920', 30, 60, noisy),
      ...tone(60, 659),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-maxrate',
      '16M',
      '-bufsize',
      '32M',
      '-pix_fmt',
      'yuv420p',
      '-g',
      '60',
      '-c:a',
      'aac',
      '-shortest',
    ],
  ],
  [
    'long_10min_gop4s.mp4',
    [
      ...video('1920x1080', 30, 600, noisy),
      ...tone(600),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-maxrate',
      '8M',
      '-bufsize',
      '16M',
      '-pix_fmt',
      'yuv420p',
      '-g',
      '120',
      '-keyint_min',
      '120',
      '-sc_threshold',
      '0',
      '-c:a',
      'aac',
      '-shortest',
    ],
    true,
  ],
  [
    // Two "speakers" side by side in one 16:9 frame, like a podcast recorded in one shot: the left
    // half is red, the right half is blue. The layout check stacks them and switches to one speaker.
    'podcast_two_speakers.mp4',
    [
      '-f',
      'lavfi',
      '-i',
      'color=c=0xc83232:s=960x1080:r=30:d=12',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x3264c8:s=960x1080:r=30:d=12',
      ...tone(12, 330),
      '-filter_complex',
      '[0:v][1:v]hstack=inputs=2[v]',
      '-map',
      '[v]',
      '-map',
      '2:a',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-g',
      '30',
      '-c:a',
      'aac',
      '-shortest',
    ],
  ],
  [
    // A/V sync over an hour: a white flash frame and a 40 ms 1 kHz beep every 5 s, both exactly on
    // the 5 s mark. The drift test checks they stay together in previews and exports deep into the file.
    'podcast_1h_sync.mp4',
    [
      '-f',
      'lavfi',
      '-i',
      String.raw`testsrc2=size=640x360:rate=30:duration=3600,drawbox=enable=lt(mod(n\,150)\,1):color=white:t=fill`,
      '-f',
      'lavfi',
      '-i',
      String.raw`aevalsrc=exprs=if(lt(mod(t\,5)\,0.04)\,0.8*sin(2*PI*1000*t)\,0):s=48000:d=3600`,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '28',
      '-pix_fmt',
      'yuv420p',
      '-g',
      '60',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-shortest',
    ],
    true,
  ],
];

let made = 0;
for (const [name, args, long] of fixtures) {
  const out = join(OUT, name);
  if (long && skipLong) continue;
  if (existsSync(out) && !force) continue;
  process.stdout.write(`making ${name}... `);
  const t0 = Date.now();
  const res = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args, out], { encoding: 'utf8' });
  if (res.status !== 0) {
    console.log('FAILED');
    console.error(res.stderr);
    process.exit(1);
  }
  console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s, ${(statSync(out).size / 1024 / 1024).toFixed(1)} MB`);
  made++;
}

// A portrait phone clip: same video, with display rotation metadata instead of rotated pixels.
const rotated = join(OUT, 'rotated_phone.mp4');
if (!existsSync(rotated) || force) {
  const res = spawnSync(
    FFMPEG,
    // -display_rotation is counter-clockwise; -90 matches a phone held upright (shown rotated 90° clockwise).
    ['-hide_banner', '-loglevel', 'error', '-y', '-display_rotation', '-90', '-i', join(OUT, 'h264_aac.mp4'), '-c', 'copy', rotated],
    { encoding: 'utf8' },
  );
  if (res.status !== 0) {
    console.error('rotated_phone.mp4 FAILED\n' + res.stderr);
    process.exit(1);
  }
  console.log('making rotated_phone.mp4... done');
  made++;
}

console.log(made ? `Done: ${made} file(s) in fixtures/` : 'All fixtures already exist.');
