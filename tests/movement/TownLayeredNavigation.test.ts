import * as THREE from 'three'
import { expect, it } from 'vitest'
import { type BreachEntrance } from '../../src/navigation/AvailableBreachEntrances'
import { TownLayeredNavigation, townRampLane } from '../../src/navigation/TownLayeredNavigation'
import { getTownRampartLayout, townRampartHeight, type TownRampartLayout } from '../../src/town/TownRamparts'
import { getTerrainHeight } from '../../src/world/Terrain'

it('releases a descended Town actor to ground travel instead of recapturing the ramp entrance', () => {
  const layout = getTownRampartLayout(), nav = new TownLayeredNavigation(layout)
  const ramp = layout.ramps.find(r => r.gateId === 'north')!, s = ramp.surface
  const goal = ramp.entrance.clone().add(new THREE.Vector3(0, 0, 12))
  goal.y = getTerrainHeight(goal.x, goal.z)
  const current = new THREE.Vector3(s.startX + s.dirX * 3,
    s.startY + (s.topY - s.startY) * 3 / s.length, s.startZ + s.dirZ * 3)
  const out = new THREE.Vector3()
  // The actual slope retains its dedicated descent, not a sideways ground exit.
  expect(nav.resolveMoveTarget(current, goal, out)).toEqual({ ground: false })
  expect(out).toEqual(ramp.entrance)
  current.copy(ramp.entrance)
  // Follow the real adapter's returned target in bounded mathematical steps.
  // Previously every few steps re-selected the entrance, keeping the actor
  // within 0.3m indefinitely even without a single dynamic blocker.
  for (let i = 0; i < 20; i++) {
    const step = nav.resolveMoveTarget(current, goal, out)
    if (!step) out.copy(goal)
    const direction = out.clone().sub(current).setY(0)
    const distance = direction.length()
    current.addScaledVector(direction.normalize(), Math.min(.2, distance))
    current.y = getTerrainHeight(current.x, current.z)
  }
  expect(current.z).toBeCloseTo(ramp.entrance.z + 4)
  expect(nav.resolveMoveTarget(current, goal, out)).toBeNull()
  // Re-entering the ramp still uses its existing aligned ground approach.
  expect(nav.resolveMoveTarget(current, ramp.landing, out)).toEqual({ ground: true })
  expect(out).toEqual(ramp.entrance)
})

it('沿已接牆坡道由城牆下降至城外，地面追擊不被原攻門入口拉回', () => {
    const layout = getTownRampartLayout(), nav = new TownLayeredNavigation(layout, () => true)
    const entry = eastRamp('town-siege-ramp:east:left', 62), out = new THREE.Vector3()
    // The synthetic carrier meets the real ring's mathematical support height.
    const top = townRampartHeight(layout, entry.exit.x, entry.exit.z)!
    entry.exit.y = top; entry.position.y = top
    entry.surface!.topY = top; entry.bridgeSurface!.startY = top; entry.bridgeSurface!.topY = top
    nav.siegeActive = true; nav.siegeEntrances.set(entry)
    const goal = new THREE.Vector3(210, 0, 62)
    expect(nav.resolveMoveTarget(entry.exit, goal, out, entry.id, true, 'east')).toEqual({ ground: false })
    expect(out).toEqual(entry.position)
    expect(nav.resolveMoveTarget(entry.position, goal, out, entry.id, true, 'east')).toEqual({ ground: false })
    expect(out).toEqual(entry.approach)
    const middle = new THREE.Vector3(170, top / 2, 62)
    nav.resolveMoveTarget(middle, goal, out, entry.id, true, 'east')
    expect(out).toEqual(entry.approach)
    expect(nav.resolveMoveTarget(entry.approach, goal, out, entry.id, true, 'east')).toBeNull()
  })

