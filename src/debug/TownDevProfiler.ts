/**
 * Lightweight DEV-only segmented profiler for Town and Four-Gate benchmarks.
 * Pure TypeScript (no Three.js) and stripped by Vite in production builds.
 *
 * Recording stays inside isEnabled(), which is false until enableAndReset()
 * (the four-gate runner's resetProfiler). Disabled calls return before any
 * timer read or frame push.
 *
 * frameTotalMs is beginFrame → the instant just before lod2 renderScene.
 * It does not include scene gather, renderer.render, or scheduleSiegeOpening.
 * cpuFrameMs (benchmark rAF wrapper) is the whole callback, including those.
 * Leaf segments + per-frame renderer.render + untimedMs reconstruct cpuFrameMs.
 * Actor child segments partition actorUpdateMs and are not leaves.
 * actorOther children partition actorOtherMs. sceneGather children partition
 * sceneGatherMs. Neither group is added through add(), so they are not leaves.
 */
import type { NpcSubphaseFrame } from './NpcSubphaseProfiler'
import {
  copyPopulation,
  copyRenderPass,
  emptyPopulation,
  emptyRenderPass,
  leafSegmentSum,
  mapActorSubphases,
  mapSceneGatherChildren,
  summarizeCounts,
  summarizeMagnitudes,
  type ActorOtherPartMs,
  type CountStats,
  type MagnitudeStats,
  type PopulationCounts,
  type RenderPassSample,
  type SceneGatherPartMs,
} from './profilerAccounting'

export type TownDevSegmentKey =
  | 'missionFlowMs'
  | 'gridBuildMs'
  | 'siegeMs'
  | 'actorUpdateMs'
  | 'collisionMs'
  | 'shotsMs'
  | 'persistMs'
  | 'hudMs'
  | 'preludeMs'
  | 'gameplayOtherMs'
  | 'presentationMs'
  | 'sceneGatherMs'
  | 'afterRenderMs'
  | 'actorAiDecisionMs'
  | 'actorTargetSearchMs'
  | 'actorMovementMs'
  | 'actorAnimationMs'
  | 'actorLodVisualMs'
  | 'actorOtherMs'

export interface TownDevFrameRecord {
  readonly frameTotalMs: number
  readonly missionFlowMs: number
  readonly gridBuildMs: number
  readonly siegeMs: number
  readonly actorUpdateMs: number
  readonly collisionMs: number
  readonly shotsMs: number
  readonly persistMs: number
  readonly hudMs: number
  readonly preludeMs: number
  readonly gameplayOtherMs: number
  readonly presentationMs: number
  readonly sceneGatherMs: number
  readonly afterRenderMs: number
  readonly actorAiDecisionMs: number
  readonly actorTargetSearchMs: number
  readonly actorMovementMs: number
  readonly actorAnimationMs: number
  readonly actorLodVisualMs: number
  readonly actorOtherMs: number
  readonly actorDeadUpdateMs: number
  readonly actorTownTravelMs: number
  readonly actorTownPeaceMs: number
  readonly actorOuterSkipMs: number
  readonly actorOtherRemainderMs: number
  readonly actorOuterSkipRejectMs: number
  readonly actorRuntimeUpdateMs: number
  readonly actorRuntimeExclusiveMs: number
  readonly actorRuntimeEquipmentMs: number
  readonly actorRuntimeTargetMs: number
  readonly actorRuntimeFormationMs: number
  readonly actorRuntimeStateMs: number
  readonly actorRuntimePhysicsMs: number
  readonly actorRuntimeRemainderMs: number
  readonly actorStateRecoveryMs: number
  readonly actorStateIdleMs: number
  readonly actorStateAlertMs: number
  readonly actorStateChaseMs: number
  readonly actorStateAttackMs: number
  readonly actorChaseNavMs: number
  readonly actorHitCallbackMs: number
  readonly actorFireCallbackMs: number
  readonly actorAttackSiegeNavMs: number
  readonly actorAttackSightMs: number
  readonly actorSwitchMeleeMs: number
  readonly actorAttackPreMs: number
  readonly actorAttackRangedPostMs: number
  readonly actorAttackMeleeHitMs: number
  readonly actorAttackObstacleDamageMs: number
  readonly actorLoopPrepMs: number
  readonly actorArmTierMs: number
  readonly actorOtherRemainderRestMs: number
  readonly sceneGatherNpcListMs: number
  readonly sceneGatherMatrixWorldMs: number
  readonly sceneGatherLodInstanceMs: number
  readonly sceneGatherLod1FlushMs: number
  readonly sceneGatherRemainderMs: number
  readonly population: PopulationCounts
  readonly render: RenderPassSample
}

