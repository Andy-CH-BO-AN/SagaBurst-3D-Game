/**
 * HeldItemDrop.ts
 * Presentation only: when a humanoid dies, the meshes it holds (weapon, shield, bow) leave
 * the hands and fall flat on the ground beside the body; respawn puts them back.
 *
 * The hand pivots stay where they are, because the combat animator and attachment code
 * write their transforms every frame. Only their children move, into a holder that the
 * drop owns under the actor root. Nothing is cloned or disposed: the meshes are the
 * actor's own, with shared geometry and materials.
 */
import * as THREE from 'three'

/** Weapons hit the ground well before the corpse settles and freezes its matrices. */
export const HELD_ITEM_DROP_SECONDS = 0.4
/** Lift above the ground so a flat item does not z-fight the terrain. */
const REST_LIFT = 0.015

const corner = new THREE.Vector3()
const pose = new THREE.Matrix4()
const turn = new THREE.Quaternion()
const thin = new THREE.Vector3()
const UP = new THREE.Vector3(0, 1, 0)
const DOWN = new THREE.Vector3(0, -1, 0)

/**
 * Resting pose for an item whose own-frame bounds are `bounds`, currently at
 * `position`/`quaternion`/`scale` in a frame whose ground is y = `groundY`: its thinnest
 * axis turns vertical (a blade or shield lies on its face) by the smallest rotation,
 * and its lowest point lands on the ground.
 */
export function restingPose(bounds: THREE.Box3, position: THREE.Vector3, quaternion: THREE.Quaternion, scale: THREE.Vector3,
  groundY: number, outPosition: THREE.Vector3, outQuaternion: THREE.Quaternion): void {
  const size = bounds.getSize(corner)
  const sx = Math.abs(size.x * scale.x), sy = Math.abs(size.y * scale.y), sz = Math.abs(size.z * scale.z)
  thin.set(sx <= sy && sx <= sz ? 1 : 0, sy < sx && sy <= sz ? 1 : 0, sz < sx && sz < sy ? 1 : 0).applyQuaternion(quaternion)
  turn.setFromUnitVectors(thin, thin.y >= 0 ? UP : DOWN)
  outQuaternion.copy(quaternion).premultiply(turn)
  pose.compose(position, outQuaternion, scale)
  let lowest = Infinity
  for (let index = 0; index < 8; index++) {
    corner.set(index & 1 ? bounds.max.x : bounds.min.x, index & 2 ? bounds.max.y : bounds.min.y, index & 4 ? bounds.max.z : bounds.min.z)
    lowest = Math.min(lowest, corner.applyMatrix4(pose).y)
  }
  outPosition.copy(position)
  if (Number.isFinite(lowest)) outPosition.y += groundY + REST_LIFT - lowest
}

const inverse = new THREE.Matrix4()
const relative = new THREE.Matrix4()
const box = new THREE.Box3()

/** Bounds of the visible meshes under `root`, in `root`'s own frame. */
function ownBounds(root: THREE.Object3D, out: THREE.Box3): THREE.Box3 {
  out.makeEmpty()
  root.updateWorldMatrix(true, true)
  inverse.copy(root.matrixWorld).invert()
  root.traverseVisible(object => {
    const geometry = (object as THREE.Mesh).isMesh ? (object as THREE.Mesh).geometry : undefined
    if (!geometry) return
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    out.union(box.copy(geometry.boundingBox!).applyMatrix4(relative.multiplyMatrices(inverse, object.matrixWorld)))
  })
  return out
}

/** Half the width of a lying body: a dropped item's near edge stays at least this far from its spine. */
const BODY_HALF_WIDTH = 0.24

/** A lying body reaches about this far from its pelvis, to the head one way and the feet the other. */
const BODY_HALF_LENGTH = 1

/**
 * Horizontal shift (x, z) that moves an item resting at `rest` off a body lying through
 * `pelvis` along unit `axis` (all in the root frame). `corners` are the item's bound corners
 * relative to `rest`. Items past the head or feet, or already clear, stay put.
 */
export function clearOfBody(rest: THREE.Vector3, corners: readonly THREE.Vector3[], pelvis: THREE.Vector3, axisX: number, axisZ: number, out: THREE.Vector3): THREE.Vector3 {
  out.set(0, 0, 0)
  const rx = rest.x - pelvis.x, rz = rest.z - pelvis.z
  const along = rx * axisX + rz * axisZ
  if (Math.abs(along) > BODY_HALF_LENGTH) return out
  let nx = rx - along * axisX, nz = rz - along * axisZ
  const off = Math.hypot(nx, nz)
  // Straight on the spine: go to the body's left.
  if (off < 1e-3) { nx = -axisZ; nz = axisX } else { nx /= off; nz /= off }
  let near = Infinity
  for (const c of corners) near = Math.min(near, c.x * nx + c.z * nz)
  const push = BODY_HALF_WIDTH - (off + near)
  if (push > 0) out.set(nx * push, 0, nz * push)
  return out
}

