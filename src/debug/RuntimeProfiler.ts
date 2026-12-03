/**
 * Lightweight DevCombat runtime profiler.
 * Measures CPU frame work and breakdown metrics using performance.now().
 *
 * NOTE: CPU Frame Work measures the synchronous JS work in _loop()
 * including renderer.render() submission, and does NOT equal rAF frame interval
 * or true GPU execution time.
 */

import type { NpcSubphaseSnapshot } from './NpcSubphaseProfiler'
import type { PopulationCounts, RenderPassSample } from './profilerAccounting'

export interface ProfilerFrameMetrics {
  cpuFrameMs: number
  npcGridMs: number
  npcUpdateMs: number
  mountInteractionMs: number
  collisionMs: number
  arrowMs: number
  impactMs: number
  renderSubmitMs: number
  otherMs: number
  /** Present only while the devcombat profiler is recording. */
  population?: PopulationCounts
  render?: RenderPassSample
}

export interface MetricStat {
  avg: number
  max: number
}

export interface ProfilerFrameSample {
  readonly atMs: number
  readonly frameIntervalMs: number
  readonly cpuFrameMs: number
  readonly renderSubmitMs: number
  readonly npcTotal?: number
  readonly inCamera?: number
  readonly outOfCamera?: number
  readonly engaged?: number
  readonly notEngaged?: number
  readonly lod0?: number
  readonly lod1?: number
  readonly lod2?: number
  readonly animEveryFrame?: number
  readonly animFar12Hz?: number
  readonly animVeryFar6Hz?: number
  readonly animOffFrustum2Hz?: number
  readonly animVisualSleep?: number
  readonly mainCalls?: number
  readonly mainTriangles?: number
  readonly mainLines?: number
  readonly mainPoints?: number
  readonly programs?: number | null
  readonly geometries?: number
  readonly textures?: number
  readonly shadowCpuMs?: number
  readonly shadowCastingLights?: number
  readonly shadowMapRenders?: number
  readonly shadowCalls?: number
  readonly shadowTriangles?: number
  readonly shadowLines?: number
  readonly shadowPoints?: number
}

const MAX_FRAME_SAMPLES = 3600

export interface RuntimeProfileSnapshot {
  timestamp: number
  generation: number
  fps: number
  sampleCount: number
  windowDurationMs: number
  cpuFrame: MetricStat
  npcGrid: MetricStat
  npcUpdate: MetricStat
  mountInteraction: MetricStat
  collision: MetricStat
  arrow: MetricStat
  impact: MetricStat
  renderSubmit: MetricStat
  other: MetricStat
}

export interface ExtraHUDMetrics {
  renderProbe?: string
  npcCount: number
  aliveCount?: number
  deadCount?: number
  activeAttackCount?: number
  horseCount: number
  arrowCount: number
  drawCalls: number
  triangles: number
  mixers: number
  lodCounts: number[]
  textures: number
  geometries?: number
}

interface MetricAccumulator {
  sum: number
  max: number
}

function createAccumulator(): MetricAccumulator {
  return { sum: 0, max: 0 }
}

function updateAccumulator(acc: MetricAccumulator, value: number): void {
  acc.sum += value
  if (value > acc.max) acc.max = value
}

function finalizeStat(acc: MetricAccumulator, count: number): MetricStat {
  return {
    avg: count > 0 ? acc.sum / count : 0,
    max: acc.max,
  }
}

function resetAccumulator(acc: MetricAccumulator): void {
  acc.sum = 0
  acc.max = 0
}

export class RuntimeProfiler {
  private readonly sampleWindowMs: number
  private lastFrameTime: number | null = null
  private accumulatedDurationMs: number = 0
  private sampleCount: number = 0

  private readonly accCpuFrame = createAccumulator()
  private readonly accNpcGrid = createAccumulator()
  private readonly accNpcUpdate = createAccumulator()
  private readonly accMountInteraction = createAccumulator()
  private readonly accCollision = createAccumulator()
  private readonly accArrow = createAccumulator()
  private readonly accImpact = createAccumulator()
  private readonly accRenderSubmit = createAccumulator()
  private readonly accOther = createAccumulator()

  private snapshotGeneration: number = 0
  private latestSnapshot: RuntimeProfileSnapshot | null = null
  private readonly frameSamples: ProfilerFrameSample[] = []

