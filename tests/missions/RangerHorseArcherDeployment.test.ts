import { describe, expect, it } from 'vitest'
import { PRESET_SCENARIO_H, PRESET_SCENARIO_K, PRESET_SCENARIO_L } from '../../src/battle/BattleConfig'
import { BATTLE_FRONTLINE_Z, BattleSpawner, type BattleSpawnPlan } from '../../src/battle/BattleSpawner'
import {
  createRangerHorseArcherScenarioPlan,
  rangerHorseArcherChargeHitSeconds,
  rangerHorseArcherMountBaseSpeed,
} from '../../src/career/RangerHorseArcherScenario'
import { PLAYABLE_WORLD_BOUND } from '../../src/world/Terrain'

const WARMUP_SECONDS = 3
const SNAPSHOT_SECONDS = 1
/** Five 1s snapshots, plus one second so the fifth finishes before the hit. */
const REQUIRED_HIT_SECONDS = 5 * SNAPSHOT_SECONDS + SNAPSHOT_SECONDS
const OBSERVATION_SECONDS = 20

function minOpposingDistance(plan: BattleSpawnPlan): number {
  const vikings = plan.npcSpecs.filter(spec => spec.characterFaction === 'viking')
  const romans = plan.npcSpecs.filter(spec => spec.characterFaction === 'roman')
  let min = Infinity
  for (const viking of vikings) {
    for (const roman of romans) {
      const distance = Math.hypot(viking.x - roman.x, viking.z - roman.z)
      if (distance < min) min = distance
    }
  }
  return min
}

function positionKeys(plan: BattleSpawnPlan, zShift = 0): string[] {
  return plan.npcSpecs
    .map(spec => `${spec.x},${Math.round((spec.z + Math.sign(spec.z) * zShift) * 100) / 100}`)
    .sort()
}

describe('Ranger horse archer deployment', () => {
  it('starts L and M far enough that the sprint charge outlasts warmup and still meets', () => {
    const template = BattleSpawner.createSpawnPlan(PRESET_SCENARIO_L)
    const sixFeline = createRangerHorseArcherScenarioPlan(undefined, 'six-feline')
    const snowLeopard = createRangerHorseArcherScenarioPlan(undefined, 'snow-leopard')
    const heavyCavalry = BattleSpawner.createSpawnPlan(PRESET_SCENARIO_K)
    const mixed = BattleSpawner.createSpawnPlan(PRESET_SCENARIO_H)

    const oldDistance = minOpposingDistance(template)
    const newDistance = minOpposingDistance(sixFeline)
    const rear = Math.max(...sixFeline.npcSpecs.map(spec => Math.abs(spec.z)))
    const delta = Math.round((rear - Math.max(...template.npcSpecs.map(spec => Math.abs(spec.z)))) * 100) / 100
    const fastest = Math.max(...sixFeline.npcSpecs.map(spec => rangerHorseArcherMountBaseSpeed(spec.loadout?.mountId ?? '')))
    const oldHit = rangerHorseArcherChargeHitSeconds(oldDistance, fastest)
    const newHit = rangerHorseArcherChargeHitSeconds(newDistance, fastest)

    expect(heavyCavalry.npcSpecs.every(spec => Math.abs(spec.z) >= BATTLE_FRONTLINE_Z)).toBe(true)
    expect(Math.min(...heavyCavalry.npcSpecs.map(spec => Math.abs(spec.z)))).toBe(BATTLE_FRONTLINE_Z)
    expect(Math.min(...mixed.npcSpecs.map(spec => Math.abs(spec.z)))).toBe(BATTLE_FRONTLINE_Z)
    expect(minOpposingDistance(heavyCavalry)).toBeLessThan(newDistance)
    expect(newDistance).toBeGreaterThan(oldDistance)
    expect(positionKeys(sixFeline)).toEqual(positionKeys(snowLeopard))
    expect(positionKeys(sixFeline)).toEqual(positionKeys(template, delta))
    expect(sixFeline.playerSpawn).toEqual({
      x: template.playerSpawn.x,
      z: Math.round((template.playerSpawn.z + Math.sign(template.playerSpawn.z) * delta) * 100) / 100,
    })
    expect(sixFeline.npcSpecs.filter(spec => spec.characterFaction === 'viking').every(spec => spec.z > 0)).toBe(true)
    expect(sixFeline.npcSpecs.filter(spec => spec.characterFaction === 'roman').every(spec => spec.z < 0)).toBe(true)
    expect(rear).toBeLessThanOrEqual(PLAYABLE_WORLD_BOUND)
    expect(PLAYABLE_WORLD_BOUND - rear).toBeLessThanOrEqual(15)
    expect(oldHit).toBeLessThan(WARMUP_SECONDS)
    expect(newHit).toBeGreaterThanOrEqual(REQUIRED_HIT_SECONDS)
    expect(newHit).toBeLessThan(OBSERVATION_SECONDS)
  })
})
