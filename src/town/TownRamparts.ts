import * as THREE from 'three'
import type { TownDockPassages } from './TownDockPassages'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { getTerrainHeight, getWalkRampHeight, TERRAIN_MIN_HEIGHT, WALK_SURFACE_STEP_UP, type ObstacleData, type WalkRampSurface } from '../world/Terrain'
import { GATEHOUSE_SHELL, gatehouseFloorY, gatehouseLocal, gatehouseRailOpenings, getTownGatehouse, type TownGatehouse } from './TownGatehouse'
import { TOWN_CITY, TOWN_GATES, townGatePoint, type TownGateId } from './TownLayout'

export const TOWN_RAMPART = { width: 10, inward: 6.2, rampWidth: 6, slope: .4, landing: 8 } as const
export interface TownWalkway { id: string; gateId: TownGateId; surface: WalkRampSurface; box: THREE.Box3 }
export interface TownRamp { gateId: TownGateId; surface: WalkRampSurface; box: THREE.Box3; entrance: THREE.Vector3; landing: THREE.Vector3; connection: THREE.Vector3 }
export interface TownRampartLayout {
  decks: TownWalkway[]; ramps: TownRamp[]; corners: THREE.Vector3[]; lengths: number[]; perimeter: number
  /** Original wall spans keep garrison station sampling independent of mesh subdivision. */
  wallSpans: Pick<TownWalkway, 'gateId' | 'surface'>[]
  /** Gatehouse galleries continue the walk over each gate; not siege-dock surfaces. */
  gatehouses?: readonly TownGatehouse[]
}
const C = TOWN_CITY, W = TOWN_RAMPART
// Keep the exterior edge at 1.2m inward; widening extends toward the town.
const DECK_RAIL = W.width / 2 - .16
const RAMP_RAIL = W.rampWidth / 2 + .15
const RAMP_INWARD = W.inward + W.width / 2 + W.rampWidth / 2 + 1
const RAMP_ANCHORS: Record<TownGateId, number> = { north: -80, south: 60, east: 70, west: -35 }
export function surfaceBox(s: WalkRampSurface, thickness = .35): THREE.Box3 {
  const endX = s.startX + s.dirX * (s.length + s.landing), endZ = s.startZ + s.dirZ * (s.length + s.landing)
  return new THREE.Box3(new THREE.Vector3(Math.min(s.startX, endX) - Math.abs(s.dirZ) * s.halfWidth, Math.min(s.startY, s.topY) - thickness, Math.min(s.startZ, endZ) - Math.abs(s.dirX) * s.halfWidth),
    new THREE.Vector3(Math.max(s.startX, endX) + Math.abs(s.dirZ) * s.halfWidth, Math.max(s.startY, s.topY), Math.max(s.startZ, endZ) + Math.abs(s.dirX) * s.halfWidth))
}
/** A raised entrance's solid sides cannot be crossed from the lower ground.
 * Ground A* must enter at the ramp foot instead of cutting across its high lip.
 * These records only constrain navigation; the real ramp owns body/projectile collision.
 */