  // NPC subphase snapshot (DEV-only, populated by recordNpcSubphase)
  private latestSubphaseSnapshot: NpcSubphaseSnapshot | null = null
  private readonly subphaseSnapshots: Array<{ atMs: number, snapshot: NpcSubphaseSnapshot }> = []

  constructor(sampleWindowMs: number = 1000) {
    this.sampleWindowMs = sampleWindowMs
  }

  /**
   * Record a single frame's metrics.
   * Returns true if a new aggregation snapshot was produced this frame.
   */
  recordFrame(metrics: ProfilerFrameMetrics, now: number): boolean {
    if (this.lastFrameTime === null) {
      this.lastFrameTime = now
      return false
    }

    const dt = now - this.lastFrameTime
    this.lastFrameTime = now
    if (dt <= 0) return false

    if (this.frameSamples.length >= MAX_FRAME_SAMPLES) this.frameSamples.shift()
    const population = metrics.population
    const render = metrics.render
    this.frameSamples.push({
      atMs: now,
      frameIntervalMs: dt,
      cpuFrameMs: metrics.cpuFrameMs,
      renderSubmitMs: metrics.renderSubmitMs,
      ...(population ? {
        npcTotal: population.npcTotal,
        inCamera: population.inCamera,
        outOfCamera: population.outOfCamera,
        engaged: population.engaged,
        notEngaged: population.notEngaged,
        lod0: population.lod0,
        lod1: population.lod1,
        lod2: population.lod2,
        animEveryFrame: population.animEveryFrame,
        animFar12Hz: population.animFar12Hz,
        animVeryFar6Hz: population.animVeryFar6Hz,
        animOffFrustum2Hz: population.animOffFrustum2Hz,
        animVisualSleep: population.animVisualSleep,
      } : {}),
      ...(render ? {
        mainCalls: render.mainCalls,
        mainTriangles: render.mainTriangles,
        mainLines: render.mainLines,
        mainPoints: render.mainPoints,
        programs: render.programs,
        geometries: render.geometries,
        textures: render.textures,
        shadowCpuMs: render.shadowCpuMs,
        shadowCastingLights: render.shadowCastingLights,
        shadowMapRenders: render.shadowMapRenders,
        shadowCalls: render.shadowCalls,
        shadowTriangles: render.shadowTriangles,
        shadowLines: render.shadowLines,
        shadowPoints: render.shadowPoints,
      } : {}),
    })

    this.accumulatedDurationMs += dt
    this.sampleCount++

    updateAccumulator(this.accCpuFrame, metrics.cpuFrameMs)
    updateAccumulator(this.accNpcGrid, metrics.npcGridMs)
    updateAccumulator(this.accNpcUpdate, metrics.npcUpdateMs)
    updateAccumulator(this.accMountInteraction, metrics.mountInteractionMs)
    updateAccumulator(this.accCollision, metrics.collisionMs)
    updateAccumulator(this.accArrow, metrics.arrowMs)
    updateAccumulator(this.accImpact, metrics.impactMs)
    updateAccumulator(this.accRenderSubmit, metrics.renderSubmitMs)
    updateAccumulator(this.accOther, metrics.otherMs)

    if (this.accumulatedDurationMs >= this.sampleWindowMs && this.sampleCount > 0) {
      const fps = (this.sampleCount / this.accumulatedDurationMs) * 1000

      this.snapshotGeneration++
      this.latestSnapshot = {
        timestamp: now,
        generation: this.snapshotGeneration,
        fps,
        sampleCount: this.sampleCount,
        windowDurationMs: this.accumulatedDurationMs,
        cpuFrame: finalizeStat(this.accCpuFrame, this.sampleCount),
        npcGrid: finalizeStat(this.accNpcGrid, this.sampleCount),
        npcUpdate: finalizeStat(this.accNpcUpdate, this.sampleCount),
        mountInteraction: finalizeStat(this.accMountInteraction, this.sampleCount),
        collision: finalizeStat(this.accCollision, this.sampleCount),
        arrow: finalizeStat(this.accArrow, this.sampleCount),
        impact: finalizeStat(this.accImpact, this.sampleCount),
        renderSubmit: finalizeStat(this.accRenderSubmit, this.sampleCount),
        other: finalizeStat(this.accOther, this.sampleCount),
      }

      // Reset accumulators for next window
      this.accumulatedDurationMs = 0
      this.sampleCount = 0
      resetAccumulator(this.accCpuFrame)
      resetAccumulator(this.accNpcGrid)
      resetAccumulator(this.accNpcUpdate)
      resetAccumulator(this.accMountInteraction)
      resetAccumulator(this.accCollision)
      resetAccumulator(this.accArrow)
      resetAccumulator(this.accImpact)
      resetAccumulator(this.accRenderSubmit)
      resetAccumulator(this.accOther)

      return true
    }

    return false
  }

