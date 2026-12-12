import { Button } from '@clipper/ui';
import { Check, Copy, Loader2, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GifItem } from '../../../shared/ipc';
import { activeShort, addSourceToShort, errorText, importPaths, notify, useEditor } from '../state/editor';
import { useT } from '../state/i18n';
import { shortTime } from '../state/playback';
import { SearchBox } from './LibraryPanel';

/** Credits of the GIFs used this session, to copy for a description or a pinned comment. */
const credits = new Map<string, string>();

/** A suggestion or two to start from, so the tab is never an empty box. */
const IDEAS = ['reaction', 'celebrate', 'arrow', 'cat', 'fire', 'sparkle', 'laugh', 'wow'];

/** One GIF: its picture (fetched when the tile appears) and a click that puts it on the timeline. */
function GifTile({ gif, busy, onAdd }: { gif: GifItem; busy: boolean; onAdd: () => void }) {
  const t = useT();
  const [src, setSrc] = useState<string>('');
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    // The picture is fetched once the tile is near the screen, so a long page doesn't ask for everything at once.
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        watch.disconnect();
        void window.clipper.gifs.thumb(gif.id).then((url) => !cancelled && setSrc(url));
      },
      { rootMargin: '200px' },
    );
    watch.observe(el);
    return () => {
      cancelled = true;
      watch.disconnect();
    };
  }, [gif.id]);
  return (
    <button
      ref={ref}
      type="button"
      data-gif-tile={gif.id}
      disabled={busy}
      onClick={onAdd}
      title={`${gif.title}${gif.creator ? ` · ${gif.creator}` : ''} · ${gif.licence}`}
      aria-label={`${t('Add GIF')}: ${gif.title}`}
      className="group relative aspect-square overflow-hidden rounded-lg border border-border bg-surface-3 text-left disabled:opacity-60"
    >
      {src ? (
        <img src={src} alt="" draggable={false} className="size-full object-cover" />
      ) : (
        <span className="grid size-full place-items-center text-subtle">
          <Loader2 size={14} className="animate-spin" />
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 flex items-end bg-gradient-to-t from-black/70 to-transparent p-1.5 pt-5 opacity-0 transition-opacity group-hover:opacity-100">
        <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-white">{gif.title}</span>
        <Plus size={14} className="shrink-0 text-white" aria-hidden />
      </span>
    </button>
  );
}

/** The GIF tab of Graphics: a search box and the GIFs it finds; a click puts one on the timeline at the playhead. */
export function GifPanel() {
  const t = useT();
  const hasDoc = useEditor((s) => s.doc !== null);
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [items, setItems] = useState<GifItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [creditCount, setCreditCount] = useState(credits.size);
  const run = useRef(0);

  const load = useCallback(async (q: string, p: number): Promise<void> => {
    const mine = ++run.current;
    setLoading(true);
    setError(null);
    try {
      const r = await window.clipper.gifs.search(q, p);
      if (mine !== run.current) return;
      setItems((old) => (p === 1 ? r.items : [...old, ...r.items.filter((n) => !old.some((o) => o.id === n.id))]));
      setPage(p);
      setPageCount(r.pageCount);
    } catch (err) {
      if (mine === run.current) setError(errorText(err));
    } finally {
      if (mine === run.current) setLoading(false);
    }
  }, []);

  // Typing searches a moment after the last key.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      run.current++;
      setSubmitted('');
      setItems([]);
      setLoading(false);
      setError(null);
      return;
    }
    const timer = setTimeout(() => {
      setSubmitted(q);
      void load(q, 1);
    }, 450);
    return () => clearTimeout(timer);
  }, [query, load]);

  const add = async (gif: GifItem): Promise<void> => {
    setAdding(gif.id);
    try {
      const file = await window.clipper.gifs.fetch(gif.id);
      const [asset] = await importPaths([file.path]);
      if (!asset) throw new Error("The GIF couldn't be added.");
      const short = activeShort();
      addSourceToShort(asset.id, short ? shortTime(short.id) : 0);
      credits.set(gif.id, file.credit);
      setCreditCount(credits.size);
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setAdding(null);
    }
  };

  const copyCredits = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText([...credits.values()].join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify("Couldn't copy to the clipboard.", 'error');
    }
  };

  if (!hasDoc) return <p className="p-2 text-xs text-muted">{t('Open or create a project to add GIFs.')}</p>;
  return (
    <div data-gif-panel>
      <SearchBox
        label={t('Search GIFs')}
        value={query}
        onChange={setQuery}
        info={[
          'Free GIFs from Openverse, under Creative Commons licences.',
          'Click one to put it on the timeline at the playhead.',
          'Copy credits lists who made the ones you used.',
        ]}
      />
      {!submitted && !loading && (
        <div>
          <p className="mb-2 text-xs text-muted">{t('Search for a word to find GIFs, or try one of these.')}</p>
          <div className="flex flex-wrap gap-1.5">
            {IDEAS.map((idea) => (
              <button
                key={idea}
                type="button"
                onClick={() => setQuery(idea)}
                className="h-7 rounded-md bg-surface-3 px-2.5 text-xs text-muted hover:text-text"
              >
                {idea}
              </button>
            ))}
          </div>
        </div>
      )}
      {error && (
        <div className="mb-2 rounded-lg border border-border bg-surface-2 p-2.5 text-xs text-danger" role="alert">
          {t(error)}
          <div className="mt-1.5">
            <Button size="sm" onClick={() => void load(submitted, 1)}>
              {t('Try again')}
            </Button>
          </div>
        </div>
      )}
      {submitted && !loading && !error && items.length === 0 && (
        <p className="text-xs text-muted">{t('No GIFs found. Try another word.')}</p>
      )}
      <div className="grid grid-cols-2 gap-1.5" data-gif-grid>
        {items.map((g) => (
          <GifTile key={g.id} gif={g} busy={adding !== null} onAdd={() => void add(g)} />
        ))}
      </div>
      {loading && (
        <div className="grid place-items-center py-4 text-subtle">
          <Loader2 size={16} className="animate-spin" aria-label={t('Searching…')} />
        </div>
      )}
      {!loading && items.length > 0 && page < pageCount && (
        <Button className="mt-2 w-full" size="sm" onClick={() => void load(submitted, page + 1)}>
          {t('Show more')}
        </Button>
      )}
      {creditCount > 0 && (
        <Button
          className="mt-3 w-full"
          size="sm"
          icon={copied ? <Check size={13} /> : <Copy size={13} />}
          onClick={() => void copyCredits()}
        >
          {copied ? t('Copied') : t('Copy credits ({n})', { n: creditCount })}
        </Button>
      )}
      <p className="mt-3 text-[10px] leading-snug text-subtle">
        {t('GIFs come from Openverse. Each has its own Creative Commons licence; give the credit when you share.')}
      </p>
    </div>
  );
}