export interface TownSaveTelemetryRecord {
  readonly atMs: number
  readonly parseMs: number
  readonly cloneMs: number
  readonly stringifyMs: number
  readonly setItemMs: number
  readonly totalMs: number
  readonly bytes: number
}

export interface TownSegmentStats {
  readonly medianMs: number | null
  readonly p95Ms: number | null
  readonly maxMs: number | null
}

export interface TownSaveTelemetrySummary {
  readonly count: number
  readonly totalMsSum: number
  readonly medianTotalMs: number | null
  readonly maxTotalMs: number | null
  readonly medianParseMs: number | null
  readonly medianCloneMs: number | null
  readonly medianStringifyMs: number | null
  readonly medianSetItemMs: number | null
  readonly medianBytes: number | null
  readonly maxBytes: number | null
}

export interface TownDevProfilerSummary {
  readonly frameCount: number
  readonly segments: {
    readonly frameTotalMs: TownSegmentStats
    readonly missionFlowMs: TownSegmentStats
    readonly gridBuildMs: TownSegmentStats
    readonly siegeMs: TownSegmentStats
    readonly actorUpdateMs: TownSegmentStats
    readonly collisionMs: TownSegmentStats
    readonly shotsMs: TownSegmentStats
    readonly persistMs: TownSegmentStats
    readonly hudMs: TownSegmentStats
    readonly preludeMs: TownSegmentStats
    readonly gameplayOtherMs: TownSegmentStats
    readonly presentationMs: TownSegmentStats
    readonly sceneGatherMs: TownSegmentStats
    readonly afterRenderMs: TownSegmentStats
    readonly actorAiDecisionMs: TownSegmentStats
    readonly actorTargetSearchMs: TownSegmentStats
    readonly actorMovementMs: TownSegmentStats
    readonly actorAnimationMs: TownSegmentStats
    readonly actorLodVisualMs: TownSegmentStats
    readonly actorOtherMs: TownSegmentStats
    readonly actorDeadUpdateMs: TownSegmentStats
    readonly actorTownTravelMs: TownSegmentStats
    readonly actorTownPeaceMs: TownSegmentStats
    readonly actorOuterSkipMs: TownSegmentStats
    readonly actorOtherRemainderMs: TownSegmentStats
    readonly actorOuterSkipRejectMs: TownSegmentStats
    readonly actorRuntimeUpdateMs: TownSegmentStats
    readonly actorRuntimeExclusiveMs: TownSegmentStats
    readonly actorRuntimeEquipmentMs: TownSegmentStats
    readonly actorRuntimeTargetMs: TownSegmentStats
    readonly actorRuntimeFormationMs: TownSegmentStats
    readonly actorRuntimeStateMs: TownSegmentStats
    readonly actorRuntimePhysicsMs: TownSegmentStats
    readonly actorRuntimeRemainderMs: TownSegmentStats
    readonly actorStateRecoveryMs: TownSegmentStats
    readonly actorStateIdleMs: TownSegmentStats
    readonly actorStateAlertMs: TownSegmentStats
    readonly actorStateChaseMs: TownSegmentStats
    readonly actorStateAttackMs: TownSegmentStats
    readonly actorChaseNavMs: TownSegmentStats
    readonly actorHitCallbackMs: TownSegmentStats
    readonly actorFireCallbackMs: TownSegmentStats
    readonly actorAttackSiegeNavMs: TownSegmentStats
    readonly actorAttackSightMs: TownSegmentStats
    readonly actorSwitchMeleeMs: TownSegmentStats
    readonly actorAttackPreMs: TownSegmentStats
    readonly actorAttackRangedPostMs: TownSegmentStats
    readonly actorAttackMeleeHitMs: TownSegmentStats
    readonly actorAttackObstacleDamageMs: TownSegmentStats
    readonly actorLoopPrepMs: TownSegmentStats
    readonly actorArmTierMs: TownSegmentStats
    readonly actorOtherRemainderRestMs: TownSegmentStats
    readonly sceneGatherNpcListMs: TownSegmentStats
    readonly sceneGatherMatrixWorldMs: TownSegmentStats
    readonly sceneGatherLodInstanceMs: TownSegmentStats
    readonly sceneGatherLod1FlushMs: TownSegmentStats
    readonly sceneGatherRemainderMs: TownSegmentStats
  }
  readonly counts: { readonly [key in keyof PopulationCounts]: CountStats }
  readonly render: { readonly [key in keyof RenderPassSample]: MagnitudeStats }
  readonly saves: TownSaveTelemetrySummary
  /** Slowest frames by actorOtherRemainderMs. Not a leaf and not a median. */
  readonly spikes: readonly TownSpikeFrame[]
}

