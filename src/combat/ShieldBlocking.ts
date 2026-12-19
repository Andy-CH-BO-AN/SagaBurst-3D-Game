import * as THREE from 'three'
import { ARMORS } from '../rpg/ArmorDatabase'
import { FACTION_SHIELD_BANDS } from './FactionShieldGeometry'
import type { Mount } from '../world/Mount'
import { refreshWorldChains } from '../world/AnchoredWorldMatrix'

import { skillPercentEffect } from '../rpg/SkillManager'

export { SHIELD_CONFIG, weaponShieldImpact } from './ShieldImpact'
export function blockingReduction(level: number): number {
  return skillPercentEffect(level)
}
/** Battle-local state, deliberately excluded from inventory and Career saves. */
export class ShieldState {
  shieldImpactMax = 0
  shieldImpactRemaining = 0
  shieldRaised = false
  private id: string | null = null
  private readonly used = new Map<string, number>()
  get shieldBroken(): boolean { return this.shieldImpactMax > 0 && this.shieldImpactRemaining <= 0 }
  constructor(private readonly canUse: () => boolean = () => true) {}
  get active(): boolean { return this.canUse() && this.shieldImpactRemaining > 0 }
  equip(id: string | null): void {
    if (id === this.id) return
    if (this.id) this.used.set(this.id, this.shieldImpactRemaining)
    this.id = id
    this.shieldImpactMax = id && ARMORS[id] ? ARMORS[id].shieldImpactMax : 0
    this.shieldImpactRemaining = id ? this.used.get(id) ?? this.shieldImpactMax : 0
    this.shieldRaised = false
  }
  /** Co-op mirror: the peer's shield broke (or a new one is in hand). Only the shown state follows the peer. */
  adoptPeerBroken(broken: boolean): void {
    if (broken === this.shieldBroken || this.shieldImpactMax <= 0) return
    this.shieldImpactRemaining = broken ? 0 : this.shieldImpactMax
    if (broken) this.shieldRaised = false
  }
  reset(): void { this.used.clear(); this.shieldImpactRemaining = this.shieldImpactMax; this.shieldRaised = false }
  /** Instance transfer preserves damage to both the held shield and previously equipped shields. */
  captureDurability(): Readonly<Record<string, number>> {
    return { ...Object.fromEntries(this.used), ...(this.id ? { [this.id]: this.shieldImpactRemaining } : {}) }
  }
  restoreDurability(remaining: Readonly<Record<string, number>>): void {
    this.used.clear()
    for (const [id, value] of Object.entries(remaining)) {
      if (ARMORS[id] && Number.isFinite(value)) this.used.set(id, Math.max(0, Math.min(ARMORS[id].shieldImpactMax, value)))
    }
    this.shieldImpactRemaining = this.id ? this.used.get(this.id) ?? this.shieldImpactMax : 0
    this.shieldRaised = false
  }
  /**
   * `level` is the defender's Blocking; `penetration` is the attacker's Armor Break
   * fraction of the blocked share that still lands. Durability is consumed in full either way.
   */
  absorb(damage: number, impact: number, level = 0, penetration = 0): { damage: number; blockedImpact: number } {
    if (!this.active || !Number.isFinite(impact) || impact <= 0) return { damage, blockedImpact: 0 }
    const blockedImpact = Math.min(this.shieldImpactRemaining, impact)
    this.shieldImpactRemaining -= blockedImpact
    if (this.shieldBroken) this.shieldRaised = false
    const pierce = Math.min(1, Math.max(0, Number.isFinite(penetration) ? penetration : 0))
    return { damage: damage * (impact - blockedImpact * (1 - pierce)) / impact * (1 - blockingReduction(level)), blockedImpact }
  }
}

const AXES = ['x', 'y', 'z'] as const
export function segmentBoxTime(a: THREE.Vector3, b: THREE.Vector3, box: THREE.Box3): number {
  let enter = 0, leave = 1
  for (const axis of AXES) {
    const d = b[axis] - a[axis]
    if (Math.abs(d) < 1e-9) {
      if (a[axis] < box.min[axis] || a[axis] > box.max[axis]) return Infinity
    } else {
      const t1 = (box.min[axis] - a[axis]) / d, t2 = (box.max[axis] - a[axis]) / d
      enter = Math.max(enter, Math.min(t1, t2)); leave = Math.min(leave, Math.max(t1, t2))
      if (enter > leave) return Infinity
    }
  }
  return enter
}

