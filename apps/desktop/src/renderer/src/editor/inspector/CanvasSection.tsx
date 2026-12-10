import { mainSlotOf, type Short, type SlotValue, type SlotValues, type Template } from '@clipper/core';
import { Button } from '@clipper/ui';
import { Moon, Sun } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { swapPresetTheme, themeOfTemplate, type PresetTheme } from '../../state/preset-theme';
import { updateShort, useEditor } from '../../state/editor';
import {
  canvasBlurOf,
  canvasClipKinds,
  canvasFillOf,
  editTemplateFrame,
  framedTemplateOf,
  removeTemplateFrame,
  setCanvasFill,
  setCanvasMargin,
  withCanvasBlur,
  shortValues,
  type CanvasFill,
} from '../../state/templates';
import { NumberField, SectionTitle, Segmented } from '../common';
import { BlurFillControls, useShortEdit } from './fields';
import { SlotForm } from '../templates/SlotForm';

/**
 * The canvas, in the Inspector (it opens here when nothing else is selected): with a canvas on the short, its words, font,
 * spacing, picture and margin; with none, what fills the frame round the video. Changes show in the preview as they are made.
 */
export function CanvasSection({ short }: { short: Short }) {
  const template = framedTemplateOf(short);
  return (
    <section className="space-y-3" data-canvas-section>
      <SectionTitle>{template ? `Preset: ${template.name}` : 'Preset: None'}</SectionTitle>
      {template ? (
        <CanvasOptions key={`${short.id}:${template.id}`} short={short} template={template} />
      ) : (
        <NoCanvasOptions short={short} />
      )}
    </section>
  );
}

const FILLS: Array<{ value: CanvasFill; label: string; title: string }> = [
  { value: 'blur', label: 'Gaussian blur', title: 'A blurred copy of the video fills the frame behind it' },
  { value: 'color', label: 'Solid colour', title: 'The video is shown whole on a plain colour' },
  { value: 'crop', label: 'Crop', title: 'The video is enlarged to cover the frame (the sides are cut)' },
];

function NoCanvasOptions({ short }: { short: Short }) {
  const fill = canvasFillOf(short);
  const kinds = canvasClipKinds(short);
  // Crop enlarges one picture to cover the frame: windows are cropped to their frames already, so a short of windows only has no Crop.
  const options = kinds.plain || !kinds.layouts ? FILLS : FILLS.filter((f) => f.value !== 'crop');
  const edit = useShortEdit();
  const blur = canvasBlurOf(short);
  return (
    <div className="space-y-2.5" data-canvas-fill>
      <p className="text-[11px] text-subtle">
        {kinds.layouts
          ? 'Your video as it is. Choose what fills the frame round it, and behind its windows when one is moved away from the edge.'
          : 'Your video as it is. Choose what fills the frame round it.'}
      </p>
      <div>
        <div className="mb-1 text-[11px] text-muted">Fill with</div>
        <Segmented<CanvasFill>
          value={fill ?? (options.some((o) => o.value === 'crop') ? 'crop' : 'blur')}
          onChange={(v) => setCanvasFill(v)}
          options={options}
        />
      </div>
      {fill === 'blur' && (
        <BlurFillControls
          amount={blur.amount}
          zoom={blur.zoom}
          onStart={edit.start}
          onChange={(patch, final) => edit.change('Background blur', (s) => withCanvasBlur(s, patch), final)}
        />
      )}
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={short.canvas.background}
          aria-label="Canvas colour"
          className="h-7 w-10 cursor-pointer rounded border border-border bg-transparent"
          onChange={(e) =>
            fill === 'color'
              ? setCanvasFill('color', e.target.value)
              : updateShort(short.id, 'Canvas colour', (s) => ({ ...s, canvas: { ...s.canvas, background: e.target.value } }))
          }
        />
        <span className="font-mono text-xs text-muted">{short.canvas.background}</span>
        {fill !== 'color' && (
          <Button size="sm" variant="ghost" onClick={() => setCanvasFill('color')}>
            Use the colour
          </Button>
        )}
      </div>
    </div>
  );
}

function CanvasOptions({ short, template }: { short: Short; template: Template }) {
  const stored = useEditor((s) => s.doc?.project.shorts.find((x) => x.id === short.id)?.templateRef?.values);
  const [values, setValues] = useState<SlotValues>(() => shortValues(short, template));
  const timer = useRef<number | undefined>(undefined);
  const main = mainSlotOf(template)?.id;
  // The video and the music are not the canvas's: they have their own places.
  // A preset with a light and a dark version has its switch above: the card's own theme field would be a second one.
  const twinned = themeOfTemplate(template) !== null;
  const slots = useMemo(
    () => template.slots.filter((s) => s.id !== main && s.id !== 'music' && !(twinned && s.id === 'theme')),
    [template, main, twinned],
  );
  const [margin, setMargin] = useState(short.templateRef?.margin ?? 40);
  const marginTimer = useRef<number | undefined>(undefined);
  const storedMargin = short.templateRef?.margin;

  // The short changed from outside (undo, redo): show its values.
  useEffect(() => {
    if (timer.current === undefined) setValues(shortValues(short, template));
  }, [stored]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (marginTimer.current === undefined) setMargin(storedMargin ?? 40);
  }, [storedMargin]);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(marginTimer.current);
    },
    [],
  );

  const change = (id: string, value: SlotValue | undefined): void => {
    const next = { ...values };
    if (value === undefined) delete next[id];
    else next[id] = value;
    setValues(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      editTemplateFrame(template, next);
    }, 250);
  };

  const theme = themeOfTemplate(template);

  return (
    <div className="space-y-4">
      {theme && (
        <div data-preset-theme>
          <div className="mb-1 text-[11px] text-muted">Theme</div>
          <Segmented<PresetTheme>
            value={theme}
            onChange={swapPresetTheme}
            options={[
              {
                value: 'light',
                label: (
                  <>
                    <Sun size={12} /> Light
                  </>
                ),
              },
              {
                value: 'dark',
                label: (
                  <>
                    <Moon size={12} /> Dark
                  </>
                ),
              },
            ]}
          />
        </div>
      )}
      <NumberField
        label="Margin"
        value={margin}
        min={0}
        max={160}
        step={2}
        suffix="px"
        onChange={(v) => {
          setMargin(v);
          window.clearTimeout(marginTimer.current);
          marginTimer.current = window.setTimeout(() => {
            marginTimer.current = undefined;
            setCanvasMargin(template, v);
          }, 250);
        }}
      />
      <SlotForm template={template} slots={slots} values={values} onChange={(id, v) => change(id, v)} />
      <Button size="sm" variant="ghost" onClick={removeTemplateFrame}>
        Take the preset off
      </Button>
    </div>
  );
}