export interface TownSpikeFrame {
  readonly rank: number
  readonly frameIndex: number
  readonly actorOtherRemainderMs: number
  readonly segments: Readonly<Record<string, number>>
  readonly counts: PopulationCounts
}

const MAX_FRAMES = 3600
const MAX_SAVES = 500

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

function summarizeSeries(values: readonly number[]): TownSegmentStats {
  if (values.length === 0) return { medianMs: null, p95Ms: null, maxMs: null }
  let maxMs = -Infinity
  for (let i = 0; i < values.length; i++) if (values[i] > maxMs) maxMs = values[i]
  return {
    medianMs: median(values),
    p95Ms: percentile(values, 0.95),
    maxMs,
  }
}

export class TownDevProfiler {
  private enabled = false
  private frames: TownDevFrameRecord[] = []
  private saves: TownSaveTelemetryRecord[] = []
  private curMissionFlow = 0
  private curGridBuild = 0
  private curSiege = 0
  private curActorUpdate = 0
  private curCollision = 0
  private curShots = 0
  private curPersist = 0
  private curHud = 0
  private curPrelude = 0
  private curGameplayOther = 0
  private curPresentation = 0
  private curSceneGather = 0
  private curAfterRender = 0
  private curActorAi = 0
  private curActorTarget = 0
  private curActorMovement = 0
  private curActorAnimation = 0
  private curActorLodVisual = 0
  private curActorOther = 0
  private curActorDead = 0
  private curActorTownTravel = 0
  private curActorTownPeace = 0
  private curActorOuterSkip = 0
  private curActorOtherRemainder = 0
  private curOuterSkipReject = 0
  private curRuntimeUpdate = 0
  private curRuntimeExclusive = 0
  private curRuntimeEquipment = 0
  private curRuntimeTarget = 0
  private curRuntimeFormation = 0
  private curRuntimeState = 0
  private curRuntimePhysics = 0
  private curRuntimeRemainder = 0
  private curStateRecovery = 0
  private curStateIdle = 0
  private curStateAlert = 0
  private curStateChase = 0
  private curStateAttack = 0
  private curChaseNav = 0
  private curHitCallback = 0
  private curFireCallback = 0
  private curAttackSiegeNav = 0
  private curAttackSight = 0
  private curSwitchMelee = 0
  private curAttackPre = 0
  private curAttackRangedPost = 0
  private curAttackMeleeHit = 0
  private curAttackObstacleDamage = 0
  private curLoopPrep = 0
  private curArmTier = 0
  private curRemainderRest = 0
  private curSceneNpcList = 0
  private curSceneMatrixWorld = 0
  private curSceneLodInstance = 0
  private curSceneLod1Flush = 0
  private curSceneGatherRemainder = 0
  private addedThisFrame = 0
  private readonly curPopulation = emptyPopulation()
  private readonly curRender = emptyRenderPass()

  isEnabled(): boolean {
    return this.enabled
  }

  enableAndReset(): void {
    this.enabled = true
    this.frames.length = 0
    this.saves.length = 0
    this.resetCurrent()
  }

  disable(): void {
    this.enabled = false
    this.resetCurrent()
  }

  beginFrame(): void {
    if (!this.enabled) return
    this.resetCurrent()
  }

  /** Segment sum so far this frame. Used to subtract nested segments from a wall span. */
  accountingMark(): number {
    return this.enabled ? this.addedThisFrame : 0
  }

  /**
   * Store wallMs minus segments added since mark.
   * Actor child segments are not added through add(), so they are not subtracted twice.
   */
  addRemainder(key: TownDevSegmentKey, wallMs: number, mark: number): void {
    if (!this.enabled) return
    const nested = this.addedThisFrame - mark
    this.add(key, Math.max(0, wallMs - nested))
  }