/** Segment queries in an existing proxy's local space; rotation and scale follow the proxy. */
export class LocalBoxCollider {
  private readonly inverse = new THREE.Matrix4()
  private readonly a = new THREE.Vector3()
  private readonly b = new THREE.Vector3()
  constructor(private readonly proxy: THREE.Object3D, private readonly box: THREE.Box3) {}
  prepare(): void {
    this.proxy.updateWorldMatrix(true, false)
    this.inverse.copy(this.proxy.matrixWorld).invert()
  }
  preparedTime(from: THREE.Vector3, to: THREE.Vector3): number {
    this.a.copy(from).applyMatrix4(this.inverse)
    this.b.copy(to).applyMatrix4(this.inverse)
    return segmentBoxTime(this.a, this.b, this.box)
  }
}

// Measured 1.10m shield face, tapered bands exclude the pointed corners and rear grip.
const PALADIN_BANDS = [
  [-.54, -.45, .07], [-.45, -.35, .13], [-.35, -.25, .19], [-.25, -.15, .215],
  [-.15, -.05, .25], [-.05, .05, .255], [.05, .15, .26], [.15, .25, .295],
  [.25, .35, .31], [.35, .45, .195], [.45, .53, .055],
].map(([bottom, top, halfWidth]) => new THREE.Box3(
  new THREE.Vector3(-halfWidth, bottom, .13), new THREE.Vector3(halfWidth, top, .30)))

// Original Laurelguard 1.20m silhouette, conservatively inset by >=1mm per slice.
// Depth follows each curved slice; central rear cutoff excludes the runtime grip.
// Bounds were measured offline, never from GLB triangles during combat.
const COMMANDER_BANDS = [
  [-0.590, -0.560, 0.004, -0.086, -0.021],
  [-0.560, -0.520, 0.023, -0.090, -0.009],
  [-0.520, -0.460, 0.048, -0.091, 0.005],
  [-0.460, -0.400, 0.080, -0.088, 0.023],
  [-0.400, -0.340, 0.109, -0.084, 0.053],
  [-0.340, -0.280, 0.137, -0.078, 0.055],
  [-0.280, -0.220, 0.163, -0.074, 0.064],
  [-0.220, -0.160, 0.186, -0.073, 0.074],
  [-0.160, -0.100, 0.207, -0.050, 0.085],
  [-0.100, -0.040, 0.226, -0.050, 0.103],
  [-0.040, 0.020, 0.243, -0.050, 0.109],
  [0.020, 0.080, 0.252, -0.050, 0.148],
  [0.080, 0.140, 0.261, -0.050, 0.157],
  [0.140, 0.200, 0.270, -0.088, 0.154],
  [0.200, 0.260, 0.278, -0.091, 0.107],
  [0.260, 0.320, 0.284, -0.095, 0.106],
  [0.320, 0.380, 0.283, -0.098, 0.088],
  [0.380, 0.440, 0.277, -0.101, 0.075],
  [0.440, 0.460, 0.275, -0.102, 0.060],
  [0.460, 0.475, 0.200, -0.099, 0.056],
  [0.475, 0.500, 0.133, -0.066, 0.059],
  [0.500, 0.530, 0.081, -0.054, 0.056],
  [0.530, 0.560, 0.039, -0.053, 0.038],
  [0.560, 0.590, 0.008, -0.050, 0.023],
].map(([bottom, top, halfWidth, back, front]) => new THREE.Box3(
  new THREE.Vector3(-halfWidth, bottom, back), new THREE.Vector3(halfWidth, top, front)))

const factionShieldBands = new Map(Object.entries(FACTION_SHIELD_BANDS).map(([id, slices]) => [id,
  slices.map(([bottom, top, halfWidth, back, front]) => new THREE.Box3(
    new THREE.Vector3(-halfWidth, bottom, back), new THREE.Vector3(halfWidth, top, front))),
]))

