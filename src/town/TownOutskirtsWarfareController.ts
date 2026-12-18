import { horseVariantForStableKey } from '../world/HorseAssetRegistry'
import { gameplayNpcSpawns, trackNpcSpawn, type NpcSpawnBatch, type NpcSpawnScheduler } from '../world/NpcSpawnScheduler'
import * as THREE from 'three'
import { followLocalOffset, followSlotWorldPosition } from '../battle/FollowOrder'
import { FollowTrail } from '../battle/FollowTrail'
import type { NpcSpawnSpec } from '../battle/BattleSpawner'
import type { CareerProfile } from '../career/CareerProfile'
import { snapshotCommandActor, restoreCommandActor } from '../career/CareerCommandActorCheckpoint'
import { parseCommandActorCheckpoint } from '../career/CareerCommandAuthority'
import type { PersonalActorCheckpoint } from '../career/CareerPersonalSquadMission'
import type { NavigationWorld } from '../navigation/NavigationWorld'
import type { Player } from '../player/Player'
import type { CharacterFaction } from '../world/CharacterVisuals'
import { Mount, MountType, mountTypeFromId } from '../world/Mount'
import { AIType, Faction, NPC, type BanditAggroState } from '../world/NPC'
import { SpatialGrid } from '../world/SpatialGrid'
import type { ObstacleData } from '../world/Terrain'
import { townWartimeHostile } from './TownWartime'
import { townRetirementExitPoint, TOWN_RETIREMENT_EXIT_LINE } from './TownBounds'
import {
  OUTSKIRTS_ALERT_RANGE, OUTSKIRTS_CAVALRY_SPEED, OUTSKIRTS_ENCOUNTER_LEASH,
  OUTSKIRTS_FOOT_SPEED, OUTSKIRTS_SENSOR_INTERVAL, outskirtsActorId, outskirtsCavalryFaction,
  outskirtsEnabled, outskirtsSquadSpecs, outskirtsCavalryTier, outskirtsCavalryMember, type OutskirtsCavalryTier, type OutskirtsSquadSpec,
} from './TownOutskirtsRules'

export type OutskirtsSquadState = 'SPAWNING' | 'PATROLLING' | 'ENGAGING' | 'REGROUPING' | 'ENTERING' | 'RESPAWN_COOLDOWN' | 'SIEGE_OWNED' | 'RETIRING' | 'SUSPENDED'
export interface OutskirtsSquad {
  readonly id: string
  readonly spec: OutskirtsSquadSpec
  readonly route: THREE.Vector3[]
  members: NPC[]
  mounts: Mount[]
  leader: NPC | null
  state: OutskirtsSquadState
  waypoint: number
  generation: number
  cavalryTier: OutskirtsCavalryTier
  spawnArrivalState: OutskirtsSquadState
  readonly retirementPoint: THREE.Vector3
  engagementOrigin: THREE.Vector3 | null
  readonly trail: FollowTrail
  sensorRemaining: number
  commandedWaypoint: THREE.Vector3 | null
  respawnRemaining?: number
}
export interface SiegeCavalryClaim {
  actors: NPC[]
  mounts: Mount[]
  squadIds: string[]
  /** Confirm in the same synchronous transaction, after the mission roster is saved. */
  claim(): void
}
export interface OutskirtsFactories {
  createNpc(spec: NpcSpawnSpec): NPC
  createMount(x: number, z: number, type: MountType): Mount
}
export interface TownOutskirtsCheckpoint {
  squads: { id: string; generation: number; state: OutskirtsSquadState; waypoint: number; respawnRemaining?: number;
    cavalryTier?: OutskirtsCavalryTier; spawnArrivalState?: OutskirtsSquadState;
    engagementOrigin?: { x: number; y: number; z: number }; encounters?: Record<string, BanditAggroState>;
    members: Record<string, PersonalActorCheckpoint> }[]
}
export function parseTownOutskirtsCheckpoint(value: unknown): TownOutskirtsCheckpoint | undefined {
  if (!value || typeof value !== 'object' || !Array.isArray((value as TownOutskirtsCheckpoint).squads)) return undefined
  const known = new Set(outskirtsSquadSpecs().map(spec => spec.id))
  const states: OutskirtsSquadState[] = ['SPAWNING', 'PATROLLING', 'ENGAGING', 'REGROUPING', 'ENTERING', 'RESPAWN_COOLDOWN', 'SIEGE_OWNED', 'RETIRING']
  const squads: TownOutskirtsCheckpoint['squads'] = []
  for (const raw of (value as TownOutskirtsCheckpoint).squads) {
    if (!raw || !known.has(raw.id) || squads.some(s => s.id === raw.id) || !Number.isSafeInteger(raw.generation) || raw.generation < 0
      || !Number.isSafeInteger(raw.waypoint) || raw.waypoint < 0 || !states.includes(raw.state)) continue
    const spec = outskirtsSquadSpecs().find(s => s.id === raw.id)!
    const ids = Array.from({ length: spec.size }, (_, index) => outskirtsActorId(raw.id, index, raw.generation))
    const members = Object.fromEntries(ids.flatMap(id => {
      const member = parseCommandActorCheckpoint(raw.members?.[id])
      return member ? [[id, member]] : []
    }))
    squads.push({ id: raw.id, generation: raw.generation, state: raw.state, waypoint: raw.waypoint,
      cavalryTier: raw.cavalryTier === 4 && spec.kind === 'cavalry' ? 4 : 2,
      ...(raw.spawnArrivalState && ['PATROLLING', 'ENGAGING', 'REGROUPING', 'ENTERING', 'RETIRING'].includes(raw.spawnArrivalState)
        ? { spawnArrivalState: raw.spawnArrivalState } : {}),
      ...(raw.engagementOrigin && [raw.engagementOrigin.x, raw.engagementOrigin.y, raw.engagementOrigin.z].every(Number.isFinite)
        ? { engagementOrigin: { ...raw.engagementOrigin } } : {}),
      ...(raw.encounters && typeof raw.encounters === 'object' ? { encounters: Object.fromEntries(Object.entries(raw.encounters)
        .filter(([id, state]) => ids.includes(id) && ['idle', 'alerted', 'provoked', 'returning'].includes(state))) } : {}),
      members, ...(Number.isFinite(raw.respawnRemaining) ? { respawnRemaining: Math.min(60, Math.max(0, raw.respawnRemaining!)) } : {}) })
  }
  return { squads }
}