it('下降只選仍然可走、允許騎乘且寬度足夠的接牆入口，入口失效後回到合法城內坡道', () => {
    const layout = getTownRampartLayout(), nav = new TownLayeredNavigation(layout, () => true)
    const entry = eastRamp('town-siege-ramp:east:left', 62), out = new THREE.Vector3()
    const top = townRampartHeight(layout, entry.exit.x, entry.exit.z)!
    entry.exit.y = top; entry.position.y = top
    entry.surface!.topY = top; entry.bridgeSurface!.startY = top; entry.bridgeSurface!.topY = top
    const current = entry.exit.clone(), goal = new THREE.Vector3(210, 0, 62)
    nav.siegeActive = true
    // MOVING has not published an entrance; the native stairs remain authoritative.
    nav.resolveMoveTarget(current, goal, out, entry.id, true, 'east')
    expect(out.equals(entry.position)).toBe(false)
    nav.siegeEntrances.set(entry)
    entry.mounted = false
    nav.resolveMoveTarget(current, goal, out, entry.id, true, 'east')
    expect(out.equals(entry.position)).toBe(false)
    nav.resolveMoveTarget(current, goal, out, entry.id, false, 'east')
    expect(out).toEqual(entry.position)
    entry.mounted = true; entry.surface!.halfWidth = 1
    nav.resolveMoveTarget(current, goal, out, entry.id, true, 'east')
    expect(out.equals(entry.position)).toBe(false)
    entry.surface!.halfWidth = 2.5
    nav.resolveMoveTarget(current, goal, out, entry.id, true, 'east')
    expect(out).toEqual(entry.position)
    nav.siegeEntrances.remove(entry.id)
    nav.resolveMoveTarget(current, goal, out, entry.id, true, 'east')
    expect(out.equals(entry.position)).toBe(false)
  })

it('fans mixed attackers through a wide destroyed gate after both ramps disappear without reversing at the approach', () => {
    const nav = new TownLayeredNavigation(emptyTownLayout, () => true)
    nav.siegeActive = true
    const left = eastRamp('town-siege-ramp:east:left', 62), right = eastRamp('town-siege-ramp:east:right', 25)
    nav.siegeEntrances.set(left); nav.siegeEntrances.set(right)
    // Destruction removes both walk surfaces. The destroyed gate is the sole route.
    nav.siegeEntrances.remove(left.id); nav.siegeEntrances.remove(right.id)
    const gate: BreachEntrance = { id: 'town-siege-gate:east', gateId: 'east', type: 'gate',
      position: new THREE.Vector3(150, 0, 45), approach: new THREE.Vector3(155, 0, 45), exit: new THREE.Vector3(145, 0, 45),
      portal: { halfWidth: 7, halfDepth: 1.2 }, walkable: true, mounted: true, faction: null, connectionId: 'east' }
    nav.siegeEntrances.set(gate)
    const goal = new THREE.Vector3(130, 0, 90), lanes = [new Set<number>(), new Set<number>()]
    for (let i = 0; i < 16; i++) {
      const mounted = i >= 8, radius = mounted ? 1.25 : .6, id = `battle:east:${mounted ? 'lancer' : 'crew'}:${i}`
      const out = new THREE.Vector3(), start = new THREE.Vector3(164, 0, 45)
      const entry = nav.siegeEntrances.select(start, mounted, 'viking', () => true, left.id, e => e.gateId === 'east')!
      expect(entry.id).toBe(gate.id)
      nav.resolveMoveTarget(start, goal, out, entry.id, mounted, 'east', id)
      expect(out.x).toBe(155)
      expect(Math.abs(out.z - 45) + radius).toBeLessThanOrEqual(6.65 + 1e-9)
      lanes[Number(mounted)].add(out.z)
      const lane = out.z
      // ID-based routing remains identical after reload, independent of roster order.
      nav.resolveMoveTarget(start, goal, out, entry.id, mounted, 'east', id)
      expect(out.z).toBe(lane)
      for (const x of [155, 153.5, 151, 150, 149, ...(mounted ? [148] : [])]) {
        const current = new THREE.Vector3(x, 0, lane)
        expect(nav.resolveMoveTarget(current, goal, out, entry.id, mounted, 'east', id)).toEqual({ ground: true })
        expect(out.x).toBe(145); expect(out.x).toBeLessThan(current.x); expect(out.z).toBe(lane)
        expect(nav.hasClearedSiegeGate(current, entry.id, mounted)).toBe(false)
      }
      // Still straddling the 2.4m physical jamb at the old wall-slab threshold.
      expect(nav.hasClearedSiegeGate(new THREE.Vector3(mounted ? 147.7 : 148.4, 0, lane), entry.id, mounted)).toBe(false)
      const inside = new THREE.Vector3(147, 0, lane)
      expect(nav.hasClearedSiegeGate(inside, entry.id, mounted)).toBe(true)
      expect(nav.resolveMoveTarget(inside, goal, out, null, mounted, 'east', id)).toBeNull()
    }
    // Once ownership is released, an unrelated interior pursuit must not select
    // the portal again merely because its lateral distance is outside the opening.
    expect(nav.resolveMoveTarget(new THREE.Vector3(130, 0, 90), new THREE.Vector3(120, 0, 80),
      new THREE.Vector3(), null, true, 'east', 'released-rider')).toBeNull()
    const legacyInside = new THREE.Vector3(130, 0, 90)
    expect(nav.hasClearedSiegeGate(legacyInside, gate.id, true)).toBe(true)
    expect(nav.resolveMoveTarget(legacyInside, goal, new THREE.Vector3(), gate.id, true, 'east', 'legacy-rider')).toBeNull()
    expect(lanes[0].size).toBeGreaterThanOrEqual(4)
    expect(lanes[1].size).toBeGreaterThanOrEqual(3)
  })

