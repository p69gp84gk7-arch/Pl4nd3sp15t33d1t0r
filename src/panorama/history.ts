/** Annuler / refaire : les états d'avant, une suite rapide du même changement ne comptant qu'une fois. */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  private last = '';
  private at = 0;

  constructor(
    private max = 80,
    /** Durée pendant laquelle deux changements de même nom n'en font qu'un (ms). */
    private join = 900,
    private now: () => number = () => Date.now(),
  ) {}

  /** À appeler juste avant un changement, avec l'état actuel et le nom de ce qui change. */
  push(state: T, what: string): void {
    const t = this.now();
    const same = what === this.last && t - this.at < this.join && this.past.length > 0;
    this.last = what;
    this.at = t;
    this.future = [];
    if (same) return;
    this.past.push(state);
    if (this.past.length > this.max) this.past.shift();
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  undo(current: T): T | undefined {
    const v = this.past.pop();
    if (v === undefined) return undefined;
    this.future.push(current);
    this.last = '';
    return v;
  }

  redo(current: T): T | undefined {
    const v = this.future.pop();
    if (v === undefined) return undefined;
    this.past.push(current);
    this.last = '';
    return v;
  }
}