const TRAVEL_COMMAND = -5
const EVACUATION_COMMAND = -5101
const BANDIT_LOADOUT = { meleeWeaponId: 'rusty_dagger', rangedWeaponId: null, shieldId: null, mountId: null } as const

/** Outskirts encounter/deployment ownership; formal missions and Town Patrol retain their own actors. */
export class TownOutskirtsWarfareController {
  readonly squads: OutskirtsSquad[] = []
  private readonly allActors: NPC[] = []
  private readonly allMounts: Mount[] = []
  private readonly retiredMounts = new Set<Mount>()
  private readonly homeMounts = new Map<NPC, Mount>()
  private readonly squadForActor = new Map<NPC, OutskirtsSquad>()
  private readonly grid = new SpatialGrid<NPC>(16)
  private readonly nearby: NPC[] = []
  private readonly anchor = { position: new THREE.Vector3(), yaw: 0 }
  private readonly evacuationGoals = new Map<NPC, THREE.Vector3>()
  private readonly disposedActors = new WeakSet<NPC>()
  private lastParticipants: readonly NPC[] = []
  private enabled = false
  private spawnFailure?: NpcSpawnBatch
  private readonly spawnBatches = new Map<string, NpcSpawnBatch>()
  private restoredCheckpoint?: TownOutskirtsCheckpoint
  private readonly suspendedSquads = new Map<string, TownOutskirtsCheckpoint['squads'][number]>()
  get batches(): readonly NpcSpawnBatch[] { return [...this.spawnBatches.values(), ...(this.spawnFailure ? [this.spawnFailure] : [])] }

  constructor(
    private readonly scene: THREE.Scene,
    private readonly townFaction: CharacterFaction,
    private readonly readProfile: () => Pick<CareerProfile, 'rank' | 'faction' | 'careerRetirement'>,
    private readonly obstacles: ObstacleData[],
    private readonly navigation: NavigationWorld,
    private readonly factories?: OutskirtsFactories,
    private readonly siegeClaimedSquads: readonly string[] = [],
    private readonly scheduler: NpcSpawnScheduler = gameplayNpcSpawns,
    private readonly siegeClaimedActorIds: readonly string[] = [],
    private formalSiege = false,
    private readonly suspendForFormalMission = false,
  ) {
    this.synchronizeRank()
  }

  /** Retired corpses finish their presentation; occupied old horses remain temporary battlefield mounts. */
  get actors(): readonly NPC[] { return this.allActors }
  get mounts(): readonly Mount[] { return this.allMounts }
  owns(npc: NPC): boolean { return this.squadForActor.has(npc) }
  squadMembersFor(npc: NPC): readonly NPC[] {
    const squad = this.squadForActor.get(npc)
    return squad?.members.includes(npc) ? squad.members : []
  }
  combatEnabled(npc: NPC): boolean {
    const squad = this.squadForActor.get(npc)
    return !this.isRetirementEvacuating(npc) && Boolean(squad && (npc.dead || squad.state === 'ENGAGING'))
  }

  /** Saved retirement owns future generations; live actors keep native travel until the edge. */
  applyRetirementPolicy(): void {
    const retirement = this.readProfile().careerRetirement
    if (!retirement || this.disposed) return
    for (const squad of this.squads) {
      if (!this.externalSquad(squad)) continue
      this.spawnBatches.get(squad.id)?.cancel()
      if (squad.state === 'SIEGE_OWNED') continue
      squad.state = 'RETIRING'
      squad.engagementOrigin = null
      squad.commandedWaypoint = null
      if (retirement.phase !== 'departing') continue
      for (const npc of squad.members) {
        if (npc.dead || this.evacuationGoals.has(npc)) continue
        const point = townRetirementExitPoint(npc.combatPosition)
        const goal = new THREE.Vector3(point.x, 0, point.z)
        npc.clearEncounter()
        npc.setMissionCombatTarget(null)
        npc.assignSiegeObstacle(null)
        npc.missionMovement = false
        npc.missionAerialDefense = false
        npc.assignFormationTarget(EVACUATION_COMMAND, goal, goal.clone().sub(npc.combatPosition).setY(0).normalize(),
          npc.isMounted ? OUTSKIRTS_CAVALRY_SPEED : OUTSKIRTS_FOOT_SPEED)
        this.evacuationGoals.set(npc, goal)
      }
    }
  }

  isRetirementEvacuating(npc: NPC): boolean {
    const squad = this.squadForActor.get(npc)
    return Boolean(this.readProfile().careerRetirement && squad && this.externalSquad(squad))
  }

  private externalSquad(squad: OutskirtsSquad): boolean {
    return squad.spec.kind === 'bandit'
      || outskirtsCavalryFaction(this.townFaction, this.readProfile().faction).faction === Faction.ENEMY
  }

  private pruneEvacuated(): void {
    for (const [npc] of this.evacuationGoals) {
      if (npc.dead || Math.max(Math.abs(npc.combatPosition.x), Math.abs(npc.combatPosition.z)) < TOWN_RETIREMENT_EXIT_LINE - 1.5) continue
      const squad = this.squadForActor.get(npc)!
      const mount = this.homeMounts.get(npc)
      for (const peer of this.lastParticipants) if (peer !== npc) peer.releaseCombatTarget(npc)
      npc.dismountFromMount()
      this.squadForActor.delete(npc); this.homeMounts.delete(npc); this.evacuationGoals.delete(npc)
      this.allActors.splice(this.allActors.indexOf(npc), 1)
      this.disposedActors.add(npc)
      squad.members.splice(squad.members.indexOf(npc), 1)
      npc.dispose()
      if (mount && !mount.riderPlayer && !mount.riderNpc) {
        this.allMounts.splice(this.allMounts.indexOf(mount), 1)
        squad.mounts.splice(squad.mounts.indexOf(mount), 1)
        this.retiredMounts.delete(mount)
        mount.dispose()
      }
    }
  }

