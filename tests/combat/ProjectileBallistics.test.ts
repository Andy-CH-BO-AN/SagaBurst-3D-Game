import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { BallisticIntercept, projectileTerrainContactTime } from '../../src/combat/ProjectileBallistics'
import { ProjectileAdmission, projectileAmmoAfterLaunch } from '../../src/combat/ProjectileAdmission'
import { getTerrainHeight, type ObstacleData } from '../../src/world/Terrain'
import { ProjectileContactQuery, ProjectileTargetIndex } from '../../src/combat/ProjectileContactQuery'
import { farThoughtInterval } from '../../src/combat/FarThought'
import { RANGED_SIGHT_REUSE_SECONDS, RangedSightReuse } from '../../src/combat/RangedSightReuse'
import { markObstacleTopologyChanged } from '../../src/world/ObstacleTopology'
import type { PhysicalCombatTarget } from '../../src/combat/ShieldBlocking'

describe('projectile launch admission', () => {
  it('retains ammo on capacity rejection and accepts the next shot when a slot is free', () => {
    const admission = new ProjectileAdmission(2, 1), shots: { training: boolean }[] = []
    const fire = (training: boolean) => admission.launch(shots.length,
      shots.filter(shot => shot.training).length, training, () => { shots.push({ training }) })
    let ammo = 3
    ammo = projectileAmmoAfterLaunch(ammo, fire(true))
    expect(ammo).toBe(2)
    ammo = projectileAmmoAfterLaunch(ammo, fire(true))
    expect(ammo).toBe(2)
    expect(shots).toHaveLength(1)
    ammo = projectileAmmoAfterLaunch(ammo, fire(false))
    expect(ammo).toBe(1)
    ammo = projectileAmmoAfterLaunch(ammo, fire(false))
    expect(ammo).toBe(1)
    expect(shots).toHaveLength(2)
    shots.shift()
    ammo = projectileAmmoAfterLaunch(ammo, fire(false))
    expect(ammo).toBe(0)
    expect(shots).toHaveLength(2)
    expect(admission.snapshot()).toEqual({ acceptedShots: 3, rejectedShots: 2,
      capacityRejectedShots: 2, peakActiveShots: 2 })

    // Explicit scene rejection preserves ammo
    const legacyLaunch = (): void => {}
    expect(projectileAmmoAfterLaunch(2, legacyLaunch())).toBe(1)
    expect(projectileAmmoAfterLaunch(2, admission.reject())).toBe(2)
  })
})

