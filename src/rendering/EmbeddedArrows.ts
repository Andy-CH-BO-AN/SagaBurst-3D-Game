/**
 * EmbeddedArrows.ts
 * Arrows and pila left stuck in the shield, body or mount they hit. Presentation only:
 * the gameplay projectile is already spent and damage is settled. Each embed rides an
 * anchor object (shield pivot, limb or torso bone, mount root) at the pose it had on
 * contact, so it follows blocks, swings and the death fall.
 *
 * One InstancedMesh per projectile part, sharing the live projectiles' geometry and
 * materials, with a fixed capacity: the oldest embed makes room for a new one.
 */
import * as THREE from 'three'
import type { CombatContact, PhysicalCombatTarget } from '../combat/ShieldBlocking'
import type { ProjectileInstancePart } from '../world/ProjectileInstanceBatch'

export type EmbeddedProjectileKind = 'arrow' | 'pilum'

/** Embeds live this long, then vanish; a hidden anchor (despawned corpse) hides them sooner. */
export const EMBEDDED_ARROW_SECONDS = 10
export const EMBEDDED_ARROW_CAPACITY = 48
/** A body hit this close to a limb rides that limb; otherwise the torso. */
const LIMB_ANCHOR_RADIUS = 0.14
/** How far the tip sinks past the contact point. */
const SHIELD_DEPTH = 0.05
const BODY_DEPTH = 0.1

export interface EmbedTarget extends Pick<PhysicalCombatTarget, 'group' | 'bodyHitNodes' | 'shieldCollider'> {
  /** Upper torso bone; body hits away from a limb ride it so they fall with the body. */
  readonly torsoAnchor?: THREE.Object3D
}

const scratch = new THREE.Vector3()

/** The actor root whose visibility shows or hides an embed (bones and LOD levels toggle their own flags). */
export function embedRootFor(target: EmbedTarget, contact: Pick<CombatContact, 'kind' | 'mount'>): THREE.Object3D {
  return contact.kind === 'mount' && contact.mount ? contact.mount.group : target.group
}

/** The object an arrow that struck `target` at `point` should stay attached to. */
export function embedAnchorFor(target: EmbedTarget, contact: Pick<CombatContact, 'kind' | 'mount'>, point: THREE.Vector3): THREE.Object3D {
  if (contact.kind === 'mount' && contact.mount) return contact.mount.group
  if (contact.kind === 'shield' && target.shieldCollider) return target.shieldCollider.anchor
  let best: THREE.Object3D | null = null
  let bestSq = LIMB_ANCHOR_RADIUS * LIMB_ANCHOR_RADIUS
  for (const node of target.bodyHitNodes ?? []) {
    const distanceSq = node.getWorldPosition(scratch).distanceToSquared(point)
    if (distanceSq < bestSq) { bestSq = distanceSq; best = node }
  }
  return best ?? target.torsoAnchor ?? target.group
}

interface Embed {
  anchor: THREE.Object3D
  /** Actor root: hidden (despawned corpse) or detached hides the embed. */
  root: THREE.Object3D
  /** Projectile pose in the anchor's frame. */
  readonly local: THREE.Matrix4
  age: number
  kind: EmbeddedProjectileKind
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0)
const pose = new THREE.Matrix4()
const partPose = new THREE.Matrix4()
const inverse = new THREE.Matrix4()
const origin = new THREE.Vector3()
const forward = new THREE.Vector3()
const UNIT = new THREE.Vector3(1, 1, 1)
/** Projectile geometry points down local -Z. */
const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1)

/** Visible and still in a scene. Only call on actor roots: skeleton bones are flagged invisible. */
function shown(object: THREE.Object3D): boolean {
  let node: THREE.Object3D | null = object
  while (node) {
    if (!node.visible) return false
    if ((node as THREE.Scene).isScene) return true
    node = node.parent
  }
  return false
}

