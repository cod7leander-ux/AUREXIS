/**
 * Generic, typed content registry.
 *
 * All game content (countries, regions, units, weapons, buildings, techs,
 * resources, events, assets) is stored in registries keyed by a stable string
 * ID. Gameplay reads definitions through these registries only. Registries
 * report duplicate and unresolved references instead of failing silently.
 */
export interface Identified {
  id: string;
}

export class Registry<T extends Identified> {
  readonly kind: string;
  private items = new Map<string, T>();

  constructor(kind: string) {
    this.kind = kind;
  }

  add(item: T): T {
    if (!item || typeof item.id !== 'string' || item.id.length === 0) {
      throw new Error(`[registry:${this.kind}] item has no valid string id`);
    }
    if (this.items.has(item.id)) {
      throw new Error(`[registry:${this.kind}] duplicate id "${item.id}"`);
    }
    this.items.set(item.id, item);
    return item;
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  get(id: string): T {
    const item = this.items.get(id);
    if (!item) throw new Error(`[registry:${this.kind}] unknown id "${id}"`);
    return item;
  }

  tryGet(id: string): T | undefined {
    return this.items.get(id);
  }

  get size(): number {
    return this.items.size;
  }

  all(): T[] {
    return [...this.items.values()];
  }

  ids(): string[] {
    return [...this.items.keys()];
  }

  filter(pred: (item: T) => boolean): T[] {
    return this.all().filter(pred);
  }

  /** Collect dangling references with a human-readable path. */
  validateReferences(refs: (item: T) => Array<{ path: string; id: string | undefined; target: Registry<Identified> }>): string[] {
    const errors: string[] = [];
    for (const item of this.items.values()) {
      for (const ref of refs(item)) {
        if (ref.id === undefined || ref.id === null || ref.id === '') continue;
        if (!ref.target.has(ref.id)) {
          errors.push(`${this.kind}.${item.id}.${ref.path}: unknown ${ref.target.kind} "${ref.id}"`);
        }
      }
    }
    return errors;
  }

  toJSON(): T[] {
    return this.all();
  }
}
