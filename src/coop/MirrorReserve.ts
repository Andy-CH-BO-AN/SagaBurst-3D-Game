interface Announced { id: number }
interface Body { dispose(): void }

/**
 * Guest bodies the host announced before they enter the world. They are built a few per frame while nobody
 * needs them, so a whole army arriving at once only has to be placed. Arrivals come before the bodies still
 * waiting and share the same frame budget, so neither placing nor a late build stops the frame they arrived in.
 */
export class MirrorReserve<S extends Announced, B extends Body> {
  private readonly queued = new Map<number, S>()
  private readonly built = new Map<number, { spawn: S; body: B }>()
  private readonly arriving = new Map<number, S>()

  /** `place` gets the body, how it was announced and how it arrived. */
  constructor(private readonly create: (spawn: S) => B, private readonly place: (body: B, announced: S, arrived: S) => void,
    private readonly now: () => number = () => performance.now()) {}

  announce(spawns: readonly S[]): void {
    for (const spawn of spawns) if (!this.built.has(spawn.id) && !this.arriving.has(spawn.id)) this.queued.set(spawn.id, spawn)
  }

  /** False when this body was never announced, so the caller builds it itself. */
  arrive(spawn: S): boolean {
    if (!this.arriving.has(spawn.id) && !this.built.has(spawn.id) && !this.queued.delete(spawn.id)) return false
    this.arriving.set(spawn.id, spawn)
    return true
  }

  drop(id: number): void {
    this.queued.delete(id)
    this.arriving.delete(id)
    this.built.get(id)?.body.dispose()
    this.built.delete(id)
  }

  /** Places arrivals, then builds ahead, until `deadline`; true when nothing is left to do. */
  build(deadline: number): boolean {
    while (this.now() < deadline) {
      const late = first(this.arriving), spawn = late ?? first(this.queued)
      if (!spawn) return true
      this.arriving.delete(spawn.id)
      this.queued.delete(spawn.id)
      const ready = this.built.get(spawn.id)
      if (ready) {
        this.built.delete(spawn.id)
        this.place(ready.body, ready.spawn, spawn)
        continue
      }
      let body: B
      try { body = this.create(spawn) } catch (error) { console.warn('[coop] could not mirror actor', error); continue }
      if (late) this.place(body, spawn, spawn)
      else this.built.set(spawn.id, { spawn, body })
    }
    return this.arriving.size === 0 && this.queued.size === 0
  }

  dispose(): void {
    for (const id of [...this.built.keys()]) this.drop(id)
    this.queued.clear()
    this.arriving.clear()
  }
}

function first<S>(spawns: ReadonlyMap<number, S>): S | undefined {
  for (const spawn of spawns.values()) return spawn
  return undefined
}
