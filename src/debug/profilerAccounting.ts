/**
 * Pure aggregation for DEV profiler / benchmark JSON.
 * No timers, no renderer calls, no per-frame work. Callers invoke these only
 * while an existing profiler switch is already on (TownDevProfiler,
 * RuntimeProfiler, or NpcSubphaseProfiler).
 *
 * Actor sub-segments reuse NpcSubphaseProfiler phase buckets. They partition
 * one frame's actorUpdate wall time. `mountUpdate` is the parent span around
 * the mount child phases and is not added again.
 *
 * `actorOtherMs` is itself partitioned by `mapActorOtherChildren`. `deadUpdate`
 * is the existing collector bucket (not a second timer). Town travel, town
 * peace, and the four-gate outer-ring skip are measured only while
 * TownDevProfiler is enabled and only inside the actorUpdate span. What those
 * spans do not cover stays in `actorOtherRemainderMs`. None of these children
 * are frame leaves.
 *
 * `sceneGatherMs` is partitioned by `mapSceneGatherChildren` from the real
 * collectLiveSceneNpcs + Lod2EquipmentBatcher.syncActors blocks. Mixer updates
 * and HUD gather are not inside that span.
 *
 * Character mesh LOD selection is THREE.LOD.update during renderer.render
 * (EquipmentVisualLODController.followHumanoid). There is no subphase for it,
 * so `actorLodVisualMs` is only the existing mounted visual buckets.
 */
import {
  humanoidPoseInterval,
  HUMANOID_FAR_ANIMATION_INTERVAL,
  OFF_FRUSTUM_ANIMATION_INTERVAL,
  VERY_FAR_ANIMATION_INTERVAL,
} from '../world/CharacterLODPolicy'
import type { NpcSubphaseFrame } from './NpcSubphaseProfiler'

export interface ActorSubphaseMs {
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
}

/**
 * Mutable accumulators for the actorOther children that are not already
 * NpcSubphase buckets. `deadUpdate` is read from the phase frame instead.
 * Callers leave this at zero unless the town profiler span is active.
 */
/** Sub-spans of actor.update when it is reached from updateRuntimeActor with a null collector. */
export interface ActorRuntimePartMs {
  exclusiveMs: number
  equipmentMs: number
  targetMs: number
  formationMs: number
  stateMs: number
  physicsMs: number
  /** Children of stateMs, one per branch taken. Optional so older callers stay valid. */
  stateRecoveryMs?: number
  stateIdleMs?: number
  stateAlertMs?: number
  stateChaseMs?: number
  stateAttackMs?: number
  /** _resolveChaseNavigation inside stateChaseMs. Not added to stateMs again. */
  chaseNavMs?: number
  /** Mission-loop melee hit / projectile fire callbacks (town.hitNpc, town.damagePlayer, town.fireNpc). Detail only. */
  hitCallbackMs?: number
  fireCallbackMs?: number
  /** Attack-state detail: siege obstacle re-route, ranged sight/trajectory check, any _switchToMelee. Detail only. */
  attackSiegeNavMs?: number
  attackSightMs?: number
  switchMeleeMs?: number
  /** Attack-state spans: entry to facing, ranged post-animation, melee hit processing and its obstacle damage. Detail only. */
  attackPreMs?: number
  attackRangedPostMs?: number
  attackMeleeHitMs?: number
  attackObstacleDamageMs?: number
  /** Scratch mark for markRuntime / chargeRuntime. Not a segment. */
  markMs?: number
  markCoveredMs?: number
}

export interface ActorOtherPartMs {
  townTravelMs: number
  townPeaceMs: number
  outerSkipMs: number
  /** canSkipHeldStationaryFrame / canTierOuterSiegeStep evaluated and not taken. */
  outerSkipRejectMs?: number
  /**
   * actor.update wall time minus collector-covered phases, for the mission loop
   * call and for updateRuntimeActor (whose collector is null).
   */
  runtimeUpdateMs?: number
  runtime?: ActorRuntimePartMs
  /** Mission loop per-actor prep (dispatch checks, distance, frustum, nearby/obstacle args) minus collector time. */
  loopPrepMs?: number
  /** Mission loop armOuterSiegeTier block, including its hostile grid query. */
  armTierMs?: number
  /** Scratch mark for beginRuntimeUpdate / endRuntimeUpdate. Not a segment. */
  updateMarkMs?: number
  updateMarkCoveredMs?: number
}

