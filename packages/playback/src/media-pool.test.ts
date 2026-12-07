import { describe, expect, it, vi } from 'vitest';

const disposed: string[] = [];
vi.mock('./media', () => ({
  openMedia: async (url: string) => ({ url, dispose: () => disposed.push(url) }),
}));

const { MediaPool } = await import('./media-pool');

describe('MediaPool.prune', () => {
  it('closes what is not kept and says which URLs it closed', async () => {
    const pool = new MediaPool();
    const closed: string[] = [];
    pool.onClosed = (url) => closed.push(url);
    await pool.get('a');
    await pool.get('b');
    pool.prune(new Set(['a']));
    await Promise.resolve();
    expect(closed).toEqual(['b']);
    expect(disposed).toContain('b');
    expect(disposed).not.toContain('a');
  });

  it('opens a closed file afresh the next time it is asked for', async () => {
    const pool = new MediaPool();
    const first = await pool.get('c');
    pool.prune(new Set());
    const second = await pool.get('c');
    expect(second).not.toBe(first);
  });
});
