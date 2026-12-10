/**
 * ShieldBash.ts
 * The on-foot player drives the shield forward (V): a short, cheap shove whose real job is to knock a
 * raised enemy shield aside so the next swing lands. Against an open target it is only a nudge.
 *
 * The player owns the timing (ShieldBashState); each scene resolves the impact against its own
 * targets with resolveShieldBash, through its usual damage routing. Battle-local; nothing is saved.
 */
import * as THREE from 'three'

export const SHIELD_BASH_KEY = 'KeyV'
export const SHIELD_BASH_STAMINA = 5
export const SHIELD_BASH_COOLDOWN_SECONDS = 1.5
/** Shield driven forward; the hit lands partway through. */
export const SHIELD_BASH_PUSH_SECONDS = 0.25
export const SHIELD_BASH_IMPACT_SECONDS = 0.12
/** Shield held low after the shove: the opening a bash costs. */
export const SHIELD_BASH_RECOVERY_SECONDS = 0.4
export const SHIELD_BASH_RANGE = 1.8
export const SHIELD_BASH_HALF_ARC = Math.PI / 6
/** Targets on another level (a rampart above, a ditch below) are out of reach. */
export const SHIELD_BASH_MAX_HEIGHT_GAP = 1.2
export const SHIELD_BASH_MAX_TARGETS = 2
export const SHIELD_BASH_DAMAGE = 5
/** A broken guard cannot raise the shield or start an attack for this long. */
export const SHIELD_BASH_GUARD_BREAK_SECONDS = 1
/** From this tier a raised shield holds against the shove; the bearer only reels. */
export const SHIELD_BASH_GUARD_BREAK_MAX_TIER = 4

export type ShieldBashPhase = 'ready' | 'push' | 'recovery'

/** Shield-arm extension (0..1) `elapsed` seconds into a shove: out to the impact, drawn back by the end of the push. */
export function shieldBashPushAt(elapsed: number): number {
  if (!(elapsed >= 0) || elapsed >= SHIELD_BASH_PUSH_SECONDS) return 0
  if (elapsed < SHIELD_BASH_IMPACT_SECONDS) return elapsed / SHIELD_BASH_IMPACT_SECONDS
  return 1 - (elapsed - SHIELD_BASH_IMPACT_SECONDS) / (SHIELD_BASH_PUSH_SECONDS - SHIELD_BASH_IMPACT_SECONDS)
}

/** Player-side timing: one shove at a time, stamina and cooldown gated. */
export class ShieldBashState {
  private elapsed = 0
  private active = false
  private cooldown = 0
  private impactFired = false
  private impactPending = false

  get phase(): ShieldBashPhase {
    if (!this.active) return 'ready'
    return this.elapsed < SHIELD_BASH_PUSH_SECONDS ? 'push' : 'recovery'
  }
  get busy(): boolean { return this.active }
  get cooldownRemaining(): number { return this.cooldown }

  /** Shield forced forward during the push and down during recovery; null leaves the player's own guard. */
  get shieldOverride(): boolean | null {
    const phase = this.phase
    return phase === 'push' ? true : phase === 'recovery' ? false : null
  }

  /** 0..1 extension of the shield arm: out fast to the impact, drawn back by the end of the push. */
  get push(): number { return this.active ? shieldBashPushAt(this.elapsed) : 0 }

  /** Starts a shove when ready and allowed; the caller spends the stamina on true. */
  tryStart(stamina: number, canAct: boolean): boolean {
    if (!canAct || this.active || this.cooldown > 0 || stamina < SHIELD_BASH_STAMINA) return false
    this.active = true
    this.elapsed = 0
    this.impactFired = false
    this.impactPending = false
    this.cooldown = SHIELD_BASH_COOLDOWN_SECONDS
    return true
  }