  checkpoint(): TownOutskirtsCheckpoint {
    return { squads: this.squads.map(squad => this.squadCheckpoint(squad)) }
  }

  private squadCheckpoint(squad: OutskirtsSquad): TownOutskirtsCheckpoint['squads'][number] {
    const held = this.suspendedSquads.get(squad.id)
    if (held) return structuredClone(held)
    const pending = squad.state === 'SPAWNING'
      ? this.restoredCheckpoint?.squads.find(saved => saved.id === squad.id && saved.generation === squad.generation) : undefined
    // A second save while rebuilding must not discard not-yet-materialized casualties/checkpoints.
    const queuedMembers = Object.fromEntries(Object.entries(pending?.members ?? {})
      .filter(([id]) => this.spawnBatches.get(squad.id)?.actors.get(id) === 'queued'))
    return { id: squad.id, generation: squad.generation, state: squad.state,
      waypoint: squad.waypoint, cavalryTier: squad.cavalryTier,
      ...(squad.state === 'SPAWNING' ? { spawnArrivalState: squad.spawnArrivalState } : {}),
      ...(squad.engagementOrigin ? { engagementOrigin: { x: squad.engagementOrigin.x, y: squad.engagementOrigin.y, z: squad.engagementOrigin.z } } : {}),
      encounters: { ...(pending?.encounters ?? {}), ...Object.fromEntries(squad.members.map(npc => [npc.combatantId, npc.encounterAggroState])) },
      ...(squad.respawnRemaining !== undefined ? { respawnRemaining: squad.respawnRemaining } : {}),
      members: { ...queuedMembers, ...Object.fromEntries(squad.members.map(npc => [npc.combatantId, snapshotCommandActor(npc, this.homeMounts.get(npc))])) } }
  }

  private persistsSquad(_squad: OutskirtsSquad): boolean { return true }

  get hasCheckpoint(): boolean { return this.squads.some(squad => this.persistsSquad(squad)) }

  /** Per-frame save gate: read only identities, lifecycle and casualties, never actor snapshots. */
  get criticalSignature(): string {
    return JSON.stringify(this.squads.filter(squad => this.persistsSquad(squad)).map(squad => {
      const held = this.suspendedSquads.get(squad.id)
      const state = held ?? squad
      const deaths = new Map<string, [boolean, boolean]>()
      if (squad.spec.kind !== 'bandit' && (held || squad.state !== 'RESPAWN_COOLDOWN')) {
        const pending = held ?? (squad.state === 'SPAWNING'
          ? this.restoredCheckpoint?.squads.find(saved => saved.id === squad.id && saved.generation === squad.generation) : undefined)
        for (const [id, member] of Object.entries(pending?.members ?? {})) {
          if (held || this.spawnBatches.get(squad.id)?.actors.get(id) === 'queued') {
            deaths.set(id, [member.hp === 0, member.mount?.hp === 0])
          }
        }
        if (!held) for (const npc of squad.members) {
          const mount = this.homeMounts.get(npc) ?? npc.mount
          deaths.set(npc.combatantId, [npc.hp === 0, Boolean(mount && (mount.dead || mount.currentHp === 0))])
        }
      }
      return [state.id, state.state, state.generation, state.cavalryTier, [...deaths].map(([id, flags]) => [id, ...flags])]
    }))
  }

  /** Enemy cavalry needs full battle/deployment state; unrelated Bandit saves retain their timer-only policy. */
  cooldownCheckpoint(): TownOutskirtsCheckpoint {
    return { squads: this.squads.filter(squad => this.persistsSquad(squad)).map(squad => {
      const held = this.suspendedSquads.get(squad.id)
      const saved = held ?? squad
      // Branch before snapshots: these saves never persist actor resources or encounter state.
      if (squad.spec.kind === 'bandit' || squad.state === 'RESPAWN_COOLDOWN' && !held) {
        return { id: saved.id, generation: saved.generation, state: saved.state, waypoint: saved.waypoint,
          cavalryTier: saved.cavalryTier, respawnRemaining: saved.respawnRemaining, members: {} }
      }
      return this.squadCheckpoint(squad)
    }) }
  }
  /** Call before advancing spawn queues. Generation IDs, surviving HP and cooldown survive reload. */
  restoreCheckpoint(value: TownOutskirtsCheckpoint | undefined): void {
    if (this.readProfile().careerRetirement) { this.applyRetirementPolicy(); return }
    if (!value) return
    this.restoredCheckpoint = value
    for (const squad of this.squads) {
      const saved = value.squads.find(s => s.id === squad.id)
      if (!saved) continue
      if (squad.state === 'SIEGE_OWNED') {
        // The mission owns the actors, but the outskirts still owns its generation counter.
        squad.generation = saved.generation
        squad.cavalryTier = saved.cavalryTier ?? 2
        squad.waypoint = saved.waypoint % squad.route.length
        continue
      }
      this.spawnBatches.get(squad.id)?.cancel()
      for (const npc of squad.members) { this.squadForActor.delete(npc); this.homeMounts.delete(npc); this.allActors.splice(this.allActors.indexOf(npc), 1); npc.dispose() }
      for (const mount of squad.mounts) { this.allMounts.splice(this.allMounts.indexOf(mount), 1); mount.dispose() }
      squad.members = []; squad.mounts = []; squad.generation = saved.generation; squad.waypoint = saved.waypoint % squad.route.length
      squad.cavalryTier = saved.cavalryTier ?? 2
      squad.spawnArrivalState = saved.spawnArrivalState ?? (saved.state === 'SPAWNING' ? 'PATROLLING' : saved.state)
      squad.respawnRemaining = saved.state === 'RESPAWN_COOLDOWN' ? saved.respawnRemaining ?? 60 : undefined
      if (this.shouldSuspendForSiege(squad)) {
        this.suspendedSquads.set(squad.id, structuredClone(saved))
        squad.state = 'SUSPENDED'; squad.leader = null
        squad.engagementOrigin = null; squad.commandedWaypoint = null
        continue
      }
      this.suspendedSquads.delete(squad.id)
      if (saved.state === 'RESPAWN_COOLDOWN') {
        squad.state = 'RESPAWN_COOLDOWN'; squad.leader = null
        squad.engagementOrigin = null; squad.commandedWaypoint = null
        continue
      }
      if (saved.state === 'SIEGE_OWNED') {
        // A finished mission can have saved its release before runtime cleanup.
        // Active Siege ownership was already excluded above by constructor context.
        squad.generation++
        squad.cavalryTier = squad.spec.kind === 'cavalry' ? outskirtsCavalryTier(this.readProfile(), this.townFaction) : 2
        this.spawnSquad(squad, true)
      } else this.spawnSquad(squad, saved.state === 'ENTERING' || saved.spawnArrivalState === 'ENTERING')
    }
  }

