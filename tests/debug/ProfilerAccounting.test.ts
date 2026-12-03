import { describe, expect, it } from 'vitest'
import { NpcSubphaseCollector, type NpcSubphaseFrame } from '../../src/debug/NpcSubphaseProfiler'
import {
  humanoidAnimationTier,
  humanoidAnimationTierFor,
  isEngagedCombatant,
  leafSegmentSum,
  mapActorOtherChildren,
  mapActorSubphases,
  mapSceneGatherChildren,
  noteNpcPopulation,
  emptyPopulation,
  untimedRemainder,
} from '../../src/debug/profilerAccounting'
import { RenderSubmitProbe } from '../../src/debug/RenderSubmitProbe'
import { TownDevProfiler } from '../../src/debug/TownDevProfiler'
import { humanoidPoseInterval } from '../../src/world/CharacterLODPolicy'

function phases(partial: Partial<NpcSubphaseFrame>): NpcSubphaseFrame {
  return {
    gridQuery: 0, targetAI: 0, separation: 0, obstacleAvoid: 0, moveFace: 0,
    combatLogic: 0, humanoidAnim: 0, mountUpdate: 0, mountPhysics: 0,
    mountObstacleCollision: 0, mountHorseAnimation: 0, mountRiderEquipment: 0,
    mountSaddleTransform: 0, mountRiderTransform: 0, footPhysics: 0, deadUpdate: 0,
    sampleCount: 0,
    ...partial,
  }
}