  /** A landed shove is resolved in the frame it lands; one the scene did not consume is dropped, never replayed. */
  update(dt: number): void {
    this.impactPending = false
    this.cooldown = Math.max(0, this.cooldown - dt)
    if (!this.active) return
    this.elapsed += dt
    if (!this.impactFired && this.elapsed >= SHIELD_BASH_IMPACT_SECONDS) {
      this.impactFired = true
      this.impactPending = true
    }
    if (this.elapsed >= SHIELD_BASH_PUSH_SECONDS + SHIELD_BASH_RECOVERY_SECONDS) this.active = false
  }

  /** True once per shove, on the frame the shield lands. */
  consumeImpact(): boolean {
    const pending = this.impactPending
    this.impactPending = false
    return pending
  }

  /** Death, mounting or a scene reset drops the shove; the cooldown stays. */
  cancel(): void {
    this.active = false
    this.impactPending = false
  }
}

export interface ShieldBashCandidate {
  readonly combatPosition: THREE.Vector3
  readonly dead: boolean
  readonly isMounted: boolean
}

/** Nearest living on-foot candidates in the frontal arc, at most SHIELD_BASH_MAX_TARGETS. */
export function selectShieldBashTargets<T extends ShieldBashCandidate>(origin: THREE.Vector3, facingYaw: number, candidates: readonly T[]): T[] {
  const fx = Math.sin(facingYaw), fz = Math.cos(facingYaw)
  const cosArc = Math.cos(SHIELD_BASH_HALF_ARC)
  const hits: { target: T; distance: number }[] = []
  for (const target of candidates) {
    if (target.dead || target.isMounted) continue
    const p = target.combatPosition
    if (Math.abs(p.y - origin.y) > SHIELD_BASH_MAX_HEIGHT_GAP) continue
    const dx = p.x - origin.x, dz = p.z - origin.z
    const distance = Math.hypot(dx, dz)
    if (distance > SHIELD_BASH_RANGE) continue
    // Someone pressed against the player is always in front of the shield.
    if (distance > 0.35 && (dx * fx + dz * fz) / distance < cosArc) continue
    hits.push({ target, distance })
  }
  hits.sort((a, b) => a.distance - b.distance)
  return hits.slice(0, SHIELD_BASH_MAX_TARGETS).map(hit => hit.target)
}

export type ShieldBashOutcome = 'guard-break' | 'shove'

/** A raised shield below the tier cap is knocked aside; everything else only reels. */
export function shieldBashOutcome(target: { readonly shieldRaised: boolean; readonly tier: number }): ShieldBashOutcome {
  return target.shieldRaised && target.tier <= SHIELD_BASH_GUARD_BREAK_MAX_TIER ? 'guard-break' : 'shove'
}

export interface ShieldBashTarget extends ShieldBashCandidate {
  readonly shieldRaised: boolean
  readonly tier: number
  applyGuardBreak(seconds: number): void
}

export interface ShieldBashHost<T> {
  /** Applies SHIELD_BASH_DAMAGE through the scene's routing; false when the scene refused the hit. */
  hit(target: T): boolean
  /** Label, sound and numbers for an applied shove. */
  feedback(target: T, outcome: ShieldBashOutcome): void
  /** Co-op guests mirror NPCs the host owns: their guard is the host's to break. */
  readonly canBreakGuard?: boolean
}

/** Resolves one landed shove; returns how many targets it struck. */
export function resolveShieldBash<T extends ShieldBashTarget>(
  origin: THREE.Vector3, facingYaw: number, candidates: readonly T[], host: ShieldBashHost<T>,
): number {
  let struck = 0
  for (const target of selectShieldBashTargets(origin, facingYaw, candidates)) {
    // Read the guard before the hit: the stagger and any death change it.
    const outcome = shieldBashOutcome(target)
    if (!host.hit(target)) continue
    struck++
    if (outcome === 'guard-break' && host.canBreakGuard !== false && !target.dead) target.applyGuardBreak(SHIELD_BASH_GUARD_BREAK_SECONDS)
    host.feedback(target, outcome)
  }
  return struck
}