  /**
   * Store the latest NPC subphase snapshot (produced by NpcSubphaseAggregator).
   * Called by Game._loop() after each 8-frame cohort window completes.
   * DEV-only; production never calls this.
   */
  setNpcSubphaseSnapshot(snapshot: NpcSubphaseSnapshot, atMs = 0): void {
    this.latestSubphaseSnapshot = snapshot
    if (this.subphaseSnapshots.length >= MAX_FRAME_SAMPLES) this.subphaseSnapshots.shift()
    this.subphaseSnapshots.push({ atMs, snapshot })
  }

  getSubphaseSnapshots(): ReadonlyArray<{ atMs: number, snapshot: NpcSubphaseSnapshot }> {
    return this.subphaseSnapshots
  }

  getSnapshotGeneration(): number {
    return this.snapshotGeneration
  }

  getLatestSnapshot(): RuntimeProfileSnapshot | null {
    return this.latestSnapshot
  }

  getLatestSubphaseSnapshot(): NpcSubphaseSnapshot | null {
    return this.latestSubphaseSnapshot
  }

  getFrameSamples(): ProfilerFrameSample[] {
    return this.frameSamples.slice()
  }

  reset(now?: number): void {
    this.lastFrameTime = now !== undefined ? now : null
    this.accumulatedDurationMs = 0
    this.sampleCount = 0
    this.frameSamples.length = 0
    resetAccumulator(this.accCpuFrame)
    resetAccumulator(this.accNpcGrid)
    resetAccumulator(this.accNpcUpdate)
    resetAccumulator(this.accMountInteraction)
    resetAccumulator(this.accCollision)
    resetAccumulator(this.accArrow)
    resetAccumulator(this.accImpact)
    resetAccumulator(this.accRenderSubmit)
    resetAccumulator(this.accOther)
    this.latestSnapshot = null
    this.latestSubphaseSnapshot = null
    this.subphaseSnapshots.length = 0
  }

