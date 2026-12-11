import { cardData, cardDef, cardSummary, setPath, type CardValue, type TextItem } from '@clipper/core';
import { cn } from '@clipper/ui';
import { ColorField, Section, SliderRow, SwitchRow } from '../controls';
import { NumberField } from '../common';
import { SHAPE_PICKS } from '../shape-tool';
import { FieldEditor } from '../FieldEditor';
import { useItemEdit } from './fields';
import { AnimationSection, PlacementSection } from './TextSection';

/** A card item (tweet, chat, quiz…): its fields from the card registry, then in/out animation and placement. */
export function CardSection({ item }: { item: TextItem }) {
  const edit = useItemEdit<TextItem>(item.id);
  const card = item.card!;
  const def = cardDef(card.kind);
  const data = cardData(card);
  const fields = (def?.fields ?? []).filter((f) => f.type !== 'hidden');
  const set = (key: string, label: string, value: unknown, final: boolean): void =>
    edit.change(
      `Edit ${label}`,
      (it) => {
        const next = setPath(it, `card.data.${key}`, value) as TextItem;
        return { ...next, content: cardSummary({ kind: next.card!.kind, data: cardData(next.card!) }) };
      },
      final,
    );
  if (card.kind === 'shape')
    return (
      <>
        <ShapeSettings data={data} onStart={() => edit.start()} set={set} />
        <AnimationSection item={item} edit={edit} />
      </>
    );
  return (
    <>
      <Section id="card" title={def?.name ?? 'Card'}>
        {def && <p className="text-[11px] text-subtle">{def.description}</p>}
        {fields.map((f) => (
          <FieldEditor
            key={f.key}
            field={{ label: f.label, type: f.type as 'text', options: f.options, min: f.min, max: f.max, step: f.step, hint: f.hint }}
            value={data[f.key]}
            onStart={() => edit.start()}
            onChange={(v, final) => set(f.key, f.label, v, final)}
          />
        ))}
      </Section>
      <AnimationSection item={item} edit={edit} />
      <PlacementSection item={item} edit={edit} />
    </>
  );
}

function ShapeSettings({
  data,
  onStart,
  set,
}: {
  data: Record<string, CardValue>;
  onStart: () => void;
  set: (key: string, label: string, value: unknown, final: boolean) => void;
}) {
  const shape = String(data['shape']);
  const number = (key: string): number => Number(data[key]);
  const size = (key: 'width' | 'height', label: string) => (
    <NumberField
      label={label}
      value={number(key)}
      min={4}
      max={4000}
      digits={0}
      onScrubStart={onStart}
      onChange={(v, final) => set(key, label, Math.round(v), final)}
    />
  );
  return (
    <Section id="card" title="Shape">
      <div className="grid grid-cols-6 gap-1" role="radiogroup" aria-label="Shape">
        {SHAPE_PICKS.filter((s) => s.id !== 'rounded').map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={shape === s.shape}
            aria-label={s.id === 'ellipse' ? 'Ellipse' : s.label}
            title={s.id === 'ellipse' ? 'Ellipse' : s.label}
            onClick={() => set('shape', 'shape', s.shape, true)}
            className={cn(
              'grid h-8 place-items-center rounded-lg',
              shape === s.shape ? 'bg-primary text-on-primary' : 'text-muted hover:bg-surface-3 hover:text-text',
            )}
          >
            <s.icon size={15} />
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {size('width', 'Width')}
        {size('height', shape === 'line' ? 'Thickness' : 'Height')}
      </div>
      <SwitchRow label="Filled" checked={data['filled'] === true} onChange={(v) => set('filled', 'fill', v, true)} />
      {data['filled'] === true && (
        <ColorField
          label="Fill colour"
          value={String(data['fill'])}
          onStart={onStart}
          onChange={(v, f) => set('fill', 'Fill colour', v, f)}
        />
      )}
      <SliderRow
        label="Outline"
        value={number('outline')}
        min={0}
        max={80}
        suffix="px"
        def={0}
        onStart={onStart}
        onChange={(v, f) => set('outline', 'Outline', v, f)}
      />
      {(number('outline') > 0 || data['filled'] !== true) && (
        <ColorField
          label="Outline colour"
          value={String(data['outlineColor'])}
          onStart={onStart}
          onChange={(v, f) => set('outlineColor', 'Outline colour', v, f)}
        />
      )}
      {(shape === 'rectangle' || shape === 'bubble') && (
        <SliderRow
          label="Corners"
          name="Rounded corners"
          value={number('radius')}
          min={0}
          max={500}
          suffix="px"
          def={0}
          onStart={onStart}
          onChange={(v, f) => set('radius', 'Rounded corners', v, f)}
        />
      )}
    </Section>
  );
}
