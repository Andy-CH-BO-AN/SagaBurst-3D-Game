/**
 * MountImpact.ts
 * Centralised swept-sphere mount impact detection and damage resolution.
 * Handles:
 *  1. Player-owned mount -> player-hostile NPCs (enemies, bandits, hostile Town; spawns damage numbers, HUD, sound)
 *  2. NPC-owned mount -> Player (routes through onDamagePlayer / damagePlayer + shield + HP bar)
 *  3. NPC-owned mount -> Hostile NPCs (no floating damage numbers, friendly fire strictly prohibited)
 */
import * as THREE from 'three'
import { clampToPlayableWorld, getTerrainHeight, isObstacleBodyPushBlocked, type ObstacleData } from '../world/Terrain'
import { PLAYER_RADIUS } from '../movement/MovementBalance'
import { PLAYER_FOOT_OFFSET } from '../player/PlayerFootBody'
import { Mount, MountState } from '../world/Mount'
import { Faction, type NPC } from '../world/NPC'
import { combatAllegiancesHostile, factionAttitude } from './CombatFaction'
import type { Player } from '../player/Player'
import { COMBAT_BALANCE, calculateMountImpactDamage } from './CombatBalance'
import { damageNpc, damageReceiver, type DamageResult } from './DamageRouter'
import type { DamageReceiver } from './DamageReceiver'
import type { SpatialGrid } from '../world/SpatialGrid'
import { isPlayerHostileNpc } from '../world/HostileNpcGrid'
import {
  createNpcCombatActorRef,
  createPlayerCombatActorRef,
  type CombatDamageContext,
  type CombatEventSink,
} from './CombatAttribution'

/** Swept line-segment collision check between mount trajectory and a target sphere. */
export function checkMountImpact(mount: Mount, targetPos: THREE.Vector3, targetRadius: number): boolean {
  if (mount.isFlyingMount || mount.skipImpactThisFrame) return false
  const dx = mount.group.position.x - mount.previousPosition.x
  const dz = mount.group.position.z - mount.previousPosition.z
  const px = targetPos.x - mount.previousPosition.x
  const pz = targetPos.z - mount.previousPosition.z
  const lineLenSq = dx * dx + dz * dz
  if (lineLenSq < 0.0001) return false
  let t = (px * dx + pz * dz) / lineLenSq
  t = Math.max(0, Math.min(1, t))
  const closestX = mount.previousPosition.x + t * dx
  const closestZ = mount.previousPosition.z + t * dz
  const distSq = (closestX - targetPos.x) ** 2 + (closestZ - targetPos.z) ** 2
  return distSq <= (targetRadius + 1.0) ** 2
}

/** Evaluates vertical elevation, min speed, and same-target cooldown before invoking onHit. */
export function applyMountImpactDamage(
  mount: Mount,
  target: object,
  targetPos: THREE.Vector3,
  now: number,
  onHit: (damage: number) => void
): boolean {
  if (mount.isFlyingMount || mount.skipImpactThisFrame) return false
  if (Math.abs(mount.group.position.y - targetPos.y) > 2.0) return false
  if (mount.movementSpeed > COMBAT_BALANCE.mountImpact.minSpeed && mount.canImpact(target, now)) {
    const damage = calculateMountImpactDamage(mount.movementSpeed, mount.isSprinting, mount.impactMultiplier)
    if (damage > 0) {
      onHit(damage)
      return true
    }
  }
  return false
}

const pushStart = new THREE.Vector3(), pushEnd = new THREE.Vector3()
/** Short swept steps stop at walls, abrupt terrain and the same playable boundary as normal movement. */
export function applyMountImpactKnockback(mount: Mount, target: NPC | Player, options: Pick<MountImpactOptions, 'obstacles' | 'worldBound'>, bottom = 0): void {
  if (mount.impactMultiplier <= 1 || target.dead || target.isMounted) return
  const position = target.group.position
  const dx = mount.group.position.x - mount.previousPosition.x, dz = mount.group.position.z - mount.previousPosition.z
  const length = Math.hypot(dx, dz)
  if (length < .0001 || !options.obstacles || options.worldBound === undefined) return
  const distance = Math.min(1.3, mount.movementSpeed * .06)
  const body = { position: pushStart, radius: bottom ? PLAYER_RADIUS : .5, height: bottom ? PLAYER_FOOT_OFFSET * 2 : 2.3,
    bottomOffset: bottom, walkSurfaces: true }
  for (let travelled = 0; travelled < distance; travelled += .1) {
    pushStart.copy(position); pushEnd.copy(position)
    const step = Math.min(.1, distance - travelled)
    pushEnd.x += dx / length * step; pushEnd.z += dz / length * step
    clampToPlayableWorld(pushEnd, options.worldBound)
    const ground = getTerrainHeight(pushEnd.x, pushEnd.z), oldGround = getTerrainHeight(position.x, position.z)
    pushEnd.y = position.y + ground - oldGround
    if (Math.abs(ground - oldGround) > .25 ||
      isObstacleBodyPushBlocked(body, pushEnd.x - pushStart.x, pushEnd.z - pushStart.z, options.obstacles, pushEnd.y)) break
    position.copy(pushEnd)
  }
}

