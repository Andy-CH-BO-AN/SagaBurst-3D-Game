/**
 * BodyReactions.ts
 * Directional presentation on a humanoid's visual group (never its gameplay root):
 * a short lean away from the blow on a hit, and a turn at death so the authored
 * death clip falls away from the killer. Weapons ride hand bones, so they follow.
 *
 * Every asset's death clip falls its own way (some backward, the built-in fallback
 * forward); the body measures its clip and this module only turns it.
 */
import * as THREE from 'three'

const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle))

/**
 * Yaw to add to a body whose death clip carries it toward `fallHeading` (world, atan2(dx, dz))
 * so it falls straight away from `attacker` toward and past `target`. Shortest turn, [-π, π].
 */
export function deathTurnYaw(fallHeading: number, attacker: { x: number; z: number }, target: { x: number; z: number }): number {
  const away = Math.atan2(target.x - attacker.x, target.z - attacker.z)
  return wrap(away - fallHeading)
}

/** Lean peak in radians for a hit of `damage` (light hits barely sway, heavy ones rock). */
export function staggerLean(damage: number): number {
  return 0.05 + 0.09 * Math.min(1, Math.max(0, damage / 60))
}

const LEAN_RISE = 0.07
const LEAN_SECONDS = 0.45
const TURN_SECONDS = 0.3

interface Lean { age: number; peak: number; x: number; z: number; allowed: () => boolean }
interface Turn { age: number; from: number; delta: number }

const inverse = new THREE.Matrix4()
const away = new THREE.Vector3()

export class BodyReactions {
  private readonly leans = new Map<THREE.Object3D, Lean>()
  private readonly turns = new Map<THREE.Object3D, Turn>()

  /**
   * Leans `visual` away from a blow travelling along world (dx, dz). `allowed` is polled every
   * frame; when it turns false (an attack started, the body mounted or died) the lean ends.
   */
  stagger(visual: THREE.Object3D, dx: number, dz: number, peak: number, allowed: () => boolean): void {
    if (this.turns.has(visual)) return
    away.set(dx, 0, dz)
    if (away.lengthSq() < 1e-8) return
    // Into the visual's parent frame: the lean is a rotation of the visual about its feet.
    const parent = visual.parent
    if (parent) { parent.updateWorldMatrix(true, false); away.transformDirection(inverse.copy(parent.matrixWorld).invert()) }
    away.y = 0
    if (away.lengthSq() < 1e-8) return
    away.normalize()
    this.leans.set(visual, { age: 0, peak, x: away.x, z: away.z, allowed })
  }

  /** Turns a dying `visual` by `delta` radians over a few frames as it starts to fall. */
  turn(visual: THREE.Object3D, delta: number): void {
    this.end(visual)
    if (Math.abs(delta) < 0.05) return
    this.turns.set(visual, { age: 0, from: visual.rotation.y, delta })
  }

  update(dt: number): void {
    for (const [visual, lean] of this.leans) {
      lean.age += dt
      if (lean.age >= LEAN_SECONDS || !lean.allowed()) { this.end(visual); continue }
      const a = lean.peak * (lean.age < LEAN_RISE ? lean.age / LEAN_RISE : Math.exp(-(lean.age - LEAN_RISE) / 0.11))
      // +X rotation tips the head toward +Z; +Z rotation tips it toward -X.
      visual.rotation.x = a * lean.z
      visual.rotation.z = -a * lean.x
    }
    for (const [visual, turn] of this.turns) {
      turn.age += dt
      const t = Math.min(1, turn.age / TURN_SECONDS)
      visual.rotation.y = turn.from + turn.delta * (1 - (1 - t) * (1 - t))
      if (t >= 1) this.turns.delete(visual)
    }
  }

  /** Ends a lean and settles the visual upright; a running turn completes at once. */
  private end(visual: THREE.Object3D): void {
    if (this.leans.delete(visual)) { visual.rotation.x = 0; visual.rotation.z = 0 }
    const turn = this.turns.get(visual)
    if (turn) { visual.rotation.y = turn.from + turn.delta; this.turns.delete(visual) }
  }

  clear(): void {
    for (const visual of [...this.leans.keys(), ...this.turns.keys()]) this.end(visual)
  }
}
