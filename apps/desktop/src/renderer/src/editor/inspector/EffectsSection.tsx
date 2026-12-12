import {
  addEffect,
  cleanupKey,
  cleanupSteps,
  isColourTool,
  EFFECT_CATEGORIES,
  effectDef,
  listEffects,
  moveEffect,
  newEffect,
  removeEffect,
  resolveStatic,
  updateEffect,
  setStaticValue,
  type AudioItem,
  type Effect,
  type EffectsItem,
  type EffectScope,
} from '@clipper/core';
import { cn, IconButton, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Toggle, Select } from '@clipper/ui';
import { ArrowDown, ArrowUp, BookmarkPlus, ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useContent } from '../../state/content';
import { applyEffectPresetTo, applyEffectsToAll, copyEffects, hasCopiedEffects, pasteEffects, useEditor } from '../../state/editor';
import { saveEffectPreset, usePresets } from '../../state/presets';
import { Section } from '../controls';
import { LookPicker } from './LookPicker';
import { ColourToolBody } from './ColourTools';
import { EaseControl, ParamField, useItemEdit } from './fields';
import { NamePrompt } from './NamePrompt';

/**
 * The clip's effect stack, applied top to bottom: add from the menu (or drag from the library),
 * switch each on/off, reorder, remove, and save the whole stack as a preset.
 */