/** Blocks inside one sceneGatherMs span. Remainder is applied by mapSceneGatherChildren. */
export interface SceneGatherPartMs {
  readonly npcListMs: number
  readonly matrixWorldMs: number
  readonly lodInstanceMs: number
  readonly lod1FlushMs: number
}

export interface SceneGatherChildMs {
  readonly sceneGatherNpcListMs: number
  readonly sceneGatherMatrixWorldMs: number
  readonly sceneGatherLodInstanceMs: number
  readonly sceneGatherLod1FlushMs: number
  readonly sceneGatherRemainderMs: number
}

/** Leaf segments of one rAF callback, excluding frameTotal and actor children. */
export const FRAME_LEAF_SEGMENT_KEYS = [
  'preludeMs',
  'gameplayOtherMs',
  'missionFlowMs',
  'gridBuildMs',
  'siegeMs',
  'actorUpdateMs',
  'collisionMs',
  'shotsMs',
  'persistMs',
  'presentationMs',
  'hudMs',
  'sceneGatherMs',
  'afterRenderMs',
] as const

export type FrameLeafSegmentKey = typeof FRAME_LEAF_SEGMENT_KEYS[number]

export type HumanoidAnimationTier =
  | 'everyFrame'
  | 'far12Hz'
  | 'veryFar6Hz'
  | 'offFrustum2Hz'
  | 'visualSleep'

export interface PopulationCounts {
  npcTotal: number
  inCamera: number
  outOfCamera: number
  engaged: number
  notEngaged: number
  lod0: number
  lod1: number
  lod2: number
  animEveryFrame: number
  animFar12Hz: number
  animVeryFar6Hz: number
  animOffFrustum2Hz: number
  animVisualSleep: number
  /** Four-gate only: canSkipHeldStationaryFrame path. Omitted on the field. */
  heldStationarySkip: number
  /** Four-gate only: stepTieredOuterSiege path. Omitted on the field. */
  tieredOuterSkip: number
  /** heldStationarySkip + tieredOuterSkip. */
  outerRingSkip: number
}

export interface RenderPassSample {
  mainCalls: number
  mainTriangles: number
  mainLines: number
  mainPoints: number
  /** Compiled program cache size, not per-frame program switches. */
  programs: number | null
  geometries: number
  textures: number
  shadowCpuMs: number
  /** Lights passed into enabled shadowMap.render calls this frame. */
  shadowCastingLights: number
  /** Enabled shadowMap.render invocations this frame (not cascade viewports). */
  shadowMapRenders: number
  shadowCalls: number
  shadowTriangles: number
  shadowLines: number
  shadowPoints: number
}

export interface CountStats {
  readonly min: number | null
  readonly median: number | null
  readonly max: number | null
}

export interface MagnitudeStats {
  readonly median: number | null
  readonly p95: number | null
  readonly max: number | null
}

const EMPTY_ACTOR_OTHER_PARTS: ActorOtherPartMs = Object.freeze({ townTravelMs: 0, townPeaceMs: 0, outerSkipMs: 0 })

export function mapActorSubphases(
  frame: NpcSubphaseFrame,
  actorUpdateMs: number,
  parts: ActorOtherPartMs = EMPTY_ACTOR_OTHER_PARTS,
): ActorSubphaseMs {
  const actorAiDecisionMs = frame.combatLogic
  const actorTargetSearchMs = frame.targetAI
  const actorMovementMs = frame.gridQuery + frame.separation + frame.obstacleAvoid + frame.moveFace
    + frame.footPhysics + frame.mountPhysics + frame.mountObstacleCollision
  const actorAnimationMs = frame.humanoidAnim + frame.mountHorseAnimation
  const actorLodVisualMs = frame.mountRiderEquipment + frame.mountSaddleTransform + frame.mountRiderTransform
  const named = actorAiDecisionMs + actorTargetSearchMs + actorMovementMs + actorAnimationMs + actorLodVisualMs
  const actorOtherMs = Math.max(0, actorUpdateMs - named)
  const children = mapActorOtherChildren(actorOtherMs, frame.deadUpdate, parts)
  return {
    actorAiDecisionMs,
    actorTargetSearchMs,
    actorMovementMs,
    actorAnimationMs,
    actorLodVisualMs,
    actorOtherMs,
    ...children,
  }
}

/**
 * Partition actorOtherMs. `deadUpdateMs` is the existing collector bucket.
 * Travel time must already exclude nested updateTownPeace. Remainder is
 * non-negative; measured children are not scaled.
 */