  private disposed = false
  synchronizeRank(): void {
    if (this.readProfile().careerRetirement) { this.applyRetirementPolicy(); return }
    if (this.disposed || this.spawnFailure) return
    const enabled = outskirtsEnabled(this.readProfile())
    if (enabled === this.enabled) {
      if (enabled) for (const squad of this.squads) this.beginTierTransition(squad)
      return
    }
    this.enabled = enabled
    if (!enabled) { this.clearEntities(); return }
    for (const [index, spec] of outskirtsSquadSpecs().entries()) {
      const route = spec.route.map(point => this.safePoint(point, spec.kind === 'cavalry' ? 1.3 : .65))
      const squad: OutskirtsSquad = { id: spec.id, spec, route, members: [], mounts: [], leader: null,
        state: 'PATROLLING', waypoint: spec.phase % route.length, generation: 0, engagementOrigin: null,
        cavalryTier: spec.kind === 'cavalry' ? outskirtsCavalryTier(this.readProfile(), this.townFaction) : 2, spawnArrivalState: 'PATROLLING',
        retirementPoint: this.safePoint(spec.edge, 1.3),
        trail: new FollowTrail(), sensorRemaining: index * OUTSKIRTS_SENSOR_INTERVAL / 9, commandedWaypoint: null }
      this.squads.push(squad)
      if (this.siegeClaimedSquads.includes(spec.id)) squad.state = 'SIEGE_OWNED'
      else if (this.shouldSuspendForSiege(squad)) {
        this.suspendedSquads.set(squad.id, { id: squad.id, generation: 0, state: 'SPAWNING',
          spawnArrivalState: 'PATROLLING', waypoint: squad.waypoint, cavalryTier: squad.cavalryTier, members: {} })
        squad.state = 'SUSPENDED'
      } else this.spawnSquad(squad, false)
    }
  }

  /** One frame owns sensors and squad orders only. The scene owns actor/mount updates and navigation budget. */
  prepareFrame(dt: number, participants: readonly NPC[], player: Player): void {
    this.applyRetirementPolicy()
    if (!this.enabled) return
    this.lastParticipants = participants
    this.pruneEvacuated()
    for (const squad of this.squads) {
      if (this.readProfile().careerRetirement && this.externalSquad(squad)) continue
      if (squad.state === 'SIEGE_OWNED' || squad.state === 'SUSPENDED' || this.spawnBatches.get(squad.id)?.status === 'pending' || this.spawnBatches.get(squad.id)?.status === 'failed') continue
      if (squad.state === 'RESPAWN_COOLDOWN') {
        squad.respawnRemaining = Math.max(0, (squad.respawnRemaining ?? 60) - Math.max(0, dt))
        if (squad.respawnRemaining > 0) continue
        squad.generation++
        squad.cavalryTier = squad.spec.kind === 'cavalry' ? outskirtsCavalryTier(this.readProfile(), this.townFaction) : 2
        this.spawnSquad(squad, true)
        continue
      }
      if (squad.members.length > 0 && squad.members.every(member => member.dead)) {
        squad.state = 'RESPAWN_COOLDOWN'; squad.respawnRemaining = 60; squad.leader = null
        squad.engagementOrigin = null; squad.commandedWaypoint = null
        continue
      }
      this.beginTierTransition(squad)
      if (!squad.leader || squad.leader.dead) {
        squad.leader = squad.members.find(member => !member.dead) ?? null
        squad.commandedWaypoint = null
        if (squad.leader) squad.trail.rebase(squad.leader.combatPosition, squad.leader.group.rotation.y)
      }
    }
    this.pruneRetiredActors()
    this.pruneRetiredMounts()
    this.grid.clear()
    // Every grid read starts from a living member or owned actor (sensing, engagement, travel).
    // With none, as while a siege suspends every squad, nothing reads it before the next frame
    // rebuilds it, so skip inserting the whole town.
    if (this.hasLivingOwnedActor()) {
      for (const actor of participants) if (!actor.dead && !this.disposedActors.has(actor) && !this.owns(actor)) this.grid.insert(actor)
      // Include newly reinforced members even if the caller built its participant list before this frame.
      for (const actor of this.allActors) if (!actor.dead) this.grid.insert(actor)
    }
    for (const squad of this.squads) {
      if (this.readProfile().careerRetirement && this.externalSquad(squad)) continue
      if (squad.state === 'SPAWNING' || squad.state === 'SIEGE_OWNED' || squad.state === 'SUSPENDED' || squad.state === 'RESPAWN_COOLDOWN') continue
      squad.sensorRemaining -= Math.max(0, dt)
      const sense = squad.sensorRemaining <= 0
      if (sense) squad.sensorRemaining = OUTSKIRTS_SENSOR_INTERVAL
      if (squad.state === 'ENGAGING') this.updateEngagement(squad, player, sense)
      else {
        if (sense && this.hasNearbyHostile(squad, player, OUTSKIRTS_ALERT_RANGE)) this.alertSquad(squad, false)
        if (squad.leader && !this.combatEnabled(squad.leader)) this.updateTravelState(squad)
      }
    }
  }

