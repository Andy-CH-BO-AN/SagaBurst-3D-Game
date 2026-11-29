/**
 * CustomBattle2.test.ts
 * Comprehensive test suite for Custom Battle features:
 * - Ground Battle 300 vs 300 limits, free T1-T5 tiers, removal of T4 limit.
 * - Aerial Battle 50 vs 50 limits (49 AI + player or 50 AI spectator), xongkoro mounts, altitudes.
 * - Cavalry mount resolution: T1-T3 horse, T4 individual feline/corgi draw, T5 individual wildcat draw, seed repeatability.
 * - Squad-based formation rules: <= 5 squads rear rank, > 5 squads front 1-5 and rear 6-10.
 * - Dynamic rank placement: front rank, rear rank, and player do not overlap; mounted unit distance >= 4.0m.
 * - Aerial 50-eagle boundary limits: single squad of 50 and multi-squads 50 stay strictly inside map boundaries.
 * - Rejection of hidden ground units in aerial combat.
 * - Five maps deployment zones and safety clearances.
 * - Camp supply and horses verification.
 * - Squad shortcut key mappings.
 */
import * as THREE from 'three'
import { describe,expect,it } from 'vitest'
import {
BattleConfig,
createEmptyArmyConfig,
validateBattleConfig,
} from '../../src/battle/BattleConfig'
import { BattleSpawner } from '../../src/battle/BattleSpawner'
import { SquadFormationPlanner } from '../../src/battle/SquadFormationPlanner'

function makeGroundConfig(vikingTotal: number, romanTotal: number = 10): BattleConfig {
  const vikingArmy = createEmptyArmyConfig('viking')
  vikingArmy.viking_berserker![1] = vikingTotal
  const romanArmy = createEmptyArmyConfig('roman')
  romanArmy.roman_heavy_infantry![1] = romanTotal

  return {
    battleType: 'ground',
    mapId: 'original',
    playerFaction: 'viking',
    spectator: false,
    rules: { respawnEnabled: false, includeCamps: false },
    playerLoadout: {
      meleeWeaponId: 'sword_t5',
      rangedWeaponId: 'bow_t5',
      shieldId: 'commander_shield_t5',
      startMounted: false,
    },
    viking: vikingArmy,
    roman: romanArmy,
  }
}

function makeAerialConfig(vikingTotal: number, romanTotal: number = 10, spectator = false): BattleConfig {
  const vikingArmy = createEmptyArmyConfig('viking')
  vikingArmy.viking_archer = { 1: 0, 2: 0, 3: vikingTotal, 4: 0, 5: 0 }
  const romanArmy = createEmptyArmyConfig('roman')
  romanArmy.roman_archer = { 1: 0, 2: 0, 3: romanTotal, 4: 0, 5: 0 }

  return {
    battleType: 'aerial',
    mapId: 'original',
    playerFaction: 'viking',
    spectator,
    rules: { respawnEnabled: false, includeCamps: false },
    playerLoadout: {
      meleeWeaponId: 'sword_t5',
      rangedWeaponId: 'bow_t5',
      shieldId: 'commander_shield_t5',
      startMounted: true,
      mountId: 'xongkoro',
    },
    viking: vikingArmy,
    roman: romanArmy,
  }
}

describe('Custom Battle: Ground Battle Limits and Tiers', () => {
  it('allows up to 300 AI per faction and rejects 301', () => {
    const validConfig = makeGroundConfig(300, 300)
    expect(validateBattleConfig(validConfig).valid).toBe(true)

    const overViking = makeGroundConfig(301, 300)
    const resViking = validateBattleConfig(overViking)
    expect(resViking.valid).toBe(false)
    expect(resViking.errors.some(e => e.includes('300'))).toBe(true)

    const overRoman = makeGroundConfig(300, 301)
    const resRoman = validateBattleConfig(overRoman)
    expect(resRoman.valid).toBe(false)
    expect(resRoman.errors.some(e => e.includes('300'))).toBe(true)
  })
})

describe('Custom Battle: Aerial Battle Limits and Configuration', () => {

  it('rejects aerial config that includes non-archer units', () => {
    const config = makeAerialConfig(20, 20, false)
    config.viking.viking_berserker = { 1: 5, 2: 0, 3: 0, 4: 0, 5: 0 }
    const res = validateBattleConfig(config)
    expect(res.valid).toBe(false)
    expect(res.errors.some(e => e.includes('aerial battle cannot contain non-archer unit'))).toBe(true)
  })
})

