/** A batch owns identities and cancellation; the renderer's RAF timestamp and a per-frame time budget own the pace. */
export type SpawnStatus = 'pending' | 'complete' | 'cancelled' | 'failed'
export type ActorSpawnStatus = 'queued' | 'spawning' | 'spawned' | 'cancelled' | 'failed'
interface SpawnJob { batch: NpcSpawnBatch; id: string; create(): void }
let activeDisposables: Array<{ dispose(): void }> | undefined

/** Track resources immediately after construction, before mount binding or registration can fail. */
export function trackNpcSpawn<T extends { dispose(): void }>(resource: T): T {
  if (activeDisposables && !activeDisposables.includes(resource)) activeDisposables.push(resource)
  return resource
}
export function assertNpcSpawnJob(): void {
  if (!activeDisposables) throw new Error('NPC materialization requires a frame spawn job')
}

export class NpcSpawnBatch {
  readonly actors = new Map<string, ActorSpawnStatus>()
  status: SpawnStatus = 'pending'
  error?: unknown
  completed = 0
  private sealed = false
  private finish?: () => void
  constructor(private readonly scheduler: NpcSpawnScheduler, private readonly failure?: () => void) {}
  get pending(): number { return [...this.actors.values()].filter(s => s === 'queued' || s === 'spawning').length }
  get ready(): boolean { return this.status === 'complete' }
  enqueue(id: string, create: () => void): boolean {
    if (this.status !== 'pending' || this.sealed || this.actors.has(id)) return false
    this.actors.set(id, 'queued')
    this.scheduler.enqueue({ batch: this, id, create })
    return true
  }
  seal(finish?: () => void): void {
    this.sealed = true; this.finish = finish
    try { this.checkComplete() } catch (error) { this.fail(undefined, error) }
  }
  cancel(): void {
    if (this.status !== 'pending') return
    this.status = 'cancelled'
    for (const [id, state] of this.actors) if (state === 'queued') this.actors.set(id, 'cancelled')
  }
  succeed(id: string): void {
    this.actors.set(id, 'spawned'); this.completed++; this.checkComplete()
  }
  fail(id: string | undefined, error: unknown): void {
    this.error = error; this.cancel(); this.status = 'failed'
    if (id !== undefined) this.actors.set(id, 'failed')
    try { this.failure?.() } catch (cleanupError) { console.error('NPC spawn cleanup failed', cleanupError) }
  }
  private checkComplete(): void {
    if (!this.sealed || this.status !== 'pending' || this.pending) return
    // Finalization belongs to readiness: a failed finalizer is never reported as ready.
    this.finish?.()
    this.status = 'complete'
  }
}

/** A gameplay frame keeps materializing queued actors until it has spent this long (at least one actor). */
export const NPC_SPAWN_FRAME_BUDGET_MS = 6
/** A loading frame runs no simulation, so it may spend longer before the loading screen redraws. */
export const NPC_SPAWN_LOADING_FRAME_BUDGET_MS = 24

export class NpcSpawnScheduler {
  private jobs: SpawnJob[] = []
  private lastFrame: number | undefined
  /** A budget of 0 materializes exactly one actor per frame. */
  constructor(private readonly frameBudgetMs = NPC_SPAWN_FRAME_BUDGET_MS,
    private readonly loadingBudgetMs = NPC_SPAWN_LOADING_FRAME_BUDGET_MS,
    private readonly now: () => number = () => performance.now()) {}
  get pending(): number { return this.jobs.filter(job => job.batch.status === 'pending' && job.batch.actors.get(job.id) === 'queued').length }
  batch(onFailure?: () => void): NpcSpawnBatch { return new NpcSpawnBatch(this, onFailure) }
  enqueue(job: SpawnJob): void { this.jobs.push(job) }
  /** Call only with the browser RAF timestamp (shared by all callbacks in that render frame). */
  tick(frame: number, budgetMs = this.frameBudgetMs): void {
    if (activeDisposables || this.lastFrame !== undefined && frame <= this.lastFrame) return
    // Record even an empty frame: reentrant enqueues cannot reopen this frame's budget.
    this.lastFrame = frame
    const started = this.now()
    do {
      const job = this.nextJob()
      // A failed actor ends the frame; other owners continue on the next one.
      if (!job || !this.materialize(job)) return
    } while (this.now() - started < budgetMs)
  }
  private nextJob(): SpawnJob | undefined {
    let job: SpawnJob | undefined
    while ((job = this.jobs.shift())) {
      if (job.batch.status === 'pending' && job.batch.actors.get(job.id) === 'queued') return job
    }
    return undefined
  }
  private materialize(job: SpawnJob): boolean {
    const resources: Array<{ dispose(): void }> = []
    activeDisposables = resources
    job.batch.actors.set(job.id, 'spawning')
    try { job.create(); job.batch.succeed(job.id); return true }
    catch (error) {
      for (const resource of resources.reverse()) { try { resource.dispose() } catch { /* Continue rolling back. */ } }
      job.batch.fail(job.id, error)
      return false
    } finally { activeDisposables = undefined }
  }
  /** Loading runs real RAF frames without running simulation or consuming mission time. */
  async wait(batch: NpcSpawnBatch, progress: (completed: number, total: number) => void = () => {}): Promise<void> {
    while (batch.status === 'pending') {
      await new Promise<void>(resolve => requestAnimationFrame(frame => { this.tick(frame, this.loadingBudgetMs); resolve() }))
      progress(batch.completed, batch.actors.size)
    }
    if (!batch.ready) throw batch.error ?? new Error('NPC spawn batch cancelled')
  }
}

// Town, Game, loaders and concurrent transition callbacks share one render-frame budget.
export const gameplayNpcSpawns = new NpcSpawnScheduler()