export interface MountImpactOptions {
  obstacles?: ObstacleData[]
  worldBound?: number
  receivers?: readonly DamageReceiver[]
  onPlayerMountHitReceiver?: (target: DamageReceiver, result: DamageResult) => void
  /** Optional spatial grid for bounding nearby candidate queries to avoid O(M x N) scans. */
  npcGrid?: SpatialGrid<NPC>
  /** Optional faction-scoped hostile spatial grid to skip same-faction broadphase neighbors. */
  selectHostileNpcGrid?: (riderFaction: Faction) => SpatialGrid<NPC> | null
  /** Reusable candidate array to prevent per-frame garbage collection. */
  candidateBuffer?: NPC[]
  /**
   * Authoritative player damage callback (required).
   * Must supply the player's equipped shield and HP bar — MountImpact.ts must not guess these.
   */
  onDamagePlayer: (damage: number, context?: CombatDamageContext) => DamageResult
  /** Optional combat event sink used by attribution-only consumers such as BattleStats. */
  combatEvents?: CombatEventSink
  /** Damage multiplier for the player's mount only (Mounted Impact skill). */
  playerDamageMultiplier?: number
  /** Side-effects for Player mount impacting an enemy NPC (damage numbers, HUD, sound). */
  onPlayerMountHitNpc?: (damage: number, npc: NPC, result: DamageResult) => void
  onPlayerMountHitNpcAudio?: (damage: number, attackerMount: Mount, npc: NPC, result: DamageResult) => void
  /** Side-effects for Enemy mount impacting the Player (mount HP fill, hit sound). */
  onEnemyMountHitPlayer?: (damage: number, result: DamageResult) => void
  onEnemyMountHitPlayerAudio?: (damage: number, attackerMount: Mount, result: DamageResult) => void
  /** Side-effects for NPC mount impacting a hostile NPC (sound only, NO damage numbers). */
  onNpcMountHitNpc?: (damage: number, attackerMount: Mount, targetNpc: NPC, result: DamageResult) => void
}

/**
 * Resolves mount impacts across all controlled living mounts.
 * Explicitly distinguishes Player-owned mount vs NPC-owned mounts.
 */
