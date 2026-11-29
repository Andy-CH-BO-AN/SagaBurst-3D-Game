import { describe, expect, it } from 'vitest'
import { Box3, Vector3 } from 'three'
import {
  CAREER_MISSION_RETURN_KEY,
  markCareerMissionReturnToSergeant,
  planSergeantReturn,
  peekCareerMissionReturnFlag,
  resolveSergeantReturnPoint,
  SergeantReturnIntent,
  sergeantReturnFromResidents,
  settleCareerMissionReturn,
} from '../../src/town/SergeantReturn'
import { DUEL_ARENA_RETURN_KEY } from '../../src/arena/DuelArenaReturn'
import { getTerrainHeight } from '../../src/world/Terrain'

function memorySessionStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() { return data.size },
    clear() { data.clear() },
    getItem(key: string) { return data.get(key) ?? null },
    key(index: number) { return [...data.keys()][index] ?? null },
    removeItem(key: string) { data.delete(key) },
    setItem(key: string, value: string) { data.set(key, value) },
  }
}

describe('Sergeant return contract', () => {
  it('places the player 3–4m in front of the live Sergeant facing him with terrain height', () => {
    const sergeant = { x: 60, z: -2 }
    const heading = Math.PI / 3
    const point = sergeantReturnFromResidents([
      { spec: { id: 'captain', role: 'captain', x: 25, z: 18 } },
      { spec: { id: 'reserve-officer', role: 'deployment', x: 35, z: 18 } },
      {
        spec: { id: 'deployment', role: 'deployment', x: 48, z: 3, yaw: 0 },
        npc: { combatPosition: sergeant, group: { rotation: { y: heading } } },
      },
    ], { terrainHeight: getTerrainHeight })!
    expect(point).not.toBeNull()
    const dx = point.x - sergeant.x
    const dz = point.z - sergeant.z
    const distance = Math.hypot(dx, dz)
    expect(distance).toBeGreaterThanOrEqual(3)
    expect(distance).toBeLessThanOrEqual(4)
    expect(Math.atan2(dx, dz)).toBeCloseTo(heading, 3)
    expect(point.y).toBeCloseTo(getTerrainHeight(point.x, point.z), 4)
    expect(point.yaw).toBeCloseTo(Math.atan2(-dx, -dz), 4)
  })

  it('returns null instead of an invalid fallback point when all candidates fail isValid or clearance', () => {
    const rejectedByValidator = resolveSergeantReturnPoint(
      { x: 60, z: -2, yaw: 0 },
      { isValid: () => false, terrainHeight: () => 0 },
    )
    expect(rejectedByValidator).toBeNull()

    const blockedByObstacle = resolveSergeantReturnPoint(
      { x: 0, z: 0, yaw: 0 },
      {
        obstacles: [{ box: new Box3(new Vector3(-10, -2, -10), new Vector3(10, 6, 10)), isBarricade: false }],
        terrainHeight: () => 0,
      },
    )
    expect(blockedByObstacle).toBeNull()
    expect(sergeantReturnFromResidents(
      [{ spec: { id: 'deployment', role: 'deployment', x: 0, z: 0, yaw: 0 } }],
      { isValid: () => false, terrainHeight: () => 0 },
    )).toBeNull()
  })

  it('keeps the return flag and intent while every point is blocked, then places once a legal point opens', () => {
    expect(DUEL_ARENA_RETURN_KEY).toBe(CAREER_MISSION_RETURN_KEY)
    const storage = memorySessionStorage()
    markCareerMissionReturnToSergeant(storage)
    let open = false
    const point = { x: 60, y: 0, z: 1.5, yaw: Math.PI }
    const plan = () => planSergeantReturn({
      resolve: () => (open ? point : null), restoreMounted: false, hasMount: false, findMountPark: () => null,
    })
    expect(settleCareerMissionReturn(storage, plan)).toEqual({ status: 'blocked' })
    expect(peekCareerMissionReturnFlag(storage)).toBe(true)

    const intent = new SergeantReturnIntent()
    intent.begin({ x: 60, z: 2 })
    let attempts = 0
    const attempt = () => { attempts++; return settleCareerMissionReturn(storage, plan)?.status === 'placed' }
    expect(intent.tick(0.2, { x: 60, z: 2 }, attempt)).toBe('waiting')
    expect(attempts).toBe(0)
    expect(intent.tick(0.4, { x: 60, z: 2 }, attempt)).toBe('waiting')
    open = true
    expect(intent.tick(0.5, { x: 60, z: 2 }, attempt)).toBe('placed')
    expect(peekCareerMissionReturnFlag(storage)).toBe(false)
    expect(intent.pending).toBe(false)
    expect(intent.tick(1, { x: 60, z: 2 }, attempt)).toBe('idle')
    expect(attempts).toBe(2)
  })

  it('treats a walkable point with no legal mount parking as blocked instead of dropping the mount at the player', () => {
    const walking = { x: 60, y: 0, z: 1.5, yaw: 0 }
    const base = { resolve: (mounted: boolean) => (mounted ? null : walking), restoreMounted: true, hasMount: true }
    expect(planSergeantReturn({ ...base, findMountPark: () => null })).toEqual({ status: 'blocked' })
    expect(planSergeantReturn({ ...base, findMountPark: () => ({ x: 63, z: 1 }) })).toEqual({
      status: 'placed', point: walking, dismount: true, mountPark: { x: 63, z: 1 } })
  })
})