  private hasLivingOwnedActor(): boolean {
    for (const actor of this.allActors) if (!actor.dead) return true
    for (const npc of this.squadForActor.keys()) if (!npc.dead) return true
    for (const squad of this.squads) for (const member of squad.members) if (!member.dead) return true
    return false
  }

  /** Effective hit callbacks wake the whole squad; allied cavalry keeps mission-friendly Player protection. */
  noteHit(target: NPC, playerSource: boolean): void {
    if (this.isRetirementEvacuating(target)) return
    const squad = this.squadForActor.get(target)
    if (!squad || this.spawnBatches.get(squad.id)?.status === 'pending' || !squad.members.includes(target)) return
    if (playerSource && target.faction === Faction.TOWN) return
    this.alertSquad(squad, playerSource)
  }

  updateTravel(npc: NPC, dt: number, cameraPosition: THREE.Vector3): void {
    if (this.isRetirementEvacuating(npc)) {
      const goal = this.evacuationGoals.get(npc)
      if (!goal || npc.dead) return
      if (npc.formationCommandId !== EVACUATION_COMMAND) {
        npc.assignFormationTarget(EVACUATION_COMMAND, goal, goal.clone().sub(npc.combatPosition).setY(0).normalize(),
          npc.isMounted ? OUTSKIRTS_CAVALRY_SPEED : OUTSKIRTS_FOOT_SPEED)
      }
      npc.updateTownTravel(dt, npc.combatPosition.distanceTo(cameraPosition),
        this.grid.getNearbyInto(npc.combatPosition, 4, this.nearby), this.obstacles, this.navigation)
      return
    }
    const squad = this.squadForActor.get(npc), leader = squad?.leader
    if (!squad || squad.state === 'SPAWNING' || !leader || npc.dead || squad.state === 'ENGAGING') return
    const speed = leader.isMounted ? OUTSKIRTS_CAVALRY_SPEED : OUTSKIRTS_FOOT_SPEED
    const isLeader = npc === leader
    if (isLeader) {
      const goal = squad.state === 'RETIRING' ? squad.retirementPoint : squad.route[squad.waypoint]
      if (squad.commandedWaypoint !== goal || npc.formationCommandId !== TRAVEL_COMMAND) {
        npc.assignFormationTarget(TRAVEL_COMMAND, goal, goal.clone().sub(npc.combatPosition).setY(0).normalize(), speed)
        squad.commandedWaypoint = goal
      }
    } else {
      const slot = squad.members.filter(member => !member.dead && member !== leader).indexOf(npc)
      const offset = followLocalOffset(slot, npc.isMounted)
      squad.trail.sample(-offset.z, this.anchor)
      if (npc.activeFollowTarget !== leader || npc.activeFollowSlotIndex !== slot || npc.formationCommandId !== -1) {
        npc.assignFollowTarget(leader, slot, new THREE.Vector3(offset.x, 0, 0), speed, this.anchor)
      }
    }
    npc.updateTownTravel(dt, npc.combatPosition.distanceTo(cameraPosition),
      this.grid.getNearbyInto(npc.combatPosition, 4, this.nearby), this.obstacles, this.navigation, isLeader ? undefined : this.anchor)
    if (isLeader) squad.trail.record(npc.combatPosition)
  }

  dispose(): void { this.disposed = true; this.enabled = false; this.clearEntities() }

  /** Resolve identities without changing roaming ownership or cancelling its pending generation. */
  prepareCavalryForSiege(attackingFaction: CharacterFaction, selectedActorIds?: readonly string[]): SiegeCavalryClaim {
    const eligible = outskirtsCavalryFaction(this.townFaction, this.readProfile().faction).characterFaction === attackingFaction
    const selected = selectedActorIds ? new Set(selectedActorIds) : undefined
    // Ordinary Siege slots are T3 soldiers. A temporary weapon swap cannot remove
    // immutable hero profiles/HP or Ranger behavior, so elites retain roaming ownership.
    // Legacy saved selections belong to T2 generations, whose checkpoint tier stays authoritative.
    const squads = eligible ? this.squads.filter(squad => squad.spec.kind === 'cavalry' && squad.cavalryTier === 2 && squad.state !== 'SIEGE_OWNED' && squad.state !== 'SUSPENDED'
      && (!selected || squad.members.some(npc => selected.has(npc.combatantId)))) : []
    // A retry observes selected casualties too, so their IDs can be saved without replacing them.
    const actors = squads.flatMap(squad => squad.members.filter(npc => selected ? selected.has(npc.combatantId) : !npc.dead))
    const ownsWholeSquad = (squad: OutskirtsSquad): boolean => !selected
      || !squad.members.some(npc => !npc.dead && !selected.has(npc.combatantId)) && this.spawnBatches.get(squad.id)?.status !== 'pending'
    let claimed = false
    return { actors, mounts: actors.flatMap(npc => npc.mount ? [npc.mount] : []), squadIds: squads.filter(ownsWholeSquad).map(squad => squad.id),
      claim: () => {
        if (claimed || this.disposed) return
        claimed = true
        for (const squad of squads) {
          const transferred = squad.members.filter(npc => !npc.dead && (!selected || selected.has(npc.combatantId)))
          const remaining = squad.members.filter(npc => !transferred.includes(npc))
          const batch = this.spawnBatches.get(squad.id)
          // Fresh claims take the entire generation. A retried saved selection
          // leaves later arrivals and their pending jobs with the roaming owner.
          const wholeSquad = ownsWholeSquad(squad)
          if (wholeSquad) {
            batch?.cancel()
            squad.state = 'SIEGE_OWNED'; squad.commandedWaypoint = null; squad.leader = null
          } else if (squad.leader && transferred.includes(squad.leader)) {
            squad.leader = remaining.find(npc => !npc.dead) ?? null
            squad.commandedWaypoint = null
            if (squad.leader) squad.trail.rebase(squad.leader.combatPosition, squad.leader.group.rotation.y)
          }
          for (const npc of transferred) {
            this.squadForActor.delete(npc)
            this.homeMounts.delete(npc)
            npc.clearEncounter()
            const actorIndex = this.allActors.indexOf(npc)
            if (actorIndex >= 0) this.allActors.splice(actorIndex, 1)
            if (npc.mount) {
              const index = this.allMounts.indexOf(npc.mount)
              if (index >= 0) this.allMounts.splice(index, 1)
              this.retiredMounts.delete(npc.mount)
            }
          }
          if (wholeSquad) {
            // Retained corpses remain presented by this controller, as before.
            for (const npc of remaining) this.squadForActor.delete(npc)
            squad.members = []; squad.mounts = []
          } else {
            squad.members = remaining
            squad.mounts = squad.mounts.filter(mount => !transferred.some(npc => npc.mount === mount))
          }
        }
      } }
  }