export function rampNavigationSides(surface: WalkRampSurface, bodyRadius = 1): ObstacleData[] {
  return [-1, 1].map(side => {
    // Reserve an inward body-width band so a lower-ground cell beside the lip
    // cannot be recovered to the wrong side of the same coarse grid cell.
    const offset = Math.max(0, surface.halfWidth - bodyRadius)
    const edge = { ...surface, startX: surface.startX - surface.dirZ * offset * side,
      startZ: surface.startZ + surface.dirX * offset * side, halfWidth: bodyRadius + .02 }
    const box = surfaceBox(edge)
    // Remain visible to navigation while standing on the top floor as well;
    // otherwise descending agents alternate between direct and path at its lip.
    box.max.y += WALK_SURFACE_STEP_UP
    return { box, isBarricade: false, physicalPassable: true, projectilePassable: true }
  })
}
function surface(a: THREE.Vector3, b: THREE.Vector3, width: number): WalkRampSurface {
  const length = Math.hypot(b.x - a.x, b.z - a.z)
  return { startX: a.x, startZ: a.z, startY: a.y, topY: b.y, dirX: (b.x - a.x) / length, dirZ: (b.z - a.z) / length, length, landing: 0, halfWidth: width / 2, mounted: true }
}
/** Terrain-following wall crowns; corners use the same height on both adjoining walls. */
function crown(x: number, z: number): number { return getTerrainHeight(x, z) + C.wallHeight + .8 }
export function getTownRampartLayout(): TownRampartLayout {
  const corners = [[C.minX, C.minZ], [C.maxX, C.minZ], [C.maxX, C.maxZ], [C.minX, C.maxZ]].map(([x, z]) =>
    new THREE.Vector3(x + (x === C.minX ? W.inward : -W.inward), crown(x, z), z + (z === C.minZ ? W.inward : -W.inward)))
  const decks: TownWalkway[] = [], lengths: number[] = []
  const wallSpans: TownRampartLayout['wallSpans'] = []
  const ids: TownGateId[] = ['north', 'east', 'south', 'west']
  const floors = new Map<TownGateId, number>()
  for (let side = 0; side < 4; side++) {
    const a = corners[side], b = corners[(side + 1) % 4], gateId = ids[side]
    const length = Math.hypot(b.x - a.x, b.z - a.z); lengths.push(length)
    const count = Math.ceil(length / 5)
    const samples = Array.from({ length: count + 1 }, (_, i) => {
      const p = a.clone().lerp(b, i / count)
      const wallX = side === 1 ? C.maxX : side === 3 ? C.minX : C.minX + (C.maxX - C.minX) * (side === 0 ? i / count : 1 - i / count)
      const wallZ = side === 0 ? C.minZ : side === 2 ? C.maxZ : C.minZ + (C.maxZ - C.minZ) * (side === 1 ? i / count : 1 - i / count)
      p.y = crown(wallX, wallZ); return p
    })
    for (let i = 0; i < count; i++) wallSpans.push({ gateId, surface: surface(samples[i], samples[i + 1], W.width) })
    const sampledHeight = (distance: number) => {
      const index = Math.min(count - 1, Math.floor(distance / length * count))
      return THREE.MathUtils.lerp(samples[index].y, samples[index + 1].y, distance / length * count - index)
    }
    const gate = TOWN_GATES.find(g => g.id === gateId)!
    const connection = townGatePoint(gate, RAMP_ANCHORS[gateId], W.inward)
    const connectionDistance = Math.hypot(connection.x - a.x, connection.z - a.z)
    const connectionY = sampledHeight(connectionDistance)
    // Over the gate the walk is one level with the gatehouse gallery; inside
    // each tower span it ramps back to the native crown, so the walk beyond
    // the towers (siege docks, stations, stairs) keeps its exact height.
    const centre = townGatePoint(gate, 0, W.inward)
    const gateDistance = (centre.x - a.x) * (b.x - a.x) / length + (centre.z - a.z) * (b.z - a.z) / length
    const span = GATEHOUSE_SHELL.outer, core = GATEHOUSE_SHELL.inner
    let crownMax = -Infinity
    for (let d = -span; d <= span + 1e-6; d += .5) crownMax = Math.max(crownMax, sampledHeight(gateDistance + d))
    const floorY = gatehouseFloorY(getTerrainHeight(gate.x, gate.z), crownMax)
    floors.set(gateId, floorY)
    const ends = [sampledHeight(gateDistance - span), sampledHeight(gateDistance + span)]
    const gatehouseHeight = (distance: number): number | null => {
      const offset = distance - gateDistance, reach = Math.abs(offset)
      if (reach > span) return null
      if (reach <= core) return floorY
      return THREE.MathUtils.lerp(floorY, ends[offset < 0 ? 0 : 1], (reach - core) / (span - core))
    }
    // A transverse flat landing needs a level opening across its full width.
    // The square corner pads likewise share their complete overlap with both walls.
    const plateaus = [
      { from: 0, to: W.width / 2, y: a.y },
      { from: connectionDistance - W.rampWidth / 2, to: connectionDistance + W.rampWidth / 2, y: connectionY },
      { from: length - W.width / 2, to: length, y: b.y },
    ]
    const gateCuts = [-span, -core, core, span].map(d => gateDistance + d)
    // Breakpoints closer than 1cm would make zero-length deck segments.
    const distances = [...samples.map((_, i) => length * i / count), ...plateaus.flatMap(p => [p.from, p.to]), ...gateCuts]
      .sort((a, b) => a - b).filter((d, i, all) => i === 0 || d - all[i - 1] > .01)
    const points = distances.map(distance => {
      const p = a.clone().lerp(b, distance / length)
      p.y = plateaus.find(p => distance >= p.from && distance <= p.to)?.y ?? gatehouseHeight(distance) ?? sampledHeight(distance)
      return p
    })
    for (let i = 0; i < points.length - 1; i++) {
      const s = surface(points[i], points[i + 1], W.width)
      decks.push({ id: `${gateId}:${i}`, gateId, surface: s, box: surfaceBox(s) })
    }
    // Square corner landings fill the outside of the turn, without a step or gap.
    const p = a.clone(); p.z -= W.width / 2
    const s = surface(p, p.clone().add(new THREE.Vector3(0, 0, W.width)), W.width)
    decks.push({ id: `corner:${gateId}`, gateId, surface: s, box: surfaceBox(s) })
  }
  const layout: TownRampartLayout = { decks, wallSpans, ramps: [], corners, lengths, perimeter: lengths.reduce((a, b) => a + b, 0) }
  // Each foot/flight lies parallel to its wall, outside gates, housing and eagle approaches.
  for (const gate of TOWN_GATES) {
    const connection = townGatePoint(gate, RAMP_ANCHORS[gate.id], W.inward)
    const deckY = townRampartHeight(layout, connection.x, connection.z)!
    const top = townGatePoint(gate, RAMP_ANCHORS[gate.id], RAMP_INWARD)
    const dirX = Math.cos(gate.yaw), dirZ = -Math.sin(gate.yaw)
    let length = 28, startX = 0, startZ = 0, startY = 0
    for (let i = 0; i < 40; i++) {
      startX = top.x - dirX * (length + W.landing / 2); startZ = top.z - dirZ * (length + W.landing / 2)
      startY = getTerrainHeight(startX, startZ) + .03
      length = Math.max(8, (deckY - startY) / W.slope)
    }
    startX = top.x - dirX * (length + W.landing / 2); startZ = top.z - dirZ * (length + W.landing / 2)
    startY = getTerrainHeight(startX, startZ) + .03
    const s: WalkRampSurface = { startX, startZ, startY, topY: deckY, dirX, dirZ, halfWidth: W.rampWidth / 2, length, landing: W.landing, mounted: true }
    const landing = new THREE.Vector3(top.x, deckY, top.z), end = new THREE.Vector3(connection.x, deckY, connection.z)
    const link = surface(landing, end, W.rampWidth)
    decks.push({ id: `landing:${gate.id}`, gateId: gate.id, surface: link, box: surfaceBox(link) })
    layout.ramps.push({ gateId: gate.id, surface: s, box: surfaceBox(s), landing, connection: end,
      entrance: new THREE.Vector3(startX - dirX * 2.5, getTerrainHeight(startX - dirX * 2.5, startZ - dirZ * 2.5), startZ - dirZ * 2.5) })
  }
  layout.gatehouses = TOWN_GATES.map(gate => getTownGatehouse(gate, floors.get(gate.id)!, (x, z) => townRampartHeight(layout, x, z)))
  return layout
}
const CELL = 8

