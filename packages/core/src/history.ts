/**
 * Undo/redo by snapshots. Documents are immutable with structural sharing, so keeping old states
 * is cheap. Unlimited within a session (SPEC §6.3), capped only to bound memory.
 */
export interface HistoryEntry<T> {
  state: T;
  label: string;
}

export class History<T> {
  private past: Array<HistoryEntry<T>> = [];
  private future: Array<HistoryEntry<T>> = [];

  constructor(private readonly limit = 1000) {}

  /** Records `previous` (the state before a change labelled `label`). Clears redo. */
  record(previous: T, label: string): void {
    this.past.push({ state: previous, label });
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  undo(current: T): HistoryEntry<T> | null {
    const entry = this.past.pop();
    if (!entry) return null;
    this.future.push({ state: current, label: entry.label });
    return entry;
  }

  redo(current: T): HistoryEntry<T> | null {
    const entry = this.future.pop();
    if (!entry) return null;
    this.past.push({ state: current, label: entry.label });
    return entry;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoLabel(): string | null {
    return this.past[this.past.length - 1]?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.future[this.future.length - 1]?.label ?? null;
  }

  get size(): number {
    return this.past.length;
  }
}