const emptyTownLayout: TownRampartLayout = { decks: [], ramps: [], corners: [], lengths: [], perimeter: 1, wallSpans: [] }
function eastRamp(id: string, z: number): BreachEntrance {
  const surface = { startX: 182, startZ: z, startY: 0, topY: 10, dirX: -1, dirZ: 0, length: 24, landing: 6, halfWidth: 2.5 }
  return { id, gateId: 'east', type: 'siege-ramp', position: new THREE.Vector3(152, 10, z), approach: new THREE.Vector3(184.2, 0, z),
    exit: new THREE.Vector3(148, 10, z), surface, bridgeSurface: { ...surface, startX: 152, startY: 10, length: 4, landing: 0 },
    faction: null, walkable: true, mounted: true, connectionId: id }
}

it('separates ascending and descending traffic on Town ramps without reversing on the landing', () => {
  const layout = getTownRampartLayout(), nav = new TownLayeredNavigation(layout)
  const ramp = layout.ramps.find(r => r.gateId === 'north')!, s = ramp.surface, out = new THREE.Vector3()
  const atRamp = (along: number, lateral: number) => new THREE.Vector3(
    s.startX + s.dirX * along - s.dirZ * lateral,
    Math.min(s.topY, s.startY + (s.topY - s.startY) * Math.max(0, along) / s.length),
    s.startZ + s.dirZ * along + s.dirX * lateral,
  )
  const alongOf = (p: THREE.Vector3) => (p.x - s.startX) * s.dirX + (p.z - s.startZ) * s.dirZ
  const lateralOf = (p: THREE.Vector3) => (p.x - s.startX) * -s.dirZ + (p.z - s.startZ) * s.dirX
  const wallGoal = ramp.connection.clone()
  const groundGoal = ramp.entrance.clone().add(new THREE.Vector3(0, 0, 12))
  groundGoal.y = getTerrainHeight(groundGoal.x, groundGoal.z)

  expect(townRampLane(undefined, false, true, s.halfWidth)).toBe(0)

  const mid = atRamp(s.length * 0.5, 0)
  const upLanes = new Set<number>(), downLanes = new Set<number>()
  for (let i = 0; i < 6; i++) {
    const id = `foot:${i}`
    expect(nav.resolveMoveTarget(mid, wallGoal, out, null, false, null, id)).toEqual({ ground: false })
    const upLat = lateralOf(out)
    expect(upLat).toBeGreaterThan(0)
    expect(Math.abs(upLat) + 0.5).toBeLessThan(2.99)
    upLanes.add(Math.round(upLat * 100))

    expect(nav.resolveMoveTarget(mid, groundGoal, out, null, false, null, id)).toEqual({ ground: false })
    const downLat = lateralOf(out)
    expect(downLat).toBeLessThan(0)
    expect(Math.abs(downLat) + 0.5).toBeLessThan(2.99)
    downLanes.add(Math.round(downLat * 100))
  }
  expect(upLanes.size).toBeGreaterThanOrEqual(3)
  expect(downLanes.size).toBeGreaterThanOrEqual(3)

  nav.resolveMoveTarget(mid, wallGoal, out, null, true, null, 'rider:0')
  const mountedUpLat = lateralOf(out)
  nav.resolveMoveTarget(mid, groundGoal, out, null, true, null, 'rider:1')
  const mountedDownLat = lateralOf(out)
  expect(mountedUpLat).toBeGreaterThan(0)
  expect(mountedDownLat).toBeLessThan(0)
  expect(mountedUpLat - mountedDownLat).toBeGreaterThan(2)
  expect(Math.abs(mountedUpLat) + 1).toBeLessThan(2.99)
  expect(Math.abs(mountedDownLat) + 1).toBeLessThan(2.99)

  // Moderate lateral offset on the landing proceeds downhill rather than reversing uphill.
  nav.resolveMoveTarget(atRamp(s.length + 1, 1.0), groundGoal, out, null, false, null, 'foot:0')
  expect(alongOf(out)).toBeLessThan(0)
  nav.resolveMoveTarget(atRamp(s.length + 1, 1.0), groundGoal, out, null, true, null, 'rider:0')
  expect(alongOf(out)).toBeLessThan(0)

  // Outer-edge mounted actor aligns inward without stepping back uphill toward landing center.
  nav.resolveMoveTarget(atRamp(s.length + 2.5, 2.8), groundGoal, out, null, true, null, 'rider:0')
  expect(alongOf(out)).toBeCloseTo(s.length + 2.5)
  expect(lateralOf(out)).toBeLessThan(0)

  // Ascending turns toward bridge connection only after clearing the corner rail post.
  nav.resolveMoveTarget(atRamp(s.length + 0.5, 1), wallGoal, out, null, false, null, 'foot:0')
  expect(out.equals(ramp.connection)).toBe(false)
  nav.resolveMoveTarget(atRamp(s.length + 1.75, 1), wallGoal, out, null, false, null, 'foot:0')
  expect(out).toEqual(ramp.connection)
  nav.resolveMoveTarget(atRamp(s.length + 1.75, 1), wallGoal, out, null, true, null, 'rider:0')
  expect(out.equals(ramp.connection)).toBe(false)
  nav.resolveMoveTarget(atRamp(s.length + 2.25, 1), wallGoal, out, null, true, null, 'rider:0')
  expect(out).toEqual(ramp.connection)
})