/** Height queries for one fixed deck list. Decks are tested in list order, so the
 * first surface that contains the point matches a straight scan of that list. */
export function rampartHeightIndex(decks: readonly TownWalkway[]): (x: number, z: number) => number | null {
  // Column -> row -> deck indices; numeric keys avoid building a string per query.
  const cells = new Map<number, Map<number, number[]>>()
  decks.forEach((deck, index) => {
    const box = deck.box
    const x0 = Math.floor(box.min.x / CELL), x1 = Math.floor(box.max.x / CELL)
    const z0 = Math.floor(box.min.z / CELL), z1 = Math.floor(box.max.z / CELL)
    for (let cx = x0; cx <= x1; cx++) {
      let column = cells.get(cx)
      if (!column) cells.set(cx, column = new Map())
      for (let cz = z0; cz <= z1; cz++) {
        const list = column.get(cz)
        if (list) list.push(index)
        else column.set(cz, [index])
      }
    }
  })
  return (x, z) => {
    const list = cells.get(Math.floor(x / CELL))?.get(Math.floor(z / CELL))
    if (!list) return null
    for (let i = 0; i < list.length; i++) {
      const y = getWalkRampHeight(decks[list[i]].surface, x, z)
      if (y !== null) return y
    }
    return null
  }
}