describe('profiler accounting', () => {
  it('partitions actorUpdate from existing subphase buckets and leaves the frame remainder', () => {
    const frame = phases({
      combatLogic: 1,
      targetAI: 2,
      separation: 0.5,
      obstacleAvoid: 0.25,
      moveFace: 1,
      footPhysics: 0.25,
      mountPhysics: 0.5,
      mountObstacleCollision: 0.5,
      humanoidAnim: 2,
      mountHorseAnimation: 1,
      mountRiderEquipment: 0.2,
      mountSaddleTransform: 0.2,
      mountRiderTransform: 0.1,
      // Parent span and corpse path must not be added on top of the children.
      mountUpdate: 40,
      deadUpdate: 3,
    })
    const actorUpdateMs = 20
    const mapped = mapActorSubphases(frame, actorUpdateMs)
    const named = mapped.actorAiDecisionMs + mapped.actorTargetSearchMs + mapped.actorMovementMs
      + mapped.actorAnimationMs + mapped.actorLodVisualMs
    expect(mapped.actorAiDecisionMs).toBe(1)
    expect(mapped.actorTargetSearchMs).toBe(2)
    expect(mapped.actorMovementMs).toBe(3)
    expect(mapped.actorAnimationMs).toBe(3)
    expect(mapped.actorLodVisualMs).toBeCloseTo(0.5)
    expect(named + mapped.actorOtherMs).toBe(actorUpdateMs)
    expect(mapped.actorOtherMs).toBeCloseTo(actorUpdateMs - named)
    const otherChildren = mapActorOtherChildren(mapped.actorOtherMs, frame.deadUpdate, {
      townTravelMs: 1, townPeaceMs: 0.5, outerSkipMs: 0.25,
    })
    expect(otherChildren.actorDeadUpdateMs).toBe(3)
    expect(otherChildren.actorDeadUpdateMs + otherChildren.actorTownTravelMs + otherChildren.actorTownPeaceMs
      + otherChildren.actorOuterSkipMs + otherChildren.actorOtherRemainderMs).toBeCloseTo(mapped.actorOtherMs)
    const gather = mapSceneGatherChildren(6.8, { npcListMs: 1, matrixWorldMs: 2, lodInstanceMs: 1.5, lod1FlushMs: 0.8 })
    expect(gather.sceneGatherNpcListMs + gather.sceneGatherMatrixWorldMs + gather.sceneGatherLodInstanceMs
      + gather.sceneGatherLod1FlushMs + gather.sceneGatherRemainderMs).toBeCloseTo(6.8)

    const leaf = {
      preludeMs: 1, gameplayOtherMs: 2, missionFlowMs: 0.5, gridBuildMs: 0.5, siegeMs: 0.5,
      actorUpdateMs: 10, collisionMs: 1, shotsMs: 0.5, persistMs: 0.2, presentationMs: 1,
      hudMs: 1, sceneGatherMs: 2, afterRenderMs: 0.3,
      actorAiDecisionMs: 4, frameTotalMs: 18,
      actorDeadUpdateMs: 9, actorTownTravelMs: 9, actorOtherRemainderMs: 9,
      sceneGatherNpcListMs: 9, sceneGatherRemainderMs: 9,
    }
    expect(leafSegmentSum(leaf)).toBeCloseTo(20.5)
    expect(untimedRemainder(42.9, 7.7, 25.5)).toBeCloseTo(9.7)
  })

  it('records nothing while the town profiler is disabled', () => {
    const profiler = new TownDevProfiler()
    profiler.add('actorUpdateMs', 12)
    profiler.add('sceneGatherMs', 6)
    profiler.addActorSubphases(12, phases({ targetAI: 12, deadUpdate: 4 }), { townTravelMs: 1, townPeaceMs: 1, outerSkipMs: 1 })
    profiler.addSceneGatherChildren(6, { npcListMs: 1, matrixWorldMs: 1, lodInstanceMs: 1, lod1FlushMs: 1 })
    profiler.setPopulation(emptyPopulation())
    profiler.endFrame(30)
    const summary = profiler.readSummary()
    expect(summary.frameCount).toBe(0)
    expect(summary.segments.actorUpdateMs.medianMs).toBeNull()
    expect(summary.segments.actorDeadUpdateMs.medianMs).toBeNull()
    expect(summary.segments.actorOtherRemainderMs.medianMs).toBeNull()
    expect(summary.segments.sceneGatherNpcListMs.medianMs).toBeNull()
    expect(summary.segments.sceneGatherRemainderMs.medianMs).toBeNull()
    expect(profiler.readLeafSums()).toEqual([])

    profiler.enableAndReset()
    profiler.beginFrame()
    profiler.add('actorUpdateMs', 10)
    profiler.add('sceneGatherMs', 6)
    profiler.addActorSubphases(10, phases({ targetAI: 4, combatLogic: 1, deadUpdate: 1 }), {
      townTravelMs: 1, townPeaceMs: 0.5, outerSkipMs: 0.5,
    })
    profiler.addSceneGatherChildren(6, { npcListMs: 1, matrixWorldMs: 2, lodInstanceMs: 1.5, lod1FlushMs: 0.5 })
    profiler.endFrame(16)
    const enabled = profiler.readSummary()
    expect(enabled.frameCount).toBe(1)
    expect(enabled.segments.actorTargetSearchMs.medianMs).toBe(4)
    expect(enabled.segments.actorAiDecisionMs.medianMs).toBe(1)
    expect(enabled.segments.actorOtherMs.medianMs).toBe(5)
    const medianMs = (stats: { medianMs: number | null }) => stats.medianMs ?? Number.NaN
    const actorChildren = medianMs(enabled.segments.actorDeadUpdateMs) + medianMs(enabled.segments.actorTownTravelMs)
      + medianMs(enabled.segments.actorTownPeaceMs) + medianMs(enabled.segments.actorOuterSkipMs)
      + medianMs(enabled.segments.actorOtherRemainderMs)
    expect(actorChildren).toBeCloseTo(medianMs(enabled.segments.actorOtherMs))
    const gatherChildren = medianMs(enabled.segments.sceneGatherNpcListMs) + medianMs(enabled.segments.sceneGatherMatrixWorldMs)
      + medianMs(enabled.segments.sceneGatherLodInstanceMs) + medianMs(enabled.segments.sceneGatherLod1FlushMs)
      + medianMs(enabled.segments.sceneGatherRemainderMs)
    expect(gatherChildren).toBeCloseTo(medianMs(enabled.segments.sceneGatherMs))
    expect(profiler.readLeafSums()).toEqual([16])
  })

  it('classifies engaged actors and animation tiers with the existing policy, and does not change info.autoReset', () => {
    expect(isEngagedCombatant({ dead: false, currentState: 'ATTACK', hasLiveCombatTarget: false })).toBe(true)
    expect(isEngagedCombatant({ dead: false, currentState: 'CHASE', hasLiveCombatTarget: true })).toBe(true)
    expect(isEngagedCombatant({ dead: true, currentState: 'ATTACK', hasLiveCombatTarget: true })).toBe(false)
    expect(isEngagedCombatant({ dead: false, currentState: 'IDLE', hasLiveCombatTarget: false })).toBe(false)

    expect(humanoidAnimationTierFor(10, true)).toBe('everyFrame')
    expect(humanoidAnimationTier(humanoidPoseInterval(40, true))).toBe('far12Hz')
    expect(humanoidAnimationTier(humanoidPoseInterval(80, true))).toBe('veryFar6Hz')
    expect(humanoidAnimationTier(humanoidPoseInterval(20, false))).toBe('offFrustum2Hz')
    expect(humanoidAnimationTier(humanoidPoseInterval(40, false))).toBe('visualSleep')

    const pop = emptyPopulation()
    noteNpcPopulation(pop, { dead: false, currentState: 'ATTACK', hasLiveCombatTarget: false, currentLod: 1 }, 10, true)
    expect(pop).toMatchObject({ npcTotal: 1, inCamera: 1, engaged: 1, lod1: 1, animEveryFrame: 1, outerRingSkip: 0 })

    const info = {
      autoReset: true,
      render: { calls: 4, triangles: 10, lines: 1, points: 0 },
      memory: { geometries: 3, textures: 2 },
      programs: [1, 2, 3],
    }
    let passedLights = 0
    const renderer = {
      info,
      shadowMap: {
        enabled: true,
        render(lights: unknown[], _scene?: unknown, _camera?: unknown) {
          passedLights = lights.length
          info.render.calls += 7
          info.render.triangles += 70
        },
      },
    }
    const original = renderer.shadowMap.render
    const probe = new RenderSubmitProbe()
    probe.attach(renderer)
    expect(renderer.shadowMap.render).not.toBe(original)
    probe.beginFrame()
    renderer.shadowMap.render([{}, {}], {}, {})
    info.render.calls = 4
    info.render.triangles = 10
    const sample = probe.sample()
    expect(info.autoReset).toBe(true)
    expect(passedLights).toBe(2)
    expect(sample.shadowCalls).toBe(7)
    expect(sample.shadowTriangles).toBe(70)
    expect(sample.shadowCastingLights).toBe(2)
    expect(sample.shadowMapRenders).toBe(1)
    expect(sample.mainCalls).toBe(4)
    expect(sample.programs).toBe(3)
    probe.detach()
    expect(renderer.shadowMap.render).toBe(original)
    expect(info.autoReset).toBe(true)

    const collector = new NpcSubphaseCollector()
    collector.endPhase('targetAI', performance.now() - 1.5)
    const published = collector.publishAndReset()
    expect(published.targetAI).toBeGreaterThanOrEqual(1.5)
    expect(collector.publishAndReset().targetAI).toBe(0)
  })
})