it('uses the full Town rampart width for same-side pursuit and concentric corner turns without centerline pullback', () => {
  const layout = getTownRampartLayout(), nav = new TownLayeredNavigation(layout)
  const northY = (x: number, z: number) => townRampartHeight(layout, x, z)!
  const northCenterZ = layout.corners[0].z
  const out = new THREE.Vector3()

  // Same-side pursuit: off-center pursuer aims directly at off-center target across the 10m deck.
  const current = new THREE.Vector3(-40, northY(-40, northCenterZ - 3.2), northCenterZ - 3.2)
  const sameSideGoal = new THREE.Vector3(30, northY(30, northCenterZ + 3.4), northCenterZ + 3.4)
  expect(nav.resolveMoveTarget(current, sameSideGoal, out)).toEqual({ ground: false })
  expect(out).toEqual(sameSideGoal)

  // Cross-corner pursuit: preserves lateral lane around the NE corner without snapping to centerline or reversing.
  const eastCenterX = layout.corners[1].x
  const eastGoal = new THREE.Vector3(eastCenterX - 2.5, northY(eastCenterX - 2.5, 20), 20)
  const cornerRunner = new THREE.Vector3(eastCenterX - 18, northY(eastCenterX - 18, northCenterZ + 3.2), northCenterZ + 3.2)
  let minDistToCorner = Infinity
  for (let i = 0; i < 16; i++) {
    expect(nav.resolveMoveTarget(cornerRunner, eastGoal, out)).toEqual({ ground: false })
    expect(townRampartHeight(layout, out.x, out.z)).not.toBeNull()
    const step = out.clone().sub(cornerRunner).setY(0)
    expect(step.length()).toBeGreaterThan(0.5)
    // Never pulled back toward the north centerline (z = northCenterZ) while still on the north approach.
    if (cornerRunner.x < eastCenterX - 6) expect(out.z - northCenterZ).toBeGreaterThan(2.5)
    cornerRunner.addScaledVector(step.normalize(), Math.min(2, step.length()))
    cornerRunner.y = northY(cornerRunner.x, cornerRunner.z)
    minDistToCorner = Math.min(minDistToCorner, Math.hypot(cornerRunner.x - eastCenterX, cornerRunner.z - northCenterZ))
  }
  expect(minDistToCorner).toBeLessThan(6)
  expect(cornerRunner.z).toBeGreaterThan(northCenterZ + 5)

  // Leaving a side landing bridge still steps back onto the main rampart deck before turning along the ring.
  const landing = layout.ramps.find(r => r.gateId === 'north')!.landing
  expect(nav.resolveMoveTarget(landing, eastGoal, out)).toEqual({ ground: false })
  expect(Math.abs(out.z - northCenterZ)).toBeLessThan(1)
})