export function resolveMountImpacts(
  mounts: Mount[],
  player: Player,
  npcs: NPC[],
  now: number,
  options: MountImpactOptions
): void {
  const candidateBuffer = options.candidateBuffer ?? []

  for (const mount of mounts) {
    if (mount.isFlyingMount || mount.state !== MountState.CONTROLLED || mount.dead) continue
    if (mount.skipImpactThisFrame) continue
    if (mount.movementSpeed <= COMBAT_BALANCE.mountImpact.minSpeed) continue

    // ── Case A: Player-Owned Mount ──
    if (mount === player.currentMount) {
      let candidates: NPC[]
      if (options.npcGrid) {
        const sweepDist = mount.group.position.distanceTo(mount.previousPosition)
        const queryRadius = Math.max(6.0, sweepDist + 2.0)
        candidates = options.npcGrid.getNearbyInto(mount.group.position, queryRadius, candidateBuffer)
      } else {
        candidates = npcs
      }

      for (const targetNpc of candidates) {
        // The same hostility rule as player melee: enemies, Career field bandits and hostile Town actors.
        if (targetNpc.dead || !isPlayerHostileNpc(targetNpc)) continue

        if (checkMountImpact(mount, targetNpc.combatPosition, 0.5)) {
          applyMountImpactDamage(mount, targetNpc, targetNpc.combatPosition, now, (damage) => {
            const scaledDamage = Math.round(damage * Math.max(0, options.playerDamageMultiplier ?? 1))
            const result = damageNpc(targetNpc, scaledDamage, {
              source: createPlayerCombatActorRef(player),
              method: 'mount-impact',
              emit: options.combatEvents,
            })
            if (result.hitSuccess) {
              if (!result.isMountHit) applyMountImpactKnockback(mount, targetNpc, options)
              options.onPlayerMountHitNpc?.(scaledDamage, targetNpc, result)
              options.onPlayerMountHitNpcAudio?.(scaledDamage, mount, targetNpc, result)
            }
          })
        }
      }
      for (const target of options.receivers ?? []) {
        if (!checkMountImpact(mount, target.combatPosition, 0.5)) continue
        applyMountImpactDamage(mount, target, target.combatPosition, now, damage => {
          const result = damageReceiver(target, Math.round(damage * Math.max(0, options.playerDamageMultiplier ?? 1)), {
            source: createPlayerCombatActorRef(player), method: 'mount-impact', emit: options.combatEvents,
          })
          if (result.hitSuccess) options.onPlayerMountHitReceiver?.(target, result)
        })
      }
      continue
    }

    // ── Case B: NPC-Owned Mount ──
    const riderFaction = mount.riderFaction
    if (riderFaction === null) continue

    // 1. NPC Mount -> Player (only if rider is ENEMY and player is targetable)
    if (riderFaction === Faction.ENEMY && player.targetable) {
      if (checkMountImpact(mount, player.position, 0.38)) {
        applyMountImpactDamage(mount, player, player.position, now, (damage) => {
          const rider = mount.riderNpc
          const context: CombatDamageContext = rider ? {
            source: createNpcCombatActorRef(rider),
            method: 'mount-impact',
            emit: options.combatEvents,
          } : { source: { actorId: 'unattributed-mount-impact', actorType: 'npc', allegiance: riderFaction, characterFaction: player.characterFaction }, method: 'mount-impact' }
          const result = options.onDamagePlayer(damage, context)
          if (result.hitSuccess) {
            if (!result.isMountHit) applyMountImpactKnockback(mount, player, options, PLAYER_FOOT_OFFSET)
            options.onEnemyMountHitPlayer?.(damage, result)
            options.onEnemyMountHitPlayerAudio?.(damage, mount, result)
          }
        })
      }
    }

    // 2. NPC Mount -> Hostile NPCs
    let candidates: NPC[]
    if (options.selectHostileNpcGrid || options.npcGrid) {
      const grid = options.selectHostileNpcGrid ? options.selectHostileNpcGrid(riderFaction) : options.npcGrid!
      if (!grid) {
        candidates = []
      } else {
        const sweepDist = mount.group.position.distanceTo(mount.previousPosition)
        const queryRadius = Math.max(6.0, sweepDist + 2.0)
        candidates = grid.getNearbyInto(mount.group.position, queryRadius, candidateBuffer)
      }
    } else {
      candidates = npcs
    }

    const rider = mount.riderNpc
    for (const targetNpc of candidates) {
      if (targetNpc.dead) continue
      // The rider's full allegiance: an NPC rider spares its teammates, and peaceful Town residents and owned PLAYER parties spare each other.
      if (rider ? !combatAllegiancesHostile(rider, targetNpc) : factionAttitude(riderFaction, targetNpc.faction) !== 'hostile') continue
      if (targetNpc.isMounted && targetNpc.mount === mount) continue // Do not damage own rider

      if (checkMountImpact(mount, targetNpc.combatPosition, 0.5)) {
        applyMountImpactDamage(mount, targetNpc, targetNpc.combatPosition, now, (baseDamage) => {
          // A private-squad rider's Mounted Impact scales its charge like the Player's.
          const damage = rider?.personalSkills ? Math.round(baseDamage * rider.personalMountedImpactMultiplier()) : baseDamage
          const result = damageNpc(targetNpc, damage, rider ? {
            source: createNpcCombatActorRef(rider),
            method: 'mount-impact',
            emit: options.combatEvents,
          } : { source: { actorId: 'unattributed-mount-impact', actorType: 'npc', allegiance: riderFaction, characterFaction: player.characterFaction }, method: 'mount-impact' })
          if (result.hitSuccess) {
            if (!result.isMountHit) applyMountImpactKnockback(mount, targetNpc, options)
            // NPC -> NPC: does NOT spawn floating damage numbers or change player HUD
            options.onNpcMountHitNpc?.(damage, mount, targetNpc, result)
          }
        })
      }
    }
  }
}
