import { describe, expect, it } from 'vitest'
import { Box3, Vector3 } from 'three'
import { CombatActorCollisionSolver, type CombatCollisionActor } from '../../src/world/CombatActorCollisions'
import type { ObstacleData } from '../../src/world/Terrain'

/** Only the fields the body pass reads; no NPC or scene is built. */
const actor = (x: number, z: number, dead = false) =>
  ({ dead, isFalling: false, isMounted: false, siegeTransport: null, combatPosition: new Vector3(x, 0, z) }) as unknown as CombatCollisionActor

describe('Combat actor body collisions', () => {
  it('pushes overlapping living actors apart without pushing them into a solid obstacle, and leaves a corpse where it fell', () => {
    // A cell-block wall just behind two prisoners who stand inside each other, over a guard's corpse.
    const wall: ObstacleData = { box: new Box3(new Vector3(-2.5, 0, -0.25), new Vector3(2.5, 9, 0)), isBarricade: true }
    const a = actor(0, 0.55), b = actor(0.2, 0.55), corpse = actor(0.1, 0.55, true)
    new CombatActorCollisionSolver().resolve([a, corpse, b], [wall])

    expect(a.combatPosition.distanceTo(b.combatPosition)).toBeGreaterThanOrEqual(1 - 1e-6)
    expect(a.combatPosition.z).toBeGreaterThanOrEqual(0.5 - 1e-6)
    expect(b.combatPosition.z).toBeGreaterThanOrEqual(0.5 - 1e-6)
    expect(corpse.combatPosition.toArray()).toEqual([0.1, 0, 0.55])
  })
})