interface Dropped {
  readonly pivot: THREE.Object3D
  readonly children: THREE.Object3D[]
  readonly holder: THREE.Group
  readonly fromPosition: THREE.Vector3
  readonly fromQuaternion: THREE.Quaternion
  readonly toPosition: THREE.Vector3
  readonly toQuaternion: THREE.Quaternion
  /** Bound corners at rest, relative to `toPosition`, in the root frame. */
  readonly corners: THREE.Vector3[]
}

const shift = new THREE.Vector3()
const target = new THREE.Vector3()
const hips = new THREE.Vector3()
const chest = new THREE.Vector3()

export class HeldItemDrop {
  private readonly dropped: Dropped[] = []
  private age = Infinity
  private root: THREE.Object3D | null = null
  private body: readonly [pelvis: THREE.Object3D, chest: THREE.Object3D] | null = null

  get active(): boolean { return this.dropped.length > 0 }

  /**
   * Drops the contents of every visible pivot in `pivots` onto the ground under `root`
   * (y = 0 in `root`'s frame, the actor's feet). `body` (pelvis and chest bones) shows where
   * the corpse lies; items land beside it, not under it.
   */
  drop(root: THREE.Object3D, pivots: readonly THREE.Object3D[], body?: readonly [pelvis: THREE.Object3D, chest: THREE.Object3D]): void {
    this.restore()
    this.root = root
    this.body = body ?? null
    for (const pivot of pivots) {
      if (!pivot.visible || !pivot.parent || pivot.children.length === 0) continue
      const bounds = ownBounds(pivot, new THREE.Box3())
      if (bounds.isEmpty()) continue
      const holder = new THREE.Group()
      holder.name = `dropped-${pivot.name || 'item'}`
      holder.userData.ignoreAimRaycast = true
      root.add(holder)
      // Holder takes the pivot's pose in the root frame; children keep their local transforms.
      root.updateWorldMatrix(true, false)
      relative.copy(root.matrixWorld).invert().multiply(pivot.matrixWorld)
      relative.decompose(holder.position, holder.quaternion, holder.scale)
      const children = [...pivot.children]
      for (const child of children) holder.add(child)
      const toPosition = new THREE.Vector3()
      const toQuaternion = new THREE.Quaternion()
      restingPose(bounds, holder.position, holder.quaternion, holder.scale, 0, toPosition, toQuaternion)
      relative.makeRotationFromQuaternion(toQuaternion).scale(holder.scale)
      const corners = Array.from({ length: 8 }, (_, index) => new THREE.Vector3(
        index & 1 ? bounds.max.x : bounds.min.x, index & 2 ? bounds.max.y : bounds.min.y, index & 4 ? bounds.max.z : bounds.min.z,
      ).applyMatrix4(relative))
      this.dropped.push({ pivot, children, holder, fromPosition: holder.position.clone(), fromQuaternion: holder.quaternion.clone(), toPosition, toQuaternion, corners })
    }
    this.age = this.dropped.length ? 0 : Infinity
  }

  update(dt: number): void {
    if (this.age >= HELD_ITEM_DROP_SECONDS) return
    this.age = Math.min(HELD_ITEM_DROP_SECONDS, this.age + Math.max(0, dt))
    const t = this.age / HELD_ITEM_DROP_SECONDS
    // Falls under gravity, tips over a little sooner.
    const fall = t * t
    const tip = 1 - (1 - t) * (1 - t)
    // Pelvis to chest is the body's line once it tips over (its death turn ends at 0.3 s).
    let axisX = 0, axisZ = 0
    if (this.body && this.root) {
      this.root.worldToLocal(this.body[0].getWorldPosition(hips))
      this.root.worldToLocal(this.body[1].getWorldPosition(chest))
      const dx = chest.x - hips.x, dz = chest.z - hips.z, length = Math.hypot(dx, dz)
      if (length > 0.08) { axisX = dx / length; axisZ = dz / length }
    }
    for (const item of this.dropped) {
      target.copy(item.toPosition)
      if (axisX || axisZ) target.add(clearOfBody(item.toPosition, item.corners, hips, axisX, axisZ, shift))
      item.holder.position.lerpVectors(item.fromPosition, target, fall)
      item.holder.quaternion.slerpQuaternions(item.fromQuaternion, item.toQuaternion, tip)
    }
  }

  /** Puts every dropped item back on its pivot, as it was held. */
  restore(): void {
    for (const item of this.dropped) {
      for (const child of item.children) if (child.parent === item.holder) item.pivot.add(child)
      item.holder.removeFromParent()
    }
    this.dropped.length = 0
    this.age = Infinity
    this.root = this.body = null
  }
}
