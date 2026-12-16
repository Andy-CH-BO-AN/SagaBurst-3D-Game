import type { Player } from '../player/Player'
import type { SquadIdentity } from '../battle/CommandTarget'
import type { UnitPresetId } from '../battle/UnitPresetCatalog'
import type { DamageableObstacle, DamageableObstacleKind } from '../world/DamageableObstacle'
import type { Mount } from '../world/Mount'
import type { CharacterFaction } from '../world/CharacterVisuals'
import type { Faction, NPC } from '../world/NPC'
import type { CombatOwnership } from './CombatFaction'

export type CombatActorType = 'player' | 'npc'
export type CombatTargetType = CombatActorType | 'mount' | 'structure' | 'training'
export type CombatDamageMethod = 'melee' | 'projectile' | 'mount-impact' | 'siege' | 'fall'
export type CombatAttackSource = 'xongkoro' | 'unarmed'

export interface CombatActorRef {
  actorId: string
  actorType: CombatActorType
  allegiance: Faction
  characterFaction: CharacterFaction
  presetId?: UnitPresetId
  squadId?: SquadIdentity
  ownership?: CombatOwnership
  /** Riding state when this source reference was captured, including melee hit time. */
  isMounted?: boolean
  /** Armor Break level when this source reference was captured: the Player, a co-op proxy, or a private-squad member. */
  armorBreakLevel?: number
  /** Private-squad member only: whether it held a shield, which decides one- or two-handed axe skill XP. */
  hasShield?: boolean
}

export interface CombatTargetRef {
  targetId: string
  targetType: CombatTargetType
  name: string
  ownerActorId?: string
  allegiance?: Faction
  characterFaction?: CharacterFaction
  presetId?: UnitPresetId
  squadId?: SquadIdentity
  structureKind?: DamageableObstacleKind
  /** Set on a horse mount target, which cries with recorded horse voices instead of the generic animal ones. */
  mountKind?: 'horse'
}

export interface CombatDamageContext {
  attackSource?: CombatAttackSource
  contact?: import('./ShieldBlocking').CombatContact
  hostileToTarget?: boolean
  source: CombatActorRef
  method: CombatDamageMethod
  weaponId?: string
  emit?: CombatEventSink
}

export interface DamageAppliedEvent {
  contactKind?: import('./ShieldBlocking').CombatContact['kind']
  attackSource?: CombatAttackSource
  /** A projectile body hit in the head band; its damage already includes the multiplier. */
  headshot?: true
  /** This hit killed a mount target; mounts emit no actor_killed. */
  mountKilled?: true
  type: 'damage_applied'
  source: CombatActorRef
  target: CombatTargetRef
  method: CombatDamageMethod
  weaponId?: string
  requestedDamage: number
  appliedDamage: number
}

/** A real shield contact, independent of HP damage and progression attribution. */
export interface HitBlockedEvent {
  type: 'hit_blocked'
  source: CombatActorRef
  target: CombatTargetRef
  method: CombatDamageMethod
  weaponId?: string
  blockedImpact: number
  /** The block was a perfect parry: the attacker's swing is broken. */
  parried?: true
}

export interface ActorKilledEvent {
  attackSource?: CombatAttackSource
  type: 'actor_killed'
  source: CombatActorRef
  target: CombatTargetRef
  method: CombatDamageMethod
  weaponId?: string
}

export interface StructureDamagedEvent {
  type: 'structure_damaged'
  source: CombatActorRef
  target: CombatTargetRef
  method: CombatDamageMethod
  weaponId?: string
  requestedDamage: number
  appliedDamage: number
  hpRatio: number
}

export interface StructureDestroyedEvent {
  type: 'structure_destroyed'
  source: CombatActorRef
  target: CombatTargetRef
  method: CombatDamageMethod
  weaponId?: string
}

export type CombatEvent =
  | DamageAppliedEvent
  | HitBlockedEvent
  | ActorKilledEvent
  | StructureDamagedEvent
  | StructureDestroyedEvent

export type CombatEventSink = (event: CombatEvent) => void

/** Small synchronous event stream. BattleStats can subscribe without coupling combat code to UI/progression. */
export class CombatEventStream {
  private readonly listeners = new Set<CombatEventSink>()

  readonly emit: CombatEventSink = (event) => {
    for (const listener of this.listeners) listener(event)
  }

  subscribe(listener: CombatEventSink): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

/** Borrowed event ownership: the newest live binding replaces routing for its lifetime without subscribing a
 * second listener; with none bound, events return to the owner's original sink. */
export class CombatEventSinkStack {
  private readonly bindings: { sink: CombatEventSink }[] = []
  private closed = false

  constructor(private readonly original?: CombatEventSink) {}

  get current(): CombatEventSink | undefined {
    return this.bindings[this.bindings.length - 1]?.sink ?? this.original
  }

  bind(sink: CombatEventSink): () => void {
    if (this.closed) throw new Error('Cannot bind combat events to a disposed NPC')
    const binding = { sink }
    this.bindings.push(binding)
    return () => {
      const index = this.bindings.indexOf(binding)
      // Token identity makes cleanup idempotent and keeps an older owner from restoring over a newer one.
      if (index >= 0) this.bindings.splice(index, 1)
    }
  }