/** Pure kinematics and swept-path policy: no actors, mounts, assets or scene fixture. */
describe('bounded projectile interception and arc clearance', () => {

  it('refuses an unreachable elevated target even inside the 200m engagement sphere', () => {
    const origin = new THREE.Vector3(), target = new THREE.Vector3(0, 90, 170)
    expect(origin.distanceTo(target)).toBeLessThan(200)
    const arc = new BallisticIntercept()
    expect(arc.solve(origin, target, new THREE.Vector3(), 45)).toBe(false)
    expect(arc.flightTime).toBe(0)
  })

  it('leads a moving aerial target with unchanged launch speed and gravity', () => {
    const origin = new THREE.Vector3(0, 30, 0), target = new THREE.Vector3(0, 40, 280)
    const velocity = new THREE.Vector3(20, 3, 0), arc = new BallisticIntercept()
    expect(arc.solve(origin, target, velocity, 65)).toBe(true)
    expect(arc.direction.x).toBeGreaterThan(0)
    const hit = origin.clone().addScaledVector(arc.direction, 65 * arc.flightTime)
    hit.y -= 4.9 * arc.flightTime ** 2
    expect(hit.distanceTo(target.clone().addScaledVector(velocity, arc.flightTime))).toBeLessThan(1e-6)
  })

  it('sweeps a thin wall between trajectory samples', () => {
    const origin = new THREE.Vector3(0, 31.4, -200), arc = new BallisticIntercept()
    const target = new THREE.Vector3(0, 1.4, 200)
    expect(arc.solve(origin, target, new THREE.Vector3(), 65)).toBe(true)
    const t = arc.direction.y * 65 / 9.8
    const wallPoint = origin.clone().addScaledVector(arc.direction, 65 * t)
    wallPoint.y -= 4.9 * t * t
    const wall: ObstacleData = { isBarricade: true, box: new THREE.Box3(
      new THREE.Vector3(-5, wallPoint.y - .08, wallPoint.z - .005),
      new THREE.Vector3(5, wallPoint.y + .08, wallPoint.z + .005),
    ) }
    expect(wall.box.min.y).toBeGreaterThan(Math.max(origin.y, target.y))
    expect(arc.isPathClear(origin, 65, [wall], () => 0)).toBe(false)
    expect(arc.isPathClear(origin, 65, [], () => 0)).toBe(true)
  })
  it('blocks a terrain ridge between trajectory samples and detects above-ground frame endpoints', () => {
    const origin = new THREE.Vector3(0, 31.4, -200), arc = new BallisticIntercept()
    expect(arc.solve(origin, new THREE.Vector3(0, 1.4, 200), new THREE.Vector3(), 65)).toBe(true)
    expect(arc.isPathClear(origin, 65, [], (_x, z) => Math.abs(z) < 10 ? 150 : 0)).toBe(false)

    const from = new THREE.Vector3(-100, 1.5, 0), to = new THREE.Vector3(100, 1.5, 0)
    expect(from.y).toBeGreaterThan(getTerrainHeight(from.x, from.z))
    expect(to.y).toBeGreaterThan(getTerrainHeight(to.x, to.z))
    const time = projectileTerrainContactTime(from, to)
    expect(time).toBeGreaterThan(0)
    expect(time).toBeLessThan(1)
    const contact = from.clone().lerp(to, time)
    expect(contact.y).toBeCloseTo(getTerrainHeight(contact.x, contact.z) + .05, 2)
  })
})

/** Only plain body positions and collision boxes; no actor or scene construction. */
function contactBody(x: number) {
  const position = new THREE.Vector3(x, 40, 0)
  return { group: { position } as PhysicalCombatTarget['group'], combatPosition: position,
    isMounted: false, available: true }
}

describe('ranged sight reuse', () => {
  it('reuses one target\'s trace briefly and retraces on target, movement, time or topology change', () => {
    const sight = new RangedSightReuse(), obstacles: ObstacleData[] = []
    const archer = { x: 0, y: 5, z: 0 }, enemy = {}, other = {}, at = { x: 30, y: 0, z: 0 }
    let traces = 0, clear = true
    const ask = (now: number, target: object | null = enemy, shooter = archer, position = at) =>
      sight.isClear(now, target, shooter, position, obstacles, () => { traces++; return clear })
    expect(ask(0)).toBe(true)
    clear = false
    // Same pair inside the window and movement limit keeps the first answer.
    expect(ask(RANGED_SIGHT_REUSE_SECONDS * .9, enemy, archer, { x: 30.3, y: 0, z: .2 })).toBe(true)
    expect(traces).toBe(1)
    expect(ask(.1, other)).toBe(false); expect(traces).toBe(2)
    expect(ask(.11, other, { x: 0, y: 5, z: .6 })).toBe(false); expect(traces).toBe(3)
    clear = true
    expect(ask(.11 + RANGED_SIGHT_REUSE_SECONDS, other, { x: 0, y: 5, z: .6 })).toBe(true); expect(traces).toBe(4)
    clear = false
    markObstacleTopologyChanged(obstacles)
    expect(ask(.4, other, { x: 0, y: 5, z: .6 })).toBe(false); expect(traces).toBe(5)
    // Position-only targets are never reused.
    expect(ask(.4, null)).toBe(false); expect(ask(.4, null)).toBe(false); expect(traces).toBe(7)
  })
})

