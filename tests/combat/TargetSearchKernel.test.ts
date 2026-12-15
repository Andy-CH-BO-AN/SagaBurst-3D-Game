import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  ArrowBroadPhaseKernel,
  packStaticArrowWorld,
  type ArrowBroadPhaseWorkerRequest,
} from '../../src/combat/worker/ArrowBroadPhaseKernel'
import {
  EntityCollisionKernel,
  packStaticCollisionWalls,
  type EntityCollisionWorkerRequest,
} from '../../src/combat/worker/EntityCollisionKernel'
import {
  packDynamicObstacles,
  packStaticObstacles,
  type DynamicObstaclePack,
} from '../../src/combat/worker/ObstacleSnapshot'
import { TargetSearchKernel } from '../../src/combat/worker/TargetSearchKernel'
import {
  ActorFlag,
  SightState,
  TARGET_RESULT_FALLBACK,
  TARGET_RESULT_NONE,
  packSectorAndGate,
  type TargetSearchWorkerRequest,
} from '../../src/combat/worker/TargetSearchProtocol'
import type { ObstacleData } from '../../src/world/Terrain'

function createDynamicPack(): DynamicObstaclePack {
  return {
    count: 0,
    subBoxTotal: 0,
    matrixTotal: 0,
    bounds: new Float32Array(32 * 6),
    subBoxStart: new Int32Array(32),
    subBoxCount: new Int32Array(32),
    subBoxes: new Float32Array(32 * 6),
    matrixIndex: new Int32Array(32),
    matrices: new Float32Array(32 * 16),
  }
}

