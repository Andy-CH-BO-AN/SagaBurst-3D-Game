import { describe, expect, it } from 'vitest'
import { Box3, Vector3, type Object3D } from 'three'
import { damageObstacle } from '../../src/combat/DamageRouter'
import { Faction } from '../../src/combat/CombatFaction'
import type { CombatActorRef } from '../../src/combat/CombatAttribution'
import { planVeteranCaltropDefense, veteranCaltropWorldRects } from '../../src/career/HeavyCavalryMissions'
import { registerCaltropPiece, splitCaltropRect } from '../../src/world/CaltropBarrier'
import { DamageableObstacle } from '../../src/world/DamageableObstacle'
import { obstacleTopologyRevision } from '../../src/world/ObstacleTopology'
import type { ObstacleData } from '../../src/world/Terrain'

const vikingRider: CombatActorRef = { actorId: 'npc:raider', actorType: 'npc', allegiance: Faction.ENEMY, characterFaction: 'viking' }

describe('Veteran caltrop barrier destruction', () => {
  it('splits each segment into touching pieces that keep the planned gaps', () => {
    const segments = veteranCaltropWorldRects(planVeteranCaltropDefense(), 'roman')
    for (const segment of segments) {
      const pieces = splitCaltropRect(segment)
      expect(pieces.length).toBeGreaterThan(1)
      expect(pieces[0].minX).toBe(segment.minX)
      expect(pieces.at(-1)!.maxX).toBe(segment.maxX)
      for (let i = 1; i < pieces.length; i++) expect(pieces[i].minX).toBeCloseTo(pieces[i - 1].maxX)
    }
  })

  it('a broken piece leaves collision, hit meshes and navigation while its neighbours stay', () => {
    const obstacles: ObstacleData[] = [{ box: new Box3(), isBarricade: false }]
    const hitMesh = {} as Object3D, otherMesh = {} as Object3D
    const obstacleMeshes: Object3D[] = [otherMesh]
    const root = { visible: true, parent: null, removeFromParent() {} } as unknown as Object3D
    const piece = new DamageableObstacle({ kind: 'chevaux_de_frise', maxHp: 160, root, hitMeshes: [hitMesh], ownerFaction: 'roman' })
    const obstacle = registerCaltropPiece(new Box3(new Vector3(0, 0, 0), new Vector3(4, 2, 1)), piece, { obstacles, obstacleMeshes })
    expect(obstacles).toContain(obstacle)
    expect(obstacleMeshes).toEqual([otherMesh, hitMesh])

    const revision = obstacleTopologyRevision(obstacles)
    expect(damageObstacle(piece, 100, { source: vikingRider, method: 'melee' }).destroyed).toBe(false)
    expect(damageObstacle(piece, 100, { source: vikingRider, method: 'melee' }).destroyed).toBe(true)
    expect(obstacles).toHaveLength(1)
    expect(obstacles).not.toContain(obstacle)
    expect(obstacleMeshes).toEqual([otherMesh])
    expect(obstacleTopologyRevision(obstacles)).toBeGreaterThan(revision)
  })
})
