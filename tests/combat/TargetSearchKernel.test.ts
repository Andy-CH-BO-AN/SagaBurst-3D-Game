import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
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
import {
  CtrlSlot,
  PROJ_CELL_SIZE,
  PROJ_MAX_CANDIDATES,
  ProjectileBroadPhaseKernel,
  ShotScreenFlag,
  TargetMetaFlag,
  createSharedProjectileBuffers,
  hashProjectileCell,
} from '../../src/combat/worker/ProjectileBroadPhaseKernel'
import {
  createSharedCollisionBuffers,
  createSharedTargetBuffers,
  isSharedArrayBufferAvailable,
  isSyncSharedWorkerAvailable,
} from '../../src/combat/worker/SharedBattleBuffers'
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
    const queryValue = new Float32Array(count)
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
      queryValue,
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
      queryValue: new Float32Array(count),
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

  it('charges whoever is ahead of a rider, skips those behind once he rides through, and hunts eagles before closer foot', () => {
    const dyn = createDynamicPack()
    const enemy = ActorFlag.ALIVE | ActorFlag.FACTION_ENEMY
    // 0: rider facing +Z; 1: eagle; 2: foot behind at 6 m; 3: foot ahead at 12 m; 4: flying enemy ahead at 30 m
    const posXYZ = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, -6, 0, 0, 12, 0, 0, 30])
    const flags = new Uint32Array([
      ActorFlag.ALIVE | ActorFlag.QUERY_NEAREST_HOSTILE | ActorFlag.QUERY_CHARGE,
      ActorFlag.ALIVE | ActorFlag.FLYING | ActorFlag.ELEVATED_OR_FLYING | ActorFlag.AIRBORNE | ActorFlag.QUERY_EAGLE,
      enemy, enemy, enemy | ActorFlag.FLYING | ActorFlag.ELEVATED_OR_FLYING | ActorFlag.AIRBORNE,
    ])
    const count = 5, kernel = new TargetSearchKernel(), queryValue = new Float32Array([0, 80, 0, 0, 0])
    const solve = (): number[] => {
      const targets = new Int32Array(count)
      kernel.solveSlice({
        type: 'solve', epoch: 1, workerIndex: 0, count, startIndex: 0, endIndex: count, gateBreachedMask: 0,
        obstacleRevision: -1, dynObstacleCount: 0, posXYZ, flags, sectorAndGate: new Uint8Array(count), queryValue,
        currentTargetIdx: new Int32Array(count).fill(-1), rangedSpeed: new Float32Array(count), rangedMaxDist: new Float32Array(count),
        dynBounds: dyn.bounds, dynSubBoxStart: dyn.subBoxStart, dynSubBoxCount: dyn.subBoxCount,
        dynSubBoxes: dyn.subBoxes, dynMatrixIndex: dyn.matrixIndex, dynMatrices: dyn.matrices,
      }, targets, new Float32Array(count), new Uint8Array(count), new Int32Array(count))
      return [targets[0], targets[1]]
    }
    // Ahead at 12 m scores 7.2, behind at 6 m scores 33.
    expect(solve()).toEqual([3, 4])
    flags[3] = 0
    expect(solve()[0]).toBe(2)
    flags[0] |= ActorFlag.PASSTHROUGH
    queryValue[1] = 20
    expect(solve()).toEqual([TARGET_RESULT_FALLBACK, 2])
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

  it('produces identical target and collision results through SharedArrayBuffer slices', () => {
    expect(isSharedArrayBufferAvailable()).toBe(false)

    const targetBuf = createSharedTargetBuffers(4, 4, 4, 4)
    targetBuf.posXYZ.set([0, 0, 0, 5, 0, 0, 20, 0, 0, 21, 0, 0])
    targetBuf.flags.set([
      ActorFlag.ALIVE | ActorFlag.QUERY_TARGET | ActorFlag.QUERY_NEAREST_HOSTILE,
      ActorFlag.ALIVE | ActorFlag.FACTION_ENEMY | ActorFlag.QUERY_TARGET | ActorFlag.QUERY_NEAREST_HOSTILE,
      ActorFlag.ALIVE | ActorFlag.QUERY_TARGET | ActorFlag.QUERY_NEAREST_HOSTILE,
      ActorFlag.ALIVE | ActorFlag.FACTION_ENEMY | ActorFlag.QUERY_TARGET | ActorFlag.QUERY_NEAREST_HOSTILE,
    ])
    targetBuf.currentTargetIdx.fill(-1)

    const targetKernel = new TargetSearchKernel()
    const solveHalf = (startIndex: number, endIndex: number): void => {
      targetKernel.solveSlice(
        {
          type: 'solve',
          epoch: 1,
          workerIndex: startIndex === 0 ? 0 : 1,
          count: 4,
          startIndex,
          endIndex,
          gateBreachedMask: 0,
          obstacleRevision: -1,
          dynObstacleCount: 0,
          posXYZ: targetBuf.posXYZ,
          flags: targetBuf.flags,
          sectorAndGate: targetBuf.sectorAndGate,
          queryValue: targetBuf.queryValue,
          currentTargetIdx: targetBuf.currentTargetIdx,
          rangedSpeed: targetBuf.rangedSpeed,
          rangedMaxDist: targetBuf.rangedMaxDist,
          dynBounds: targetBuf.dynBounds,
          dynSubBoxStart: targetBuf.dynSubBoxStart,
          dynSubBoxCount: targetBuf.dynSubBoxCount,
          dynSubBoxes: targetBuf.dynSubBoxes,
          dynMatrixIndex: targetBuf.dynMatrixIndex,
          dynMatrices: targetBuf.dynMatrices,
        },
        targetBuf.outTargetIndices.subarray(startIndex, endIndex),
        targetBuf.outNearestHostileDistSq.subarray(startIndex, endIndex),
        targetBuf.outCurrentTargetSight.subarray(startIndex, endIndex),
        targetBuf.outVisibleRangedTargets.subarray(startIndex, endIndex),
        targetBuf.outSeparationXZ.subarray(startIndex * 2, endIndex * 2),
      )
    }
    solveHalf(0, 2)
    solveHalf(2, 4)
    expect(Array.from(targetBuf.outTargetIndices.subarray(0, 4))).toEqual([1, 0, 3, 2])
    expect(targetBuf.outNearestHostileDistSq[0]).toBeCloseTo(25, 3)
    expect(targetBuf.outNearestHostileDistSq[2]).toBeCloseTo(1, 3)

    const colBuf = createSharedCollisionBuffers(2, 4)
    colBuf.posXYZ.set([10, 0, 10, 10.4, 0, 10])
    colBuf.bodyDims.set([0.5, 2.3, 1.0, 0.5, 2.3, 1.0])
    colBuf.formationIds.fill(-1)
    const colKernel = new EntityCollisionKernel()
    colKernel.resolve(
      {
        type: 'resolve',
        epoch: 1,
        count: 2,
        dynWallCount: 0,
        posXYZ: colBuf.posXYZ,
        bodyDims: colBuf.bodyDims,
        bodyFlags: colBuf.bodyFlags,
        formationIds: colBuf.formationIds,
        dynWallBounds: colBuf.dynWallBounds,
        dynIsSolidWall: colBuf.dynIsSolidWall,
      },
      colBuf.outDeltaXZ.subarray(0, 4),
      colBuf.outNearObstacle.subarray(0, 2),
    )
    expect(colBuf.outDeltaXZ[0]).toBeCloseTo(-0.3, 4)
    expect(colBuf.outDeltaXZ[2]).toBeCloseTo(0.3, 4)
  })

  it('screens clear vs obstacle/target/siege/terrain arrows with faction filtering in ProjectileBroadPhaseKernel', () => {
    expect(isSyncSharedWorkerAvailable()).toBe(false)

    const wall: ObstacleData = {
      box: new THREE.Box3(new THREE.Vector3(10, 0, -2), new THREE.Vector3(12, 8, 2)),
      isBarricade: false,
    }
    const pKernel = new ProjectileBroadPhaseKernel()
    pKernel.obstacles.loadStatic(packStaticObstacles([wall], 7))

    const buf = createSharedProjectileBuffers(1, 8, 8, 8, 8, 8, 4, 4, false)
    buf.bucketHead.fill(-1)
    buf.metaFloat[0] = 4
    // Target 0 at (30, 14, 0) enemy foot, Target 1 at (31, 14, 0.5) enemy foot,
    // Target 2 at (30.5, 14, 0) ally foot (must be skipped by ally arrow), Target 3 far away at (90, 14, 90)
    const targets: [number, number, number, number, number][] = [
      [30, 14, 0, 4, TargetMetaFlag.FOOT_ONLY | TargetMetaFlag.SIDE_ENEMY],
      [31, 14, 0.5, 4, TargetMetaFlag.FOOT_ONLY | TargetMetaFlag.SIDE_ENEMY],
      [30.5, 14, 0, 4, TargetMetaFlag.FOOT_ONLY | TargetMetaFlag.SIDE_ALLY],
      [90, 14, 90, 4, TargetMetaFlag.FOOT_ONLY | TargetMetaFlag.SIDE_ENEMY],
    ]
    for (let ord = 0; ord < targets.length; ord++) {
      const [x, y, z, r, meta] = targets[ord]
      buf.targetXYZR[ord * 4] = x
      buf.targetXYZR[ord * 4 + 1] = y
      buf.targetXYZR[ord * 4 + 2] = z
      buf.targetXYZR[ord * 4 + 3] = r
      buf.targetMeta[ord] = meta
      const b = hashProjectileCell(Math.floor(x / PROJ_CELL_SIZE), Math.floor(z / PROJ_CELL_SIZE))
      buf.nextTarget[ord] = buf.bucketHead[b]
      buf.bucketHead[b] = ord
    }
    buf.shotTargetMask.set([
      TargetMetaFlag.SIDE_ALL,
      TargetMetaFlag.SIDE_ALL,
      TargetMetaFlag.SIDE_ENEMY | TargetMetaFlag.SIDE_OTHER,
      TargetMetaFlag.SIDE_ALL,
      TargetMetaFlag.SIDE_ALL,
    ])
    // Siege AABB at x=[46,54], y=[11,19], z=[-4,4]; practice target at (70, 5, 0)
    buf.siegeBounds.set([46, 11, -4, 54, 19, 4])
    buf.practiceCenters.set([70, 5, 0])

    buf.shotSegments.set([
      -20, 40, -20, -18, 40, -20,
      8, 2, 0, 14, 2, 0,
      28, 15.5, 0, 33, 15.5, 0,
      44, 15, 0, 48, 15, 0,
      69, 15, 0, 71, -5, 0,
    ])
    buf.ctrl[CtrlSlot.SHOT_COUNT] = 5
    buf.ctrl[CtrlSlot.TARGET_COUNT] = 4
    buf.ctrl[CtrlSlot.UNPLACED_COUNT] = 0
    buf.ctrl[CtrlSlot.DYN_OBSTACLE_COUNT] = 0
    buf.ctrl[CtrlSlot.SIEGE_COUNT] = 1
    buf.ctrl[CtrlSlot.PRACTICE_COUNT] = 1
    buf.ctrl[CtrlSlot.OBSTACLE_REVISION] = 7
    buf.ctrl[CtrlSlot.UNBOUNDED_OBSTACLE] = 0

    pKernel.screenRange(buf, 0, 5)
    expect(buf.outFlags[0]).toBe(0)
    expect(buf.outCandCounts[0]).toBe(0)
    expect((buf.outFlags[1] & ShotScreenFlag.OBSTACLE) !== 0).toBe(true)
    expect(buf.outFlags[2]).toBe(0)
    expect(buf.outCandCounts[2]).toBe(2)
    expect([buf.outCandIndices[2 * PROJ_MAX_CANDIDATES], buf.outCandIndices[2 * PROJ_MAX_CANDIDATES + 1]]).toEqual([0, 1])
    expect((buf.outFlags[3] & ShotScreenFlag.SIEGE) !== 0).toBe(true)
    expect((buf.outFlags[4] & ShotScreenFlag.TERRAIN) !== 0).toBe(true)
    expect((buf.outFlags[4] & ShotScreenFlag.PRACTICE) !== 0).toBe(true)
  })
})