/** OBB in shield model space. Never reads triangles or traverses meshes. */
export class ShieldCollider {
  private readonly inverse = new THREE.Matrix4()
  private readonly a = new THREE.Vector3()
  private readonly b = new THREE.Vector3()
  private readonly box = new THREE.Box3()
  private bands: readonly THREE.Box3[] | undefined
  constructor(private readonly pivot: THREE.Object3D, private readonly state: ShieldState,
    private readonly visibilityAllowed: () => boolean = () => true,
    private readonly anchorObject: THREE.Object3D = pivot) {}
  /** What a projectile stuck in this shield rides: the pivot, or a frame that moves with the shield model. */
  get anchor(): THREE.Object3D { return this.anchorObject }
  setModel(id: string | null): void {
    const factionBands = factionShieldBands.get(id ?? '')
    if (factionBands) {
      this.bands = factionBands
      this.box.makeEmpty()
      for (const band of factionBands) this.box.union(band)
      return
    }
    this.bands = id === 'commander_shield_t5' ? COMMANDER_BANDS : id === 'paladin_shield_t4' ? PALADIN_BANDS : undefined
    if (id === 'commander_shield_t5') this.box.set(this.a.set(-.288, -.6, -.102), this.b.set(.288, .6, .157))
    else if (id === 'paladin_shield_t4') this.box.set(this.a.set(-.334, -.55, .123), this.b.set(.334, .55, .301))
    else if (id?.startsWith('scutum')) this.box.set(this.a.set(-.31, -.51, -.01), this.b.set(.31, .51, .25))
    else this.box.set(this.a.set(-.43, -.43, .12), this.b.set(.43, .43, .28))
  }
  time(from: THREE.Vector3, to: THREE.Vector3): number {
    if (!this.state.active || !this.visibilityAllowed()) return Infinity
    this.prepare()
    return this.preparedTime(from, to)
  }
  prepare(): void {
    if (!this.state.active || !this.visibilityAllowed()) return
    this.pivot.updateWorldMatrix(true, false)
    this.inverse.copy(this.pivot.matrixWorld).invert()
  }
  preparedTime(from: THREE.Vector3, to: THREE.Vector3): number {
    if (!this.state.active || !this.visibilityAllowed()) return Infinity
    this.a.copy(from).applyMatrix4(this.inverse); this.b.copy(to).applyMatrix4(this.inverse)
    const broad = segmentBoxTime(this.a, this.b, this.box)
    if (!this.bands || !Number.isFinite(broad)) return broad
    let contact = Infinity
    for (const band of this.bands) contact = Math.min(contact, segmentBoxTime(this.a, this.b, band))
    return contact
  }
  refreshVisibility(): void { this.pivot.visible = this.visibilityAllowed() && !this.state.shieldBroken }
}

