/**
 * BattleHighlights.ts
 * The player's standout moments in one battle, for the result screen's review.
 *
 * Streams settled combat events like BattleStatsTracker and keeps only a few counters;
 * battle-local, never written to Career saves.
 */
import type { CombatEvent } from './CombatAttribution'
import { PLAYER_ACTOR_ID } from '../camera/CombatFeel'

/** Kills no further apart than this continue a streak. */
export const KILL_STREAK_GAP_SECONDS = 5

export interface BattleHighlightsSummary {
  headshots: number
  perfectParries: number
  heaviestHit: number
  bestKillStreak: number
}

export class BattleHighlights {
  private headshots = 0
  private perfectParries = 0
  private heaviestHit = 0
  private streak = 0
  private bestStreak = 0
  private lastKillAt = -Infinity

  constructor(private readonly now: () => number = () => performance.now() / 1000) {}

  record(event: CombatEvent): void {
    if (event.type === 'hit_blocked') {
      if (event.parried && event.target.targetId === PLAYER_ACTOR_ID) this.perfectParries++
      return
    }
    if (event.source.actorId !== PLAYER_ACTOR_ID) return
    if (event.type === 'damage_applied') {
      if (event.headshot) this.headshots++
      this.heaviestHit = Math.max(this.heaviestHit, event.appliedDamage)
    } else if (event.type === 'actor_killed' && event.target.targetType === 'npc') {
      const at = this.now()
      this.streak = at - this.lastKillAt <= KILL_STREAK_GAP_SECONDS ? this.streak + 1 : 1
      this.lastKillAt = at
      this.bestStreak = Math.max(this.bestStreak, this.streak)
    }
  }

  /** Undefined until the player has a moment worth showing. */
  summary(): BattleHighlightsSummary | undefined {
    if (this.headshots === 0 && this.perfectParries === 0 && this.heaviestHit <= 0 && this.bestStreak === 0) return undefined
    return { headshots: this.headshots, perfectParries: this.perfectParries, heaviestHit: this.heaviestHit, bestKillStreak: this.bestStreak }
  }
}