  /** Transfer both command and lifetime ownership, including the original rider/mount objects. */
  claimCavalryForSiege(attackingFaction: CharacterFaction): SiegeCavalryClaim {
    const claim = this.prepareCavalryForSiege(attackingFaction)
    claim.claim()
    return claim
  }

  releaseSiegeOwnership(): void {
    if (this.readProfile().careerRetirement) { this.applyRetirementPolicy(); return }
    if (this.disposed || this.spawnFailure) return
    for (const squad of this.squads) if (squad.state === 'SIEGE_OWNED') {
      squad.generation++
      squad.cavalryTier = outskirtsCavalryTier(this.readProfile(), this.townFaction)
      this.spawnSquad(squad, true)
    }
  }

  /** Only a saved roster claim transfers ownership; unrelated generations keep roaming. */
  private shouldSuspendForSiege(squad: OutskirtsSquad): boolean {
    return this.suspendForFormalMission || this.formalSiege && this.siegeClaimedSquads.includes(squad.id)
  }

  /** Called only after saved settlement. Timers did not run and no generation was consumed. */
  resumeAfterSiege(): void {
    if (this.readProfile().careerRetirement) { this.applyRetirementPolicy(); return }
    if (this.disposed || this.spawnFailure) return
    this.formalSiege = false
    if (!this.suspendedSquads.size) return
    const saved = { squads: [...this.suspendedSquads.values()].map(squad => structuredClone(squad)) }
    this.suspendedSquads.clear()
    this.restoreCheckpoint(saved)
  }

  private updateTravelState(squad: OutskirtsSquad): void {
    const leader = squad.leader
    const goal = squad.state === 'RETIRING' ? squad.retirementPoint : squad.route[squad.waypoint]
    if (!leader || this.distance(leader.combatPosition, goal) >= 1.8) return
    if (squad.state === 'RETIRING') {
      if (squad.members.some(member => !member.dead && this.distance(member.combatPosition, goal) > 27)) return
      for (const npc of squad.members) if (!npc.dead) {
        npc.dismountFromMount()
        this.squadForActor.delete(npc); this.homeMounts.delete(npc)
        this.allActors.splice(this.allActors.indexOf(npc), 1)
        npc.dispose()
      }
      squad.generation++
      squad.cavalryTier = outskirtsCavalryTier(this.readProfile(), this.townFaction)
      this.spawnSquad(squad, true)
      return
    }
    if (squad.state === 'ENTERING') { squad.state = 'REGROUPING'; squad.commandedWaypoint = null }
    if (squad.state === 'REGROUPING') {
      const radius = squad.spec.kind === 'cavalry' ? 27 : 13
      if (squad.members.some(member => !member.dead && this.distance(member.combatPosition, leader.combatPosition) > radius)) return
      squad.state = 'PATROLLING'
      squad.engagementOrigin = null
    }
    squad.waypoint = (squad.waypoint + 1) % squad.route.length
    squad.commandedWaypoint = null
  }

  private updateEngagement(squad: OutskirtsSquad, player: Player, sense: boolean): void {
    const living = squad.members.filter(member => !member.dead)
    const provoked = living.some(member => member.encounterAggroState === 'provoked')
    const returning = living.some(member => member.encounterAggroState === 'returning')
    // A provoke cancels returning just as it does for existing camp Bandits. Never replace that with a retreat lock.
    if (provoked) return
    if (returning || sense && !this.hasNearbyHostile(squad, player, OUTSKIRTS_ENCOUNTER_LEASH, squad.engagementOrigin)) {
      for (const member of living) if (member.encounterAggroState !== 'returning') member.returnFromEncounter()
    }
    const allIdle = living.every(member => member.encounterAggroState === 'idle')
    // Wide cavalry columns need room around their shared encounter origin, rather than all occupying one point.
    const gathered = squad.engagementOrigin && living.every(member =>
      this.distance(member.combatPosition, squad.engagementOrigin!) <= (squad.spec.kind === 'cavalry' ? 12 : 7))
    if (!allIdle && !(gathered && living.every(member => member.encounterAggroState === 'returning'))) return
    for (const member of living) member.configureBanditEncounter(member.combatPosition, [member.combatPosition], OUTSKIRTS_ENCOUNTER_LEASH)
    squad.state = 'REGROUPING'
    this.beginTierTransition(squad)
    squad.waypoint = this.nearestWaypoint(squad, squad.leader!.combatPosition)
    squad.commandedWaypoint = null
    squad.trail.rebase(squad.leader!.combatPosition, squad.leader!.group.rotation.y)
  }

