/**
 * Wire format shared by host and guest. Control messages are JSON; the 20 Hz
 * world snapshot is binary so a few hundred actors stay well under LAN budgets.
 */
import type { CombatAction } from '../world/CharacterCombatAnimator'
import type { AllegianceRimAttitude } from '../rendering/AllegianceRimLight'
import type { BattleShieldPose } from '../battle/BattleFormation'

export const COOP_PROTOCOL_VERSION = 3
export const COOP_SNAPSHOT_HZ = 20
export const COOP_NO_ID = 0xffff

/** Animator actions in a fixed order; index is the wire value. */
export const COOP_ACTIONS: readonly CombatAction[] = [
  'idle', 'daggerSlash', 'swordSlash', 'axeAttack1H', 'axeAttack2H', 'greatswordSlash',
  'bowAim', 'bowRelease', 'pilumThrow', 'lanceThrust', 'mountedLance', 'punchCombo', 'punchRight',
]
const ACTION_INDEX = new Map(COOP_ACTIONS.map((action, index) => [action, index]))
export function encodeAction(action: CombatAction): number { return ACTION_INDEX.get(action) ?? 0 }
export function decodeAction(value: number): CombatAction { return COOP_ACTIONS[value] ?? 'idle' }

export const ACTOR_DEAD = 1, ACTOR_RANGED = 2, ACTOR_SHIELD = 4, ACTOR_SPRINT = 8, ACTOR_HIDDEN = 16
/** Players only: weapons put away (an NPC's own visibility rules apply otherwise). */
export const ACTOR_MELEE_STOWED = 32, ACTOR_SHIELD_STOWED = 64
/** Town civilians only: armed for battle (a civilian at peace carries no weapons). */
export const ACTOR_TOWN_ARMED = 128
/**
 * Bits 8–10 of an actor's flags: the battle-formation shield pose (testudo roof, crouched front rank…).
 * Without it a mirror only knows "shield raised" and a standing testudo shows plain guards.
 */
const ACTOR_SHIELD_POSE_SHIFT = 8, ACTOR_SHIELD_POSE_MASK = 0b111 << ACTOR_SHIELD_POSE_SHIFT
const SHIELD_POSES: readonly BattleShieldPose[] = ['crouchFront', 'front', 'frontHigh', 'overhead']
export function encodeShieldPoseFlags(pose: BattleShieldPose | null): number {
  const index = pose ? SHIELD_POSES.indexOf(pose) : -1
  return index < 0 ? 0 : (index + 1) << ACTOR_SHIELD_POSE_SHIFT
}
export function decodeShieldPoseFlags(flags: number): BattleShieldPose | null {
  return SHIELD_POSES[((flags & ACTOR_SHIELD_POSE_MASK) >> ACTOR_SHIELD_POSE_SHIFT) - 1] ?? null
}
/** Bit 11: the actor's shield took its last impact and is gone; its mirror must drop it too. */
export const ACTOR_SHIELD_BROKEN = 1 << 11
export const MOUNT_DEAD = 1, MOUNT_AIRBORNE = 2, MOUNT_HIDDEN = 4

export interface CoopActorFrame {
  id: number
  x: number; y: number; z: number
  yaw: number
  speed: number
  action: CombatAction
  flags: number
  /** 0..1 bow draw while aiming. */
  draw: number
  hp: number
  /** COOP_NO_ID when on foot. */
  mountId: number
}

export interface CoopMountFrame {
  id: number
  x: number; y: number; z: number
  yaw: number
  pitch: number
  speed: number
  flags: number
  hp: number
}

export interface CoopSnapshot {
  time: number
  guestHp: number
  guestMaxHp: number
  actors: CoopActorFrame[]
  mounts: CoopMountFrame[]
}

