import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings, parseSettingsPatch } from './settings';

describe('settings', () => {
  it('a patch holds only the keys it changes', () => {
    expect(parseSettingsPatch({ linkRightsAccepted: true })).toEqual({ linkRightsAccepted: true });
    expect(parseSettingsPatch({ exportFolder: null, autosaveSeconds: 60 })).toEqual({ exportFolder: null, autosaveSeconds: 60 });
    expect(parseSettingsPatch({})).toEqual({});
  });

  it('refuses unknown keys and bad values', () => {
    expect(() => parseSettingsPatch({ nope: 1 })).toThrow('Unknown setting');
    expect(() => parseSettingsPatch({ autosaveSeconds: 1 })).toThrow();
    expect(() => parseSettingsPatch({ updateChannel: 'nightly' })).toThrow();
    expect(() => parseSettingsPatch('x')).toThrow();
  });

  it('a bad saved value falls back to its default without resetting the rest', () => {
    const s = parseSettings({ autosaveSeconds: -5, exportFolder: 'D:\\Exports', linkQuality: '720' });
    expect(s.autosaveSeconds).toBe(DEFAULT_SETTINGS.autosaveSeconds);
    expect(s.exportFolder).toBe('D:\\Exports');
    expect(s.linkQuality).toBe('720');
  });
});
