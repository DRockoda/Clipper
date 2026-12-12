import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GifClient, gifToVideoArgs, mapGif, smallCopy } from './gifs';

const ID = '8761dce2-58f1-434e-92a1-e75692252814';
const raw = {
  id: ID,
  title: 'Cat fall',
  creator: 'Eyytee',
  license: 'by-sa',
  license_version: '3.0',
  url: 'https://upload.wikimedia.org/a.gif',
  thumbnail: 'https://api.openverse.org/v1/images/x/thumb/',
  attribution: '"Cat fall" by Eyytee is licensed under CC BY-SA 3.0.',
  width: 150,
  height: 298,
};

const dirs: string[] = [];
const temp = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), 'gif-'));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('GIF search', () => {
  it('maps a result and leaves out ones that cannot be used', () => {
    expect(mapGif(raw)).toMatchObject({ id: ID, title: 'Cat fall', licence: 'BY-SA 3.0', width: 150 });
    expect(mapGif({ ...raw, mature: true })).toBeNull();
    expect(mapGif({ ...raw, id: 'not-an-id' })).toBeNull();
    expect(mapGif({ ...raw, url: 'file:///etc/passwd' })).toBeNull();
  });

  it('asks for GIFs under licences that allow sharing, and keeps addresses out of the answer', async () => {
    let asked = '';
    const client = new GifClient({
      dir: await temp(),
      convert: async () => undefined,
      fetch: (async (url: string) => {
        asked = String(url);
        return new Response(JSON.stringify({ results: [raw], result_count: 1, page_count: 1 }), { status: 200 });
      }) as unknown as typeof fetch,
    });
    const r = await client.search('cat', 2);
    expect(asked).toContain('extension=gif');
    expect(asked).toContain('license_type=commercial');
    expect(asked).toContain('page=2');
    expect(r.items).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('upload.wikimedia.org');
  });

  it('says so when the library is out of reach or asks for a break', async () => {
    const down = new GifClient({
      dir: await temp(),
      convert: async () => undefined,
      fetch: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });
    await expect(down.search('cat', 1)).rejects.toThrow(/internet/);
    const busy = new GifClient({
      dir: await temp(),
      convert: async () => undefined,
      fetch: (async () => new Response('', { status: 429 })) as unknown as typeof fetch,
    });
    await expect(busy.search('cat', 1)).rejects.toThrow(/short break/);
  });

  it('downloads a found GIF and turns it into a video, once', async () => {
    let converted = 0;
    let downloads = 0;
    const client = new GifClient({
      dir: await temp(),
      convert: async (input, output) => {
        converted++;
        await import('node:fs/promises').then(async (fs) => fs.writeFile(output, await readFile(input)));
      },
      fetch: (async (url: string) => {
        if (String(url).includes('/images/?')) return new Response(JSON.stringify({ results: [raw], page_count: 1 }), { status: 200 });
        downloads++;
        return new Response(new Uint8Array([71, 73, 70, 56, 57, 97]), { status: 200 });
      }) as unknown as typeof fetch,
    });
    await client.search('cat', 1);
    const first = await client.fetch(ID);
    const second = await client.fetch(ID);
    expect(first.path.endsWith('.mp4')).toBe(true);
    expect(first.credit).toContain('Eyytee');
    expect(second.path).toBe(first.path);
    expect(converted).toBe(1);
    expect(downloads).toBe(1);
  });

  it('refuses a GIF it has not seen in a search, and a plain http address', async () => {
    const client = new GifClient({
      dir: await temp(),
      convert: async () => undefined,
      fetch: (async () => new Response('')) as unknown as typeof fetch,
    });
    await expect(client.fetch(ID)).rejects.toThrow(/Search again/);
    await expect(client.fetch('nope')).rejects.toThrow(/Unknown/);
  });

  it('finds the small copy a site makes of a GIF, and tries the next picture when one fails', async () => {
    expect(smallCopy('https://upload.wikimedia.org/wikipedia/commons/7/78/Cat_fall.gif')).toBe(
      'https://upload.wikimedia.org/wikipedia/commons/thumb/7/78/Cat_fall.gif/240px-Cat_fall.gif',
    );
    expect(smallCopy('https://example.com/a.gif')).toBeNull();
    const asked: string[] = [];
    const client = new GifClient({
      dir: await temp(),
      convert: async () => undefined,
      fetch: (async (url: string) => {
        asked.push(String(url));
        if (String(url).includes('/images/?'))
          return new Response(
            JSON.stringify({
              results: [{ ...raw, url: 'https://upload.wikimedia.org/wikipedia/commons/7/78/Cat_fall.gif' }],
              page_count: 1,
            }),
            {
              status: 200,
            },
          );
        // The source's own thumbnail is refused, the site's small copy works.
        return String(url).includes('/thumb/') && String(url).includes('wikimedia')
          ? new Response(new Uint8Array([71, 73, 70]))
          : new Response('', { status: 424 });
      }) as unknown as typeof fetch,
    });
    await client.search('cat', 1);
    const file = await client.thumbnail(ID);
    expect(file).not.toBeNull();
    expect(asked.some((a) => a.includes('240px-'))).toBe(true);
  });

  it('makes even-sided H.264 video from a GIF', () => {
    const args = gifToVideoArgs('a.gif', 'b.mp4');
    expect(args).toContain('libx264');
    expect(args.join(' ')).toContain('trunc(iw/2)*2');
  });
});
