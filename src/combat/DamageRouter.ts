/**
 * DamageRouter.ts
 * Centralised damage routing for mounted/unmounted entities and destructible structures.
 */
import type { NPC } from '../world/NPC'
import { npcCombatDisplayName } from '../ui/CombatTargetDisplayName'
import type { Mount } from '../world/Mount'
import type { Player } from '../player/Player'
import type { HpBar } from '../ui/HpBar'
import { weaponShieldImpact } from './ShieldBlocking'
import { battleFormationDamageMultiplier } from '../battle/BattleFormation'
import { armorBreakPenetration } from '../rpg/SkillManager'
import { aiParryChance } from './ReactiveGuard'
import type { DamageReceiver } from './DamageReceiver'
import type {
  DamageableObstacle,
  DamageableObstacleHitResult,
} from '../world/DamageableObstacle'
import {
  createMountCombatTargetRef,
  createNpcCombatActorRef,
  createNpcCombatTargetRef,
  createPlayerCombatTargetRef,
  createPlayerCombatActorRef,
  type CombatActorRef,
  createStructureCombatTargetRef,
  emitActorKilled,
  emitDamageApplied,
  emitHitBlocked,
  emitStructureDamage,
  type CombatDamageContext,
} from './CombatAttribution'

export interface DamageResult {
  /** Whether takeDamage() accepted the hit (target was not already dead). */
  hitSuccess: boolean
  /** Requested damage before physical shield absorption / HP clamping. */
  requestedDamage: number
  /** Actual HP removed after reduction and overkill clamping. */
  appliedDamage: number
  /** Actual shield impact absorbed, including a successful block that removes no HP. */
  blockedImpact: number
  /** Stable runtime identity for the entity that actually took the hit. */
  targetId: string
  /** Display name of the entity that actually took the hit (mount or entity). */
  targetName: string
  /** True only when this hit caused the actual damage target to die. */
  killed: boolean
  /** HP ratio (0-1) of the entity that took the hit. */
  hpRatio: number
  /** True when the hit went to the mount rather than the rider/player. */
  isMountHit: boolean
  /** True when the mount died as a result of this hit (triggers dismount). */
  mountDied: boolean
}

/**
 * LAN co-op guest: the host owns every NPC/mount HP, so the guest forwards its
 * hits instead of applying them. A hook returns a presentation-only result, or
 * undefined to fall through to normal local damage.
 */
export interface DamageInterceptor {
  npc?(npc: NPC, damage: number, context?: CombatDamageContext): DamageResult | undefined
  mount?(mount: Mount, damage: number, context?: CombatDamageContext): DamageResult | undefined
  player?(player: Player, damage: number, context?: CombatDamageContext): DamageResult | undefined
  obstacle?(obstacle: DamageableObstacle, damage: number, context?: CombatDamageContext): DamageableObstacleHitResult | undefined
}
let damageInterceptor: DamageInterceptor | null = null
export function setDamageInterceptor(next: DamageInterceptor | null): void { damageInterceptor = next }

/** Receiver owns its lifetime; combat callers retain their existing damage formulas. */
export function damageReceiver(target: DamageReceiver, damage: number, context?: CombatDamageContext): DamageResult {
  const appliedDamage = target.receiveDamage(damage)
  emitDamageApplied(context, target.damageTarget, damage, appliedDamage)
  return {
    hitSuccess: appliedDamage > 0, requestedDamage: damage, appliedDamage, blockedImpact: 0,
    targetId: target.damageTarget.targetId, targetName: target.damageTarget.name,
    killed: false, hpRatio: 1, isMountHit: false, mountDied: false,
  }
}