const deckCells = new WeakMap<object, { count: number; query?: (x: number, z: number) => number | null }>()

function linearRampartHeight(decks: readonly { surface: WalkRampSurface }[], x: number, z: number): number | null {
  for (const deck of decks) { const y = getWalkRampHeight(deck.surface, x, z); if (y !== null) return y }
  return null
}

/** First deck in list order whose walk surface contains the point. A repeated query
 * of an unchanged deck list uses a grid; the first query, and every list that is
 * still growing, stays a straight scan so the answer cannot depend on a stale index. */
export function townRampartHeight(layout: Pick<TownRampartLayout, 'decks'>, x: number, z: number): number | null {
  const decks = layout.decks
  if (decks.length < 48) return linearRampartHeight(decks, x, z)
  let entry = deckCells.get(layout)
  if (!entry || entry.count !== decks.length) {
    deckCells.set(layout, { count: decks.length })
    return linearRampartHeight(decks, x, z)
  }
  if (!entry.query) entry.query = rampartHeightIndex(decks)
  return entry.query(x, z)
}
/** Exact sloped slab shared by visuals and projectile volumes, with no solid wall below it. */
export function slabGeometry(s: WalkRampSurface, thickness = .35, base?: ObstacleData['solidBelow']): THREE.BufferGeometry {
  // BoxGeometry has vertices only at its ends. Split at the slope/landing knee
  // so its triangles follow the same piecewise surface as getWalkRampHeight.
  if (s.landing > 0) {
    const flight = slabGeometry({ ...s, landing: 0 }, thickness, base)
    const landing = slabGeometry({ ...s, startX: s.startX + s.dirX * s.length, startZ: s.startZ + s.dirZ * s.length,
      startY: s.topY, length: s.landing, landing: 0 }, thickness, typeof base === 'object' ? { startY: base.topY, topY: base.topY } : base)
    const geometry = mergeGeometries([flight, landing])!
    flight.dispose(); landing.dispose(); return geometry
  }
  const g = new THREE.BoxGeometry(s.halfWidth * 2, thickness, s.length + s.landing)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const along = p.getZ(i) + (s.length + s.landing) / 2, lateral = p.getX(i)
    const y = s.startY + (s.topY - s.startY) * Math.min(1, along / s.length)
    // Preserve BoxGeometry's handedness: reflecting its lateral axis turns the
    // top faces inward, so back-face culling exposes the slab's underside.
    const bottom = typeof base === 'number' ? base : base ? base.startY + (base.topY - base.startY) * Math.min(1, along / s.length) : y - thickness
    p.setXYZ(i, s.startX + s.dirX * along + s.dirZ * lateral, p.getY(i) < 0 ? bottom : y, s.startZ + s.dirZ * along - s.dirX * lateral)
  }
  g.computeVertexNormals()
  if (base !== undefined) {
    // Project in world units after shaping the prism: masonry rows stay level
    // instead of stretching the original thin-box UVs up the whole foundation.
    const normal = g.attributes.normal, uv = g.attributes.uv
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(normal.getY(i)) > .7) uv.setXY(i, p.getX(i) / 6, p.getZ(i) / 6)
      else uv.setXY(i, (Math.abs(normal.getX(i)) > .7 ? p.getZ(i) : p.getX(i)) / 6, p.getY(i) / 8)
    }
  }
  return g
}
/** One continuous foundation, shared by the visible prism, ground navigation
 * and exact walk-plane collision. Its sides include the railing footprint so
 * recovery of old overlapping saves exits both the foundation and its rails. */
