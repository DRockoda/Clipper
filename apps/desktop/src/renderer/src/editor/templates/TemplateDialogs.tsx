import { liveSlots, mainSlotOf, missingMedia, type SlotValue, type SlotValues, type Template } from '@clipper/core';
import { Button, Slider } from '@clipper/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorText, notify, useEditor } from '../../state/editor';
import {
  applyTemplateToShort,
  createShortFromTemplate,
  editShortSlots,
  findTemplate,
  openTemplateDialog,
  saveShortAsTemplate,
  shortValues,
  startingValues,
  useTemplates,
} from '../../state/templates';
import { Modal } from '../common';
import { buildScene, drawScene, releaseScene, thumbSize, type PreviewScene } from './preview';
import { SlotForm } from './SlotForm';

/** The three template dialogs: fill a template, change a short's slots, keep a short as a template. */
export function TemplateDialogs() {
  const dialog = useTemplates((s) => s.dialog);
  useTemplates((s) => s.user);
  if (!dialog) return null;
  const close = (): void => openTemplateDialog(null);
  if (dialog.mode === 'save') return <SaveDialog shortId={dialog.shortId} onClose={close} />;
  const template = findTemplate(dialog.templateId);
  if (!template) return null;
  return (
    <FillDialog
      key={`${dialog.mode}:${template.id}`}
      template={template}
      shortId={dialog.mode === 'new' ? null : dialog.shortId}
      frame={dialog.mode === 'frame'}
      onClose={close}
    />
  );
}

function FillDialog({
  template,
  shortId,
  frame,
  onClose,
}: {
  template: Template;
  shortId: string | null;
  /** Put the template on the short instead of changing its slots: the clip that is there fills the main slot. */
  frame: boolean;
  onClose: () => void;
}) {
  const short = useEditor((s) => (shortId ? s.doc?.project.shorts.find((x) => x.id === shortId) : undefined));
  const [values, setValues] = useState<SlotValues>(() => (short && !frame ? shortValues(short, template) : startingValues(template)));
  const [working, setWorking] = useState(false);
  const mainId = frame ? mainSlotOf(template)?.id : undefined;
  const slots = useMemo(
    () => (frame ? template.slots.filter((s) => s.id !== mainId) : short ? liveSlots(short, template) : template.slots),
    [short, template, frame, mainId],
  );
  const missing = missingMedia(template, values).filter((m) => slots.some((s) => s.id === m.id));
  const editing = shortId !== null && !frame;

  const set = (id: string, value: SlotValue | undefined): void =>
    setValues((v) => {
      const next = { ...v };
      if (value === undefined) delete next[id];
      else next[id] = value;
      return next;
    });

  const submit = async (): Promise<void> => {
    setWorking(true);
    try {
      if (frame) applyTemplateToShort(template, values);
      else if (shortId) await editShortSlots(shortId, template, values);
      else await createShortFromTemplate(template, values);
      onClose();
    } catch (err) {
      notify(errorText(err), 'error');
      setWorking(false);
    }
  };

  return (
    <Modal
      title={editing ? `Change “${template.name}”` : frame ? `Put “${template.name}” on the short` : template.name}
      size="xl"
      onClose={onClose}
      footer={
        <>
          {missing.length > 0 && (
            <span className="mr-auto self-center text-xs text-subtle">Needs: {missing.map((m) => m.label).join(', ')}</span>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={working || missing.length > 0} onClick={() => void submit()}>
            {editing || frame ? 'Apply' : 'Create short'}
          </Button>
        </>
      }
    >
      <div className="flex gap-5">
        {!editing && <LivePreview template={template} values={values} />}
        <div className="min-w-0 flex-1 space-y-3">
          {template.description && <p className="text-xs">{template.description}</p>}
          {template.needsVoice && (
            <p className="rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-xs">
              This one is made for a voice-over. Type the lines for now; AI voices come in a later version.
            </p>
          )}
          <SlotForm template={template} slots={slots} values={values} onChange={(id, v) => set(id, v)} />
          {editing && slots.length < template.slots.length && (
            <p className="text-[11px] text-subtle">Settings for parts you deleted from this short aren&apos;t shown.</p>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** The template drawn with what has been typed. Media show as stand-in pictures. */
function LivePreview({ template, values }: { template: Template; values: SlotValues }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<PreviewScene | null>(null);
  const [time, setTime] = useState(template.thumbnailAt);
  const [length, setLength] = useState(template.timing.mode === 'fixed' ? template.timing.duration : 10_000_000);
  const timeRef = useRef(time);
  timeRef.current = time;

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void buildScene(template, values, false).then((built) => {
        const ctx = canvas.current?.getContext('2d');
        if (cancelled || !ctx) return releaseScene(built);
        if (scene.current) releaseScene(scene.current);
        scene.current = built;
        setLength(built.duration);
        drawScene(built, Math.min(timeRef.current, built.duration - 1), ctx, thumbSize(built.short, 480));
      });
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [template, values]);

  useEffect(() => {
    const built = scene.current;
    const ctx = canvas.current?.getContext('2d');
    if (built && ctx) drawScene(built, Math.min(time, built.duration - 1), ctx, thumbSize(built.short, 480));
  }, [time]);

  useEffect(
    () => () => {
      if (scene.current) releaseScene(scene.current);
    },
    [],
  );

  const { width, height } = template.short.canvas;
  return (
    <div className="w-48 shrink-0 space-y-2 self-start">
      <canvas
        ref={canvas}
        className="w-full rounded-md bg-surface-3"
        style={{ aspectRatio: `${width} / ${height}` }}
        aria-label="Preview of the template"
      />
      <Slider
        label="Preview time"
        min={0}
        max={Math.max(1, length - 1)}
        step={50_000}
        value={Math.min(time, length - 1)}
        onChange={setTime}
      />
      <p className="text-[11px] text-subtle">Pictures stand in for your media here.</p>
    </div>
  );
}

function SaveDialog({ shortId, onClose }: { shortId: string; onClose: () => void }) {
  const short = useEditor((s) => s.doc?.project.shorts.find((x) => x.id === shortId));
  const [name, setName] = useState(short?.name ?? 'My template');
  const [description, setDescription] = useState('');
  const [working, setWorking] = useState(false);
  const input = 'w-full rounded-md border border-border bg-surface-2 px-2 text-[13px] text-text outline-none focus:border-accent';

  const submit = async (): Promise<void> => {
    setWorking(true);
    try {
      await saveShortAsTemplate(shortId, name.trim(), description.trim());
      onClose();
    } catch (err) {
      notify(errorText(err), 'error');
      setWorking(false);
    }
  };

  return (
    <Modal
      title="Save as template"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={working || !name.trim()} onClick={() => void submit()}>
            Save template
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p>
          Your clips become slots to swap, and so do the texts. Layout, effects, transitions, captions style and timing stay as they are.
        </p>
        <label className="block space-y-1">
          <span className="text-[11px] text-subtle">Name</span>
          <input
            className={`${input} h-8`}
            value={name}
            maxLength={60}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-[11px] text-subtle">Description (optional)</span>
          <textarea
            className={`${input} resize-none py-1.5`}
            rows={2}
            maxLength={240}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
      </div>
    </Modal>
  );
}
