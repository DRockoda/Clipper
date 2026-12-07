import { cardData, cardDef, cardSummary, setPath, type TextItem } from '@clipper/core';
import { SectionTitle } from '../common';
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
  return (
    <>
      <section className="space-y-2">
        <SectionTitle>{def?.name ?? 'Card'}</SectionTitle>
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
      </section>
      <AnimationSection item={item} edit={edit} />
      <PlacementSection item={item} edit={edit} />
    </>
  );
}