export function townRampFoundation(s: WalkRampSurface, base: NonNullable<ObstacleData['solidBelow']> = TERRAIN_MIN_HEIGHT - .15,
  navigationPassable = false, padding = .32): ObstacleData {
  const wide = { ...s, halfWidth: s.halfWidth + padding }
  const box = surfaceBox(wide)
  box.min.y = typeof base === 'number' ? base : Math.min(base.startY, base.topY)
  const count = Math.max(1, Math.ceil(s.length / .4)), projectileBoxes: THREE.Box3[] = []
  const cuts = Array.from({ length: count + 1 }, (_, i) => s.length * i / count)
  if (s.landing > 0) cuts.push(s.length + s.landing)
  for (let i = 1; i < cuts.length; i++) {
    const from = cuts[i - 1], to = cuts[i]
    const top = (at: number) => s.startY + (s.topY - s.startY) * Math.min(1, at / s.length)
    const a = new THREE.Vector3(s.startX + s.dirX * from, top(from), s.startZ + s.dirZ * from)
    const b = new THREE.Vector3(s.startX + s.dirX * to, top(to), s.startZ + s.dirZ * to)
    const slice = surfaceBox(surface(a, b, wide.halfWidth * 2), 0)
    slice.min.y = typeof base === 'number' ? base : base.startY + (base.topY - base.startY) * Math.min(1, from / s.length)
    projectileBoxes.push(slice)
  }
  return { box, walkSurface: s, solidBelow: base, projectileBoxes, navigationPassable, isBarricade: false }
}
export function createTownRamparts(layout: TownRampartLayout, obstacles: ObstacleData[], material: THREE.Material, dockPassages?: TownDockPassages): THREE.Group {
  const root = new THREE.Group(); if (dockPassages) root.add(dockPassages.root); root.name = 'town-ramparts'
  const parts: THREE.BufferGeometry[] = []
  const addBox = (b: THREE.Box3, navigationPassable = true) => {
    const size = b.getSize(new THREE.Vector3()), center = b.getCenter(new THREE.Vector3())
    parts.push(new THREE.BoxGeometry(size.x, size.y, size.z).translate(center.x, center.y, center.z))
    obstacles.push({ box: b, isBarricade: false, navigationPassable })
  }
  const rail = (s: WalkRampSurface, lateral: number, from: number, to: number, low: number, high: number, halfThickness = .16, dockGateId?: TownGateId) => {
    // Cuts at deck breakpoints can leave sub-millimetre slivers with no direction.
    if (to - from < 1e-3) return
    const a = new THREE.Vector3(s.startX + s.dirX * from - s.dirZ * lateral, s.startY + (s.topY - s.startY) * Math.min(1, from / s.length), s.startZ + s.dirZ * from + s.dirX * lateral)
    const b = new THREE.Vector3(s.startX + s.dirX * to - s.dirZ * lateral, s.startY + (s.topY - s.startY) * Math.min(1, to / s.length), s.startZ + s.dirZ * to + s.dirX * lateral)
    // Keep the rail sloped, rather than a staircase of horizontal AABBs.
    a.y += high; b.y += high
    if (dockPassages && dockGateId) { dockPassages.addRail(dockGateId, a, b, halfThickness * 2, high - low, material); return }
    parts.push(slabGeometry(surface(a, b, halfThickness * 2), high - low))
    // A continuous visual rail still needs short collision slices: its full AABB
    // would create an invisible wall below the upper end of a sloped handrail.
    const count = Math.max(1, Math.ceil(Math.abs(b.y - a.y) / .16))
    for (let i = 0; i < count; i++) {
      const box = surfaceBox(surface(a.clone().lerp(b, i / count), a.clone().lerp(b, (i + 1) / count), halfThickness * 2), high - low)
      obstacles.push({ box, isBarricade: false, navigationPassable: true })
    }
  }
  const gatehouses = new Map(layout.gatehouses?.map(house => [house.gate.id, house]))
  const outerRail = (s: WalkRampSurface, lateral: number, from: number, to: number, low: number, high: number, halfThickness: number, gateId: TownGateId) => {
    const gate = gatehouses.get(gateId)?.gate
    if (!gate) { rail(s, lateral, from, to, low, high, halfThickness, gateId); return }
    const x = gatehouseLocal(gate, { x: s.startX, z: s.startZ }).x
    const dir = gatehouseLocal(gate, { x: gate.x + s.dirX, z: gate.z + s.dirZ }).x
    const cuts = gatehouseRailOpenings().map(([a, b]) => [(a - x) / dir, (b - x) / dir].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0])
    let cursor = from
    for (const [a, b] of cuts) {
      if (b <= cursor || a >= to) continue
      rail(s, lateral, cursor, Math.min(a, to), low, high, halfThickness, gateId)
      cursor = Math.max(cursor, b)
    }
    rail(s, lateral, cursor, to, low, high, halfThickness, gateId)
  }
  const foundations = new Map<WalkRampSurface, ObstacleData>()
  for (const ramp of layout.ramps) {
    const landing = layout.decks.find(deck => deck.id === `landing:${ramp.gateId}`)!.surface
    const run = townRampFoundation(ramp.surface), top = townRampFoundation(landing)
    run.solidRecoveryBounds = top.solidRecoveryBounds = run.box.clone().union(top.box)
    foundations.set(ramp.surface, run); foundations.set(landing, top)
  }
  for (const item of [...layout.decks, ...layout.ramps.map(r => ({ ...r, id: `ramp:${r.gateId}` }))]) {
    const s = item.surface
    const foundation = foundations.get(s)
    parts.push(foundation ? slabGeometry({ ...s, halfWidth: s.halfWidth + .32 }, .35, foundation.solidBelow) : slabGeometry(s))
    // Short physical slices precisely approximate the sloped timber/stone, never its empty undercroft.
    const boxes: THREE.Box3[] = [], count = Math.ceil(s.length / .4)
    const cuts = Array.from({ length: count + 1 }, (_, i) => s.length * i / count)
    if (s.landing > 0) cuts.push(s.length + s.landing)
    for (let i = 0; i < cuts.length - 1; i++) {
      const from = cuts[i], to = cuts[i + 1]
      const a = new THREE.Vector3(s.startX + s.dirX * from, s.startY + (s.topY - s.startY) * Math.min(1, from / s.length), s.startZ + s.dirZ * from)
      const b = new THREE.Vector3(s.startX + s.dirX * to, s.startY + (s.topY - s.startY) * Math.min(1, to / s.length), s.startZ + s.dirZ * to)
      boxes.push(surfaceBox(surface(a, b, s.halfWidth * 2)))
    }
    obstacles.push(foundation ?? { box: item.box, walkSurface: s, projectileBoxes: boxes, navigationPassable: true, isBarricade: false })
    if (item.id.startsWith('corner:')) {
      const index = ['north', 'east', 'south', 'west'].indexOf(item.gateId), c = layout.corners[index]
      const sx = index === 0 || index === 3 ? -1 : 1, sz = index < 2 ? -1 : 1
      for (const axis of ['x', 'z'] as const) {
        const a = c.clone(), b = c.clone(); a.y = c.y; b.y = c.y + .9
        if (axis === 'x') { a.x += sx * DECK_RAIL - .16; b.x += sx * DECK_RAIL + .16; a.z -= W.width / 2; b.z += W.width / 2 }
        else { a.z += sz * DECK_RAIL - .16; b.z += sz * DECK_RAIL + .16; a.x -= W.width / 2; b.x += W.width / 2 }
        addBox(new THREE.Box3(a, b))
      }
      continue
    }
    if (item.id.startsWith('landing:')) {
      for (const side of [-1, 1]) rail(s, side * RAMP_RAIL, W.rampWidth / 2 + .16, s.length - W.width / 2, 0, .9)
      continue
    }
    if (item.id.startsWith('ramp:')) {
      for (const side of [-1, 1]) rail(s, side * RAMP_RAIL, 0, s.length, 0, .9)
      rail(s, -RAMP_RAIL, s.length, s.length + s.landing, 0, .9)
      const endX = s.startX + s.dirX * (s.length + s.landing), endZ = s.startZ + s.dirZ * (s.length + s.landing)
      addBox(new THREE.Box3(new THREE.Vector3(endX - Math.abs(s.dirZ) * (W.rampWidth / 2 + .3) - Math.abs(s.dirX) * .16, s.topY, endZ - Math.abs(s.dirX) * (W.rampWidth / 2 + .3) - Math.abs(s.dirZ) * .16),
        new THREE.Vector3(endX + Math.abs(s.dirZ) * (W.rampWidth / 2 + .3) + Math.abs(s.dirX) * .16, s.topY + .9, endZ + Math.abs(s.dirX) * (W.rampWidth / 2 + .3) + Math.abs(s.dirZ) * .16)))
    } else {
      // Join the inset deck edge to the existing wall crown without a visible slit.
      outerRail(s, -(W.width / 2 + .3), 0, s.length, -1.1, 0, .4, item.gateId)
      // Clockwise ring: exterior on the right; crenels alternate every 2.4m.
      outerRail(s, -DECK_RAIL, 0, s.length, 0, .45, .16, item.gateId)
      // Leave the four ramp connections open in the inner safety rail.
      const ramp = layout.ramps.find(r => r.gateId === item.gateId)!
      const sideIndex = ['north', 'east', 'south', 'west'].indexOf(item.gateId)
      const startCorner = layout.corners[sideIndex], endCorner = layout.corners[(sideIndex + 1) % 4]
      const railFrom = Math.max(0, (W.width / 2 + 1.3) - Math.hypot(s.startX - startCorner.x, s.startZ - startCorner.z))
      const railTo = Math.min(s.length, Math.hypot(s.startX - endCorner.x, s.startZ - endCorner.z) - (W.width / 2 + 1.3))
      const connectionAlong = (ramp.connection.x - s.startX) * s.dirX + (ramp.connection.z - s.startZ) * s.dirZ
      const openingFrom = connectionAlong - W.rampWidth / 2 - .16, openingTo = connectionAlong + W.rampWidth / 2 + .16
      if (Math.min(railTo, openingFrom) > railFrom) rail(s, DECK_RAIL, railFrom, Math.min(railTo, openingFrom), 0, .9)
      if (railTo > Math.max(railFrom, openingTo)) rail(s, DECK_RAIL, Math.max(railFrom, openingTo), railTo, 0, .9)

    }
  }
  // Subdivision at landings must not move the original crenels into firing slots.
  for (const { surface: s, gateId } of layout.wallSpans) for (let along = .85; along < s.length; along += 2.4) {
    const to = Math.min(along + 1, s.length)
    const a = new THREE.Vector3(s.startX + s.dirX * along, 0, s.startZ + s.dirZ * along)
    const b = new THREE.Vector3(s.startX + s.dirX * to, 0, s.startZ + s.dirZ * to)
    a.y = townRampartHeight(layout, a.x, a.z)!; b.y = townRampartHeight(layout, b.x, b.z)!
    const span = surface(a, b, W.width)
    outerRail(span, -DECK_RAIL, 0, span.length, .45, 1.3, .16, gateId)
  }
  const geometry = mergeGeometries(parts); parts.forEach(g => g.dispose())
  if (geometry) { const mesh = new THREE.Mesh(geometry, material); mesh.castShadow = mesh.receiveShadow = true; root.add(mesh) }
  dockPassages?.batchGeometry()
  return root
}
