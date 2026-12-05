import * as THREE from 'three'
import type { DamageReceiver } from '../combat/DamageReceiver'
import type { CombatTargetRef } from '../combat/CombatAttribution'
import { getTerrainHeight } from '../world/Terrain'
import type { TrainingDummyPlacement } from './TrainingGroundPlan'

/** Wobble spring: stiffness, damping and the angular kick of a full-strength hit. */
const WOBBLE_STIFFNESS = 90
const WOBBLE_DAMPING = 7
const WOBBLE_KICK = 3.2
const WOBBLE_MAX_ANGLE = 0.35
const WOBBLE_REST = 1e-4

/** Static physical target: no NPC, AI, HP/death state or simulation. A hit only rocks its visual on a spring. */
export class TrainingDummy implements DamageReceiver {
  readonly group = new THREE.Group()
  /** Upper body pivots at the base; collision still uses the fixed group. */
  private readonly wobblePivot = new THREE.Group()
  private readonly wobbleAxis = new THREE.Vector3(1, 0, 0)
  private wobbleAngle = 0
  private wobbleVelocity = 0
  readonly isMounted = false
  readonly damageTarget: CombatTargetRef
  readonly labelPosition = new THREE.Vector3()
  private disposed = false
  get combatPosition() { return this.group.position }

  constructor(scene: THREE.Scene, readonly placement: TrainingDummyPlacement) {
    this.damageTarget = { targetType: 'training', targetId: `training:${placement.distance}`, name: `${placement.distance}m Dummy · 假人` }
    this.group.name = this.damageTarget.targetId
    this.group.position.set(placement.x, getTerrainHeight(placement.x, placement.z), placement.z)
    const straw = new THREE.MeshStandardMaterial({ color: 0xbba069, roughness: .96 })
    const wood = new THREE.MeshStandardMaterial({ color: 0x59402d, roughness: .95 })
    this.group.add(this.wobblePivot)
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, y: number, parent: THREE.Object3D = this.wobblePivot) => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.y = y; mesh.castShadow = true; parent.add(mesh)
      return mesh
    }
    add(new THREE.CylinderGeometry(.075, .1, 1.55, 8), wood, .775)
    add(new THREE.BoxGeometry(.6, .75, .4), straw, 1.08)
    add(new THREE.SphereGeometry(.24, 12, 8), straw, 1.67)
    const arms = add(new THREE.CylinderGeometry(.085, .085, 1.15, 8), wood, 1.25)
    arms.rotation.z = Math.PI / 2
    add(new THREE.CylinderGeometry(.42, .45, .12, 12), wood, .06, this.group)
    this.labelPosition.copy(this.group.position).y += 2.25
    scene.add(this.group)
  }

  /** Rocks the dummy away from `from` (the attacker's position); strength 0–1. */
  nudge(from: THREE.Vector3, strength: number): void {
    if (this.disposed || !(strength > 0)) return
    const dx = this.group.position.x - from.x, dz = this.group.position.z - from.z
    const length = Math.hypot(dx, dz)
    if (length < 1e-4) return
    // Tilting about this horizontal axis leans the top away from the attacker.
    this.wobbleAxis.set(dz / length, 0, -dx / length)
    this.wobbleVelocity += WOBBLE_KICK * (0.35 + 0.65 * Math.min(1, strength))
  }

  /** Advances the wobble spring; idle dummies return immediately. */
  updateWobble(dt: number): void {
    if (this.disposed || !(dt > 0)) return
    if (Math.abs(this.wobbleAngle) < WOBBLE_REST && Math.abs(this.wobbleVelocity) < WOBBLE_REST) return
    const step = Math.min(dt, 0.05)
    this.wobbleVelocity += (-WOBBLE_STIFFNESS * this.wobbleAngle - WOBBLE_DAMPING * this.wobbleVelocity) * step
    this.wobbleAngle = THREE.MathUtils.clamp(this.wobbleAngle + this.wobbleVelocity * step, -WOBBLE_MAX_ANGLE, WOBBLE_MAX_ANGLE)
    if (Math.abs(this.wobbleAngle) < WOBBLE_REST && Math.abs(this.wobbleVelocity) < WOBBLE_REST) this.wobbleAngle = this.wobbleVelocity = 0
    this.wobblePivot.quaternion.setFromAxisAngle(this.wobbleAxis, this.wobbleAngle)
  }

  receiveDamage(amount: number): number {
    return !this.disposed && Number.isFinite(amount) ? Math.max(0, amount) : 0
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const materials = new Set<THREE.Material>()
    this.group.traverse(node => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose()
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material)
      }
    })
    for (const material of materials) material.dispose()
    this.group.removeFromParent()
  }
}