const SNAPSHOT_TAG = 1
const HEADER_BYTES = 1 + 4 + 4 + 4 + 2 + 2
const ACTOR_BYTES = 2 + 12 + 2 + 2 + 1 + 2 + 1 + 2 + 2
const MOUNT_BYTES = 2 + 12 + 2 + 2 + 2 + 1 + 2
const ANGLE_SCALE = 10000

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}
const clampU16 = (value: number): number => Math.max(0, Math.min(0xffff, Math.round(value)))
const angleI16 = (angle: number): number => Math.round(wrapAngle(Number.isFinite(angle) ? angle : 0) * ANGLE_SCALE)

export function encodeSnapshot(snapshot: CoopSnapshot): Uint8Array {
  const bytes = new Uint8Array(HEADER_BYTES + snapshot.actors.length * ACTOR_BYTES + snapshot.mounts.length * MOUNT_BYTES)
  const view = new DataView(bytes.buffer)
  let o = 0
  view.setUint8(o, SNAPSHOT_TAG); o += 1
  view.setFloat32(o, snapshot.time, true); o += 4
  view.setFloat32(o, snapshot.guestHp, true); o += 4
  view.setFloat32(o, snapshot.guestMaxHp, true); o += 4
  view.setUint16(o, snapshot.actors.length, true); o += 2
  view.setUint16(o, snapshot.mounts.length, true); o += 2
  for (const a of snapshot.actors) {
    view.setUint16(o, a.id, true); o += 2
    view.setFloat32(o, a.x, true); view.setFloat32(o + 4, a.y, true); view.setFloat32(o + 8, a.z, true); o += 12
    view.setInt16(o, angleI16(a.yaw), true); o += 2
    view.setUint16(o, clampU16(a.speed * 100), true); o += 2
    view.setUint8(o, encodeAction(a.action)); o += 1
    view.setUint16(o, a.flags & 0xffff, true); o += 2
    view.setUint8(o, Math.max(0, Math.min(255, Math.round(a.draw * 255)))); o += 1
    view.setUint16(o, clampU16(a.hp * 10), true); o += 2
    view.setUint16(o, a.mountId, true); o += 2
  }
  for (const m of snapshot.mounts) {
    view.setUint16(o, m.id, true); o += 2
    view.setFloat32(o, m.x, true); view.setFloat32(o + 4, m.y, true); view.setFloat32(o + 8, m.z, true); o += 12
    view.setInt16(o, angleI16(m.yaw), true); o += 2
    view.setInt16(o, angleI16(m.pitch), true); o += 2
    view.setUint16(o, clampU16(m.speed * 100), true); o += 2
    view.setUint8(o, m.flags & 0xff); o += 1
    view.setUint16(o, clampU16(m.hp * 10), true); o += 2
  }
  return bytes
}

/** Returns null for any frame that is not a complete snapshot. */
export function decodeSnapshot(bytes: Uint8Array): CoopSnapshot | null {
  if (bytes.byteLength < HEADER_BYTES) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let o = 0
  if (view.getUint8(o) !== SNAPSHOT_TAG) return null
  o += 1
  const time = view.getFloat32(o, true); o += 4
  const guestHp = view.getFloat32(o, true); o += 4
  const guestMaxHp = view.getFloat32(o, true); o += 4
  const actorCount = view.getUint16(o, true); o += 2
  const mountCount = view.getUint16(o, true); o += 2
  if (bytes.byteLength !== HEADER_BYTES + actorCount * ACTOR_BYTES + mountCount * MOUNT_BYTES) return null
  const actors: CoopActorFrame[] = []
  for (let i = 0; i < actorCount; i++) {
    const id = view.getUint16(o, true); o += 2
    const x = view.getFloat32(o, true), y = view.getFloat32(o + 4, true), z = view.getFloat32(o + 8, true); o += 12
    const yaw = view.getInt16(o, true) / ANGLE_SCALE; o += 2
    const speed = view.getUint16(o, true) / 100; o += 2
    const action = decodeAction(view.getUint8(o)); o += 1
    const flags = view.getUint16(o, true); o += 2
    const draw = view.getUint8(o) / 255; o += 1
    const hp = view.getUint16(o, true) / 10; o += 2
    const mountId = view.getUint16(o, true); o += 2
    actors.push({ id, x, y, z, yaw, speed, action, flags, draw, hp, mountId })
  }
  const mounts: CoopMountFrame[] = []
  for (let i = 0; i < mountCount; i++) {
    const id = view.getUint16(o, true); o += 2
    const x = view.getFloat32(o, true), y = view.getFloat32(o + 4, true), z = view.getFloat32(o + 8, true); o += 12
    const yaw = view.getInt16(o, true) / ANGLE_SCALE; o += 2
    const pitch = view.getInt16(o, true) / ANGLE_SCALE; o += 2
    const speed = view.getUint16(o, true) / 100; o += 2
    const flags = view.getUint8(o); o += 1
    const hp = view.getUint16(o, true) / 10; o += 2
    mounts.push({ id, x, y, z, yaw, pitch, speed, flags, hp })
  }
  return { time, guestHp, guestMaxHp, actors, mounts }
}

