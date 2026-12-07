import { findItem } from '@clipper/core';
import { Button, cn } from '@clipper/ui';
import { Film, Image, Music } from 'lucide-react';
import { useState } from 'react';
import { activeShort, mediaAsset, useEditor } from '../state/editor';
import { closeReplaceMedia, replaceClipMedia, replaceClipWithFile, replacementsFor, useReplace } from '../state/replace';
import { formatDuration, Modal } from './common';

/** Pick the file that takes the place of a clip. Everything else about the clip stays. */
export function ReplaceMediaDialog() {
  const itemId = useReplace((s) => s.itemId);
  useEditor((s) => s.doc?.project.media.length);
  if (!itemId) return null;
  return <Picker key={itemId} itemId={itemId} />;
}

function Picker({ itemId }: { itemId: string }) {
  const short = activeShort();
  const ref = short ? findItem(short, itemId) : undefined;
  const current = ref && ref.item.type !== 'text' ? mediaAsset(ref.item.mediaId) : null;
  const options = replacementsFor(itemId);
  const [choice, setChoice] = useState<string | null>(null);
  const chosen = options.find((m) => m.id === choice);

  return (
    <Modal
      title="Replace media"
      onClose={closeReplaceMedia}
      footer={
        <>
          <Button variant="ghost" onClick={closeReplaceMedia}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={() => void replaceClipWithFile(itemId)}>
            Choose a file…
          </Button>
          <Button
            variant="primary"
            disabled={!chosen}
            onClick={() => {
              if (chosen && replaceClipMedia(itemId, chosen)) closeReplaceMedia();
            }}
          >
            Replace
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p>
          {current ? (
            <>
              Swap <span className="font-medium text-text">{current.name}</span> for another file. The crop, layout, effects, speed and
              anything written on top stay as they are.
            </>
          ) : (
            'Pick the file this clip should show.'
          )}
        </p>
        {options.length === 0 ? (
          <p className="text-xs text-subtle">There is nothing else in this project that fits. Choose a file from your computer instead.</p>
        ) : (
          <ul className="max-h-64 space-y-1 overflow-y-auto" aria-label="Project media">
            {options.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => setChoice(m.id)}
                  onDoubleClick={() => replaceClipMedia(itemId, m) && closeReplaceMedia()}
                  aria-pressed={choice === m.id}
                  className={cn(
                    'flex h-8 w-full items-center gap-2 rounded-md border px-2 text-left text-xs',
                    choice === m.id ? 'border-accent bg-accent-soft text-text' : 'border-border hover:bg-surface-2',
                  )}
                >
                  {m.kind === 'video' ? <Film size={13} /> : m.kind === 'audio' ? <Music size={13} /> : <Image size={13} />}
                  <span className="min-w-0 flex-1 truncate">{m.name}</span>
                  {m.durationMicros > 0 && <span className="tabular text-subtle">{formatDuration(m.durationMicros)}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
