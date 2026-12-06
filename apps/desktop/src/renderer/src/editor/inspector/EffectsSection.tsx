import {
  addEffect,
  EFFECT_CATEGORIES,
  effectDef,
  listEffects,
  moveEffect,
  newEffect,
  removeEffect,
  resolveStatic,
  updateEffect,
  type Effect,
  type VisualItem,
} from '@clipper/core';
import { cn, IconButton, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Toggle } from '@clipper/ui';
import { ArrowDown, ArrowUp, BookmarkPlus, ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useContent } from '../../state/content';
import { applyEffectPresetTo } from '../../state/editor';
import { saveEffectPreset, usePresets } from '../../state/presets';
import { SectionTitle } from '../common';
import { EaseControl, ParamField, useItemEdit } from './fields';
import { NamePrompt } from './NamePrompt';

/**
 * The clip's effect stack, applied top to bottom: add from the menu (or drag from the library),
 * switch each on/off, reorder, remove, and save the whole stack as a preset.
 */
export function EffectsSection({ item }: { item: VisualItem }) {
  const edit = useItemEdit<VisualItem>(item.id);
  const presets = usePresets((s) => s.effects);
  const starters = useContent((s) => s.library.effectPresets);
  useContent((s) => s.revision);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [naming, setNaming] = useState(false);
  const available = listEffects().filter((d) => d.appliesTo.includes(item.type));

  return (
    <section>
      <SectionTitle
        action={
          <span className="flex items-center">
            {item.effects.length > 0 && (
              <IconButton label="Save this stack as a preset" size="sm" onClick={() => setNaming(true)}>
                <BookmarkPlus size={13} />
              </IconButton>
            )}
            <Menu>
              <MenuTrigger asChild>
                <IconButton label="Add effect" size="sm">
                  <Plus size={14} />
                </IconButton>
              </MenuTrigger>
              <MenuContent align="end" className="max-h-96 overflow-y-auto">
                {presets.length > 0 && (
                  <>
                    <MenuLabel>My presets</MenuLabel>
                    {presets.map((p) => (
                      <MenuItem key={p.id} onSelect={() => applyEffectPresetTo(p, item.id)}>
                        {p.name}
                      </MenuItem>
                    ))}
                    <MenuSeparator />
                  </>
                )}
                {starters.length > 0 && (
                  <>
                    <MenuLabel>Starter presets</MenuLabel>
                    {starters.map((p) => (
                      <MenuItem key={p.id} onSelect={() => applyEffectPresetTo(p, item.id)}>
                        {p.name}
                      </MenuItem>
                    ))}
                    <MenuSeparator />
                  </>
                )}
                {EFFECT_CATEGORIES.map((c) => {
                  const defs = available.filter((d) => d.category === c.id);
                  if (!defs.length) return null;
                  return (
                    <div key={c.id}>
                      <MenuLabel>{c.label}</MenuLabel>
                      {defs.map((d) => (
                        <MenuItem
                          key={d.type}
                          onSelect={() => edit.change(`Add ${d.name}`, (it) => addEffect(it, newEffect(d.type)), true)}
                        >
                          {d.name}
                        </MenuItem>
                      ))}
                    </div>
                  );
                })}
              </MenuContent>
            </Menu>
          </span>
        }
      >
        Effects
      </SectionTitle>
      {naming && (
        <NamePrompt
          placeholder="Preset name"
          onCancel={() => setNaming(false)}
          onSave={(name) => {
            setNaming(false);
            void saveEffectPreset(
              name,
              item.effects.map(({ type, enabled, params }) => ({ type, enabled, params })),
            );
          }}
        />
      )}
      {item.effects.length === 0 && (
        <p className="text-[11px] text-subtle">No effects. Add one with +, or drag one from Effects in the library.</p>
      )}
      <ul className="space-y-1">
        {item.effects.map((effect, index) => (
          <EffectRow
            key={effect.id}
            item={item}
            effect={effect}
            index={index}
            open={open[effect.id] ?? index === item.effects.length - 1}
            onToggleOpen={() => setOpen((o) => ({ ...o, [effect.id]: !(o[effect.id] ?? index === item.effects.length - 1) }))}
          />
        ))}
      </ul>
    </section>
  );
}

function EffectRow({
  item,
  effect,
  index,
  open,
  onToggleOpen,
}: {
  item: VisualItem;
  effect: Effect;
  index: number;
  open: boolean;
  onToggleOpen: () => void;
}) {
  const edit = useItemEdit<VisualItem>(item.id);
  const def = effectDef(effect.type);
  const values = def ? resolveStatic(def.params, effect.params) : effect.params;
  const count = item.effects.length;
  const paths = def ? def.params.map((p) => `effects.${effect.id}.${p.key}`) : [];

  return (
    <li className={cn('rounded-md border border-border', !effect.enabled && 'opacity-60')}>
      <div className="flex h-8 items-center gap-1 pr-1 pl-1.5">
        <button
          type="button"
          aria-label={open ? 'Collapse' : 'Expand'}
          aria-expanded={open}
          className="text-subtle hover:text-text"
          onClick={onToggleOpen}
        >
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        <Toggle
          checked={effect.enabled}
          label={`${def?.name ?? effect.type} on`}
          onChange={(enabled) =>
            edit.change(enabled ? 'Effect on' : 'Effect off', (it) => updateEffect(it, effect.id, (e) => ({ ...e, enabled })), true)
          }
        />
        <button
          type="button"
          className="min-w-0 flex-1 truncate text-left text-xs font-medium"
          onClick={onToggleOpen}
          title={def?.description}
        >
          {def?.name ?? `${effect.type} (unknown)`}
        </button>
        <IconButton
          label="Move up"
          size="sm"
          disabled={index === 0}
          onClick={() => edit.change('Reorder effects', (it) => moveEffect(it, effect.id, index - 1), true)}
        >
          <ArrowUp size={12} />
        </IconButton>
        <IconButton
          label="Move down"
          size="sm"
          disabled={index === count - 1}
          onClick={() => edit.change('Reorder effects', (it) => moveEffect(it, effect.id, index + 1), true)}
        >
          <ArrowDown size={12} />
        </IconButton>
        <IconButton
          label="Remove effect"
          size="sm"
          onClick={() => edit.change(`Remove ${def?.name ?? 'effect'}`, (it) => removeEffect(it, effect.id), true)}
        >
          <Trash2 size={12} />
        </IconButton>
      </div>
      {open && def && def.params.length > 0 && (
        <div className="space-y-1.5 border-t border-border p-2">
          {def.params.map((p) => (
            <ParamField key={p.key} def={p} item={item} path={`effects.${effect.id}.${p.key}`} value={values[p.key]!} edit={edit} />
          ))}
          <EaseControl item={item} paths={paths} edit={edit} />
        </div>
      )}
    </li>
  );
}
