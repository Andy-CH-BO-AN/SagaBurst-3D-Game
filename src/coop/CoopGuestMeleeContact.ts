import * as THREE from 'three'
import type { CharacterFaction } from '../world/CharacterVisuals'
import type { DamageableObstacle } from '../world/DamageableObstacle'
import type { ObstacleData } from '../world/Terrain'

export interface CoopGuestStructureContact { readonly kind: 'structure'; readonly target: DamageableObstacle; readonly point: THREE.Vector3 }
export interface CoopGuestActorContact<C> { readonly kind: 'actor'; readonly contact: C }

export interface CoopGuestSwing {
  readonly grip: THREE.Vector3
  readonly tip: THREE.Vector3
  /** The blade tip on the previous frame: a fast swing can cross a board between two frames. */
  readonly previousTip: THREE.Vector3
}

/**
 * Guest melee, in the host's own order (`TownScene.melee`): a mirrored siege vehicle or gate the blade,
 * or its swing since the last frame, crosses takes the blow before any soldier. Crews push and escort
 * their vehicle, so tracing soldiers first lets the nearest crewman's body or shield take every swing
 * aimed at the vehicle.
 */
export function resolveCoopGuestMeleeContact<C>(
  swing: CoopGuestSwing,
  structures: {
    readonly obstacles: readonly Pick<ObstacleData, 'box' | 'damageable'>[]
    readonly hittable: ReadonlySet<DamageableObstacle>
    readonly attackerFaction: CharacterFaction
  },
  traceActors: () => C | null | undefined,
): CoopGuestStructureContact | CoopGuestActorContact<C> | null {
  const structure = traceStructure(structures, swing.grip, swing.tip) ?? traceStructure(structures, swing.previousTip, swing.tip)
  if (structure) return structure
  const contact = traceActors()
  return contact ? { kind: 'actor', contact } : null
}

const ray = new THREE.Ray(), box = new THREE.Box3(), hit = new THREE.Vector3(), direction = new THREE.Vector3()

function traceStructure(
  { obstacles, hittable, attackerFaction }: Parameters<typeof resolveCoopGuestMeleeContact>[1],
  from: THREE.Vector3, to: THREE.Vector3,
): CoopGuestStructureContact | null {
  if (!hittable.size) return null
  const length = direction.subVectors(to, from).length()
  if (length < 1e-6) return null
  ray.set(from, direction.multiplyScalar(1 / length))
  for (const obstacle of obstacles) {
    const target = obstacle.damageable
    if (!target || target.destroyed || !hittable.has(target) || !target.isDamageableBy(attackerFaction)) continue
    if (ray.intersectBox(box.copy(obstacle.box).expandByScalar(.45), hit) && hit.distanceTo(from) <= length) return { kind: 'structure', target, point: hit.clone() }
  }
  return null
}
