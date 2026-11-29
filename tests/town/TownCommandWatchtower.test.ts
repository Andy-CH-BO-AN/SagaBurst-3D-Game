import { Box3, Matrix4, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { resolveCameraDistance } from '../../src/camera/ThirdPersonCamera'
import { BallisticIntercept } from '../../src/combat/ProjectileBallistics'
import { NavigationWorld } from '../../src/navigation/NavigationWorld'
import { TownWatchtowerNavigation } from '../../src/navigation/TownWatchtowerNavigation'
import { createTownCommandWatchtowerAirspaceObstacle, getTownCommandWatchtowerLayout, getTownCommandWatchtowerRails, getTownCommandWatchtowerRoof, getTownCommandWatchtowerUnderfill, getTownWatchtowerGuardStations, validateWatchtowerPlacement } from '../../src/town/TownCommandWatchtowerLayout'
import { TOWN_CENTER_FRAME, TOWN_CITY_ROADS, TOWN_HR_REGION, townHousing, type TownRoad } from '../../src/town/TownLayout'
import { TownProjectileObstacles } from '../../src/town/TownProjectileObstacles'
import { surfaceBox } from '../../src/town/TownRamparts'
import { NPC, RANGED_AI_LAUNCH_HEIGHT } from '../../src/world/NPC'
import { findBlockingObstacleAlongPath, findBlockingProjectileObstacleAlongPath, getTerrainHeight, resolveObstacleCollision, type ObstacleData } from '../../src/world/Terrain'

function rectangle(x: number, z: number, width: number, depth: number, yaw = 0): Box3 {
  return new Box3(new Vector3(-width / 2, -100, -depth / 2), new Vector3(width / 2, 100, depth / 2))
    .applyMatrix4(new Matrix4().makeRotationY(yaw)).translate(new Vector3(x, 0, z))
}

// The additional plaza/housing roads are authored directly by TownWorld. These
// independent values also protect the data-only layout without building a scene.
const roads: readonly TownRoad[] = [...TOWN_CITY_ROADS,
  { ax: 32, az: 12, bx: 74, bz: 12, width: 32 },
  { ax: 30, az: -58, bx: 125, bz: -58, width: 6 },
  { ax: 80, az: -58, bx: 80, bz: 42, width: 6 },
  { ax: 80, az: 56, bx: 136, bz: 56, width: 5 },
  { ax: 80, az: 80, bx: 138, bz: 80, width: 4 },
]

describe('Town command watchtower', () => {
  it('allows shots through the flight envelope above the deck while keeping the physical core solid and traces trajectory blockers', () => {
    const layout = getTownCommandWatchtowerLayout()
    const envelope = createTownCommandWatchtowerAirspaceObstacle(layout)
    const core: ObstacleData = { box: layout.core, isBarricade: false }
    const rails = getTownCommandWatchtowerRails(layout).flatMap(rail => rail.obstacles)
    const deck = layout.platform.map(surface => ({ box: surfaceBox(surface), isBarricade: false }))
    const obstacles = [envelope, core, ...rails, ...deck]
    const target = new Vector3(-29, layout.platformY + 1.4, -41)
    const origin = new Vector3(-29, layout.platformY + 3.6, -101)
    const arc = new BallisticIntercept()
    expect(envelope.box).toEqual(layout.footprint)
    expect(arc.solve(origin, target, new Vector3(), 65)).toBe(true)
    expect(arc.isPathClear(origin, 65, obstacles, () => layout.groundY)).toBe(true)
    // Same physical blocker policy still rejects a shot into the tower body.
    target.y = layout.platformY - 5
    expect(arc.solve(origin, target, new Vector3(), 65)).toBe(true)
    expect(arc.isPathClear(origin, 65, [envelope, core], () => layout.groundY)).toBe(false)

    // NPC ranged trajectory and blocker detection from top post to ground
    const guard = getTownWatchtowerGuardStations(layout)[0]
    const guardPos = new Vector3(guard.x, guard.y, guard.z)
    const shotOrigin = new Vector3(guard.x, guard.y + RANGED_AI_LAUNCH_HEIGHT, guard.z)
    const groundTarget = new Vector3(guard.x, layout.groundY + 1.4, guard.z - 35)
    expect(arc.solve(shotOrigin, groundTarget, new Vector3(), 65)).toBe(true)
    expect(arc.isPathClear(shotOrigin, 65, [core, ...rails], () => layout.groundY)).toBe(true)

    type RangedPort = { combatPosition: Vector3; rangedProjectileSpeed: number; isMountedTownRampartGarrisonEnabled: boolean;
      _tmpRangedOrigin: Vector3; _tmpRangedLosTarget: Vector3; _tmpRangedArcPrevious: Vector3; _tmpRangedArcPoint: Vector3;
      _rangedPathBounds: Box3; _rangedPathObstacles: ObstacleData[]; _traceRangedTrajectoryBlocker: RangedMethod }
    type RangedMethod = (this: RangedPort, target: Vector3, obstacles: ObstacleData[]) => ObstacleData | null
    const methods = NPC.prototype as unknown as { _findRangedTrajectoryBlocker: RangedMethod; _traceRangedTrajectoryBlocker: RangedMethod }
    const actor: RangedPort = { combatPosition: guardPos.clone(), rangedProjectileSpeed: 65,
      isMountedTownRampartGarrisonEnabled: false, _tmpRangedOrigin: new Vector3(), _tmpRangedLosTarget: new Vector3(),
      _tmpRangedArcPrevious: new Vector3(), _tmpRangedArcPoint: new Vector3(), _rangedPathBounds: new Box3(), _rangedPathObstacles: [],
      _traceRangedTrajectoryBlocker: methods._traceRangedTrajectoryBlocker }
    const towerObstacles = [core, ...rails, ...deck]
    expect(methods._findRangedTrajectoryBlocker.call(actor, groundTarget.clone().add(new Vector3(0, -1.4, 0)), towerObstacles)).toBeNull()

    const live = new TownProjectileObstacles()
    expect(findBlockingProjectileObstacleAlongPath(shotOrigin, groundTarget, live.query(shotOrigin, groundTarget, towerObstacles))).toBeNull()
    const wall: ObstacleData = { box: new Box3(new Vector3(guardPos.x - 1, -100, guardPos.z - 10), new Vector3(guardPos.x + 1, 100, guardPos.z - 9)), isBarricade: false }
    expect(methods._findRangedTrajectoryBlocker.call(actor, groundTarget, [...towerObstacles, wall])).toBe(wall)
    expect(findBlockingProjectileObstacleAlongPath(shotOrigin, groundTarget, live.query(shotOrigin, groundTarget, [...towerObstacles, wall]))).toBe(wall)

    const navigation = new TownWatchtowerNavigation(layout)
    type ContactPort = { combatPosition: Vector3; _activeNavigationWorld: { townNav: { watchtower: TownWatchtowerNavigation } } }
    const contact = NPC.prototype as unknown as { _isRampartMeleeThreat(this: ContactPort, target: Vector3): boolean }
    const defender: ContactPort = { combatPosition: actor.combatPosition, _activeNavigationWorld: { townNav: { watchtower: navigation } } }
    expect(contact._isRampartMeleeThreat.call(defender, actor.combatPosition.clone().add(new Vector3(0, 0, .5)))).toBe(true)
    expect(contact._isRampartMeleeThreat.call(defender, new Vector3(guardPos.x, layout.groundY, guardPos.z))).toBe(false)
  })

  it('routes ground actors around the solid core and low entrance rails', () => {
    const layout = getTownCommandWatchtowerLayout()
    const obstacles = [{ box: layout.core, isBarricade: false }, ...getTownCommandWatchtowerUnderfill(layout), ...getTownCommandWatchtowerRails(layout).flatMap(rail => rail.obstacles)]
    const world = new NavigationWorld({ minX: -43, maxX: -8, minZ: -62, maxZ: -20, cellSize: .5 })
    world.rebuild(obstacles)
    // A low flight pocket is solid for both pathfinding and actual movement.
    const under = new Vector3(-21, getTerrainHeight(-21, -41), -41)
    expect(world.grid.isBlocked(world.grid.worldToCell(under)!)).toBe(true)
    resolveObstacleCollision(under, new Vector3(-16, under.y, -41), 0, true, 1, 2.6, 0, obstacles, { mountedSurfaces: true })
    expect(under.x).toBeGreaterThanOrEqual(-17.5)
    // This strip lies outside the entrance slab, but inside its safety rail.
    expect(world.grid.isBlocked(world.grid.worldToCell({ x: -15, z: -25.25 })!)).toBe(true)
    expect(world.grid.isBlocked(world.grid.worldToCell({ x: -29, z: -41 })!)).toBe(true)
    expect(world.grid.isBlocked(world.grid.worldToCell({ x: -18.35, z: -33 })!)).toBe(true)
    expect(world.grid.isBlocked(world.grid.worldToCell({ x: -18.35, z: -48 })!)).toBe(true)
    const start = new Vector3(-41, getTerrainHeight(-41, -41), -41), goal = new Vector3(-10, getTerrainHeight(-10, -25.25), -25.25)
    expect(findBlockingObstacleAlongPath(start, goal, .5, 2.3, 0, obstacles)).not.toBeNull()
    const route = world.queryPath(start, goal)
    expect(route.status).toBe('path')
    if (route.status !== 'path') return
    expect(route.path[0]).toEqual(world.grid.worldToCell(start))
    expect(route.path.at(-1)).toEqual(world.grid.worldToCell(goal))
    for (const cell of route.path) expect(world.grid.isBlocked(cell)).toBe(false)
    // Local NPC steering also sees the rail instead of retrying a direct move.
    const across = new Vector3(-15, getTerrainHeight(-15, -24), -24)
    expect(findBlockingObstacleAlongPath(across, new Vector3(-15, across.y, -27), .5, 2.3, 0, obstacles)).not.toBeNull()
  })

  it('reserves both-faction buildings, roads, HR and eagle approaches, rejecting a blocked site', () => {
    // Resident/patrol clearance belongs to the existing formal roster invariant
    // in TownResidentLayout; do not regenerate the entire city to test scenery.
    const layout = getTownCommandWatchtowerLayout()
    const bothFactionObstacles: ObstacleData[] = []
    for (const faction of ['roman', 'viking'] as const) {
      // Expanded hulls include foundations, eaves and the front-facing shop porches.
      const obstacles = [
        ...townHousing(faction).map(home => rectangle(home.x, home.z, home.width + 3, home.depth + 3, home.yaw)),
        rectangle((TOWN_CENTER_FRAME.minX + TOWN_CENTER_FRAME.maxX) / 2, (TOWN_CENTER_FRAME.minZ + TOWN_CENTER_FRAME.maxZ) / 2,
          TOWN_CENTER_FRAME.maxX - TOWN_CENTER_FRAME.minX + 3, TOWN_CENTER_FRAME.maxZ - TOWN_CENTER_FRAME.minZ + 3),
        rectangle(-6, -17, 14, 16, Math.PI / 2), rectangle(-5, -39, 16, 17, Math.PI / 2),
      ].map(box => ({ box, isBarricade: false }))
      bothFactionObstacles.push(...obstacles)
    }
    // HR site search / resident generation belong to TownResidentLayout. Reserve
    // its entire authored search region instead: 42m laterally covers the widest
    // hall plus the six-column mounted courtyard on either side; 22m longitudinally
    // covers the deepest hall, officer and courtyard, including clearance margins.
    // This is stricter than checking only today's selected site for each faction.
    bothFactionObstacles.push({ isBarricade: false, box: new Box3(
      new Vector3(TOWN_HR_REGION.minX - 42, -100, TOWN_HR_REGION.minZ - 22),
      new Vector3(TOWN_HR_REGION.maxX + 42, 100, TOWN_HR_REGION.maxZ + 22),
    ) })
    // The tower is shared by both factions. Testing the union preserves every
    // building/HR exclusion without repeating the identical eagle corridor scan.
    expect(() => validateWatchtowerPlacement(layout, bothFactionObstacles, roads)).not.toThrow()
    const center = new Vector3()
    layout.footprint.getCenter(center)
    expect(() => validateWatchtowerPlacement(layout, [{ box: rectangle(center.x, center.z, 1, 1), isBarricade: false }], roads)).toThrow('Blocked command watchtower')
    expect(() => validateWatchtowerPlacement(layout, [], [...roads, { ax: center.x, az: layout.footprint.min.z - 10, bx: center.x, bz: layout.footprint.max.z + 10, width: 5 }])).toThrow('Blocked command watchtower')
    const blocksApproach = { ...layout, footprint: layout.footprint.clone().translate(new Vector3(-17, 0, 0)) }
    expect(() => validateWatchtowerPlacement(blocksApproach, [], [])).toThrow('eagle landing or approach')
  })

  it('roof blocks overhead eagle fire while preserving guard shots and beneath-ceiling overview camera rays', () => {
    const layout = getTownCommandWatchtowerLayout()
    const roof = getTownCommandWatchtowerRoof(layout)
    const core: ObstacleData = { box: layout.core, isBarricade: false }
    const rails = getTownCommandWatchtowerRails(layout).flatMap(rail => rail.obstacles)
    const obstacles = [core, ...rails, roof.obstacle]
    const arc = new BallisticIntercept()

    // Overhead eagle shot aimed at the deck is blocked by the pavilion roof.
    const eagleOrigin = new Vector3(-29, layout.platformY + 14, -65)
    const deckTarget = new Vector3(-29, layout.platformY + 1.4, -41)
    expect(arc.solve(eagleOrigin, deckTarget, new Vector3(), 65)).toBe(true)
    expect(arc.isPathClear(eagleOrigin, 65, [roof.obstacle], () => layout.groundY)).toBe(false)

    // Top-deck guard posts still fire clear of the raised roof: all 5 posts clear
    // level shots with full tower obstacles and clear roof.obstacle on steep downward shots.
    for (const [index, guard] of getTownWatchtowerGuardStations(layout).entries()) {
      const origin = new Vector3(guard.x, guard.y + RANGED_AI_LAUNCH_HEIGHT, guard.z)
      const groundTarget = new Vector3(guard.x + Math.sin(guard.yaw) * 35, layout.groundY + 1.4, guard.z + Math.cos(guard.yaw) * 35)
      expect(arc.solve(origin, groundTarget, new Vector3(), 65)).toBe(true)
      expect(arc.isPathClear(origin, 65, [roof.obstacle], () => layout.groundY), `guard ${index} downward roof`).toBe(true)
      if (index === 0) expect(arc.isPathClear(origin, 65, obstacles, () => layout.groundY), 'guard 0 downward all').toBe(true)
      const levelTarget = new Vector3(guard.x + Math.sin(guard.yaw) * 40, origin.y, guard.z + Math.cos(guard.yaw) * 40)
      expect(arc.solve(origin, levelTarget, new Vector3(), 65)).toBe(true)
      expect(arc.isPathClear(origin, 65, obstacles, () => layout.groundY), `guard ${index} level all`).toBe(true)
    }

    // Both standing and mounted overview camera rays stay beneath the roof ceiling with usable distance.
    for (const { offsetY, minDistance } of [{ offsetY: 1.75, minDistance: 2.5 }, { offsetY: 2.4, minDistance: 2.0 }]) {
      const origin = new Vector3(-29, layout.platformY + offsetY, -41)
      for (const deg of [15, 30, 45]) {
        const rad = deg * Math.PI / 180
        const backward = new Vector3(0, Math.sin(rad), -Math.cos(rad)).normalize()
        const distance = resolveCameraDistance(origin, backward, 6, obstacles)
        expect(distance).toBeGreaterThanOrEqual(minDistance)
        expect(origin.y + backward.y * distance).toBeLessThanOrEqual(roof.ceilingY - 0.28 + 1e-6)
      }
    }
  })
})
