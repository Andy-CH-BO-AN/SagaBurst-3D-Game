import { PLAYER_RADIUS } from '../../src/movement/MovementBalance'
import { crossedPrisonExit, prisonOutcome } from '../../src/career/CareerPrisonBreak'
import { prisonExitObstacles, prisonExitPlan, prisonGateObstacle, prisonExitDestination, PRISON_NAV_CELL_SIZE } from '../../src/arena/PrisonBreakLayout'
import { NavigationWorld } from '../../src/navigation/NavigationWorld'
import * as THREE from 'three'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
  createColosseumObstacles,
} from '../../src/arena/ColosseumLayout'
import { VALHALLA, createValhallaObstacles } from '../../src/arena/ValhallaLayout'
import { ARENA_GROUND_FALL_POLICY, groundFallDamage, GroundFallTracker } from '../../src/movement/GroundFall'
import { Player } from '../../src/player/Player'
import { PLAYER_FOOT_OFFSET, recoverPlayerFootBody, stepPlayerFootBody } from '../../src/player/PlayerFootBody'
import {
  claimFlatTerrainOverride, getFlatTerrainOverride, getTerrainHeight,
  releaseFlatTerrainOverride, resetTerrainScenePolicy, resolveObstacleCollision,
} from '../../src/world/Terrain'

// Numeric layout data only: no scene, mesh, material or arena visuals are built.

describe('duel arena layout collision', () => {

  it('recovers the grounded Valhalla prison checkpoint and stays clear over later foot steps', () => {
    const id = 'viking-valhalla'
    const groundOwner = {}
    claimFlatTerrainOverride(groundOwner, VALHALLA.groundY)
    onTestFinished(() => { releaseFlatTerrainOverride(groundOwner) })
    const obstacles = [...prisonExitObstacles(id, createValhallaObstacles()), prisonGateObstacle(id)]
    const saved = new THREE.Vector3(-3.12, .95, 28.98)
    const position = saved.clone()
    const savedFall = { velocityY: 0, onGround: true }
    let state = recoverPlayerFootBody(position, savedFall, obstacles)
    expect(position.distanceTo(saved)).toBeLessThan(3)
    expect(state).toEqual({ ...savedFall, recovered: true })
    const inset = PLAYER_RADIUS - .000001
    for (let frame = 0; frame < 5; frame++) {
      const body = new THREE.Box3(
        new THREE.Vector3(position.x - inset, position.y - PLAYER_FOOT_OFFSET + .001, position.z - inset),
        new THREE.Vector3(position.x + inset, position.y + PLAYER_FOOT_OFFSET - .001, position.z + inset),
      )
      expect(obstacles.some(obstacle => obstacle.box.intersectsBox(body))).toBe(false)
      state = stepPlayerFootBody(position, position.clone(), state, 1 / 60, obstacles, () => 0)
      expect(state.onGround).toBe(true)
    }
  })

  it('stops a ground player from entering a Valhalla stair foundation from the side', () => {
    const previous = new THREE.Vector3(-3.89, PLAYER_FOOT_OFFSET, 21.9)
    const position = new THREE.Vector3(-3.65, PLAYER_FOOT_OFFSET, previous.z)
    const state = stepPlayerFootBody(position, previous, { velocityY: 0, onGround: true },
      .05, createValhallaObstacles(), () => 0)
    expect(position.x + PLAYER_RADIUS).toBeLessThanOrEqual(-VALHALLA.stair.halfWidth + 1e-6)
    expect(position.y).toBeCloseTo(PLAYER_FOOT_OFFSET)
    expect(state.onGround).toBe(true)
  })

  it('hands an airborne ground-mount fall to the dismounted rider and keeps grounded dismounts harmless', () => {
    // Narrow ports drive the real Player mount/dismount methods; no Player, Mount or scene is constructed.
    const methods = Player.prototype as unknown as {
      mountVehicle(this: object, mount: object, heading?: number): void
      dismountFromMount(this: object, options?: { preserveWorldPosition?: boolean }): void
      setMountedHeading(this: object, heading: number): void
    }
    const horse = {
      group: { position: new THREE.Vector3(0, 21.2, 0), rotation: new THREE.Euler() },
      isFlyingMount: false, isAirborne: false, dead: false, disposed: false, riderNpc: null, riderPlayer: null as object | null,
      onGround: false, velY: -9,
      setPlayerRider(player: object) { this.riderPlayer = player },
      releaseRider() { this.riderPlayer = null },
    }
    const rider = {
      unarmedDuelOnly: false, isDead: false, isFalling: false, spectatorOnly: false, isMounted: false, onGround: true,
      currentMount: null as typeof horse | null, facingYaw: 0, velY: 0,
      group: { position: new THREE.Vector3(), rotation: new THREE.Euler() }, fallFeet: new THREE.Vector3(),
      rig: { equipmentGripFrames: {} }, animator: { setLocomotion() {} },
      footGroundFall: new GroundFallTracker(), mountGroundFall: new GroundFallTracker(),
      setMountedHeading: methods.setMountedHeading,
      _characterYaw: (heading: number) => heading, _alignExternalVisualToMount() {},
    }
    const ride = () => {
      methods.mountVehicle.call(rider, horse)
      rider.mountGroundFall.observe(19.2, true) // Grounded on the gallery: nothing in progress.
      rider.mountGroundFall.observe(horse.group.position.y, false) // Ridden off the parapet, still high.
    }
    ride()
    // A repeated mountVehicle() for the mount already ridden keeps the fall in progress.
    methods.mountVehicle.call(rider, horse)
    expect(rider.mountGroundFall.observe(0, true)).toBeCloseTo(21.2)
    ride()
    // E pressed mid-fall: the rider keeps falling at the mount's speed from the gallery apex.
    methods.dismountFromMount.call(rider)
    expect([rider.currentMount, rider.onGround, rider.velY]).toEqual([null, false, -9])
    expect(rider.group.position.y).toBeCloseTo(21.2 + 0.95, 5) // At the mount's feet plus half height, never teleported.
    const landing = rider.footGroundFall.observe(0, true)!
    expect(landing).toBeCloseTo(21.2)
    expect(groundFallDamage(150, landing, ARENA_GROUND_FALL_POLICY)).toBe(150)
    // Catching the mount again mid-air does not erase the fall either.
    rider.footGroundFall.observe(18, false)
    rider.onGround = false
    horse.onGround = false
    methods.mountVehicle.call(rider, horse)
    expect(rider.mountGroundFall.observe(0, true)).toBeCloseTo(21.2)
    // A dismount on solid ground clears both trackers and the vertical speed.
    methods.dismountFromMount.call(rider)
    horse.onGround = true
    ride()
    horse.velY = 0
    methods.dismountFromMount.call(rider)
    expect([rider.velY, rider.footGroundFall.observe(0, true), rider.mountGroundFall.observe(0, true)]).toEqual([0, null, null])
  })

  it('lets only the arena that owns the flat-ground policy release it, so a late dispose keeps the newer arena', () => {
    resetTerrainScenePolicy()
    const procedural = getTerrainHeight(140, 90)
    expect(Math.abs(procedural)).toBeGreaterThan(0.01)
    const colosseum = {}, valhalla = {}
    claimFlatTerrainOverride(colosseum, 0)
    claimFlatTerrainOverride(valhalla, 0) // A → B: the second arena replaces the first.
    releaseFlatTerrainOverride(colosseum) // The replaced arena disposes late.
    expect([getFlatTerrainOverride(), getTerrainHeight(140, 90)]).toEqual([0, 0])
    releaseFlatTerrainOverride(valhalla) // Leaving the last arena restores the battlefield.
    expect([getFlatTerrainOverride(), getTerrainHeight(140, 90)]).toEqual([null, procedural])
    releaseFlatTerrainOverride(valhalla)
    expect(getFlatTerrainOverride()).toBeNull()
  })
})

