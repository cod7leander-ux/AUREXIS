/**
 * Minimal typed event bus. Simulation systems talk to presentation (audio, VFX,
 * UI notifications) exclusively through these events; no simulation code ever
 * references an asset file path.
 */
export type Listener<T> = (payload: T) => void;

export class Emitter<M extends object> {
  private map = new Map<keyof M, Set<Listener<never>>>();

  on<K extends keyof M>(key: K, fn: Listener<M[K]>): () => void {
    let set = this.map.get(key);
    if (!set) {
      set = new Set();
      this.map.set(key, set);
    }
    set.add(fn as Listener<never>);
    return () => this.off(key, fn);
  }

  once<K extends keyof M>(key: K, fn: Listener<M[K]>): () => void {
    const off = this.on(key, (payload) => {
      off();
      fn(payload);
    });
    return off;
  }

  off<K extends keyof M>(key: K, fn: Listener<M[K]>): void {
    this.map.get(key)?.delete(fn as Listener<never>);
  }

  emit<K extends keyof M>(key: K, payload: M[K]): void {
    const set = this.map.get(key);
    if (!set) return;
    // Copy so handlers may subscribe/unsubscribe during dispatch.
    for (const fn of [...set]) {
      try {
        (fn as Listener<M[K]>)(payload);
      } catch (err) {
        // Presentation handlers must never break the simulation.
        console.error(`[events] handler for "${String(key)}" failed`, err);
      }
    }
  }

  clear(): void {
    this.map.clear();
  }
}