it('fans Town rampart follow slots across multiple columns for foot and mounted units', () => {
  const layout = getTownRampartLayout(), nav = new TownLayeredNavigation(layout)
  const northCenterZ = layout.corners[0].z
  const leader = new THREE.Vector3(40, townRampartHeight(layout, 40, northCenterZ)!, northCenterZ)

  const footLanes = new Set<number>()
  const footSlots: THREE.Vector3[] = []
  for (let slot = 0; slot < 8; slot++) {
    const p = new THREE.Vector3()
    nav.clampFollow(p, leader, slot, false)
    expect(townRampartHeight(layout, p.x, p.z)).not.toBeNull()
    expect(Math.abs(p.z - northCenterZ)).toBeLessThan(3.5)
    footLanes.add(Math.round((p.z - northCenterZ) * 10))
    footSlots.push(p)
  }
  expect(footLanes.size).toBe(4)
  // 8 foot followers occupy 2 rows (~3.4m) instead of an 8-deep single file (~13.6m).
  expect(leader.x - Math.min(...footSlots.map(p => p.x))).toBeLessThan(5)

  const mountedLanes = new Set<number>()
  for (let slot = 0; slot < 4; slot++) {
    const p = new THREE.Vector3()
    nav.clampFollow(p, leader, slot, true)
    expect(townRampartHeight(layout, p.x, p.z)).not.toBeNull()
    expect(Math.abs(p.z - northCenterZ)).toBeLessThan(2.5)
    mountedLanes.add(Math.round((p.z - northCenterZ) * 10))
  }
  expect(mountedLanes.size).toBe(2)

  // Near a corner, all multi-column slots remain supported on the rampart/corner deck.
  const cornerLeader = layout.corners[1].clone()
  for (let slot = 0; slot < 4; slot++) {
    const p = new THREE.Vector3()
    nav.clampFollow(p, cornerLeader, slot, false)
    expect(townRampartHeight(layout, p.x, p.z)).not.toBeNull()
  }
})