describe('TargetSearchKernel (Web Worker targeting & ballistic LOS)', () => {
  it('detects blocked ballistic LOS from static walls and rotated dynamic ramps and picks nearest unobstructed target', () => {
    const wall: ObstacleData = {
      box: new THREE.Box3(new THREE.Vector3(-4, 0, 9), new THREE.Vector3(4, 12, 11)),
      isBarricade: false,
    }
    // Rotated dynamic siege ramp part placed on the path from (0,0,0) to (20,0,20) at (10, 4, 10)
    const rampWorld = new THREE.Matrix4().makeTranslation(10, 4, 10)
      .multiply(new THREE.Matrix4().makeRotationY(Math.PI / 6))
    const rampLocalBox = new THREE.Box3(new THREE.Vector3(-3, -4, -1), new THREE.Vector3(3, 4, 1))
    const rampDynamic: ObstacleData = {
      box: rampLocalBox.clone().applyMatrix4(rampWorld),
      dynamic: true,
      isBarricade: false,
      projectileBoxes: [rampLocalBox],
      projectileWorldToLocal: rampWorld.clone().invert(),
    }
    const obstacles: ObstacleData[] = [wall, rampDynamic]

    const kernel = new TargetSearchKernel()
    kernel.syncObstacles(packStaticObstacles(obstacles, 1))
    const dyn = createDynamicPack()
    packDynamicObstacles(obstacles, dyn)

    // Actor 0: town rampart archer at (0, 0, 0) aiming at enemy 1 (behind static wall)
    // Actor 1: enemy behind static wall at (0, 0, 20)
    // Actor 2: enemy behind rotated dynamic ramp at (20, 0, 20)
    // Actor 3: unobstructed enemy at (-25, 0, 20)
    const count = 4
    const posXYZ = new Float32Array([
      0, 0, 0,
      0, 0, 20,
      20, 0, 20,
      -25, 0, 20,
    ])
    const flags = new Uint32Array([
      ActorFlag.ALIVE | ActorFlag.RANGED | ActorFlag.QUERY_TARGET | ActorFlag.HOLDS_RAMPART_FIRE,
      ActorFlag.ALIVE | ActorFlag.FACTION_ENEMY,
      ActorFlag.ALIVE | ActorFlag.FACTION_ENEMY,
      ActorFlag.ALIVE | ActorFlag.FACTION_ENEMY,
    ])
    const sectorAndGate = new Uint8Array(count)
    const alertRange = new Float32Array(count)
    const currentTargetIdx = new Int32Array([1, -1, -1, -1])
    const rangedSpeed = new Float32Array([35, 0, 0, 0])
    const rangedMaxDist = new Float32Array([60, 0, 0, 0])

    const req: TargetSearchWorkerRequest = {
      type: 'solve',
      epoch: 1,
      workerIndex: 0,
      count,
      startIndex: 0,
      endIndex: count,
      gateBreachedMask: 0,
      obstacleRevision: 1,
      dynObstacleCount: dyn.count,
      posXYZ,
      flags,
      sectorAndGate,
      alertRange,
      currentTargetIdx,
      rangedSpeed,
      rangedMaxDist,
      dynBounds: dyn.bounds,
      dynSubBoxStart: dyn.subBoxStart,
      dynSubBoxCount: dyn.subBoxCount,
      dynSubBoxes: dyn.subBoxes,
      dynMatrixIndex: dyn.matrixIndex,
      dynMatrices: dyn.matrices,
    }

    const outTargets = new Int32Array(count)
    const outNearest = new Float32Array(count)
    const outSight = new Uint8Array(count)
    const outVisible = new Int32Array(count)
    const outSepXZ = new Float32Array(count * 2)

    kernel.solveSlice(req, outTargets, outNearest, outSight, outVisible, outSepXZ)

    expect(outTargets[0]).toBe(1) // Nearest raw hostile is actor 1
    expect(outSight[0]).toBe(SightState.BLOCKED) // Static wall blocks actor 1
    expect(outVisible[0]).toBe(3) // Actor 2 is blocked by rotated ramp, so unobstructed actor 3 wins
    expect(outSepXZ[0]).toBe(0) // No neighbors within 1.2m

    // When aiming directly at unobstructed actor 3, sight reports CLEAR
    currentTargetIdx[0] = 3
    kernel.solveSlice(req, outTargets, outNearest, outSight, outVisible, outSepXZ)
    expect(outSight[0]).toBe(SightState.CLEAR)
  })

  it('enforces four-gate attacker priority before/after breach and falls back on cross-sector ground overlap', () => {
    const kernel = new TargetSearchKernel()
    const dyn = createDynamicPack()

    // Actor 0: gate-infantry assigned to gate 0 (north), outside city on ground
    // Actor 1: defender inside city in gate 0 sector (not targetable before breach)
    // Actor 2: defender outside city in gate 1 sector within 20m (triggers cross-sector fallback)
    const count = 3
    const posXYZ = new Float32Array([
      0, 0, -125,
      0, 0, -100,
      10, 0, -125,
    ])
    const flags = new Uint32Array([
      ActorFlag.ALIVE | ActorFlag.FACTION_ENEMY | ActorFlag.GROUND_HEIGHT | ActorFlag.OUTSIDE_CITY | ActorFlag.HAS_PRIORITY | ActorFlag.QUERY_TARGET,
      ActorFlag.ALIVE | ActorFlag.GROUND_HEIGHT,
      ActorFlag.ALIVE | ActorFlag.GROUND_HEIGHT | ActorFlag.OUTSIDE_CITY,
    ])
    const sectorAndGate = new Uint8Array([
      packSectorAndGate(0, 0),
      packSectorAndGate(0, 0x0f),
      packSectorAndGate(1, 0x0f),
    ])

    const makeReq = (gateBreachedMask: number): TargetSearchWorkerRequest => ({
      type: 'solve',
      epoch: 1,
      workerIndex: 0,
      count,
      startIndex: 0,
      endIndex: count,
      gateBreachedMask,
      obstacleRevision: -1,
      dynObstacleCount: 0,
      posXYZ,
      flags,
      sectorAndGate,
      alertRange: new Float32Array(count),
      currentTargetIdx: new Int32Array([-1, -1, -1]),
      rangedSpeed: new Float32Array(count),
      rangedMaxDist: new Float32Array(count),
      dynBounds: dyn.bounds,
      dynSubBoxStart: dyn.subBoxStart,
      dynSubBoxCount: dyn.subBoxCount,
      dynSubBoxes: dyn.subBoxes,
      dynMatrixIndex: dyn.matrixIndex,
      dynMatrices: dyn.matrices,
    })

    const outTargets = new Int32Array(count)
    const outNearest = new Float32Array(count)
    const outSight = new Uint8Array(count)
    const outVisible = new Int32Array(count)

    // With cross-sector defender 2 within 20m, must fall back to main thread for nav.areConnected
    kernel.solveSlice(makeReq(0), outTargets, outNearest, outSight, outVisible)
    expect(outTargets[0]).toBe(TARGET_RESULT_FALLBACK)

    // Remove cross-sector defender 2: before breach, interior defender 1 is ignored
    flags[2] = 0
    kernel.solveSlice(makeReq(0), outTargets, outNearest, outSight, outVisible)
    expect(outTargets[0]).toBe(TARGET_RESULT_NONE)

    // After gate 0 breaches (mask bit 0), interior defender 1 becomes targetable (priority 0/1)
    kernel.solveSlice(makeReq(1), outTargets, outNearest, outSight, outVisible)
    expect(outTargets[0]).toBe(1)
  })

  it('resolves entity overlap in EntityCollisionKernel while anchoring bodies against solid walls', () => {
    const wall: ObstacleData = {
      box: new THREE.Box3(new THREE.Vector3(-2, 0, -2), new THREE.Vector3(-0.6, 4, 2)),
      isBarricade: false,
    }
    const kernel = new EntityCollisionKernel()
    kernel.syncWalls(packStaticCollisionWalls([wall], 1))

    // Body 0 at (0, 0, 0) backed up against wall at x = -0.6; Body 1 overlaps at (0.4, 0, 0)
    // Body 2 & 3 overlap in open space at (50, 0, 50) & (50.4, 0, 50) far from any wall
    const count = 4
    const req: EntityCollisionWorkerRequest = {
      type: 'resolve',
      epoch: 1,
      count,
      dynWallCount: 0,
      posXYZ: new Float32Array([0, 0, 0, 0.4, 0, 0, 50, 0, 50, 50.4, 0, 50]),
      bodyDims: new Float32Array([0.5, 2.3, 1.0, 0.5, 2.3, 1.0, 0.5, 2.3, 1.0, 0.5, 2.3, 1.0]),
      bodyFlags: new Uint8Array([0, 0, 0, 0]),
      formationIds: new Int32Array([-1, -1, -1, -1]),
      dynWallBounds: new Float32Array(0),
      dynIsSolidWall: new Uint8Array(0),
    }
    const deltaXZ = new Float32Array(count * 2)
    const nearObstacle = new Uint8Array(count)
    kernel.resolve(req, deltaXZ, nearObstacle)

    // Body 0 cannot be pushed left into the wall, so Body 1 absorbs the full 0.6m push right
    expect(deltaXZ[0]).toBeCloseTo(0, 4)
    expect(deltaXZ[2]).toBeCloseTo(0.6, 4)
    // Body 1 moved near the wall? (x=1.0, wall maxX=-0.6 -> dist 1.6 > 1.1 -> open); Body 2 & 3 moved in open ground
    expect(nearObstacle[2]).toBe(0)
    expect(nearObstacle[3]).toBe(0)
    expect(deltaXZ[4]).toBeCloseTo(-0.3, 4)
    expect(deltaXZ[6]).toBeCloseTo(0.3, 4)
  })

  it('classifies high-air unobstructed arrows as clear while keeping arrows near walls, terrain, or actors for exact checks', () => {
    const wall: ObstacleData = {
      box: new THREE.Box3(new THREE.Vector3(-2, 0, 9), new THREE.Vector3(2, 12, 11)),
      isBarricade: false,
    }
    const kernel = new ArrowBroadPhaseKernel()
    kernel.syncWorld(packStaticArrowWorld([wall], [], 1))

    // Arrow 0: high in open air at y=20, flying along +Z -> clear (1)
    // Arrow 1: at (0, 5, 8) flying into wall at z=9 -> must check (0)
    // Arrow 2: at (40, 1.5, 40) passing near actor at (40, 0, 41) -> must check (0)
    const req: ArrowBroadPhaseWorkerRequest = {
      type: 'classify',
      epoch: 1,
      obstacleRevision: 1,
      arrowCount: 3,
      targetCount: 1,
      dynObstacleCount: 0,
      arrowPosVel: new Float32Array([
        0, 20, 0, 0, 2, 30,
        0, 5, 8, 0, 0, 35,
        40, 1.5, 40, 0, 0, 30,
      ]),
      arrowFlightIds: new Uint32Array([101, 102, 103]),
      targetXYZR: new Float32Array([40, 0, 41, 0.8]),
      dynObstacleBounds: new Float32Array(0),
    }
    const clearMask = new Uint8Array(3)
    kernel.classify(req, clearMask)

    expect(clearMask[0]).toBe(1)
    expect(clearMask[1]).toBe(0)
    expect(clearMask[2]).toBe(0)
  })
})