  /** The owner is disposed: drop every borrowed binding and refuse new ones. */
  close(): void {
    this.closed = true
    this.bindings.length = 0
  }
}

export function createPlayerCombatActorRef(player: Player): CombatActorRef {
  return {
    actorId: 'player',
    actorType: 'player',
    allegiance: 'PLAYER' as Faction,
    characterFaction: player.characterFaction,
    isMounted: player.isMounted,
    armorBreakLevel: player.armorBreakLevel,
  }
}

export function createNpcCombatActorRef(npc: NPC): CombatActorRef {
  return {
    actorId: npc.combatantId,
    actorType: 'npc',
    allegiance: npc.faction,
    characterFaction: npc.characterFaction,
    presetId: npc.presetId,
    squadId: npc.squadId,
    ...(npc.combatOwnership ? { ownership: npc.combatOwnership } : {}),
    isMounted: npc.isMounted,
    ...(npc.personalSkills ? { armorBreakLevel: npc.personalSkills.armorBreak.level, hasShield: npc.hasActiveShield } : {}),
  }
}

export function createPlayerCombatTargetRef(player: Player): CombatTargetRef {
  return {
    targetId: 'player',
    targetType: 'player',
    name: 'Player',
    allegiance: 'PLAYER' as Faction,
    characterFaction: player.characterFaction,
  }
}

export function createNpcCombatTargetRef(npc: NPC): CombatTargetRef {
  return {
    targetId: npc.combatantId,
    targetType: 'npc',
    name: npc.name,
    allegiance: npc.faction,
    characterFaction: npc.characterFaction,
    presetId: npc.presetId,
    squadId: npc.squadId,
  }
}

export function createMountCombatTargetRef(
  mount: Mount,
  owner: CombatActorRef | undefined = mount.combatOwner,
  name: string = mount.displayName,
): CombatTargetRef {
  return {
    targetId: `mount:${mount.group.uuid}`,
    targetType: 'mount',
    name,
    ownerActorId: owner?.actorId,
    allegiance: owner?.allegiance,
    characterFaction: owner?.characterFaction,
    presetId: owner?.presetId,
    squadId: owner?.squadId,
    ...(mount.isHorse ? { mountKind: 'horse' as const } : {}),
  }
}

export function createStructureCombatTargetRef(obstacle: DamageableObstacle): CombatTargetRef {
  return {
    targetId: `structure:${obstacle.root.uuid}`,
    targetType: 'structure',
    name: obstacle.displayName,
    characterFaction: obstacle.ownerFaction ?? undefined,
    structureKind: obstacle.kind,
  }
}

export function emitDamageApplied(
  context: CombatDamageContext | undefined,
  target: CombatTargetRef,
  requestedDamage: number,
  appliedDamage: number,
  mountKilled = false,
): void {
  if (!context?.emit || appliedDamage <= 0) return
  context.emit({
    type: 'damage_applied',
    ...(mountKilled ? { mountKilled: true as const } : {}),
    ...(context.contact ? { contactKind: context.contact.kind } : {}),
    ...(context.contact?.headshot && context.method === 'projectile' ? { headshot: true as const } : {}),
    ...((context.attackSource ?? context.contact?.attackSource) ? { attackSource: context.attackSource ?? context.contact?.attackSource } : {}),
    source: context.source,
    target,
    method: context.method,
    weaponId: context.weaponId,
    requestedDamage,
    appliedDamage,
  })
}

export function emitHitBlocked(context: CombatDamageContext | undefined, target: CombatTargetRef, blockedImpact: number, parried = false): void {
  if (!context?.emit || blockedImpact <= 0) return
  context.emit({ type: 'hit_blocked', source: context.source, target, method: context.method,
    weaponId: context.weaponId, blockedImpact, ...(parried ? { parried: true as const } : {}) })
}

export function emitActorKilled(
  context: CombatDamageContext | undefined,
  target: CombatTargetRef,
): void {
  if (!context?.emit || (target.targetType !== 'player' && target.targetType !== 'npc')) return
  context.emit({
    type: 'actor_killed',
    ...((context.attackSource ?? context.contact?.attackSource) ? { attackSource: context.attackSource ?? context.contact?.attackSource } : {}),
    source: context.source,
    target,
    method: context.method,
    weaponId: context.weaponId,
  })
}

export function emitStructureDamage(
  context: CombatDamageContext | undefined,
  target: CombatTargetRef,
  requestedDamage: number,
  appliedDamage: number,
  hpRatio: number,
  destroyed: boolean,
): void {
  if (!context?.emit || appliedDamage <= 0) return
  context.emit({
    type: 'structure_damaged',
    source: context.source,
    target,
    method: context.method,
    weaponId: context.weaponId,
    requestedDamage,
    appliedDamage,
    hpRatio,
  })
  if (destroyed) {
    context.emit({
      type: 'structure_destroyed',
      source: context.source,
      target,
      method: context.method,
      weaponId: context.weaponId,
    })
  }
}