  /**
   * Formats HUD lines for devcombat status display.
   */
  formatHUD(extra: ExtraHUDMetrics): string {
    const s = this.latestSnapshot

    const fmtStat = (label: string, stat: MetricStat | undefined, width: number = 20): string => {
      const avgStr = stat ? stat.avg.toFixed(1) : '--'
      const maxStr = stat ? stat.max.toFixed(1) : '--'
      return `${label.padEnd(width)}: ${avgStr.padStart(5)} / ${maxStr.padStart(5)} ms`
    }

    const fpsStr = s ? s.fps.toFixed(1) : '--'
    const cpuFrameLine = fmtStat('CPU Frame Work', s?.cpuFrame, 20)

    const lines: string[] = [
      ...(extra.renderProbe ? [`PROBE: ${extra.renderProbe}`] : []),
      `FPS: ${fpsStr}`,
      cpuFrameLine,
      '',
      fmtStat('NPC Grid Build', s?.npcGrid, 20),
      fmtStat('NPC Update', s?.npcUpdate, 20),
      fmtStat('Mount / Interaction', s?.mountInteraction, 20),
      fmtStat('Entity Collision', s?.collision, 20),
      fmtStat('Arrow / Projectile', s?.arrow, 20),
      fmtStat('Impact / Damage', s?.impact, 20),
      fmtStat('Renderer Submit', s?.renderSubmit, 20),
      fmtStat('Other / Unaccounted', s?.other, 20),
      '',
      `NPC Count: ${extra.npcCount}`,
      ...(extra.aliveCount !== undefined ? [`Alive: ${extra.aliveCount}`] : []),
      ...(extra.deadCount !== undefined ? [`Dead: ${extra.deadCount}`] : []),
      ...(extra.activeAttackCount !== undefined ? [`Active Attack NPCs: ${extra.activeAttackCount}`] : []),
      `Horse Count: ${extra.horseCount}`,
      `Arrow Count: ${extra.arrowCount}`,
      `Main-pass Draw Calls: ${extra.drawCalls}`,
      `Main-pass Triangles: ${extra.triangles}`,
      `horses: ${extra.horseCount}`,
      `mixers: ${extra.mixers}`,
      `LOD 0/1/2: ${extra.lodCounts.join('/')}`,
      `textures: ${extra.textures}`,
    ]

    if (extra.geometries !== undefined) {
      lines.push(`geometry: ${extra.geometries}`)
    }

    // NPC subphase breakdown (DEV-only, only present when npcsubphase=1)
    const sp = this.latestSubphaseSnapshot
    if (sp) {
      const npcUpdateAvg = s?.npcUpdate.avg ?? 0

      const fmtPhase = (label: string, stat: MetricStat, w = 22): string => {
        const avgStr = stat.avg.toFixed(2)
        const pct = npcUpdateAvg > 0 ? (stat.avg / npcUpdateAvg * 100).toFixed(0) : '--'
        return `  ${label.padEnd(w)}: ${avgStr.padStart(6)} ms  ${pct.padStart(3)}%`
      }

      // Sum of all classified phases for Other estimation
      const classifiedSum =
        sp.gridQuery.avg + sp.targetAI.avg + sp.separation.avg +
        sp.obstacleAvoid.avg + sp.moveFace.avg + sp.combatLogic.avg +
        sp.humanoidAnim.avg + sp.mountUpdate.avg + sp.footPhysics.avg +
        sp.deadUpdate.avg
      const otherEst = Math.max(0, npcUpdateAvg - classifiedSum)
      const otherPct = npcUpdateAvg > 0 ? (otherEst / npcUpdateAvg * 100).toFixed(0) : '--'
      const mountUpdateAvg = sp.mountUpdate.avg
      const mountInternalSum =
        sp.mountPhysics.avg + sp.mountObstacleCollision.avg +
        sp.mountHorseAnimation.avg + sp.mountRiderEquipment.avg +
        sp.mountSaddleTransform.avg + sp.mountRiderTransform.avg
      const mountOtherEst = Math.max(0, mountUpdateAvg - mountInternalSum)
      const mountOtherPct = mountUpdateAvg > 0 ? (mountOtherEst / mountUpdateAvg * 100).toFixed(0) : '--'
      const fmtMountPhase = (label: string, stat: MetricStat): string => {
        const avgStr = stat.avg.toFixed(2)
        const pct = mountUpdateAvg > 0 ? (stat.avg / mountUpdateAvg * 100).toFixed(0) : '--'
        return `  ${label.padEnd(22)}: ${avgStr.padStart(6)} ms  ${pct.padStart(3)}%`
      }

      lines.push(
        '',
        '── NPC Subphase (cohort estimate) ──',
        fmtPhase('Grid Nearby Query', sp.gridQuery),
        fmtPhase('Target / AI', sp.targetAI),
        fmtPhase('Separation', sp.separation),
        fmtPhase('Obstacle Avoidance', sp.obstacleAvoid),
        fmtPhase('Movement / Facing', sp.moveFace),
        fmtPhase('Combat Logic', sp.combatLogic),
        fmtPhase('Humanoid Animation', sp.humanoidAnim),
        fmtPhase('Mount Update', sp.mountUpdate),
        '  ├─ Mount internal breakdown',
        fmtMountPhase('Physics / Gravity', sp.mountPhysics),
        fmtMountPhase('Obstacle Collision', sp.mountObstacleCollision),
        fmtMountPhase('Horse Animation', sp.mountHorseAnimation),
        fmtMountPhase('Rider Equipment', sp.mountRiderEquipment),
        fmtMountPhase('Saddle World Transform', sp.mountSaddleTransform),
        fmtMountPhase('Rider Transform', sp.mountRiderTransform),
        `  ${'Mount Other (est.)'.padEnd(22)}: ${mountOtherEst.toFixed(2).padStart(6)} ms  ${mountOtherPct.padStart(3)}%`,
        fmtPhase('Foot Physics', sp.footPhysics),
        fmtPhase('Dead Update', sp.deadUpdate),
        `  ${'Other (est.)'.padEnd(22)}: ${otherEst.toFixed(2).padStart(6)} ms  ${otherPct.padStart(3)}%`,
        `  (subphase = cohort est.; % relative to NPC Update raw)`,
      )
    }

    return lines.join('\n')
  }
}
