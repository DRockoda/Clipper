import { Button } from '@clipper/ui';
import { useState } from 'react';

/** Inline "name it" row for saving presets: Enter saves, Escape cancels. */
export function NamePrompt({
  placeholder,
  onSave,
  onCancel,
}: {
  placeholder: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const save = (): void => {
    const n = name.trim();
    if (n) onSave(n.slice(0, 80));
  };
  return (
    <div className="mb-2 flex items-center gap-1">
      <input
        autoFocus
        value={name}
        placeholder={placeholder}
        aria-label={placeholder}
        maxLength={80}
        className="h-7 min-w-0 flex-1 rounded-md border border-border bg-surface-2 px-2 text-xs outline-none focus:border-accent"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') save();
          else if (e.key === 'Escape') onCancel();
        }}
      />
      <Button size="sm" variant="primary" disabled={!name.trim()} onClick={save}>
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