/** Only an authoritative geometric SHIELD_HIT can consume durability. */
function shieldDamage(target: NPC | Player, damage: number, context?: CombatDamageContext): { damage: number; blockedImpact: number } {
  if (target.dead || context?.contact?.kind !== 'shield'
    || (context.method !== 'melee' && context.method !== 'projectile') || !target.shield?.active) return { damage, blockedImpact: 0 }
  const player = 'blockingLevel' in target ? target : null
  const blockingLevel = player ? player.blockingLevel : ((target as NPC).coopBlockingLevel ?? 0)
  const result = target.shield.absorb(damage, context.method === 'projectile' || (context.attackSource ?? context.contact?.attackSource) === 'xongkoro' ? 1 : weaponShieldImpact(context.weaponId, context.source.isMounted), blockingLevel,
    armorBreakPenetration(context.source.armorBreakLevel))
  const parried = isPerfectParry(target, context, result.blockedImpact)
  emitHitBlocked(context, player ? createPlayerCombatTargetRef(player) : createNpcCombatTargetRef(target as NPC), result.blockedImpact, parried)
  target.shieldCollider?.refreshVisibility()
  // combat-faction: kept as before, without hostileToTarget only ENEMY sources give the Player block feedback (bandits do not). Open question.
  const hostile = context.hostileToTarget ?? context.source.allegiance === 'ENEMY'
  if (player && !player.spectatorOnly && hostile && context.source.actorType !== 'player' && result.blockedImpact > 0) {
    player.onShieldBlock?.(result.blockedImpact)
  }
  return { damage: result.damage, blockedImpact: result.blockedImpact }
}

/**
 * A melee block becomes a perfect parry when the player raised the shield inside the timing window,
 * or by a tier roll for an AI bearer. Mounted charges and the eagle cannot be parried.
 */
export function isPerfectParry(target: NPC | Player, context: CombatDamageContext, blockedImpact: number, roll: () => number = Math.random): boolean {
  if (blockedImpact <= 0 || context.method !== 'melee' || context.source.isMounted) return false
  if ((context.attackSource ?? context.contact?.attackSource) === 'xongkoro') return false
  if ('perfectParryWindowOpen' in target) return target.perfectParryWindowOpen
  return roll() < aiParryChance(target.tier)
}

function routedMount(attached: Mount | null, context?: CombatDamageContext): Mount | undefined {
  if (context?.method === 'mount-impact') return attached && !attached.dead ? attached : undefined
  if ((context?.method === 'melee' || context?.method === 'projectile') && context.contact?.kind === 'mount') {
    return context.contact.mount ?? attached ?? undefined
  }
  return undefined
}

/** Independent mount target: no rider HP damage, shield mitigation or actor-killed event. */
export function damageMount(mount: Mount, damage: number, context?: CombatDamageContext, owner: CombatActorRef | undefined = mount.combatOwner): DamageResult {
  const intercepted = damageInterceptor?.mount?.(mount, damage, context)
  if (intercepted) return intercepted
  const target = createMountCombatTargetRef(mount, owner)
  const beforeHp = mount.currentHp, wasDead = mount.dead
  // Capture the original attacker before Mount releases its rider. The later
  // landing is a distinct environmental event, never another projectile hit.
  if (!wasDead && mount.isFlyingMount && damage >= beforeHp) mount.knockdownContext = context
  const armor = wasDead || mount.disposed ? { damage, blockedImpact: 0 }
    : mount.armor?.absorbWeapon(damage, context) ?? { damage, blockedImpact: 0 }
  const hitSuccess = mount.takeDamage(armor.damage)
  if (hitSuccess && armor.blockedImpact > 0) emitHitBlocked(context, target, armor.blockedImpact)
  const appliedDamage = Math.max(0, beforeHp - mount.currentHp)
  const mountDied = !wasDead && mount.dead
  emitDamageApplied(context, target, damage, appliedDamage, mountDied)
  return {
    hitSuccess, requestedDamage: damage, appliedDamage, blockedImpact: armor.blockedImpact, targetId: target.targetId,
    targetName: target.name, killed: mountDied, hpRatio: mount.currentHp / mount.maxHp,
    isMountHit: true, mountDied,
  }
}

/** Physical contact controls melee/projectiles; mount-impact explicitly targets a living mount. */
/** Projectile hits in the head band deal this multiple. */
export const HEADSHOT_DAMAGE_MULTIPLIER = 2