it('兩場景開門後 ±1.05 可穿越並結算、±1.25 被門框擋住，關門時中央與門邊皆無法穿越', () => {
  for (const [id, shell] of [['roman-colosseum', createColosseumObstacles()], ['viking-valhalla', createValhallaObstacles()]] as const) {
    const gate = prisonExitPlan(id), obstacles = prisonExitObstacles(id, shell)
    for (const open of [true, false]) for (const x of [-1.25, -1.05, 0, 1.05, 1.25]) {
      const from = new THREE.Vector3(x, .95, gate.gateZ + 1), to = new THREE.Vector3(x, .95, gate.crossingZ - .2)
      const collision = open ? obstacles : [...obstacles, prisonGateObstacle(id)]
      resolveObstacleCollision(to, from, 0, true, PLAYER_RADIUS, 1.9, .95, collision, { walkSurfaces: true })
      const passes = open && Math.abs(x) <= 1.05
      if (passes) expect(to.x).toBeCloseTo(x)
      else expect(to.z, `${id}: ${open ? '開門門框' : '關門'} x=${x}`).toBeGreaterThan(gate.crossingZ)
      const crossed = crossedPrisonExit(id, from, to)
      expect(crossed).toBe(passes)
      expect(prisonOutcome({ playerDead: false, friendlyAlive: 0, gateOpen: open, playerCrossed: crossed, friendlyCrossed: false })).toBe(passes ? 'victory' : null)
    }
    const outside = gate.halfWidth - PLAYER_RADIUS + .01
    expect(crossedPrisonExit(id, { x: outside, y: .95, z: gate.gateZ + 1 }, { x: outside, y: .95, z: gate.crossingZ - 1 })).toBe(false)
    expect(crossedPrisonExit(id, { x: 0, y: .95, z: gate.crossingZ - .1 }, { x: 0, y: .95, z: gate.crossingZ - 1 })).toBe(false)
  }
})

it('兩場景開門後的友軍步兵導航穿過實際門洞，門楣不封住地面路徑且抵達點越過出口', () => {
  for (const [id, shell] of [['roman-colosseum', createColosseumObstacles()], ['viking-valhalla', createValhallaObstacles()]] as const) {
    const gate = prisonExitPlan(id), obstacles = prisonExitObstacles(id, shell), destination = prisonExitDestination(id)
    // Same cell size and alignment as the host, bounded to the door's numeric neighborhood.
    const nav = new NavigationWorld({ minX: -10, maxX: 10, minZ: -44, maxZ: -10, cellSize: PRISON_NAV_CELL_SIZE })
    nav.sync(obstacles); nav.beginFrame()
    const position = new THREE.Vector3(4, 0, gate.gateZ + 4)
    const route = nav.queryPath(position, destination)
    expect(route.status, id).toBe('path')
    if (route.status !== 'path') throw new Error(`${id} 出口無導航路徑`)
    let crossed = false
    for (const target of [...nav.grid.pathToWorld(route.path), destination]) {
      const previous = position.clone()
      position.copy(target)
      resolveObstacleCollision(position, previous, 0, true, .5, 2.3, 0, obstacles, { walkSurfaces: true })
      expect(position.distanceTo(target), JSON.stringify({ id, previous, target, position })).toBeLessThan(.01)
      crossed ||= crossedPrisonExit(id, { x: previous.x, y: previous.y + .95, z: previous.z }, { x: position.x, y: position.y + .95, z: position.z })
    }
    expect(crossed, id).toBe(true)
    expect(position.z, id).toBeLessThan(gate.crossingZ - .4)
  }
})