describe('far archer holding his draw', () => {
  it('thinks less often yet is awake on the very frame his arrow would leave when thinking every frame', () => {
    for (const dt of [1 / 60, 1 / 30, .05]) for (const phase of [0, .4, .95]) {
      const cooldown = 1.7
      const dueFrame = Math.ceil((cooldown - .04) / dt - 1e-6)
      // `elapsed` starts part-way through an interval, as soldiers are staggered.
      let drawn = 0, saved = 0, elapsed = phase * farThoughtInterval(Infinity, 0), thoughts = 0, frame = 0
      while (drawn < cooldown - .04 - 1e-9 && frame < 1000) {
        frame++
        saved += dt; elapsed += dt
        if (elapsed < farThoughtInterval(cooldown - .04 - drawn, saved)) continue
        drawn += saved; saved = 0; elapsed = 0; thoughts++
      }
      expect(frame).toBe(dueFrame)
      expect(thoughts).toBeLessThan(frame)
      expect(drawn).toBeCloseTo(frame * dt)
    }
  })
})

describe('shared live projectile first contact', () => {

  it('admits indexed candidates exactly as the linear groups, in group order across cells, and re-samples moved targets after invalidate', () => {
    const query = new ProjectileContactQuery(), from = new THREE.Vector3(0, 41, 0), to = new THREE.Vector3(20, 41, 0)
    // Equal contact times in two grid cells; the earlier group lies in the later-visited cell.
    const first = contactBody(19.5), second = contactBody(19.5), remote = contactBody(10), far = contactBody(100), lost = contactBody(0)
    first.group.position.z = .1; second.group.position.z = -.1; remote.group.position.z = 4.5; lost.group.position.x = Number.NaN
    const groups = [[far], [first, remote], [lost, second]]
    const index = new ProjectileTargetIndex<typeof first>()
    index.reset(groups)
    const run = (targets: { groups: typeof groups } | typeof index) => {
      const admitted: unknown[] = []
      const hit = query.find(from, to, { world: { kind: 'battle' as const, travelledDistance: 1 }, obstacles: [], targets,
        acceptsTarget: target => { admitted.push(target); return target.available } })
      return { target: hit?.kind === 'actor' ? hit.target : undefined, admitted }
    }
    const linear = run({ groups }), indexed = run(index)
    expect(linear).toEqual({ target: first, admitted: [first, lost, second] })
    expect(indexed.target).toBe(first)
    expect(indexed.admitted).toEqual(linear.admitted)
    // A target that moves into reach (for example after a hit) is only seen once re-sampled.
    far.group.position.set(19.4, 40, 0)
    expect(run({ groups }).target).toBe(far)
    index.invalidate()
    expect(run(index)).toEqual(run({ groups }))
  })

  it('measures an unseen body only after it has caught up with its own clock', () => {
    const query = new ProjectileContactQuery(), body = contactBody(10), guard = { time: Infinity }
    let settled = 0
    const target = { ...body, settlePose: () => { settled++; guard.time = .25 },
      shieldCollider: { prepare() {}, preparedTime: () => guard.time } as unknown as PhysicalCombatTarget['shieldCollider'] }
    const hit = query.find(new THREE.Vector3(0, 41, 0), new THREE.Vector3(20, 41, 0), {
      world: { kind: 'battle', travelledDistance: 1 }, obstacles: [], targets: [target], acceptsTarget: () => true })
    // The raised shield exists only in the caught-up pose; the stale one would have been struck in the body.
    expect(hit?.kind === 'actor' && hit.contact.kind).toBe('shield')
    expect(settled).toBeGreaterThan(0)
  })

  it('never offers a dead body as a candidate, including one the current frame killed once the index is reset', () => {
    const query = new ProjectileContactQuery(), from = new THREE.Vector3(0, 41, 0), to = new THREE.Vector3(20, 41, 0)
    const corpse = { ...contactBody(10), dead: true }, front = { ...contactBody(15), dead: false }, back = { ...contactBody(19.5), dead: false }
    const groups = [[corpse, front, back]]
    const index = new ProjectileTargetIndex<typeof front>()
    index.reset(groups)
    const admitted = (): unknown[] => {
      const seen: unknown[] = []
      query.find(from, to, { world: { kind: 'battle' as const, travelledDistance: 1 }, obstacles: [], targets: index,
        acceptsTarget: target => { seen.push(target); return true } })
      return seen
    }
    expect(admitted()).toEqual([front, back])
    // The hit kills `front`: no rebuild per kill, and the next frame's reset drops it.
    front.dead = true; index.updateTarget(front)
    index.reset(groups)
    expect(admitted()).toEqual([back])
  })
})