  /**
   * Partition actorUpdateMs with existing NpcSubphase buckets, then partition
   * actorOtherMs. No-op while disabled. Does not touch addedThisFrame.
   */
  addActorSubphases(actorUpdateMs: number, phases: NpcSubphaseFrame, parts?: ActorOtherPartMs | null): void {
    if (!this.enabled) return
    const mapped = mapActorSubphases(phases, actorUpdateMs, parts ?? undefined)
    this.curActorAi += mapped.actorAiDecisionMs
    this.curActorTarget += mapped.actorTargetSearchMs
    this.curActorMovement += mapped.actorMovementMs
    this.curActorAnimation += mapped.actorAnimationMs
    this.curActorLodVisual += mapped.actorLodVisualMs
    this.curActorOther += mapped.actorOtherMs
    this.curActorDead += mapped.actorDeadUpdateMs
    this.curActorTownTravel += mapped.actorTownTravelMs
    this.curActorTownPeace += mapped.actorTownPeaceMs
    this.curActorOuterSkip += mapped.actorOuterSkipMs
    this.curActorOtherRemainder += mapped.actorOtherRemainderMs
    this.curOuterSkipReject += mapped.actorOuterSkipRejectMs
    this.curRuntimeUpdate += mapped.actorRuntimeUpdateMs
    this.curRuntimeExclusive += mapped.actorRuntimeExclusiveMs
    this.curRuntimeEquipment += mapped.actorRuntimeEquipmentMs
    this.curRuntimeTarget += mapped.actorRuntimeTargetMs
    this.curRuntimeFormation += mapped.actorRuntimeFormationMs
    this.curRuntimeState += mapped.actorRuntimeStateMs
    this.curRuntimePhysics += mapped.actorRuntimePhysicsMs
    this.curRuntimeRemainder += mapped.actorRuntimeRemainderMs
    this.curStateRecovery += mapped.actorStateRecoveryMs
    this.curStateIdle += mapped.actorStateIdleMs
    this.curStateAlert += mapped.actorStateAlertMs
    this.curStateChase += mapped.actorStateChaseMs
    this.curStateAttack += mapped.actorStateAttackMs
    this.curChaseNav += mapped.actorChaseNavMs
    this.curHitCallback += mapped.actorHitCallbackMs
    this.curFireCallback += mapped.actorFireCallbackMs
    this.curAttackSiegeNav += mapped.actorAttackSiegeNavMs
    this.curAttackSight += mapped.actorAttackSightMs
    this.curSwitchMelee += mapped.actorSwitchMeleeMs
    this.curAttackPre += mapped.actorAttackPreMs
    this.curAttackRangedPost += mapped.actorAttackRangedPostMs
    this.curAttackMeleeHit += mapped.actorAttackMeleeHitMs
    this.curAttackObstacleDamage += mapped.actorAttackObstacleDamageMs
    this.curLoopPrep += mapped.actorLoopPrepMs
    this.curArmTier += mapped.actorArmTierMs
    this.curRemainderRest += mapped.actorOtherRemainderRestMs
  }

  /**
   * Partition one sceneGatherMs span. The parent is recorded separately via add().
   * No-op while disabled. Does not touch addedThisFrame.
   */
  addSceneGatherChildren(sceneGatherMs: number, parts: SceneGatherPartMs): void {
    if (!this.enabled) return
    const mapped = mapSceneGatherChildren(sceneGatherMs, parts)
    this.curSceneNpcList += mapped.sceneGatherNpcListMs
    this.curSceneMatrixWorld += mapped.sceneGatherMatrixWorldMs
    this.curSceneLodInstance += mapped.sceneGatherLodInstanceMs
    this.curSceneLod1Flush += mapped.sceneGatherLod1FlushMs
    this.curSceneGatherRemainder += mapped.sceneGatherRemainderMs
  }

  setPopulation(pop: PopulationCounts): void {
    if (!this.enabled) return
    copyPopulation(this.curPopulation, pop)
  }

  recordRender(sample: RenderPassSample): void {
    if (!this.enabled) return
    copyRenderPass(this.curRender, sample)
  }

  add(key: TownDevSegmentKey, ms: number): void {
    if (!this.enabled || !Number.isFinite(ms) || ms < 0) return
    this.addedThisFrame += ms
    switch (key) {
      case 'missionFlowMs': this.curMissionFlow += ms; break
      case 'gridBuildMs': this.curGridBuild += ms; break
      case 'siegeMs': this.curSiege += ms; break
      case 'actorUpdateMs': this.curActorUpdate += ms; break
      case 'collisionMs': this.curCollision += ms; break
      case 'shotsMs': this.curShots += ms; break
      case 'persistMs': this.curPersist += ms; break
      case 'hudMs': this.curHud += ms; break
      case 'preludeMs': this.curPrelude += ms; break
      case 'gameplayOtherMs': this.curGameplayOther += ms; break
      case 'presentationMs': this.curPresentation += ms; break
      case 'sceneGatherMs': this.curSceneGather += ms; break
      case 'afterRenderMs': this.curAfterRender += ms; break
      case 'actorAiDecisionMs': this.curActorAi += ms; break
      case 'actorTargetSearchMs': this.curActorTarget += ms; break
      case 'actorMovementMs': this.curActorMovement += ms; break
      case 'actorAnimationMs': this.curActorAnimation += ms; break
      case 'actorLodVisualMs': this.curActorLodVisual += ms; break
      case 'actorOtherMs': this.curActorOther += ms; break
    }
  }

