import { COMBAT_BALANCE } from '../combat/CombatBalance'
import { UNARMED_ACTOR_CONTACT_DISTANCE } from '../combat/UnarmedCombat'
import { EntityCollisionBroadPhase } from './EntityCollisionBroadPhase'
import { AIState, type NPC } from './NPC'
import { resolveObstacleCollision, type EntityCollisionBody, type ObstacleData } from './Terrain'

/** What the body pass reads and moves on a combat actor. */
export type CombatCollisionActor = Pick<NPC, 'dead' | 'isFalling' | 'isMounted' | 'mount' | 'combatPosition' | 'siegeTransport'
  | 'battleFormation' | 'tacticalOrder' | 'currentState' | 'group' | 'battlefieldUnarmed' | 'duelUnarmed'>

const FOOT_RADIUS = .5
/** A fist fighter's body lets an armed foot body come to fist contact; a full .5 m body would hold
 * the two 1 m apart, past the punch trigger, and the fighter would walk into its target forever. */
const UNARMED_FOOT_RADIUS = UNARMED_ACTOR_CONTACT_DISTANCE - FOOT_RADIUS

/**
 * Keeps living combat actors (on foot or mounted) from standing inside each other or in solid
 * obstacles. Corpses, fallers and flying mounts are not bodies. One instance per scene; it
 * reuses its buffers frame to frame.
 */
export class CombatActorCollisionSolver {
  private readonly broadPhase = new EntityCollisionBroadPhase()
  private readonly bodies: EntityCollisionBody[] = []
  private readonly pool: EntityCollisionBody[] = []
  private readonly refs: CombatCollisionActor[] = []
  private readonly prevX: number[] = []
  private readonly prevZ: number[] = []

  resolve(actors: readonly CombatCollisionActor[], obstacles: ObstacleData[] | null | undefined): void {
    if (!obstacles || actors.length < 2) return
    const { bodies, pool, refs, prevX, prevZ } = this
    bodies.length = 0
    refs.length = 0
    prevX.length = 0
    prevZ.length = 0
    for (const actor of actors) {
      if (actor.dead || actor.isFalling || actor.mount?.isFlyingMount) continue
      const mounted = Boolean(actor.isMounted && actor.mount && !actor.mount.dead)
      const position = mounted ? actor.mount?.group?.position : actor.combatPosition
      if (!position) continue
      const index = bodies.length
      let body = pool[index]
      if (!body) {
        body = { position, anchored: false, radius: 0.5, height: 2.3, bottomOffset: 0, pushWeight: 1.0 }
        pool[index] = body
      }
      body.position = position
      body.anchored = Boolean(actor.siegeTransport)
      body.formationId = actor.battleFormation?.commandId
      body.formationMoving = Boolean(actor.battleFormation && actor.tacticalOrder === 'formation' && actor.currentState !== AIState.IDLE)
      if (mounted) {
        body.radius = 1.0
        body.height = 2.6
        body.bottomOffset = 0
        body.mountedSurfaces = true
        body.walkSurfaces = undefined
        body.pushWeight = (actor.mount!.movementSpeed ?? 0) > COMBAT_BALANCE.mountImpact.minSpeed ? 4.0 : 2.0
      } else {
        body.radius = actor.battlefieldUnarmed || actor.duelUnarmed ? UNARMED_FOOT_RADIUS : FOOT_RADIUS
        body.height = 2.3
        body.bottomOffset = 0
        body.walkSurfaces = true
        body.mountedSurfaces = undefined
        body.pushWeight = 1.0
      }
      bodies.push(body)
      refs.push(actor)
      prevX.push(position.x)
      prevZ.push(position.z)
    }
    if (bodies.length < 2) return
    this.broadPhase.resolve(bodies, obstacles)
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i]
      const actor = refs[i]
      const moved = body.position.x !== prevX[i] || body.position.z !== prevZ[i]
      if (!body.anchored && moved) {
        const mount = body.mountedSurfaces ? actor.mount : null
        const collision = resolveObstacleCollision(body.position, body.position, mount?.velY ?? 0, mount?.onGround ?? true,
          body.radius, body.height, body.bottomOffset, obstacles, { walkSurfaces: body.walkSurfaces, mountedSurfaces: body.mountedSurfaces })
        if (collision.recovered) mount?.applyObstacleRecovery(collision)
      }
      if (body.mountedSurfaces && actor.group?.position && moved) {
        const dx = body.position.x - prevX[i]
        const dz = body.position.z - prevZ[i]
        actor.group.position.x += dx
        actor.group.position.z += dz
      }
    }
  }
}