export interface PhysicalCombatTarget {
  group: THREE.Object3D
  combatPosition: THREE.Vector3
  isMounted: boolean
  bodyBaseOffset?: number
  bodyHitNodes?: readonly THREE.Object3D[]
  /** Skull-base bone; projectile headshots are measured from it so each body's real height counts. */
  headHitNode?: THREE.Object3D
  /** Called before the bones are measured: an unseen body may be behind its own animation clock. */
  settlePose?(): void
  shield?: ShieldState
  shieldCollider?: ShieldCollider
  mount?: Mount | null
  currentMount?: Mount | null
  mountCollider?: LocalBoxCollider
}
export interface CombatContact {
  kind: 'shield' | 'body' | 'mount'; time: number; mount?: Mount; target?: PhysicalCombatTarget; attackSource?: 'xongkoro' | 'unarmed'
  /** Set only by projectile queries: the body contact landed in the head band. */
  headshot?: boolean
}
/** Without a head bone: head band of the 1.8 m body box, measured from the standing or seated base. */
export const HEADSHOT_MIN_HEIGHT = 1.5
/** A contact this far below the skull-base bone (jaw) still counts as the head. */
export const HEADSHOT_BELOW_HEAD_BONE = 0.06
/** Skull and helmet reach this far above the skull-base bone; higher contacts are empty air. */
export const HEADSHOT_ABOVE_HEAD_BONE = 0.32
const headPoint = new THREE.Vector3()
/** A head bone never shrinks the body box below this (a body knocked flat still has a torso). */
const BODY_MIN_HEIGHT = 0.4
export function isHeadshotContact(target: PhysicalCombatTarget, pointY: number): boolean {
  if (target.mountCollider || (target.mount ?? target.currentMount)?.isFlyingMount) return false
  const head = target.headHitNode
  if (!head) return pointY - target.group.position.y - (target.bodyBaseOffset ?? 0) >= HEADSHOT_MIN_HEIGHT
  target.settlePose?.()
  // Once per landed shot: the posed bone, so a tall Viking, a short Roman and a seated rider each use their own head.
  head.updateWorldMatrix(true, false)
  const headY = headPoint.setFromMatrixPosition(head.matrixWorld).y
  return pointY >= headY - HEADSHOT_BELOW_HEAD_BONE && pointY <= headY + HEADSHOT_ABOVE_HEAD_BONE
}
const bodyBox = new THREE.Box3()
const bodyInverse = new THREE.Matrix4()
const bodyFrom = new THREE.Vector3()
const bodyTo = new THREE.Vector3()
// Shared synchronous scratch: sampled once per target query, not once per blade point.
const limbCenters = Array.from({ length: 6 }, () => new THREE.Vector3())
let limbCount = 0
const chainNodes: THREE.Object3D[] = []
/** World Y of the prepared target's skull-base bone; NaN when it has none. */
let preparedHeadY = NaN
let preparedMount: Mount | null = null
function prepareTarget(target: PhysicalCombatTarget): void {
  target.settlePose?.()
  limbCount = Math.min(limbCenters.length, target.bodyHitNodes?.length ?? 0)
  const head = target.headHitNode
  let chainCount = 0
  for (let i = 0; i < limbCount; i++) chainNodes[chainCount++] = target.bodyHitNodes![i]
  if (head) chainNodes[chainCount++] = head
  // Same matrices as one getWorldPosition per node; the shared ancestors are refreshed once.
  if (chainCount > 0) refreshWorldChains(chainNodes, chainCount)
  for (let i = 0; i < chainCount; i++) chainNodes[i] = undefined!
  for (let i = 0; i < limbCount; i++) limbCenters[i].setFromMatrixPosition(target.bodyHitNodes![i].matrixWorld)
  preparedHeadY = head ? head.matrixWorld.elements[13] : NaN
  target.shieldCollider?.prepare()
  preparedMount = target.mountCollider ? target as Mount
    : target.isMounted ? target.mount ?? target.currentMount ?? null : null
  if (preparedMount?.dead || preparedMount?.disposed) preparedMount = null
  preparedMount?.mountCollider.prepare()
}
function segmentSphereTime(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, radius: number): number {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
  const ox = a.x - c.x, oy = a.y - c.y, oz = a.z - c.z
  const near = ox * ox + oy * oy + oz * oz - radius * radius
  if (near <= 0) return 0
  const len = dx * dx + dy * dy + dz * dz
  if (len < 1e-12) return Infinity
  const dot = ox * dx + oy * dy + oz * dz, disc = dot * dot - len * near
  if (disc < 0) return Infinity
  const t = (-dot - Math.sqrt(disc)) / len
  return t >= 0 && t <= 1 ? t : Infinity
}
function bodyTime(target: PhysicalCombatTarget, from: THREE.Vector3, to: THREE.Vector3): number {
  if (target.mountCollider) return Infinity
  const p = target.group.position, base = p.y + (target.bodyBaseOffset ?? 0)
  let time: number
  if ((target.mount ?? target.currentMount)?.isFlyingMount) {
    target.group.updateWorldMatrix(true, false)
    bodyInverse.copy(target.group.matrixWorld).invert()
    bodyBox.min.set(-.3, (target.bodyBaseOffset ?? 0) + .06, -.3)
    bodyBox.max.set(.3, (target.bodyBaseOffset ?? 0) + 1.8, .3)
    time = segmentBoxTime(bodyFrom.copy(from).applyMatrix4(bodyInverse), bodyTo.copy(to).applyMatrix4(bodyInverse), bodyBox)
  } else {
    // The box ends at the skull top, so a 2 m hero's head is hittable and a seated rider's box
    // does not reach a metre of empty air above it. Bodies without a head bone keep 1.8 m.
    const top = Number.isFinite(preparedHeadY) ? Math.max(base + BODY_MIN_HEIGHT, preparedHeadY + HEADSHOT_ABOVE_HEAD_BONE) : base + 1.8
    bodyBox.min.set(p.x - .3, base + .06, p.z - .3)
    bodyBox.max.set(p.x + .3, top, p.z + .3)
    time = segmentBoxTime(from, to, bodyBox)
  }
  // Small bone-following primitives include outstretched arms/hands and moving feet.
  for (let i = 0; i < limbCount; i++) time = Math.min(time, segmentSphereTime(from, to, limbCenters[i], .12))
  return time
}
/** First contact only; a tie belongs to body, never magical shield mitigation. */
export function traceCombatSegment(target: PhysicalCombatTarget, from: THREE.Vector3, to: THREE.Vector3, out: CombatContact, prepared = false): boolean {
  if (!prepared) prepareTarget(target)
  const body = bodyTime(target, from, to), shield = target.shieldCollider?.preparedTime(from, to) ?? Infinity
  const mount = preparedMount?.mountCollider.preparedTime(from, to) ?? Infinity
  out.time = Math.min(body, shield, mount)
  out.kind = mount < body && mount <= shield ? 'mount' : shield < body ? 'shield' : 'body'
  out.mount = out.kind === 'mount' ? preparedMount ?? undefined : undefined
  out.target = target
  out.attackSource = undefined
  out.headshot = undefined
  return Number.isFinite(out.time)
}