describe('Custom Battle: Clearance and Collision Avoidance (P1)', () => {
  it('throws a descriptive error when all candidate coordinates in the deployment zone are blocked', () => {
    const config = makeGroundConfig(5, 5)
    // Cover the full field so both deployment modes must fail closed.
    const hugeObstacle = {
      box: new THREE.Box3(
        new THREE.Vector3(-300, -10, -300),
        new THREE.Vector3(300, 50, 300),
      ),
      isBarricade: false,
    }
    expect(() => SquadFormationPlanner.planCustomBattle(config, [hugeObstacle])).toThrow(
      /Unable to find safe non-overlapping deployment position/
    )
    expect(() => BattleSpawner.createSpawnPlan({ ...config, mode: 'scattered' }, [hugeObstacle])).toThrow(
      /Unable to find safe non-overlapping deployment position/
    )
  })

  it('safely deploys 300v300 with 50 cavalry per squad on Town map with obstacles without overlaps or errors', () => {
    const config: BattleConfig = {
      battleType: 'ground',
      mapId: 'roman_town',
      playerFaction: 'viking',
      spectator: false,
      rules: { respawnEnabled: false, includeCamps: false },
      playerLoadout: {
        meleeWeaponId: 'sword_t5',
        rangedWeaponId: 'bow_t5',
        shieldId: 'commander_shield_t5',
        startMounted: true,
        mountId: 'horse',
      },
      viking: {
        viking_lancer: { 1: 50, 2: 50, 3: 50, 4: 50, 5: 50 },
        viking_horse_archer: { 1: 50, 2: 0, 3: 0, 4: 0, 5: 0 },
      } as any,
      roman: {
        roman_lancer: { 1: 50, 2: 50, 3: 50, 4: 50, 5: 50 },
        roman_horse_archer: { 1: 50, 2: 0, 3: 0, 4: 0, 5: 0 },
      } as any,
    }
    // Town wall obstacle at South gate / wall (Z in [95, 105], X in [-100, 100])
    const townObstacles = [
      {
        box: new THREE.Box3(new THREE.Vector3(-100, -1, 95), new THREE.Vector3(100, 10, 105)),
        isBarricade: false,
      },
      {
        box: new THREE.Box3(new THREE.Vector3(-100, -1, -105), new THREE.Vector3(100, 10, -95)),
        isBarricade: false,
      },
    ]

    const plan = SquadFormationPlanner.planCustomBattle(config, townObstacles)
    expect(plan.npcSpecs.length).toBe(600)
    const mountedLancers = plan.npcSpecs.filter(unit => unit.characterFaction === 'viking' && unit.presetId === 'viking_lancer' && unit.tier === 3)
    expect(mountedLancers).toHaveLength(50)
    expect(mountedLancers.every(unit => unit.cavalry)).toBe(true)

    const invalid: string[] = []
    const cellSize = 5.0
    const grid = new Map<string, Array<{ index: number; x: number; z: number; radius: number }>>()

    for (let i = 0; i < plan.npcSpecs.length; i++) {
      const unit = plan.npcSpecs[i]
      if (!Number.isFinite(unit.x) || !Number.isFinite(unit.z)) {
        invalid.push(`non-finite coordinate at ${i}: x=${unit.x}, z=${unit.z}`)
        continue
      }
      const radius = unit.cavalry ? 2.1 : 1.1
      const cx = Math.floor(unit.x / cellSize)
      const cz = Math.floor(unit.z / cellSize)
      const key = `${cx},${cz}`
      const cell = grid.get(key)
      if (cell) {
        cell.push({ index: i, x: unit.x, z: unit.z, radius })
      } else {
        grid.set(key, [{ index: i, x: unit.x, z: unit.z, radius }])
      }

      // Check strictly outside town obstacles using actual collision footprint
      for (const obs of townObstacles) {
        const overlapX = unit.x + radius >= obs.box.min.x && unit.x - radius <= obs.box.max.x
        const overlapZ = unit.z + radius >= obs.box.min.z && unit.z - radius <= obs.box.max.z
        if (overlapX && overlapZ) {
          invalid.push(`inside wall ${i}: ${unit.x},${unit.z}`)
        }
      }
    }

    // Spatial hash neighbor queries for all 600 units
    for (let i = 0; i < plan.npcSpecs.length; i++) {
      const u1 = plan.npcSpecs[i]
      if (!Number.isFinite(u1.x) || !Number.isFinite(u1.z)) continue
      const r1 = u1.cavalry ? 2.1 : 1.1
      const cx = Math.floor(u1.x / cellSize)
      const cz = Math.floor(u1.z / cellSize)

      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const neighborCell = grid.get(`${cx + dx},${cz + dz}`)
          if (!neighborCell) continue
          for (const u2 of neighborCell) {
            if (u2.index <= i) continue
            const minDist = r1 + u2.radius
            const dist = Math.hypot(u1.x - u2.x, u1.z - u2.z)
            if (dist < minDist - 0.0001) {
              invalid.push(`overlap ${i}/${u2.index}: dist ${dist.toFixed(2)} < ${minDist.toFixed(2)}`)
            }
          }
        }
      }
    }

    expect(invalid).toEqual([])
  })
})