export class EmbeddedArrows {
  private readonly root = new THREE.Group()
  private readonly meshes: Record<EmbeddedProjectileKind, THREE.InstancedMesh[]>
  private readonly embeds: Embed[] = []

  constructor(
    scene: THREE.Scene,
    private readonly parts: Readonly<Record<EmbeddedProjectileKind, readonly ProjectileInstancePart[]>>,
    private readonly tipLocalZ: Readonly<Record<EmbeddedProjectileKind, number>>,
  ) {
    this.root.name = 'embedded-arrows'
    this.root.userData.ignoreAimRaycast = true
    const make = (kind: EmbeddedProjectileKind) => parts[kind].map(part => {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, EMBEDDED_ARROW_CAPACITY)
      mesh.name = `embedded-${kind}`
      mesh.frustumCulled = false
      mesh.castShadow = false
      mesh.matrixAutoUpdate = false
      mesh.userData.ignoreAimRaycast = true
      mesh.count = 0
      mesh.visible = false
      this.root.add(mesh)
      return mesh
    })
    this.meshes = { arrow: make('arrow'), pilum: make('pilum') }
    scene.add(this.root)
  }

  get size(): number { return this.embeds.length }

  /**
   * Leaves a projectile stuck at `point`, flying along `orientation` (the live projectile's
   * quaternion), attached to `anchor` inside the actor `root`. `shield` sinks it less deep.
   */
  embed(kind: EmbeddedProjectileKind, anchor: THREE.Object3D, root: THREE.Object3D, point: THREE.Vector3, orientation: THREE.Quaternion, shield: boolean): void {
    if (!shown(root)) return
    if (this.embeds.length >= EMBEDDED_ARROW_CAPACITY) this.embeds.shift()
    forward.copy(LOCAL_FORWARD).applyQuaternion(orientation)
    // Pose origin is the shaft centre; place it so the tip sits just past the contact.
    origin.copy(point).addScaledVector(forward, (shield ? SHIELD_DEPTH : BODY_DEPTH) + this.tipLocalZ[kind])
    anchor.updateWorldMatrix(true, false)
    const local = new THREE.Matrix4().compose(origin, orientation, UNIT)
    local.premultiply(inverse.copy(anchor.matrixWorld).invert())
    this.embeds.push({ anchor, root, local, age: 0, kind })
  }

  update(dt: number): void {
    let write = 0
    for (const embed of this.embeds) {
      embed.age += dt
      if (embed.age < EMBEDDED_ARROW_SECONDS && embed.root.parent) this.embeds[write++] = embed
    }
    this.embeds.length = write
    this.write('arrow')
    this.write('pilum')
  }

  private write(kind: EmbeddedProjectileKind): void {
    const meshes = this.meshes[kind]
    const parts = this.parts[kind]
    let slot = 0
    for (const embed of this.embeds) {
      if (embed.kind !== kind) continue
      if (shown(embed.root)) {
        // Anchors are animated this frame; refresh their chain before the renderer does.
        embed.anchor.updateWorldMatrix(true, false)
        pose.multiplyMatrices(embed.anchor.matrixWorld, embed.local)
        for (let part = 0; part < parts.length; part++) meshes[part].setMatrixAt(slot, partPose.multiplyMatrices(pose, parts[part].local))
      } else {
        for (const mesh of meshes) mesh.setMatrixAt(slot, ZERO)
      }
      slot++
    }
    for (const mesh of meshes) {
      mesh.count = slot
      mesh.visible = slot > 0
      if (slot > 0) mesh.instanceMatrix.needsUpdate = true
    }
  }

  clear(): void {
    this.embeds.length = 0
    this.write('arrow')
    this.write('pilum')
  }

  /** Disposes only the instance buffers: geometry and materials belong to the shared projectile visuals. */
  dispose(): void {
    this.embeds.length = 0
    this.root.removeFromParent()
    for (const mesh of [...this.meshes.arrow, ...this.meshes.pilum]) mesh.dispose()
  }
}
