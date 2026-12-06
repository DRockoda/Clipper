import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../shared/settings';
import { diagnosticsText, redactHome } from './diagnostics';

describe('diagnostics', () => {
  it('hides the home folder whichever way its slashes go', () => {
    const home = 'C:\\Users\\Jo.Smith';
    expect(redactHome('log at C:\\Users\\Jo.Smith\\AppData and c:/users/jo.smith/x', home)).toBe(
      'log at %USERPROFILE%\\AppData and %USERPROFILE%/x',
    );
    expect(redactHome('C:\\Users\\JoXSmith', home)).toBe('C:\\Users\\JoXSmith');
  });

  it('summarises the setup without folders or file names', () => {
    const text = diagnosticsText({
      app: { version: '0.3.0', packaged: true, electron: '45', chrome: '140', os: 'Windows 10.0.26300', arch: 'x64' },
      gpu: { devices: [{ description: 'NVIDIA RTX', active: true }], featureStatus: { video_encode: 'enabled' } },
      ffmpegFound: true,
      encoders: { hevc: ['hevc_nvenc'] },
      settings: { ...DEFAULT_SETTINGS, downloadsFolder: 'C:\\Users\\Jo\\Secret' },
      tools: { tools: [], ready: false, state: 'idle', current: null, fraction: null, message: null, lastCheck: null },
      content: { packs: [], info: [], state: 'idle', message: null, lastCheck: null },
      cacheBytes: 2 * 1024 ** 3,
      exports: [],
      home: 'C:\\Users\\Jo',
    });
    expect(text).toContain('The Clipper 0.3.0 (installed)');
    expect(text).toContain('NVIDIA RTX (active)');
    expect(text).toContain('hevc hevc_nvenc');
    expect(text).toContain('downloads folder custom');
    expect(text).toContain('Cache: 2.00 GB');
    expect(text).not.toContain('Secret');
  });
});
