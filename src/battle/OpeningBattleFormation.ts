import * as THREE from 'three'
import {
  BATTLE_FORMATION,
  battleFormationAvailability,
  battleFormationRank,
  battleFormationRows,
  circleRings,
  corridorColumns,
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
  snapToBattleFormationSeat?(position: THREE.Vector3, heading: number): void
}

export type OpeningFormationMode = 'attack' | 'defend' | 'follow'

export interface OpenBattleFormationRequest<A> {
  /** Caller-owned identity; opening the same key again replaces that formation. */
  key: string
  /** Optional explicit infantry shape (e.g. 'circle'); omitted defaults to testudo/wedge from member traits. */
  kind?: BattleFormationKind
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
  /** Widest the block may stand, in metres (a gateway it plugs). */
  maxWidth?: number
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

/** How many ranks deep `traits` stand in a block at most `maxWidth` metres wide. */
export function openingFormationRows(kind: BattleFormationKind, traits: readonly BattleFormationTraits[], maxWidth = Infinity): number {
  return battleFormationRows(kind, traits.map(entry => battleFormationRank(kind, entry)), corridorColumns(kind, maxWidth)).length
}

/** The block centre that puts the middle of the front rank (or circle rim) on `front` (or `rear`). */
export function openingFormationCenter(kind: BattleFormationKind, traits: readonly BattleFormationTraits[],
  point: { x: number; z: number }, forward: { x: number; z: number }, rank: 'front' | 'rear' = 'front', maxWidth = Infinity): { x: number; z: number } {
  const halfDepth = kind === 'circle'
    ? (circleRings(traits.length)[0]?.radius ?? 0)
    : (openingFormationRows(kind, traits, maxWidth) - 1) * BATTLE_FORMATION[kind].rowSpacing / 2
  const centreBack = halfDepth * (rank === 'front' ? 1 : -1)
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
    readonly traitsOf: (actor: A) => BattleFormationTraits, firstId = -9000) {
    this.runtime = new BattleFormationRuntime<A, string>(navigation, obstacles)
    this.nextId = firstId
  }

  /** Forms `actors` up as requested; null when they cannot form a battle formation. */
  open(request: OpenBattleFormationRequest<A>): BattleFormationKind | null {
    const formed = openingFormationMembers(request.actors, this.traitsOf, actor => !actor.dead)
    if (!formed) return null
    const kind: BattleFormationKind = request.kind === 'circle' && formed.kind === 'testudo' ? 'circle' : formed.kind
    const { members } = formed
    const forward = new THREE.Vector3(request.forward.x, 0, request.forward.z).normalize()
    const { at } = request
    const point = 'center' in at ? at.center
      : openingFormationCenter(kind, members.map(this.traitsOf), 'front' in at ? at.front : at.rear, forward, 'front' in at ? 'front' : 'rear', request.maxWidth)
    const center = new THREE.Vector3(point.x, (point as { y?: number }).y ?? 0, point.z)
    this.ids.set(request.key, this.nextId)
    this.runtime.create(this.nextId--, kind, request.key, members.map(actor => ({ actor, traits: this.traitsOf(actor) })),
      center, forward, request.leader, request.maxWidth)
    this.runtime.command(request.key, ORDER[request.mode])
    if (request.snap) {
      for (const { actor, position, heading } of this.runtime.seatsOf(request.key)) {
        if (actor.snapToBattleFormationSeat) actor.snapToBattleFormationSeat(position, heading)
        else {
          actor.group.position.copy(position)
          actor.group.rotation.y = heading
        }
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

  /** Where `key`'s advance or charge heads while its soldiers see no enemy ahead. */
  setFallbackGoal(key: string, goal: { x: number; z: number } | null): void { this.runtime.setFallbackGoal(key, goal) }

  /** Once per frame after the actors' own updates. */
  update(dt: number): void { this.runtime.update(dt) }

  clear(): void { this.runtime.clear(); this.ids.clear() }
}

/** Riders who can ride in a wedge: mounted, not flying, not shooting. */
export function isWedgeRider(traits: BattleFormationTraits): boolean {
  return traits.mounted && !traits.flying && !traits.ranged
}

/** Room left between neighbouring wedges (m). */
const WEDGE_GAP = 4

/** Width of the widest rank of a wedge of `traits` (m). */
function wedgeWidth(traits: readonly BattleFormationTraits[]): number {
  const rows = openingFormationRows('wedge', traits)
  const widest = Math.max(...BATTLE_FORMATION.wedge.rowWidths.slice(0, rows), 1)
  return (Math.min(widest, traits.length) - 1) * BATTLE_FORMATION.wedge.columnSpacing
}

/**
 * Splits `riders` into wedges of at most `perWedge` (taken along the line they stand in, across
 * `forward`) and opens them side by side, a gap apart, centred on all the riders. Returns the keys opened.
 */
export function openRiderWedges<A extends OpeningFormationActor>(formations: OpeningBattleFormations<A>, keyPrefix: string,
  riders: readonly A[], forward: { x: number; z: number }, mode: OpeningFormationMode,
  options: { perWedge?: number; snap?: boolean; fallbackGoal?: { x: number; z: number } } = {}): string[] {
  const living = riders.filter(rider => !rider.dead)
  if (!living.length) return []
  const perWedge = Math.min(options.perWedge ?? BATTLE_FORMATION.wedge.maxMembers, BATTLE_FORMATION.wedge.maxMembers)
  const groups = Math.ceil(living.length / perWedge), size = Math.ceil(living.length / groups)
  const right = { x: forward.z, z: -forward.x }
  const across = (rider: A) => rider.combatPosition.x * right.x + rider.combatPosition.z * right.z
  const ordered = [...living].sort((a, b) => across(a) - across(b))
  const middle = living.reduce((sum, rider) => ({ x: sum.x + rider.combatPosition.x / living.length, z: sum.z + rider.combatPosition.z / living.length }), { x: 0, z: 0 })
  const chunks = Array.from({ length: groups }, (_, group) => ordered.slice(group * size, (group + 1) * size)).filter(chunk => chunk.length)
  const widths = chunks.map(chunk => wedgeWidth(chunk.map(formations.traitsOf)))
  const length = Math.hypot(right.x, right.z) || 1
  let offset = -(widths.reduce((sum, width) => sum + width, 0) + WEDGE_GAP * (chunks.length - 1)) / 2
  const keys: string[] = []
  for (let group = 0; group < chunks.length; group++) {
    const members = chunks[group]
    const along = offset + widths[group] / 2
    offset += widths[group] + WEDGE_GAP
    const center = { x: middle.x + right.x / length * along, z: middle.z + right.z / length * along }
    const key = `${keyPrefix}:${group}`
    if (formations.open({ key, actors: members, at: { center }, forward, mode, snap: options.snap }) !== 'wedge') { formations.dissolve(key); continue }
    if (options.fallbackGoal) formations.setFallbackGoal(key, options.fallbackGoal)
    keys.push(key)
  }
  return keys
}
