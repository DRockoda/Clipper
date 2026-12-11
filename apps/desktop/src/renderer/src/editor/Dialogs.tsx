import { Button, cn, IconButton } from '@clipper/ui';
import { AlertTriangle, Info, X } from 'lucide-react';
import { useState } from 'react';
import { dismissNotice, resolveUnsavedPrompt, useEditor } from '../state/editor';
import { Modal } from './common';

/** "Save changes?" before something replaces or closes the open project. */
export function UnsavedPrompt() {
  const prompt = useEditor((s) => s.unsavedPrompt);
  const name = useEditor((s) => s.doc?.project.name ?? 'this project');
  const [busy, setBusy] = useState(false);
  if (!prompt) return null;

  const choose = (choice: 'save' | 'discard' | 'cancel'): void => {
    setBusy(true);
    void resolveUnsavedPrompt(choice).finally(() => setBusy(false));
  };

  return (
    <Modal
      title={prompt.title}
      onClose={busy ? undefined : () => choose('cancel')}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => choose('cancel')}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => choose('discard')}>
            Don&apos;t save
          </Button>
          <Button variant="primary" disabled={busy} autoFocus onClick={() => choose('save')}>
            Save
          </Button>
        </>
      }
    >
      Your changes to <span className="font-medium text-text">{name}</span> aren&apos;t saved. Save them first?
    </Modal>
  );
}

/** Short messages in the bottom-right corner ("Saved", import errors…). */
export function Notices() {
  const notices = useEditor((s) => s.notices);
  if (!notices.length) return null;
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-40 flex w-80 flex-col gap-2" aria-live="polite">
      {notices.map((n) => (
        <div
          key={n.id}
          role={n.kind === 'error' ? 'alert' : 'status'}
          className={cn(
            'pointer-events-auto flex animate-rise items-start gap-2 rounded-xl border bg-surface py-2 pr-1 pl-3 text-xs shadow-panel',
            n.kind === 'error' ? 'border-danger/50' : 'border-border',
          )}
        >
          {n.kind === 'error' ? (
            <AlertTriangle size={14} className="mt-px shrink-0 text-danger" />
          ) : (
            <Info size={14} className="mt-px shrink-0 text-accent-text" />
          )}
          <span className="min-w-0 flex-1 py-px text-text">{n.text}</span>
          <IconButton label="Dismiss" size="sm" className="-my-1" onClick={() => dismissNotice(n.id)}>
            <X size={13} />
          </IconButton>
        </div>
      ))}
    </div>
  );
}
