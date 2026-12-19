/** Combat allegiance is independent of the Roman/Viking character appearance. */
export enum Faction {
  PLAYER = 'PLAYER',
  ENEMY = 'ENEMY',
  TOWN = 'TOWN',
  BANDIT = 'BANDIT',
}

export type CombatOwnership = 'player-personal' | 'town-command' | 'mission-official' | 'player-civilian' | 'town-eagle-command'

export interface CombatAllegiance {
  faction: Faction
  combatOwnership?: CombatOwnership
  hostileToPlayer?: boolean
  /** A co-op partner's body: a player-side fighter like a player-owned party. */
  coopPuppet?: boolean
}

/**
 * How one combatant regards another. Every friend-or-foe question in the game is answered here;
 * scene rules (guard rosters, alert ranges, duel arenas) only narrow *whether to act now* on top of it.
 */
export type CombatAttitude = 'hostile' | 'friendly'

const F = 'friendly', H = 'hostile'
/** Base relation between combat factions, row = actor, column = target. Overrides below refine PLAYER ↔ TOWN. */
const FACTION_RELATIONS: Readonly<Record<Faction, Readonly<Record<Faction, CombatAttitude>>>> = {
  [Faction.PLAYER]: { [Faction.PLAYER]: F, [Faction.ENEMY]: H, [Faction.TOWN]: H, [Faction.BANDIT]: H },
  [Faction.ENEMY]: { [Faction.PLAYER]: H, [Faction.ENEMY]: F, [Faction.TOWN]: H, [Faction.BANDIT]: H },
  [Faction.TOWN]: { [Faction.PLAYER]: H, [Faction.ENEMY]: H, [Faction.TOWN]: F, [Faction.BANDIT]: H },
  [Faction.BANDIT]: { [Faction.PLAYER]: H, [Faction.ENEMY]: H, [Faction.TOWN]: H, [Faction.BANDIT]: F },
}

/** Faction-table attitude only, without the owned-party override. For paths that only know a faction (a shooter, a rider). */
export function factionAttitude(actor: Faction, target: Faction): CombatAttitude {
  return FACTION_RELATIONS[actor][target]
}

/**
 * Single attitude rule. Allocation-free: hot targeting loops call it for every candidate.
 * Override: a player-owned party (or co-op body) and Town residents are allies until the resident
 * turns on the Player. Unowned PLAYER troops stay hostile to Town (#495).
 */
function resolveAttitude(actor: Faction, actorOwned: boolean, actorHostileToPlayer: boolean,
  target: Faction, targetOwned: boolean, targetHostileToPlayer: boolean): CombatAttitude {
  if (actor === Faction.PLAYER && target === Faction.TOWN && actorOwned) return targetHostileToPlayer ? H : F
  if (target === Faction.PLAYER && actor === Faction.TOWN && targetOwned) return actorHostileToPlayer ? H : F
  return FACTION_RELATIONS[actor][target]
}

const playerSide = (c: CombatAllegiance): boolean => Boolean(c.combatOwnership || c.coopPuppet)

export function combatAttitude(actor: CombatAllegiance, target: CombatAllegiance): CombatAttitude {
  return resolveAttitude(actor.faction, playerSide(actor), actor.hostileToPlayer === true,
    target.faction, playerSide(target), target.hostileToPlayer === true)
}

/** A player-owned Town party is allied to peaceful residents and opposes hostile residents. */
export function combatAllegiancesHostile(actor: CombatAllegiance, target: CombatAllegiance): boolean {
  return combatAttitude(actor, target) === H
}

/** The Player as a combat target: an owned PLAYER combatant. */
export const PLAYER_COMBATANT: Readonly<CombatAllegiance> = Object.freeze({ faction: Faction.PLAYER, combatOwnership: 'player-personal' })

/**
 * How an actor of `faction` regards the Player. `hostileToPlayer` is the actor's own turn against the
 * Player (a Town resident's crime retaliation, or a duel opponent of any faction); it makes the actor
 * a foe whatever its faction. Otherwise the faction table and owned-party override decide.
 */
export function combatAttitudeTowardPlayer(faction: Faction, hostileToPlayer: boolean): CombatAttitude {
  return hostileToPlayer ? H : resolveAttitude(faction, false, false, Faction.PLAYER, true, false)
}