  private hasNearbyHostile(squad: OutskirtsSquad, player: Player, range: number, origin?: THREE.Vector3 | null): boolean {
    for (const observer of squad.members) {
      if (observer.dead) continue
      const position = origin ?? observer.combatPosition
      if ((observer.faction === Faction.ENEMY || observer.faction === Faction.BANDIT)
        && player.targetable && !player.dead && this.distance(position, player.combatPosition) <= range) return true
      for (const target of this.grid.getNearbyInto(position, range, this.nearby)) {
        if (target !== observer && !target.dead && townWartimeHostile(observer, target)) return true
      }
      if (origin) break
    }
    return false
  }

  private alertSquad(squad: OutskirtsSquad, provoked: boolean): void {
    const living = squad.members.filter(member => !member.dead)
    if (!living.length) return
    const returning = living.some(member => member.encounterAggroState === 'returning')
    if (!provoked && returning) return
    if (squad.state !== 'ENGAGING') {
      squad.engagementOrigin = (squad.leader?.dead ? living[0] : squad.leader ?? living[0]).combatPosition.clone()
      for (const member of living) member.configureBanditEncounter(squad.engagementOrigin, [member.combatPosition], OUTSKIRTS_ENCOUNTER_LEASH)
      squad.state = 'ENGAGING'
      squad.commandedWaypoint = null
    }
    for (const member of living) {
      if (provoked) member.provokeEncounter()
      else member.triggerEncounterAlert()
    }
  }

  private spawnSquad(squad: OutskirtsSquad, edge: boolean): void {
    if (this.readProfile().careerRetirement && this.externalSquad(squad)) return
    squad.respawnRemaining = undefined
    for (const mount of squad.mounts) this.retiredMounts.add(mount)
    squad.mounts = []
    const cavalry = squad.spec.kind === 'cavalry'
    const goal = squad.route[squad.waypoint]
    const origin = edge ? squad.spec.edge : goal
    const next = edge ? goal : squad.route[(squad.waypoint + 1) % squad.route.length]
    const yaw = Math.atan2(next.x - origin.x, next.z - origin.z)
    const occupied: THREE.Vector3[] = []
    this.spawnBatches.get(squad.id)?.cancel()
    const batch = this.scheduler.batch(() => { this.clearEntities(); this.enabled = false; this.spawnFailure = batch })
    this.spawnBatches.set(squad.id, batch)
    const savedSquad = this.restoredCheckpoint?.squads.find(s => s.id === squad.id && s.generation === squad.generation)
    squad.spawnArrivalState = savedSquad ? savedSquad.state === 'SPAWNING' ? savedSquad.spawnArrivalState ?? 'PATROLLING' : savedSquad.state : edge ? 'ENTERING' : 'PATROLLING'
    squad.engagementOrigin = savedSquad?.engagementOrigin ? new THREE.Vector3(savedSquad.engagementOrigin.x, savedSquad.engagementOrigin.y, savedSquad.engagementOrigin.z) : null
    squad.state = 'SPAWNING'; squad.leader = null
    squad.members = []
    for (let index = 0; index < squad.spec.size; index++) {
      const nominal = edge ? this.edgeSlot(squad.spec.edge, index, cavalry)
        : index ? followSlotWorldPosition(origin, yaw, followLocalOffset(index - 1, cavalry)) : origin.clone()
      const point = edge ? this.safeEdgePoint(nominal, cavalry ? 1.3 : .65, occupied)
        : this.safePoint(nominal, cavalry ? 1.3 : .65, occupied)
      occupied.push(point)
      const actorId = outskirtsActorId(squad.id, index, squad.generation)
      // A partial saved Siege roster owns exact actors, while the rest of its generation still roams.
      if (this.siegeClaimedActorIds.includes(actorId)) continue
      const spec: NpcSpawnSpec = { actorId, x: point.x, z: point.z,
        ...(cavalry ? outskirtsCavalryMember(this.townFaction, this.readProfile().faction, squad.cavalryTier, index)
          : { faction: Faction.BANDIT, characterFaction: 'viking', aiType: AIType.MELEE, name: 'Bandit',
            tier: 1, cavalry: false, respawnEnabled: false, loadout: BANDIT_LOADOUT }) }
      batch.enqueue(actorId, () => {
        if (this.readProfile().careerRetirement && this.externalSquad(squad)) return
        const npc = this.factories?.createNpc(spec) ?? new NPC(this.scene, point.x, point.z, spec.faction,
          spec.characterFaction, spec.aiType, spec.name, spec.tier, cavalry, spec.loadout, spec.presetId,
          undefined, actorId, undefined, spec.visualAssetId, spec.combatProfileId, spec.specialCombatProfile, undefined, undefined, undefined, undefined, spec.characterTier, spec.heroArchetype)
        trackNpcSpawn(npc)
        npc.respawnEnabled = false
        npc.group.rotation.y = yaw
        if (cavalry) {
          const type = mountTypeFromId(spec.loadout?.mountId)
          const mount = this.factories?.createMount(point.x, point.z, type) ?? new Mount(this.scene, type, point.x, point.z, undefined, horseVariantForStableKey(`outskirts:${this.townFaction}:${actorId}`))
          trackNpcSpawn(mount)
          mount.group.rotation.y = yaw
          npc.mountVehicle(mount)
          this.allMounts.push(mount)
          squad.mounts.push(mount)
          this.homeMounts.set(npc, mount)
        }
        const restored = this.restoredCheckpoint?.squads.find(s => s.id === squad.id && s.generation === squad.generation)?.members[actorId]
        if (restored) restoreCommandActor(npc, restored, npc.mount ?? undefined)
        npc.configureBanditEncounter(squad.engagementOrigin ?? npc.combatPosition, [npc.combatPosition], OUTSKIRTS_ENCOUNTER_LEASH)
        if (squad.spawnArrivalState === 'ENGAGING' && !npc.dead) {
          const aggro = savedSquad?.encounters?.[npc.combatantId] ?? 'alerted'
          if (aggro === 'provoked') npc.provokeEncounter()
          else if (aggro === 'returning') npc.returnFromEncounter()
          else if (aggro === 'alerted') npc.triggerEncounterAlert()
        }
        this.allActors.push(npc)
        this.squadForActor.set(npc, squad)
        squad.members.push(npc)
      })
    }
    batch.seal(() => {
      squad.leader = squad.members.find(npc => !npc.dead) ?? squad.members[0] ?? null
      squad.state = squad.spawnArrivalState
      if (squad.state === 'ENGAGING') squad.engagementOrigin ??= squad.leader?.combatPosition.clone() ?? null
      this.beginTierTransition(squad)
      squad.commandedWaypoint = null
      if (squad.leader) squad.trail.reset(squad.leader.combatPosition, yaw)
    })
  }