  endFrame(frameTotalMs: number): void {
    if (!this.enabled) return
    if (this.frames.length >= MAX_FRAMES) this.frames.shift()
    this.frames.push({
      frameTotalMs,
      missionFlowMs: this.curMissionFlow,
      gridBuildMs: this.curGridBuild,
      siegeMs: this.curSiege,
      actorUpdateMs: this.curActorUpdate,
      collisionMs: this.curCollision,
      shotsMs: this.curShots,
      persistMs: this.curPersist,
      hudMs: this.curHud,
      preludeMs: this.curPrelude,
      gameplayOtherMs: this.curGameplayOther,
      presentationMs: this.curPresentation,
      sceneGatherMs: this.curSceneGather,
      afterRenderMs: this.curAfterRender,
      actorAiDecisionMs: this.curActorAi,
      actorTargetSearchMs: this.curActorTarget,
      actorMovementMs: this.curActorMovement,
      actorAnimationMs: this.curActorAnimation,
      actorLodVisualMs: this.curActorLodVisual,
      actorOtherMs: this.curActorOther,
      actorDeadUpdateMs: this.curActorDead,
      actorTownTravelMs: this.curActorTownTravel,
      actorTownPeaceMs: this.curActorTownPeace,
      actorOuterSkipMs: this.curActorOuterSkip,
      actorOtherRemainderMs: this.curActorOtherRemainder,
      actorOuterSkipRejectMs: this.curOuterSkipReject,
      actorRuntimeUpdateMs: this.curRuntimeUpdate,
      actorRuntimeExclusiveMs: this.curRuntimeExclusive,
      actorRuntimeEquipmentMs: this.curRuntimeEquipment,
      actorRuntimeTargetMs: this.curRuntimeTarget,
      actorRuntimeFormationMs: this.curRuntimeFormation,
      actorRuntimeStateMs: this.curRuntimeState,
      actorRuntimePhysicsMs: this.curRuntimePhysics,
      actorRuntimeRemainderMs: this.curRuntimeRemainder,
      actorStateRecoveryMs: this.curStateRecovery,
      actorStateIdleMs: this.curStateIdle,
      actorStateAlertMs: this.curStateAlert,
      actorStateChaseMs: this.curStateChase,
      actorStateAttackMs: this.curStateAttack,
      actorChaseNavMs: this.curChaseNav,
      actorHitCallbackMs: this.curHitCallback,
      actorFireCallbackMs: this.curFireCallback,
      actorAttackSiegeNavMs: this.curAttackSiegeNav,
      actorAttackSightMs: this.curAttackSight,
      actorSwitchMeleeMs: this.curSwitchMelee,
      actorAttackPreMs: this.curAttackPre,
      actorAttackRangedPostMs: this.curAttackRangedPost,
      actorAttackMeleeHitMs: this.curAttackMeleeHit,
      actorAttackObstacleDamageMs: this.curAttackObstacleDamage,
      actorLoopPrepMs: this.curLoopPrep,
      actorArmTierMs: this.curArmTier,
      actorOtherRemainderRestMs: this.curRemainderRest,
      sceneGatherNpcListMs: this.curSceneNpcList,
      sceneGatherMatrixWorldMs: this.curSceneMatrixWorld,
      sceneGatherLodInstanceMs: this.curSceneLodInstance,
      sceneGatherLod1FlushMs: this.curSceneLod1Flush,
      sceneGatherRemainderMs: this.curSceneGatherRemainder,
      population: copyPopulation(emptyPopulation(), this.curPopulation),
      render: copyRenderPass(emptyRenderPass(), this.curRender),
    })
  }

  /** Per-frame leaf sums, parallel to endFrame order, for the benchmark's untimed remainder. */
  readLeafSums(): number[] {
    if (!this.enabled && this.frames.length === 0) return []
    return this.frames.map(frame => leafSegmentSum(frame))
  }

  recordSave(record: TownSaveTelemetryRecord): void {
    if (!this.enabled) return
    if (this.saves.length >= MAX_SAVES) this.saves.shift()
    this.saves.push(record)
  }

