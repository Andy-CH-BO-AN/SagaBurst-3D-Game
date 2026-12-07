import * as THREE from 'three'
import {
  BATTLE_FORMATION,
  battleFormationAvailability,
  battleFormationRank,
  battleFormationRows,
  type BattleFormationKind,
  type BattleFormationTraits,
} from './BattleFormation'
import { BattleFormationRuntime, type BattleFormationActor, type BattleFormationLeader } from './BattleFormationRuntime'
import type { NavigationWorld } from '../navigation/NavigationWorld'
import type { ObstacleData } from '../world/Terrain'

/**
 * Battle formations that stand from the opening, without anyone placing them: allied AI units and
 * enemies deploy straight into a testudo or wedge. They run on their own runtime, keyed by the
 * caller, so they never replace or answer to the player's command targets; a player order to a
 * member simply takes him out of the block (`setTacticalOrder` clears his seat).
 */

/** An actor that can be stood straight onto its seat at deployment. */
export interface OpeningFormationActor extends BattleFormationActor {
  readonly group: { readonly position: THREE.Vector3; readonly rotation: { y: number } }
}

export type OpeningFormationMode = 'attack' | 'defend' | 'follow'

export interface OpenBattleFormationRequest<A> {
  /** Caller-owned identity; opening the same key again replaces that formation. */
  key: string
  actors: readonly A[]
  /**
   * Where the block stands: its centre, `front` (the middle of its front rank) or `rear` (the middle
   * of its rear rank). Give `y` for a block on a raised walk (a wall), so it forms along the
   * battlements rather than on the ground.
   */
  at: { center: { x: number; z: number; y?: number } } | { front: { x: number; z: number } } | { rear: { x: number; z: number } }
  /** Horizontal facing of the block. */
  forward: { x: number; z: number }
  mode: OpeningFormationMode
  /** Follow leader of this block (a vehicle, an AI officer); required for `follow`. */
  leader?: () => BattleFormationLeader | null
  /** Stand everyone directly on his seat (a fresh deployment) instead of marching there. */
  snap?: boolean
}

/** Mounted and flying units never join an opening testudo/wedge of foot soldiers, nor the reverse. */
export function openingFormationMembers<A>(actors: readonly A[], traitsOf: (actor: A) => BattleFormationTraits,
  alive: (actor: A) => boolean): { kind: BattleFormationKind; members: A[] } | null {
  const living = actors.filter(alive)
  const foot = living.filter(actor => !traitsOf(actor).mounted && !traitsOf(actor).flying)
  const riders = living.filter(actor => traitsOf(actor).mounted && !traitsOf(actor).flying)
  // The larger arm forms; a few riders among infantry (or the reverse) stay outside the block.
  const members = riders.length > foot.length ? riders : foot
  const availability = battleFormationAvailability(members.map(traitsOf))
  return 'kind' in availability ? { kind: availability.kind, members } : null
}

/** The block centre that puts the middle of the front rank on `front` (or of the rear rank, for `rank` 'rear'). */
export function openingFormationCenter(kind: BattleFormationKind, traits: readonly BattleFormationTraits[],
  point: { x: number; z: number }, forward: { x: number; z: number }, rank: 'front' | 'rear' = 'front'): { x: number; z: number } {
  const rows = battleFormationRows(kind, traits.map(entry => battleFormationRank(kind, entry))).length
  const centreBack = (rows - 1) * BATTLE_FORMATION[kind].rowSpacing / 2 * (rank === 'front' ? 1 : -1)
  const length = Math.hypot(forward.x, forward.z) || 1
  return { x: point.x - forward.x / length * centreBack, z: point.z - forward.z / length * centreBack }
}

const ORDER: Record<OpeningFormationMode, 'attack' | 'defend' | 'follow'> = { attack: 'attack', defend: 'defend', follow: 'follow' }

export class OpeningBattleFormations<A extends OpeningFormationActor> {
  private readonly runtime: BattleFormationRuntime<A, string>
  private nextId: number
  /** Command id of each open formation, by key. */
  private readonly ids = new Map<string, number>()

  /** Command ids count down from `firstId`, clear of the player's (positive) and mission (-4801…-5299) ids. */
  constructor(navigation: () => NavigationWorld | null, obstacles: readonly ObstacleData[],
    private readonly traitsOf: (actor: A) => BattleFormationTraits, firstId = -9000) {
    this.runtime = new BattleFormationRuntime<A, string>(navigation, obstacles)
    this.nextId = firstId
  }

  /** Forms `actors` up as requested; null when they cannot form a battle formation. */
  open(request: OpenBattleFormationRequest<A>): BattleFormationKind | null {
    const formed = openingFormationMembers(request.actors, this.traitsOf, actor => !actor.dead)
    if (!formed) return null
    const { kind, members } = formed
    const forward = new THREE.Vector3(request.forward.x, 0, request.forward.z).normalize()
    const { at } = request
    const point = 'center' in at ? at.center
      : openingFormationCenter(kind, members.map(this.traitsOf), 'front' in at ? at.front : at.rear, forward, 'front' in at ? 'front' : 'rear')
    const center = new THREE.Vector3(point.x, (point as { y?: number }).y ?? 0, point.z)
    this.ids.set(request.key, this.nextId)
    this.runtime.create(this.nextId--, kind, request.key, members.map(actor => ({ actor, traits: this.traitsOf(actor) })),
      center, forward, request.leader)
    this.runtime.command(request.key, ORDER[request.mode])
    if (request.snap) {
      for (const { actor, position, heading } of this.runtime.seatsOf(request.key)) {
        actor.group.position.copy(position)
        actor.group.rotation.y = heading
      }
    }
    return kind
  }

  has(key: string): boolean { return this.runtime.formationOf(key) !== null }

  /** Whether `actor` holds a seat in one of these formations. */
  owns(actor: A): boolean {
    const seat = actor.battleFormation
    if (!seat) return false
    for (const [key, id] of this.ids) if (id === seat.commandId && this.has(key)) return true
    return false
  }

  command(key: string, order: 'attack' | 'charge' | 'defend' | 'follow'): 'accepted' | 'dissolved' | 'none' {
    return this.runtime.command(key, order)
  }

  dissolve(key: string): boolean { return this.runtime.dissolve(key) }

  /** Once per frame after the actors' own updates. */
  update(dt: number): void { this.runtime.update(dt) }

  clear(): void { this.runtime.clear(); this.ids.clear() }
}
