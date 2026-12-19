/**
 * ReactiveGuard.ts
 * When an AI shield bearer raises its shield on its own, and when a block becomes a perfect parry.
 *
 * A soldier reads its current target: an archer drawing on it, or a melee fighter swinging in reach,
 * is a threat it may answer by raising the shield; a shot already in the air warns its intended
 * target with the flight time. Each threat gets one roll by tier, so a T1 levy often stands open
 * and a T5 veteran usually covers. Battle-local state; nothing here is saved.
 */
import type { UnitTier } from '../battle/UnitPresetCatalog'

export type GuardThreat = 'none' | 'ranged' | 'melee'

/** Chance by tier that a soldier answers a threat by raising its shield. */
const GUARD_CHANCE: Readonly<Record<UnitTier, number>> = { 1: 0.2, 2: 0.35, 3: 0.5, 4: 0.65, 5: 0.8 }
/** Chance by tier that an AI shield block becomes a perfect parry. */
const PARRY_CHANCE: Readonly<Record<UnitTier, number>> = { 1: 0.04, 2: 0.08, 3: 0.12, 4: 0.18, 5: 0.25 }

export function guardChance(tier: UnitTier): number { return GUARD_CHANCE[tier] ?? GUARD_CHANCE[1] }
export function aiParryChance(tier: UnitTier): number { return PARRY_CHANCE[tier] ?? PARRY_CHANCE[1] }

/** A melee swing this close reads as a threat to the shield bearer. */
export const MELEE_GUARD_RANGE = 3.5
/** Archers closer than this are fought, not guarded against. */
export const RANGED_GUARD_MIN_RANGE = 5
/** Guard held after a successful roll against a swing or a drawn bow. */
const MELEE_GUARD_SECONDS = 0.7
const RANGED_GUARD_SECONDS = 1.2
/** Shield stays up this long past an incoming shot's expected arrival. */
const PROJECTILE_GUARD_MARGIN = 0.35
const MAX_PROJECTILE_GUARD_SECONDS = 2.5
/** After a failed roll the same soldier does not roll again this soon. */
const REROLL_SECONDS = 1

/** Player shield raised this recently before a melee block is a perfect parry. */
export const PLAYER_PARRY_WINDOW_SECONDS = 0.18
/** A parried attacker cannot start another attack for this long. */
export const PARRY_STUN_SECONDS = 1.1

export interface GuardTargetView {
  distance: number
  /** Target's active weapon is a bow or javelin. */
  ranged: boolean
  /** A ranged target is drawing or aiming. */
  aiming: boolean
  /** A melee target is mid-swing. */
  swinging: boolean
}

export function guardThreatFrom(target: GuardTargetView | null): GuardThreat {
  if (!target) return 'none'
  if (target.ranged) return target.aiming && target.distance >= RANGED_GUARD_MIN_RANGE ? 'ranged' : 'none'
  return target.swinging && target.distance <= MELEE_GUARD_RANGE ? 'melee' : 'none'
}

export class ReactiveGuard {
  private hold = 0
  private reroll = 0
  private lastThreat: GuardThreat = 'none'

  get raised(): boolean { return this.hold > 0 }

  /**
   * Advance one AI frame. `canGuard` is false while the bearer has no usable shield, is mounted,
   * or is mid-attack; the guard then drops at once.
   */
  update(dt: number, threat: GuardThreat, chance: number, canGuard: boolean, roll: () => number = Math.random): boolean {
    this.hold = Math.max(0, this.hold - dt)
    this.reroll = Math.max(0, this.reroll - dt)
    if (!canGuard) { this.hold = 0; this.lastThreat = threat; return false }
    // A new threat (or one persisting past the re-roll delay) earns a roll; an active guard only extends.
    if (threat !== 'none' && this.hold <= 0 && (threat !== this.lastThreat || this.reroll <= 0)) {
      if (roll() < chance) this.hold = threat === 'melee' ? MELEE_GUARD_SECONDS : RANGED_GUARD_SECONDS
      else this.reroll = REROLL_SECONDS
    }
    this.lastThreat = threat
    return this.raised
  }

  /** A shot aimed at this bearer arrives in `etaSeconds`; one roll decides whether it covers. */
  warnProjectile(etaSeconds: number, chance: number, roll: () => number = Math.random): void {
    if (!Number.isFinite(etaSeconds) || etaSeconds < 0) return
    if (roll() >= chance) return
    this.hold = Math.max(this.hold, Math.min(MAX_PROJECTILE_GUARD_SECONDS, etaSeconds + PROJECTILE_GUARD_MARGIN))
  }

  /** Attacking, dismounting or dying drops the shield immediately. */
  drop(): void { this.hold = 0 }
}

/** Tracks how long the player's shield has been up, for the perfect-parry timing window. */
export class ParryTimer {
  private raisedSeconds = Infinity
  update(dt: number, raised: boolean): void {
    this.raisedSeconds = raised ? (Number.isFinite(this.raisedSeconds) ? this.raisedSeconds + dt : 0) : Infinity
  }
  get windowOpen(): boolean { return this.raisedSeconds <= PLAYER_PARRY_WINDOW_SECONDS }
  reset(): void { this.raisedSeconds = Infinity }
  /** The shield moved without the player raising it (a shield bash): count it as raised long ago, so no window opens. */
  suppress(): void { this.raisedSeconds = PLAYER_PARRY_WINDOW_SECONDS + 1 }
}