export function mapActorOtherChildren(
  actorOtherMs: number,
  deadUpdateMs: number,
  parts: ActorOtherPartMs = EMPTY_ACTOR_OTHER_PARTS,
): Pick<ActorSubphaseMs,
  | 'actorDeadUpdateMs' | 'actorTownTravelMs' | 'actorTownPeaceMs' | 'actorOuterSkipMs' | 'actorOtherRemainderMs'
  | 'actorOuterSkipRejectMs' | 'actorRuntimeUpdateMs' | 'actorRuntimeExclusiveMs' | 'actorRuntimeEquipmentMs'
  | 'actorRuntimeTargetMs' | 'actorRuntimeFormationMs' | 'actorRuntimeStateMs' | 'actorRuntimePhysicsMs'
  | 'actorRuntimeRemainderMs' | 'actorStateRecoveryMs' | 'actorStateIdleMs' | 'actorStateAlertMs'
  | 'actorStateChaseMs' | 'actorStateAttackMs' | 'actorChaseNavMs' | 'actorHitCallbackMs' | 'actorFireCallbackMs'
  | 'actorAttackSiegeNavMs' | 'actorAttackSightMs' | 'actorSwitchMeleeMs'
  | 'actorAttackPreMs' | 'actorAttackRangedPostMs' | 'actorAttackMeleeHitMs' | 'actorAttackObstacleDamageMs'
  | 'actorLoopPrepMs' | 'actorArmTierMs' | 'actorOtherRemainderRestMs'> {
  const actorDeadUpdateMs = Math.max(0, deadUpdateMs)
  const actorTownTravelMs = Math.max(0, parts.townTravelMs)
  const actorTownPeaceMs = Math.max(0, parts.townPeaceMs)
  const actorOuterSkipMs = Math.max(0, parts.outerSkipMs)
  const consumed = actorDeadUpdateMs + actorTownTravelMs + actorTownPeaceMs + actorOuterSkipMs
  const actorOtherRemainderMs = Math.max(0, actorOtherMs - consumed)
  const actorOuterSkipRejectMs = Math.max(0, parts.outerSkipRejectMs ?? 0)
  const actorRuntimeUpdateMs = Math.max(0, parts.runtimeUpdateMs ?? 0)
  const actorLoopPrepMs = Math.max(0, parts.loopPrepMs ?? 0)
  const actorArmTierMs = Math.max(0, parts.armTierMs ?? 0)
  const runtime = parts.runtime
  const actorRuntimeExclusiveMs = Math.max(0, runtime?.exclusiveMs ?? 0)
  const actorRuntimeEquipmentMs = Math.max(0, runtime?.equipmentMs ?? 0)
  const actorRuntimeTargetMs = Math.max(0, runtime?.targetMs ?? 0)
  const actorRuntimeFormationMs = Math.max(0, runtime?.formationMs ?? 0)
  const actorRuntimeStateMs = Math.max(0, runtime?.stateMs ?? 0)
  const actorRuntimePhysicsMs = Math.max(0, runtime?.physicsMs ?? 0)
  const runtimeNamed = actorRuntimeExclusiveMs + actorRuntimeEquipmentMs + actorRuntimeTargetMs
    + actorRuntimeFormationMs + actorRuntimeStateMs + actorRuntimePhysicsMs
  return {
    actorDeadUpdateMs,
    actorTownTravelMs,
    actorTownPeaceMs,
    actorOuterSkipMs,
    actorOtherRemainderMs,
    actorOuterSkipRejectMs,
    actorRuntimeUpdateMs,
    actorRuntimeExclusiveMs,
    actorRuntimeEquipmentMs,
    actorRuntimeTargetMs,
    actorRuntimeFormationMs,
    actorRuntimeStateMs,
    actorRuntimePhysicsMs,
    actorRuntimeRemainderMs: Math.max(0, actorRuntimeUpdateMs - runtimeNamed),
    actorStateRecoveryMs: Math.max(0, runtime?.stateRecoveryMs ?? 0),
    actorStateIdleMs: Math.max(0, runtime?.stateIdleMs ?? 0),
    actorStateAlertMs: Math.max(0, runtime?.stateAlertMs ?? 0),
    actorStateChaseMs: Math.max(0, runtime?.stateChaseMs ?? 0),
    actorStateAttackMs: Math.max(0, runtime?.stateAttackMs ?? 0),
    actorChaseNavMs: Math.max(0, runtime?.chaseNavMs ?? 0),
    actorHitCallbackMs: Math.max(0, runtime?.hitCallbackMs ?? 0),
    actorFireCallbackMs: Math.max(0, runtime?.fireCallbackMs ?? 0),
    actorAttackSiegeNavMs: Math.max(0, runtime?.attackSiegeNavMs ?? 0),
    actorAttackSightMs: Math.max(0, runtime?.attackSightMs ?? 0),
    actorSwitchMeleeMs: Math.max(0, runtime?.switchMeleeMs ?? 0),
    actorAttackPreMs: Math.max(0, runtime?.attackPreMs ?? 0),
    actorAttackRangedPostMs: Math.max(0, runtime?.attackRangedPostMs ?? 0),
    actorAttackMeleeHitMs: Math.max(0, runtime?.attackMeleeHitMs ?? 0),
    actorAttackObstacleDamageMs: Math.max(0, runtime?.attackObstacleDamageMs ?? 0),
    actorLoopPrepMs,
    actorArmTierMs,
    actorOtherRemainderRestMs: Math.max(0,
      actorOtherRemainderMs - actorOuterSkipRejectMs - actorRuntimeUpdateMs - actorLoopPrepMs - actorArmTierMs),
  }
}