export function EffectsSection({ item, title = 'Effects' }: { item: EffectsItem; title?: string }) {
  const edit = useItemEdit<EffectsItem>(item.id);
  const sound = item.type === 'audio';
  const presets = usePresets((s) => s.effects);
  const starters = useContent((s) => s.library.effectPresets);
  useContent((s) => s.revision);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [naming, setNaming] = useState(false);
  const available = listEffects().filter((d) => !d.hidden && d.appliesTo.includes(item.type));
  const shown = shownEffects(item);

  return (
    <Section
      id={sound ? 'sound-effects' : 'effects'}
      title={title}
      empty={shown.length === 0 && !naming}
      info={[
        sound ? 'Press + or drag one from Effects, under Audio.' : 'Press + or drag one from Effects in the library.',
        'Switch each one on or off.',
        'They apply from top to bottom.',
      ]}
      action={
        <span className="flex items-center">
          {!sound && shown.length > 0 && (
            <IconButton label="Save this stack as a preset" size="sm" onClick={() => setNaming(true)}>
              <BookmarkPlus size={13} />
            </IconButton>
          )}
          <Menu>
            <MenuTrigger asChild>
              <IconButton label={sound ? 'Add sound effect' : 'Add effect'} size="sm">
                <Plus size={14} />
              </IconButton>
            </MenuTrigger>
            <MenuContent align="end" className="max-h-96 overflow-y-auto">
              <MenuItem disabled={item.effects.length === 0} onSelect={() => copyEffects(item.id)}>
                Copy effects
              </MenuItem>
              <MenuItem disabled={!hasCopiedEffects()} onSelect={() => pasteEffects(item.id)}>
                Paste effects
              </MenuItem>
              {!sound && <MenuItem onSelect={() => applyEffectsToAll(item.id)}>Put these on every clip</MenuItem>}
              <MenuSeparator />
              {!sound && presets.length > 0 && (
                <>
                  <MenuLabel>My presets</MenuLabel>
                  {presets.map((p) => (
                    <MenuItem key={p.id} onSelect={() => applyEffectPresetTo(p, 0, item.id)}>
                      {p.name}
                    </MenuItem>
                  ))}
                  <MenuSeparator />
                </>
              )}
              {!sound && starters.length > 0 && (
                <>
                  <MenuLabel>Starter presets</MenuLabel>
                  {starters.map((p) => (
                    <MenuItem key={p.id} onSelect={() => applyEffectPresetTo(p, 0, item.id)}>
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
                      <MenuItem key={d.type} onSelect={() => edit.change(`Add ${d.name}`, (it) => addEffect(it, newEffect(d.type)), true)}>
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
      {naming && (
        <NamePrompt
          placeholder="Preset name"
          onCancel={() => setNaming(false)}
          onSave={(name) => {
            setNaming(false);
            void saveEffectPreset(
              name,
              item.effects.map(({ type, enabled, scope, params }) => ({ type, enabled, scope, params })),
            );
          }}
        />
      )}
      <ul className="space-y-1">
        {shown.map((effect, index) => (
          <EffectRow
            key={effect.id}
            item={item}
            effect={effect}
            index={index}
            open={open[effect.id] ?? opensByItself(effect, index === shown.length - 1)}
            onToggleOpen={() =>
              setOpen((o) => ({ ...o, [effect.id]: !(o[effect.id] ?? opensByItself(effect, index === shown.length - 1)) }))
            }
          />
        ))}
      </ul>
    </Section>
  );
}

/** The advanced tools open to their controls when added; of the others, only the last one does. */
const opensByItself = (effect: Effect, last: boolean): boolean => last || effectDef(effect.type)?.category === 'advanced';

/** How far the cleaned copy of this clip's sound is (it is made in the background, from all its clean-up effects). */
function CleanupStatus({ item }: { item: AudioItem }) {
  const key = cleanupKey(cleanupSteps(item.effects));
  const copy = useEditor((s) => (key ? s.media[item.mediaId]?.cleaned?.[key] : undefined));
  if (!key) return null;
  const status = copy?.error
    ? `Failed: ${copy.error}. Playing the original.`
    : copy?.url
      ? 'Cleaned copy ready.'
      : `Cleaning in the background… ${Math.round((copy?.fraction ?? 0) * 100)}% (plays the original until done)`;
  return (
    <p data-cleanup className={cn('tabular text-[11px]', copy?.error ? 'text-danger' : 'text-subtle')}>
      {status}
    </p>
  );
}

/** The effects listed here: the blend mode has its own control. */
const shownEffects = (item: EffectsItem): Effect[] => item.effects.filter((e) => !effectDef(e.type)?.hidden);

function EffectRow({
  item,
  effect,
  index,
  open,
  onToggleOpen,
}: {
  item: EffectsItem;
  effect: Effect;
  index: number;
  open: boolean;
  onToggleOpen: () => void;
}) {
  const edit = useItemEdit<EffectsItem>(item.id);
  const def = effectDef(effect.type);
  const values = def ? resolveStatic(def.params, effect.params) : effect.params;
  const shown = shownEffects(item);
  const count = shown.length;
  const stackIndex = (i: number): number => item.effects.findIndex((e) => e.id === shown[i]?.id);
  const paths = def ? def.params.map((p) => `effects.${effect.id}.${p.key}`) : [];
  // Pixel effects can be limited to the inside or outside of the clip's masks.
  const masks = item.type === 'video' ? item.masks : [];
  const scopable = !!def && def.kind === 'pixel' && !def.stage && masks.length > 0;
  const allCut = masks.length > 0 && masks.every((m) => m.cut || !m.enabled);

  return (
    // The card spans the diamonds' gutter too, so its fields have room (the diamonds sit inside it).
    <li className={cn('animate-rise -mr-7 overflow-hidden rounded-lg bg-surface-2', !effect.enabled && 'opacity-60')}>
      <div className="flex h-9 items-center gap-1 pr-1 pl-2">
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
          onClick={() => edit.change('Reorder effects', (it) => moveEffect(it, effect.id, stackIndex(index - 1)), true)}
        >
          <ArrowUp size={12} />
        </IconButton>
        <IconButton
          label="Move down"
          size="sm"
          disabled={index === count - 1}
          onClick={() => edit.change('Reorder effects', (it) => moveEffect(it, effect.id, stackIndex(index + 1)), true)}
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
      {open && def && (def.params.length > 0 || scopable) && (
        <div className="space-y-2 border-t border-border py-2.5 pr-[38px] pl-2.5">
          {scopable && (
            <label className="flex h-7 items-center gap-2 rounded-lg bg-surface-3 pl-2 text-xs">
              <span className="shrink-0 text-subtle">Applies to</span>
              <Select
                className="h-full min-w-0 flex-1 bg-transparent pr-1 text-right text-text outline-none"
                value={effect.scope}
                onChange={(e) =>
                  edit.change(
                    'Effect area',
                    (it) => updateEffect(it, effect.id, (x) => ({ ...x, scope: e.target.value as EffectScope })),
                    true,
                  )
                }
              >
                <option value="all">Whole clip</option>
                <option value="inside">Inside the masks</option>
                <option value="outside">Outside the masks</option>
              </Select>
            </label>
          )}
          {scopable && effect.scope !== 'all' && allCut && (
            <p className="text-[11px] leading-snug text-warning">
              Every mask cuts the clip out, so only the inside shows.{' '}
              <button
                type="button"
                className="underline"
                onClick={() =>
                  edit.change(
                    'Masks only limit effects',
                    (it) => (it.type === 'video' ? { ...it, masks: it.masks.map((m) => ({ ...m, cut: false })) } : it),
                    true,
                  )
                }
              >
                Keep the whole clip
              </button>
            </p>
          )}
          {isColourTool(def.type) && item.type === 'video' ? (
            <ColourToolBody item={item} effect={effect} />
          ) : def.type === 'filter' ? (
            <>
              <LookPicker
                value={String(values['preset'])}
                onChange={(look) => edit.change('Filter', (it) => setStaticValue(it, `effects.${effect.id}.preset`, look), true)}
              />
              {def.params
                .filter((p) => p.key !== 'preset')
                .map((p) => (
                  <ParamField key={p.key} def={p} item={item} path={`effects.${effect.id}.${p.key}`} value={values[p.key]!} edit={edit} />
                ))}
            </>
          ) : (
            def.params.map((p) => (
              <ParamField key={p.key} def={p} item={item} path={`effects.${effect.id}.${p.key}`} value={values[p.key]!} edit={edit} />
            ))
          )}
          {def.cleanup && item.type === 'audio' && <CleanupStatus item={item} />}
          <EaseControl item={item} paths={paths} edit={edit} />
        </div>
      )}
    </li>
  );
}