/** Retained blade endpoints. Query only the existing nearby combat candidates. */
export class WeaponSweep {
  readonly contact: CombatContact = { kind: 'body', time: Infinity }
  private readonly previousGrip = new THREE.Vector3()
  private readonly previousTip = new THREE.Vector3()
  private readonly grip = new THREE.Vector3()
  private readonly tip = new THREE.Vector3()
  private readonly from = new THREE.Vector3()
  private readonly to = new THREE.Vector3()
  private readonly candidate: CombatContact = { kind: 'body', time: Infinity }
  private readonly best: CombatContact = { kind: 'body', time: Infinity }
  private ready = false
  capture(grip: THREE.Vector3, tip: THREE.Vector3): void {
    this.previousGrip.copy(this.ready ? this.grip : grip); this.previousTip.copy(this.ready ? this.tip : tip)
    this.grip.copy(grip); this.tip.copy(tip); this.ready = true
  }
  reset(): void { this.ready = false }
  trace(target: PhysicalCombatTarget): CombatContact | undefined {
    if (!this.ready) return undefined
    prepareTarget(target)
    this.contact.time = Infinity
    const samples = Math.min(64, Math.max(8, Math.ceil(this.grip.distanceTo(this.tip) / .08)))
    for (let i = 0; i <= samples; i++) {
      this.from.lerpVectors(this.previousGrip, this.previousTip, i / samples)
      this.to.lerpVectors(this.grip, this.tip, i / samples)
      if (traceCombatSegment(target, this.from, this.to, this.candidate, true) && this.candidate.time < this.contact.time) {
        this.contact.kind = this.candidate.kind; this.contact.time = this.candidate.time
        this.contact.mount = this.candidate.mount
        this.contact.target = this.candidate.target
      }
    }
    if (Number.isFinite(this.contact.time)) return this.contact
    return traceCombatSegment(target, this.grip, this.tip, this.contact, true) ? this.contact : undefined
  }
  /** One consumed attack: compare the intended bodies with every nearby independent mount. */
  traceFirst(targets: readonly PhysicalCombatTarget[], mounts: readonly Mount[] = [], ownMount?: Mount | null): CombatContact | undefined {
    this.best.time = Infinity
    for (const target of targets) {
      const contact = this.trace(target)
      if (contact && contact.time < this.best.time) Object.assign(this.best, contact)
    }
    for (const mount of mounts) {
      if (mount.dead || mount.disposed || mount === ownMount
        || mount.riderNpc && targets.includes(mount.riderNpc)
        || mount.riderPlayer && targets.includes(mount.riderPlayer)) continue
      const contact = this.trace(mount)
      if (contact && contact.time < this.best.time) Object.assign(this.best, contact)
    }
    if (!Number.isFinite(this.best.time)) return undefined
    Object.assign(this.contact, this.best)
    return this.contact
  }
}