/**
 * Allegiance rim attitude of a host actor as the host's rules see it (Town retaliation, Duel,
 * ownership, the four-gate siege). The guest only shows it; its own AI and hits never read it.
 * Sent as a JSON `rim` message of `[wireId, code]` pairs when it changes, not in every snapshot.
 */
const RIM_ATTITUDES: readonly AllegianceRimAttitude[] = ['neutral', 'ally', 'hostile']
export type CoopRimUpdate = [id: number, code: number]
export function encodeRimAttitude(attitude: AllegianceRimAttitude): number { return RIM_ATTITUDES.indexOf(attitude) }
/** Valid `[id, attitude]` pairs of a `rim` message; anything malformed is dropped. */
export function parseCoopRimUpdates(value: unknown): Array<[number, AllegianceRimAttitude]> {
  if (!Array.isArray(value)) return []
  const updates: Array<[number, AllegianceRimAttitude]> = []
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 2) continue
    const [id, code] = entry
    const attitude = Number.isInteger(code) ? RIM_ATTITUDES[code as number] : undefined
    if (Number.isInteger(id) && id > 0 && id < COOP_NO_ID && attitude) updates.push([id as number, attitude])
  }
  return updates
}

/**
 * Whether the host spares a world actor from the guest's own hits (1) or not (0). Sent as a JSON
 * `spare` message of `[wireId, flag]` pairs when it changes; an actor never named is not spared.
 */
export type CoopSpareUpdate = [id: number, spare: number]
/** Valid `[id, flag]` pairs of a `spare` message; anything malformed is dropped. */
export function parseCoopSpareUpdates(value: unknown): CoopSpareUpdate[] {
  if (!Array.isArray(value)) return []
  const updates: CoopSpareUpdate[] = []
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 2) continue
    const [id, spare] = entry
    if (Number.isInteger(id) && id > 0 && id < COOP_NO_ID && (spare === 0 || spare === 1)) updates.push([id as number, spare])
  }
  return updates
}

/** Shortest signed turn from `from` to `to`. */
export function angleDelta(from: number, to: number): number {
  return wrapAngle(to - from)
}

/** Allocates small integer wire IDs per object, reusing none within a session. */
export class CoopIdRegistry<T extends object> {
  private readonly ids = new WeakMap<T, number>()
  private next = 1

  idOf(item: T): number | undefined { return this.ids.get(item) }

  ensure(item: T): { id: number; created: boolean } {
    const existing = this.ids.get(item)
    if (existing !== undefined) return { id: existing, created: false }
    // 0xffff is the "no id" marker; the wire field is u16.
    if (this.next >= COOP_NO_ID) this.next = 1
    const id = this.next++
    this.ids.set(item, id)
    return { id, created: true }
  }
}