/** Partition sceneGatherMs. Children are the measured blocks; remainder closes the span. */
export function mapSceneGatherChildren(sceneGatherMs: number, parts: SceneGatherPartMs): SceneGatherChildMs {
  const sceneGatherNpcListMs = Math.max(0, parts.npcListMs)
  const sceneGatherMatrixWorldMs = Math.max(0, parts.matrixWorldMs)
  const sceneGatherLodInstanceMs = Math.max(0, parts.lodInstanceMs)
  const sceneGatherLod1FlushMs = Math.max(0, parts.lod1FlushMs)
  const named = sceneGatherNpcListMs + sceneGatherMatrixWorldMs + sceneGatherLodInstanceMs + sceneGatherLod1FlushMs
  return {
    sceneGatherNpcListMs,
    sceneGatherMatrixWorldMs,
    sceneGatherLodInstanceMs,
    sceneGatherLod1FlushMs,
    sceneGatherRemainderMs: Math.max(0, sceneGatherMs - named),
  }
}

export function leafSegmentSum(frame: Partial<Record<FrameLeafSegmentKey, number>>): number {
  let sum = 0
  for (const key of FRAME_LEAF_SEGMENT_KEYS) sum += frame[key] ?? 0
  return sum
}

/** cpuFrameMs − per-frame renderer.render sum − leaf segments. Signed so overlap stays visible. */
export function untimedRemainder(cpuFrameMs: number, renderSubmitMs: number, leafSumMs: number): number {
  return cpuFrameMs - renderSubmitMs - leafSumMs
}

/**
 * Same buckets humanoidPoseInterval already returns.
 * Mount mixer cadence (mountAnimationInterval) is a different policy and is not counted here.
 */
export function humanoidAnimationTier(interval: number): HumanoidAnimationTier {
  if (!Number.isFinite(interval)) return 'visualSleep'
  if (interval === HUMANOID_FAR_ANIMATION_INTERVAL) return 'far12Hz'
  if (interval === VERY_FAR_ANIMATION_INTERVAL) return 'veryFar6Hz'
  if (interval === OFF_FRUSTUM_ANIMATION_INTERVAL) return 'offFrustum2Hz'
  return 'everyFrame'
}

export function humanoidAnimationTierFor(cameraDistance: number, inFrustum: boolean): HumanoidAnimationTier {
  return humanoidAnimationTier(humanoidPoseInterval(cameraDistance, inFrustum))
}

/** Engaged: alive and (AIState.ATTACK or hasLiveCombatTarget). Dead actors are not engaged. */
export function isEngagedCombatant(actor: { dead: boolean, currentState: string, hasLiveCombatTarget: boolean }): boolean {
  return !actor.dead && (actor.currentState === 'ATTACK' || actor.hasLiveCombatTarget)
}

export function emptyPopulation(): PopulationCounts {
  return {
    npcTotal: 0,
    inCamera: 0,
    outOfCamera: 0,
    engaged: 0,
    notEngaged: 0,
    lod0: 0,
    lod1: 0,
    lod2: 0,
    animEveryFrame: 0,
    animFar12Hz: 0,
    animVeryFar6Hz: 0,
    animOffFrustum2Hz: 0,
    animVisualSleep: 0,
    heldStationarySkip: 0,
    tieredOuterSkip: 0,
    outerRingSkip: 0,
  }
}

