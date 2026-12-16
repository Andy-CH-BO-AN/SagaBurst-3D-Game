/**
 * Weakly tracks live scene actors so a LAN co-op host can snapshot every NPC and
 * mount in a scene (Town, arena) without each owning controller reporting them.
 * Entries never keep an actor alive; dispose() removes them eagerly.
 */
// The project targets ES2020 typings; every supported browser/Electron runtime has WeakRef (ES2021).
interface WeakRefLike<T extends object> { deref(): T | undefined }
const WeakRefImpl = (globalThis as unknown as { WeakRef: new <T extends object>(target: T) => WeakRefLike<T> }).WeakRef

export class LiveActorRegistry<T extends object> {
  private readonly refs = new Set<WeakRefLike<T>>()
  private readonly byActor = new WeakMap<T, WeakRefLike<T>>()

  /** Changes whenever an actor joins or leaves; indexes over the registry rebuild on it. */
  revision = 0

  add(actor: T): void {
    if (this.byActor.has(actor)) return
    this.revision++
    const ref = new WeakRefImpl(actor)
    this.byActor.set(actor, ref)
    this.refs.add(ref)
  }

  delete(actor: T): void {
    const ref = this.byActor.get(actor)
    if (!ref) return
    this.revision++
    this.refs.delete(ref)
    this.byActor.delete(actor)
  }

  /** Live actors matching the filter; collected entries are pruned. */
  collect(filter: (actor: T) => boolean, out: T[] = []): T[] {
    out.length = 0
    for (const ref of this.refs) {
      const actor = ref.deref()
      if (!actor) { this.refs.delete(ref); continue }
      if (filter(actor)) out.push(actor)
    }
    return out
  }
}

/**
 * Finds a live actor by id without walking the registry per query: rebuilt only after an actor
 * joined or left. Ids may repeat (a replaced body, another scene), so the caller's `accept` is
 * asked at query time and the most recently registered match wins.
 */
export class LiveActorIndex<T extends object> {
  private readonly byId = new Map<string, T[]>()
  private revision = -1

  constructor(private readonly registry: LiveActorRegistry<T>, private readonly idOf: (actor: T) => string) {}

  find(id: string, accept: (actor: T) => boolean): T | undefined {
    if (this.revision !== this.registry.revision) {
      this.byId.clear()
      for (const actor of this.registry.collect(() => true)) {
        const key = this.idOf(actor), same = this.byId.get(key)
        if (same) same.push(actor)
        else this.byId.set(key, [actor])
      }
      this.revision = this.registry.revision
    }
    const actors = this.byId.get(id)
    if (actors) for (let i = actors.length - 1; i >= 0; i--) if (accept(actors[i])) return actors[i]
    return undefined
  }
}