  readSummary(): TownDevProfilerSummary {
    const frames = this.frames
    const saves = this.saves
    let saveSum = 0
    let maxSaveMs = 0
    let maxBytes = 0
    for (const s of saves) {
      saveSum += s.totalMs
      if (s.totalMs > maxSaveMs) maxSaveMs = s.totalMs
      if (s.bytes > maxBytes) maxBytes = s.bytes
    }
    return {
      frameCount: frames.length,
      segments: {
        frameTotalMs: summarizeSeries(frames.map(f => f.frameTotalMs)),
        missionFlowMs: summarizeSeries(frames.map(f => f.missionFlowMs)),
        gridBuildMs: summarizeSeries(frames.map(f => f.gridBuildMs)),
        siegeMs: summarizeSeries(frames.map(f => f.siegeMs)),
        actorUpdateMs: summarizeSeries(frames.map(f => f.actorUpdateMs)),
        collisionMs: summarizeSeries(frames.map(f => f.collisionMs)),
        shotsMs: summarizeSeries(frames.map(f => f.shotsMs)),
        persistMs: summarizeSeries(frames.map(f => f.persistMs)),
        hudMs: summarizeSeries(frames.map(f => f.hudMs)),
        preludeMs: summarizeSeries(frames.map(f => f.preludeMs)),
        gameplayOtherMs: summarizeSeries(frames.map(f => f.gameplayOtherMs)),
        presentationMs: summarizeSeries(frames.map(f => f.presentationMs)),
        sceneGatherMs: summarizeSeries(frames.map(f => f.sceneGatherMs)),
        afterRenderMs: summarizeSeries(frames.map(f => f.afterRenderMs)),
        actorAiDecisionMs: summarizeSeries(frames.map(f => f.actorAiDecisionMs)),
        actorTargetSearchMs: summarizeSeries(frames.map(f => f.actorTargetSearchMs)),
        actorMovementMs: summarizeSeries(frames.map(f => f.actorMovementMs)),
        actorAnimationMs: summarizeSeries(frames.map(f => f.actorAnimationMs)),
        actorLodVisualMs: summarizeSeries(frames.map(f => f.actorLodVisualMs)),
        actorOtherMs: summarizeSeries(frames.map(f => f.actorOtherMs)),
        actorDeadUpdateMs: summarizeSeries(frames.map(f => f.actorDeadUpdateMs)),
        actorTownTravelMs: summarizeSeries(frames.map(f => f.actorTownTravelMs)),
        actorTownPeaceMs: summarizeSeries(frames.map(f => f.actorTownPeaceMs)),
        actorOuterSkipMs: summarizeSeries(frames.map(f => f.actorOuterSkipMs)),
        actorOtherRemainderMs: summarizeSeries(frames.map(f => f.actorOtherRemainderMs)),
        actorOuterSkipRejectMs: summarizeSeries(frames.map(f => f.actorOuterSkipRejectMs)),
        actorRuntimeUpdateMs: summarizeSeries(frames.map(f => f.actorRuntimeUpdateMs)),
        actorRuntimeExclusiveMs: summarizeSeries(frames.map(f => f.actorRuntimeExclusiveMs)),
        actorRuntimeEquipmentMs: summarizeSeries(frames.map(f => f.actorRuntimeEquipmentMs)),
        actorRuntimeTargetMs: summarizeSeries(frames.map(f => f.actorRuntimeTargetMs)),
        actorRuntimeFormationMs: summarizeSeries(frames.map(f => f.actorRuntimeFormationMs)),
        actorRuntimeStateMs: summarizeSeries(frames.map(f => f.actorRuntimeStateMs)),
        actorRuntimePhysicsMs: summarizeSeries(frames.map(f => f.actorRuntimePhysicsMs)),
        actorRuntimeRemainderMs: summarizeSeries(frames.map(f => f.actorRuntimeRemainderMs)),
        actorStateRecoveryMs: summarizeSeries(frames.map(f => f.actorStateRecoveryMs)),
        actorStateIdleMs: summarizeSeries(frames.map(f => f.actorStateIdleMs)),
        actorStateAlertMs: summarizeSeries(frames.map(f => f.actorStateAlertMs)),
        actorStateChaseMs: summarizeSeries(frames.map(f => f.actorStateChaseMs)),
        actorStateAttackMs: summarizeSeries(frames.map(f => f.actorStateAttackMs)),
        actorChaseNavMs: summarizeSeries(frames.map(f => f.actorChaseNavMs)),
        actorHitCallbackMs: summarizeSeries(frames.map(f => f.actorHitCallbackMs)),
        actorFireCallbackMs: summarizeSeries(frames.map(f => f.actorFireCallbackMs)),
        actorAttackSiegeNavMs: summarizeSeries(frames.map(f => f.actorAttackSiegeNavMs)),
        actorAttackSightMs: summarizeSeries(frames.map(f => f.actorAttackSightMs)),
        actorSwitchMeleeMs: summarizeSeries(frames.map(f => f.actorSwitchMeleeMs)),
        actorAttackPreMs: summarizeSeries(frames.map(f => f.actorAttackPreMs)),
        actorAttackRangedPostMs: summarizeSeries(frames.map(f => f.actorAttackRangedPostMs)),
        actorAttackMeleeHitMs: summarizeSeries(frames.map(f => f.actorAttackMeleeHitMs)),
        actorAttackObstacleDamageMs: summarizeSeries(frames.map(f => f.actorAttackObstacleDamageMs)),
        actorLoopPrepMs: summarizeSeries(frames.map(f => f.actorLoopPrepMs)),
        actorArmTierMs: summarizeSeries(frames.map(f => f.actorArmTierMs)),
        actorOtherRemainderRestMs: summarizeSeries(frames.map(f => f.actorOtherRemainderRestMs)),
        sceneGatherNpcListMs: summarizeSeries(frames.map(f => f.sceneGatherNpcListMs)),
        sceneGatherMatrixWorldMs: summarizeSeries(frames.map(f => f.sceneGatherMatrixWorldMs)),
        sceneGatherLodInstanceMs: summarizeSeries(frames.map(f => f.sceneGatherLodInstanceMs)),
        sceneGatherLod1FlushMs: summarizeSeries(frames.map(f => f.sceneGatherLod1FlushMs)),
        sceneGatherRemainderMs: summarizeSeries(frames.map(f => f.sceneGatherRemainderMs)),
      },
      counts: {
        npcTotal: summarizeCounts(frames.map(f => f.population.npcTotal)),
        inCamera: summarizeCounts(frames.map(f => f.population.inCamera)),
        outOfCamera: summarizeCounts(frames.map(f => f.population.outOfCamera)),
        engaged: summarizeCounts(frames.map(f => f.population.engaged)),
        notEngaged: summarizeCounts(frames.map(f => f.population.notEngaged)),
        lod0: summarizeCounts(frames.map(f => f.population.lod0)),
        lod1: summarizeCounts(frames.map(f => f.population.lod1)),
        lod2: summarizeCounts(frames.map(f => f.population.lod2)),
        animEveryFrame: summarizeCounts(frames.map(f => f.population.animEveryFrame)),
        animFar12Hz: summarizeCounts(frames.map(f => f.population.animFar12Hz)),
        animVeryFar6Hz: summarizeCounts(frames.map(f => f.population.animVeryFar6Hz)),
        animOffFrustum2Hz: summarizeCounts(frames.map(f => f.population.animOffFrustum2Hz)),
        animVisualSleep: summarizeCounts(frames.map(f => f.population.animVisualSleep)),
        heldStationarySkip: summarizeCounts(frames.map(f => f.population.heldStationarySkip)),
        tieredOuterSkip: summarizeCounts(frames.map(f => f.population.tieredOuterSkip)),
        outerRingSkip: summarizeCounts(frames.map(f => f.population.outerRingSkip)),
      },
      render: {
        mainCalls: summarizeMagnitudes(frames.map(f => f.render.mainCalls)),
        mainTriangles: summarizeMagnitudes(frames.map(f => f.render.mainTriangles)),
        mainLines: summarizeMagnitudes(frames.map(f => f.render.mainLines)),
        mainPoints: summarizeMagnitudes(frames.map(f => f.render.mainPoints)),
        programs: summarizeMagnitudes(frames.map(f => f.render.programs).filter((value): value is number => value !== null)),
        geometries: summarizeMagnitudes(frames.map(f => f.render.geometries)),
        textures: summarizeMagnitudes(frames.map(f => f.render.textures)),
        shadowCpuMs: summarizeMagnitudes(frames.map(f => f.render.shadowCpuMs)),
        shadowCastingLights: summarizeMagnitudes(frames.map(f => f.render.shadowCastingLights)),
        shadowMapRenders: summarizeMagnitudes(frames.map(f => f.render.shadowMapRenders)),
        shadowCalls: summarizeMagnitudes(frames.map(f => f.render.shadowCalls)),
        shadowTriangles: summarizeMagnitudes(frames.map(f => f.render.shadowTriangles)),
        shadowLines: summarizeMagnitudes(frames.map(f => f.render.shadowLines)),
        shadowPoints: summarizeMagnitudes(frames.map(f => f.render.shadowPoints)),
      },
      saves: {
        count: saves.length,
        totalMsSum: saveSum,
        medianTotalMs: median(saves.map(s => s.totalMs)),
        maxTotalMs: saves.length ? maxSaveMs : null,
        medianParseMs: median(saves.map(s => s.parseMs)),
        medianCloneMs: median(saves.map(s => s.cloneMs)),
        medianStringifyMs: median(saves.map(s => s.stringifyMs)),
        medianSetItemMs: median(saves.map(s => s.setItemMs)),
        medianBytes: median(saves.map(s => s.bytes)),
        maxBytes: saves.length ? maxBytes : null,
      },
      spikes: remainderSpikes(frames),
    }
  }

