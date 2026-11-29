import { describe, expect, it } from 'vitest'
import type { CivilianCommandSquadState } from '../../src/career/CivilianCommandAuthority'
import { CIVILIAN_HOME_LAYOUT_VERSION, civilianHomeAnchor, civilianMountsClear, restoreCivilianMountClearance } from '../../src/town/TownCivilianLife'



describe('Town resident layout ownership', () => {

  it('repairs an unsafe mounted pose on current-layout reload without changing health or mount ownership', () => {
    const saved: CivilianCommandSquadState = { type: 'civilian-command', squadId: 'civilians', townFaction: 'roman',
      sceneKey: 'town:roman', homeLayoutVersion: CIVILIAN_HOME_LAYOUT_VERSION, actorIds: ['civilian-0'],
      owners: { 'civilian-0': 'daily' }, members: { 'civilian-0': { status: 'deployed', hp: 13,
        position: { x: 1, z: 1, yaw: 0 }, mount: { hp: 17, mounted: true, position: { x: 1, z: 1, yaw: 0 } } } } }
    const home = civilianHomeAnchor(0)
    const next = restoreCivilianMountClearance(saved, [{ id: 'civilian-0', ...home }], () => true, point => point.x > 50)
    expect(next.members['civilian-0']).toMatchObject({ status: 'deployed', hp: 13,
      position: { x: home.x, z: home.z }, mount: { hp: 17, mounted: true, position: { x: home.x, z: home.z } } })
    expect(next.actorIds).toEqual(saved.actorIds); expect(next.owners).toEqual(saved.owners)
    expect(saved.members['civilian-0'].mount!.position.x).toBe(1)
  })

  it('validates civilian mount clearance for parked, dead, and nonresident mounts', () => {
    const point = { x: 100, z: 70 }
    const parked = { dead: false, disposed: false, riderNpc: null, riderPlayer: null,
      combatRadius: 2, group: { position: { ...point } } }
    expect(civilianMountsClear(point, [parked, parked])).toBe(false)
    expect(civilianMountsClear(point, [parked, parked], [parked])).toBe(true)
    expect(civilianMountsClear(point, [parked, { ...parked }], [parked])).toBe(false)
    expect(civilianMountsClear({ x: 105, z: 70 }, [parked])).toBe(true)
    expect(civilianMountsClear(point, [
      { ...parked, dead: true }, { ...parked, disposed: true },
    ])).toBe(true)

    // Nonresident HR rider mount
    const resident = {}, privateSoldier = {}
    const mount = { dead: false, disposed: false, riderNpc: privateSoldier, riderPlayer: null,
      combatRadius: 2, group: { position: { ...point } } }
    expect(civilianMountsClear(point, [mount], [], new Set([resident]))).toBe(false)
    expect(civilianMountsClear(point, [mount], [], new Set([privateSoldier]))).toBe(true)
    expect(civilianMountsClear(point, [mount], [mount], new Set([resident]))).toBe(true)
    expect(civilianMountsClear(point, [{ ...mount, riderNpc: null, riderPlayer: privateSoldier }])).toBe(false)
  })
})