export function damageNpc(
  npc: NPC,
  damage: number,
  context?: CombatDamageContext,
): DamageResult {
  if (context?.method === 'projectile' && context.contact?.headshot) damage *= HEADSHOT_DAMAGE_MULTIPLIER
  const intercepted = damageInterceptor?.npc?.(npc, damage, context)
  if (intercepted) return intercepted
  if (context?.method !== 'fall' && npc.battleFormation) {
    damage *= battleFormationDamageMultiplier(npc.battleFormation.kind)
  }
  const requestedDamage = damage
  const shield = shieldDamage(npc, damage, context), finalDamage = shield.damage

  const mount = routedMount(npc.mount, context)
  if (mount) {
    const result = damageMount(mount, damage, context, mount.combatOwner ?? (mount === npc.mount ? createNpcCombatActorRef(npc) : undefined))
    if (result.mountDied && npc.mount === mount) npc.dismountFromMount()
    return result
  }

  const target = createNpcCombatTargetRef(npc)
  // Lethal damage dismounts the rider, so retain the hit-time presentation.
  const targetName = npcCombatDisplayName(npc)
  const beforeHp = npc.hp
  const wasDead = npc.dead
  const hitSuccess = finalDamage === 0 ? !npc.dead : context?.method === 'fall' ? npc.takeFallDamage(finalDamage) : npc.takeDamage(finalDamage)
  const appliedDamage = Math.max(0, beforeHp - npc.hp)
  const killed = !wasDead && npc.dead

  emitDamageApplied(context, target, requestedDamage, appliedDamage)
  if (killed) emitActorKilled(context, target)

  return {
    hitSuccess,
    requestedDamage,
    appliedDamage,
    blockedImpact: shield.blockedImpact,
    targetId: target.targetId,
    targetName,
    killed,
    hpRatio: npc.hpRatio,
    isMountHit: false,
    mountDied: false,
  }
}

/** Apply a hit to the actual contacted entity, independently of Player mounted state. */
export function damagePlayer(
  player: Player,
  damage: number,
  hpBar: Pick<HpBar, 'setFill'>,
  _equippedShieldId: string | null,
  context?: CombatDamageContext,
): DamageResult {
  if (context?.method === 'projectile' && context.contact?.headshot) damage *= HEADSHOT_DAMAGE_MULTIPLIER
  const intercepted = damageInterceptor?.player?.(player, damage, context)
  if (intercepted) return intercepted
  const requestedDamage = damage
  if (player.spectatorOnly || player.dead) {
    return {
      hitSuccess: false,
      requestedDamage,
      appliedDamage: 0,
      blockedImpact: 0,
      targetId: 'player',
      targetName: 'Player',
      killed: false,
      hpRatio: player.hpRatio,
      isMountHit: false,
      mountDied: false,
    }
  }

  const shieldHit = player.shield?.active && context?.contact?.kind === 'shield' && (context.method === 'melee' || context.method === 'projectile')
  const shield = shieldDamage(player, damage, context), finalDamage = shield.damage

  const mount = routedMount(player.currentMount, context)
  if (mount) {
    const result = damageMount(mount, damage, context, mount.combatOwner ?? (mount === player.currentMount ? createPlayerCombatActorRef(player) : undefined))
    if (result.mountDied && player.currentMount === mount) player.dismountFromMount()
    return result
  }

  const target = createPlayerCombatTargetRef(player)
  const beforeHp = player.hp
  const wasDead = player.dead
  const hitSuccess = finalDamage === 0 ? !player.dead : context?.method === 'fall' ? player.takeFallDamage(finalDamage, hpBar) : player.takeDamage(finalDamage, hpBar, Boolean(shieldHit))
  const appliedDamage = Math.max(0, beforeHp - player.hp)
  const killed = !wasDead && player.dead

  emitDamageApplied(context, target, requestedDamage, appliedDamage)
  if (killed) emitActorKilled(context, target)

  return {
    hitSuccess,
    requestedDamage,
    appliedDamage,
    blockedImpact: shield.blockedImpact,
    targetId: target.targetId,
    targetName: 'Player',
    killed,
    hpRatio: player.hpRatio,
    isMountHit: false,
    mountDied: false,
  }
}

/** Apply structure damage and emit the structure-specific attribution events. */
export function damageObstacle(
  obstacle: DamageableObstacle,
  damage: number,
  context?: CombatDamageContext,
): DamageableObstacleHitResult {
  const intercepted = damageInterceptor?.obstacle?.(obstacle, damage, context)
  if (intercepted) return intercepted
  const result = obstacle.takeDamage(damage)
  const target = createStructureCombatTargetRef(obstacle)
  emitStructureDamage(
    context,
    target,
    damage,
    result.appliedDamage,
    result.hpRatio,
    result.destroyed,
  )
  return result
}