export function resetPopulation(pop: PopulationCounts): void {
  pop.npcTotal = 0
  pop.inCamera = 0
  pop.outOfCamera = 0
  pop.engaged = 0
  pop.notEngaged = 0
  pop.lod0 = 0
  pop.lod1 = 0
  pop.lod2 = 0
  pop.animEveryFrame = 0
  pop.animFar12Hz = 0
  pop.animVeryFar6Hz = 0
  pop.animOffFrustum2Hz = 0
  pop.animVisualSleep = 0
  pop.heldStationarySkip = 0
  pop.tieredOuterSkip = 0
  pop.outerRingSkip = 0
}

export function copyPopulation(target: PopulationCounts, source: PopulationCounts): PopulationCounts {
  target.npcTotal = source.npcTotal
  target.inCamera = source.inCamera
  target.outOfCamera = source.outOfCamera
  target.engaged = source.engaged
  target.notEngaged = source.notEngaged
  target.lod0 = source.lod0
  target.lod1 = source.lod1
  target.lod2 = source.lod2
  target.animEveryFrame = source.animEveryFrame
  target.animFar12Hz = source.animFar12Hz
  target.animVeryFar6Hz = source.animVeryFar6Hz
  target.animOffFrustum2Hz = source.animOffFrustum2Hz
  target.animVisualSleep = source.animVisualSleep
  target.heldStationarySkip = source.heldStationarySkip
  target.tieredOuterSkip = source.tieredOuterSkip
  target.outerRingSkip = source.outerRingSkip
  return target
}

export function noteNpcPopulation(
  pop: PopulationCounts,
  actor: { dead: boolean, currentState: string, hasLiveCombatTarget: boolean, currentLod: number },
  cameraDistance: number,
  inFrustum: boolean,
): void {
  pop.npcTotal++
  if (inFrustum) pop.inCamera++
  else pop.outOfCamera++
  if (isEngagedCombatant(actor)) pop.engaged++
  else pop.notEngaged++
  if (actor.currentLod === 0) pop.lod0++
  else if (actor.currentLod === 1) pop.lod1++
  else if (actor.currentLod === 2) pop.lod2++
  const tier = humanoidAnimationTierFor(cameraDistance, inFrustum)
  if (tier === 'everyFrame') pop.animEveryFrame++
  else if (tier === 'far12Hz') pop.animFar12Hz++
  else if (tier === 'veryFar6Hz') pop.animVeryFar6Hz++
  else if (tier === 'offFrustum2Hz') pop.animOffFrustum2Hz++
  else pop.animVisualSleep++
}

export function emptyRenderPass(): RenderPassSample {
  return {
    mainCalls: 0,
    mainTriangles: 0,
    mainLines: 0,
    mainPoints: 0,
    programs: null,
    geometries: 0,
    textures: 0,
    shadowCpuMs: 0,
    shadowCastingLights: 0,
    shadowMapRenders: 0,
    shadowCalls: 0,
    shadowTriangles: 0,
    shadowLines: 0,
    shadowPoints: 0,
  }
}

export function copyRenderPass(target: RenderPassSample, source: RenderPassSample): RenderPassSample {
  target.mainCalls = source.mainCalls
  target.mainTriangles = source.mainTriangles
  target.mainLines = source.mainLines
  target.mainPoints = source.mainPoints
  target.programs = source.programs
  target.geometries = source.geometries
  target.textures = source.textures
  target.shadowCpuMs = source.shadowCpuMs
  target.shadowCastingLights = source.shadowCastingLights
  target.shadowMapRenders = source.shadowMapRenders
  target.shadowCalls = source.shadowCalls
  target.shadowTriangles = source.shadowTriangles
  target.shadowLines = source.shadowLines
  target.shadowPoints = source.shadowPoints
  return target
}

export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function percentileOf(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

export function summarizeCounts(values: readonly number[]): CountStats {
  if (values.length === 0) return { min: null, median: null, max: null }
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < values.length; i++) {
    const value = values[i]
    if (value < min) min = value
    if (value > max) max = value
  }
  return { min, median: medianOf(values), max }
}

export function summarizeMagnitudes(values: readonly number[]): MagnitudeStats {
  if (values.length === 0) return { median: null, p95: null, max: null }
  let max = -Infinity
  for (let i = 0; i < values.length; i++) if (values[i] > max) max = values[i]
  return { median: medianOf(values), p95: percentileOf(values, 0.95), max }
}