  /** Let active encounters and deployment finish before taking the old generation out of service. */
  private beginTierTransition(squad: OutskirtsSquad): void {
    if (this.readProfile().careerRetirement || squad.spec.kind !== 'cavalry' || squad.cavalryTier === outskirtsCavalryTier(this.readProfile(), this.townFaction)
      || !['PATROLLING', 'REGROUPING', 'ENTERING'].includes(squad.state)) return
    squad.state = 'RETIRING'
    squad.commandedWaypoint = null
    if (squad.leader) squad.trail.rebase(squad.leader.combatPosition, squad.leader.group.rotation.y)
  }

  private nearestWaypoint(squad: OutskirtsSquad, position: THREE.Vector3): number {
    let nearest = 0, distance = Infinity
    for (const [index, point] of squad.route.entries()) {
      const d = this.distance(position, point)
      if (d < distance) { distance = d; nearest = index }
    }
    return nearest
  }

  private edgeSlot(edge: THREE.Vector3, index: number, cavalry: boolean): THREE.Vector3 {
    const point = edge.clone(), spacing = cavalry ? 4.4 : 2.8
    const lateral = (Math.floor(index / 3) - (cavalry ? 1.5 : .5)) * spacing
    if (Math.abs(edge.x) > 330) { point.x -= Math.sign(edge.x) * (index % 3) * 2; point.z += lateral }
    else { point.z -= Math.sign(edge.z) * (index % 3) * 2; point.x += lateral }
    return point
  }

  private safeEdgePoint(point: THREE.Vector3, radius: number, occupied: readonly THREE.Vector3[]): THREE.Vector3 {
    const xEdge = Math.abs(point.x) > 330
    for (let index = 0; index < 81; index++) {
      const offset = index ? Math.ceil(index / 2) * 2 * (index % 2 ? 1 : -1) : 0
      const candidate = point.clone()
      if (xEdge) candidate.z += offset
      else candidate.x += offset
      if (this.clearPoint(candidate, radius, occupied)) return candidate
    }
    return this.safePoint(point, radius, occupied)
  }

  private safePoint(point: THREE.Vector3, radius: number, occupied: readonly THREE.Vector3[] = []): THREE.Vector3 {
    if (this.clearPoint(point, radius, occupied)) return point.clone()
    for (let ring = 1; ring <= 16; ring++) for (let side = 0; side < 16; side++) {
      const angle = side * Math.PI / 8, candidate = point.clone().add(new THREE.Vector3(Math.sin(angle) * ring * 2, 0, Math.cos(angle) * ring * 2))
      if (this.clearPoint(candidate, radius, occupied)) return candidate
    }
    const cell = this.navigation.grid.findNearestWalkableCell(point, 20)
    return cell ? this.navigation.grid.cellToWorld(cell) : point.clone()
  }

  private clearPoint(point: THREE.Vector3, radius: number, occupied: readonly THREE.Vector3[]): boolean {
    if (Math.abs(point.x) > 345 || Math.abs(point.z) > 345) return false
    const cell = this.navigation.grid.worldToCell(point)
    if (!cell || this.navigation.grid.isBlocked(cell)) return false
    if (occupied.some(other => this.distance(point, other) < radius * 2 + .15)) return false
    for (const obstacle of this.obstacles) {
      const box = obstacle.navigationBox ?? obstacle.box
      const dx = Math.max(box.min.x - point.x, 0, point.x - box.max.x)
      const dz = Math.max(box.min.z - point.z, 0, point.z - box.max.z)
      if (dx * dx + dz * dz < radius * radius) return false
    }
    return true
  }

  private clearEntities(): void {
    for (const batch of this.spawnBatches.values()) batch.cancel()
    this.spawnBatches.clear()
    for (const npc of this.allActors) npc.dispose()
    for (const mount of this.allMounts) mount.dispose()
    this.allActors.length = 0; this.allMounts.length = 0; this.squads.length = 0
    this.squadForActor.clear(); this.grid.clear(); this.evacuationGoals.clear(); this.lastParticipants = []
    this.retiredMounts.clear(); this.homeMounts.clear(); this.suspendedSquads.clear()
  }

  private pruneRetiredMounts(): void {
    for (let index = this.allMounts.length - 1; index >= 0; index--) {
      const mount = this.allMounts[index]
      if (!this.retiredMounts.has(mount) || mount.riderNpc || mount.riderPlayer
        || mount.dead && !mount.deathPresentationComplete) continue
      this.allMounts.splice(index, 1); this.retiredMounts.delete(mount)
      mount.dispose()
    }
  }

  private pruneRetiredActors(): void {
    for (let index = this.allActors.length - 1; index >= 0; index--) {
      const npc = this.allActors[index], squad = this.squadForActor.get(npc)
      // Current rosters retain casualties until the whole squad is wiped and replaced.
      if (!npc.dead || !npc.deathPresentationComplete || squad?.members.includes(npc)) continue
      this.allActors.splice(index, 1)
      this.squadForActor.delete(npc)
      this.homeMounts.delete(npc)
      npc.dispose()
    }
  }

  private distance(a: THREE.Vector3, b: THREE.Vector3): number { return Math.hypot(a.x - b.x, a.z - b.z) }
}