  private resetCurrent(): void {
    this.curMissionFlow = 0
    this.curGridBuild = 0
    this.curSiege = 0
    this.curActorUpdate = 0
    this.curCollision = 0
    this.curShots = 0
    this.curPersist = 0
    this.curHud = 0
    this.curPrelude = 0
    this.curGameplayOther = 0
    this.curPresentation = 0
    this.curSceneGather = 0
    this.curAfterRender = 0
    this.curActorAi = 0
    this.curActorTarget = 0
    this.curActorMovement = 0
    this.curActorAnimation = 0
    this.curActorLodVisual = 0
    this.curActorOther = 0
    this.curActorDead = 0
    this.curActorTownTravel = 0
    this.curActorTownPeace = 0
    this.curActorOuterSkip = 0
    this.curActorOtherRemainder = 0
    this.curOuterSkipReject = 0
    this.curRuntimeUpdate = 0
    this.curRuntimeExclusive = 0
    this.curRuntimeEquipment = 0
    this.curRuntimeTarget = 0
    this.curRuntimeFormation = 0
    this.curRuntimeState = 0
    this.curRuntimePhysics = 0
    this.curRuntimeRemainder = 0
    this.curStateRecovery = 0
    this.curStateIdle = 0
    this.curStateAlert = 0
    this.curStateChase = 0
    this.curStateAttack = 0
    this.curChaseNav = 0
    this.curHitCallback = 0
    this.curFireCallback = 0
    this.curAttackSiegeNav = 0
    this.curAttackSight = 0
    this.curSwitchMelee = 0
    this.curAttackPre = 0
    this.curAttackRangedPost = 0
    this.curAttackMeleeHit = 0
    this.curAttackObstacleDamage = 0
    this.curLoopPrep = 0
    this.curArmTier = 0
    this.curRemainderRest = 0
    this.curSceneNpcList = 0
    this.curSceneMatrixWorld = 0
    this.curSceneLodInstance = 0
    this.curSceneLod1Flush = 0
    this.curSceneGatherRemainder = 0
    this.addedThisFrame = 0
    copyPopulation(this.curPopulation, EMPTY_POPULATION)
    copyRenderPass(this.curRender, EMPTY_RENDER)
  }
}

