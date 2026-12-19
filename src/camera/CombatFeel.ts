/**
 * CombatFeel.ts
 * Presentation response to the local player's combat events: camera trauma, hit-stop
 * holds on the bodies involved, and a nudge for static targets such as training dummies.
 *
 * It only listens to the existing CombatEventStream. Damage, HP, attribution and merit
 * are already settled when an event arrives; nothing here changes them.
 */
import type { CombatEvent, CombatTargetRef } from '../combat/CombatAttribution'

export const PLAYER_ACTOR_ID = 'player'
const STORAGE_KEY = 'sagaburst_combat_feel_v1'

let enabled = readStoredEnabled()

function readStoredEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

/** Player preference; on by default. */
export function isCombatFeelEnabled(): boolean { return enabled }

export function setCombatFeelEnabled(value: boolean): void {
  enabled = value
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, value ? '1' : '0')
  } catch {
    // Storage may be unavailable; the choice still applies to this session.
  }
}

export interface CombatFeelResponse {
  /** Camera trauma to add, 0–1. */
  trauma: number
  /** Animation hold on the event's source body, in seconds. */
  sourceHold: number
  /** Animation hold on the event's target body, in seconds. */
  targetHold: number
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** Heavier hits freeze longer: about 3 frames for a light cut, 7 for a lance charge. */
function meleeHold(damage: number): number { return 0.05 + 0.07 * clamp01(damage / 150) }
function meleeTrauma(damage: number): number { return 0.14 + 0.26 * clamp01(damage / 150) }

/** How strongly one combat event should be felt by the local player; null when it is not theirs. */
export function combatFeelResponse(event: CombatEvent, playerId = PLAYER_ACTOR_ID): CombatFeelResponse | null {
  const byPlayer = event.source.actorId === playerId
  const toPlayer = event.target.targetId === playerId
  if (!byPlayer && !toPlayer) return null
  // Ranged hits land far from the shooter; they get a hit marker, not a body freeze.
  if (event.method === 'projectile' || event.method === 'fall' || event.method === 'siege') {
    return toPlayer && event.type === 'damage_applied' && event.appliedDamage > 0
      ? { trauma: 0.18 + 0.3 * clamp01(event.appliedDamage / 80), sourceHold: 0, targetHold: 0 }
      : null
  }

  switch (event.type) {
    case 'damage_applied': {
      if (event.appliedDamage <= 0) return null
      if (toPlayer) return { trauma: 0.22 + 0.4 * clamp01(event.appliedDamage / 80), sourceHold: 0.05, targetHold: 0 }
      if (event.attackSource === 'xongkoro') return { trauma: 0.32, sourceHold: 0.08, targetHold: 0.08 }
      if (event.attackSource === 'unarmed') return { trauma: 0.1, sourceHold: 0.04, targetHold: 0.05 }
      if (event.method === 'mount-impact') {
        return { trauma: 0.2 + 0.3 * clamp01(event.appliedDamage / 100), sourceHold: 0, targetHold: 0.07 }
      }
      const hold = meleeHold(event.appliedDamage)
      return { trauma: meleeTrauma(event.appliedDamage), sourceHold: hold, targetHold: hold }
    }
    case 'hit_blocked': {
      const impact = clamp01(event.blockedImpact / 60)
      // Our blade bounces off a shield, or theirs bounces off ours: the attacker's swing stalls.
      return byPlayer
        ? { trauma: 0.14 + 0.12 * impact, sourceHold: 0.06, targetHold: 0.04 }
        : { trauma: 0.12 + 0.2 * impact, sourceHold: 0.07, targetHold: 0 }
    }
    case 'actor_killed':
      return byPlayer ? { trauma: 0.15, sourceHold: 0, targetHold: 0.09 } : null
    case 'structure_damaged':
      return byPlayer && event.appliedDamage > 0 ? { trauma: 0.12, sourceHold: 0.05, targetHold: 0 } : null
    case 'structure_destroyed':
      return byPlayer ? { trauma: 0.35, sourceHold: 0, targetHold: 0 } : null
  }
}

export interface CombatFeelHooks {
  addTrauma(amount: number): void
  /** `actorId` is the player id or an NPC combatant id; unknown ids are ignored. */
  holdActor(actorId: string, seconds: number): void
  /** Static targets without an animator (training dummies) rock instead of freezing. */
  nudgeTarget(target: CombatTargetRef, strength: number): void
}

export class CombatFeelDirector {
  constructor(private readonly hooks: CombatFeelHooks, private readonly isEnabled: () => boolean = isCombatFeelEnabled) {}

  readonly handle = (event: CombatEvent): void => {
    if (!this.isEnabled()) return
    const response = combatFeelResponse(event)
    if (!response) return
    if (response.trauma > 0) this.hooks.addTrauma(response.trauma)
    if (response.sourceHold > 0) this.hooks.holdActor(event.source.actorId, response.sourceHold)
    if (response.targetHold > 0 || event.target.targetType === 'training') {
      if (event.target.targetType === 'player' || event.target.targetType === 'npc') {
        this.hooks.holdActor(event.target.targetId, response.targetHold)
      } else if (event.type === 'damage_applied') {
        this.hooks.nudgeTarget(event.target, clamp01(event.appliedDamage / 120))
      }
    }
  }
}