const EMPTY_POPULATION = emptyPopulation()
const EMPTY_RENDER = emptyRenderPass()
const SPIKE_LIMIT = 5
const SPIKE_SEGMENT_KEYS = [
  'frameTotalMs', 'actorUpdateMs', 'actorOtherMs', 'actorDeadUpdateMs', 'actorTownTravelMs', 'actorTownPeaceMs',
  'actorOuterSkipMs', 'actorOtherRemainderMs', 'actorOuterSkipRejectMs', 'actorRuntimeUpdateMs',
  'actorRuntimeExclusiveMs', 'actorRuntimeEquipmentMs', 'actorRuntimeTargetMs', 'actorRuntimeFormationMs',
  'actorRuntimeStateMs', 'actorRuntimePhysicsMs', 'actorRuntimeRemainderMs', 'actorStateRecoveryMs', 'actorStateIdleMs', 'actorStateAlertMs', 'actorStateChaseMs', 'actorStateAttackMs', 'actorChaseNavMs', 'actorHitCallbackMs', 'actorFireCallbackMs', 'actorAttackSiegeNavMs', 'actorAttackSightMs', 'actorSwitchMeleeMs', 'actorAttackPreMs', 'actorAttackRangedPostMs', 'actorAttackMeleeHitMs', 'actorAttackObstacleDamageMs', 'actorLoopPrepMs', 'actorArmTierMs', 'actorOtherRemainderRestMs',
  'sceneGatherMs', 'sceneGatherMatrixWorldMs', 'sceneGatherNpcListMs', 'sceneGatherLodInstanceMs',
  'sceneGatherLod1FlushMs', 'sceneGatherRemainderMs',
] as const satisfies readonly (keyof TownDevFrameRecord)[]

function remainderSpikes(frames: readonly TownDevFrameRecord[]): TownSpikeFrame[] {
  const order = frames.map((_, index) => index)
  order.sort((a, b) => frames[b].actorOtherRemainderMs - frames[a].actorOtherRemainderMs || a - b)
  return order.slice(0, SPIKE_LIMIT).map((frameIndex, rank) => {
    const frame = frames[frameIndex]
    const segments: Record<string, number> = {}
    for (const key of SPIKE_SEGMENT_KEYS) segments[key] = frame[key]
    return {
      rank: rank + 1,
      frameIndex,
      actorOtherRemainderMs: frame.actorOtherRemainderMs,
      segments,
      counts: frame.population,
    }
  })
}

let devCareerSaveSink: ((record: TownSaveTelemetryRecord) => void) | null = null

export function setDevCareerSaveTelemetrySink(sink: ((record: TownSaveTelemetryRecord) => void) | null): void {
  devCareerSaveSink = sink
}

export function hasDevCareerSaveTelemetrySink(): boolean {
  return devCareerSaveSink !== null
}

export function recordDevCareerSaveTelemetry(record: TownSaveTelemetryRecord): void {
  devCareerSaveSink?.(record)
}
