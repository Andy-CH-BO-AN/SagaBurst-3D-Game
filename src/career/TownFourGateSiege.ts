import * as THREE from 'three'
import type { CampaignGateController } from '../campaign/CampaignGate'
import type { MobileSiegeRamp } from '../campaign/MobileSiegeRamp'
import type { MobileSiegeRampState } from '../campaign/MobileSiegeRampController'
import { placeSiegeRampCrew,siegeRampDeckHeightAt,type TownSiegeRampId } from '../campaign/MobileSiegeRampPolicy'
import { SiegeConvoy,evacuateAbandonedRamp,fallFromDestroyedRamp } from '../campaign/SiegeConvoy'
import { crossingGateBreach } from '../navigation/GateBreachPortal'
import type { NavigationWorld } from '../navigation/NavigationWorld'
import { TOWN_CITY,TOWN_GATES,type TownGateId } from '../town/TownLayout'
import type { TownDockPassages } from '../town/TownDockPassages'
import type { TownRampartLayout } from '../town/TownRamparts'
import type { TownSiegeAirspace } from '../town/TownSiegeAirspace'
import { AIType,type CombatTargetPriorityReach,type NPC } from '../world/NPC'
import type { SpatialGrid } from '../world/SpatialGrid'
import { getTerrainHeight,type EntityCollisionBody,type ObstacleData } from '../world/Terrain'
import { restoreCommandActor,snapshotCommandActor } from './CareerCommandActorCheckpoint'
import { parseTownFourGateSiegeCheckpoint,type TownFourGateSiegeCheckpoint,type TownSiegeActorCheckpoint } from './TownFourGateSiegeCheckpoint'
import { allocateTownSiegeCrews,isTownSiegeDockConnected,TOWN_FOUR_GATE_SIEGE_LANES,type TownSiegeLaneSpec,planTownSiegeRamps,townSiegeFrame,townSiegeSectorReceiptsMatch,withinTownSiegeSector,type TownSiegeApproach,type TownSiegeCrewSlot,type TownSiegeEscortClearance,type TownSiegeRampAssignment,type TownSiegeRampPlacement } from './TownFourGateSiegePolicy'
import { TownGateBreachPolicy,type TownGateBreachEvent } from './TownGateBreachPolicy'

/** A gate attacker answers ground contact this close before its gate task. */
const LOCAL_INTERCEPT_RANGE = 64
const CLOSED_GATE_REACH: CombatTargetPriorityReach = { topPriorityRange: LOCAL_INTERCEPT_RANGE, ranksBeyond: false }
const BREACHED_GATE_REACH: CombatTargetPriorityReach = { topPriorityRange: LOCAL_INTERCEPT_RANGE, ranksBeyond: true }
interface TargetPlace { x: number; y: number; z: number; outside: boolean; elevated: boolean; ground: boolean; sector: TownGateId }

export interface TownSiegeSectorRoster {
  gateId: TownGateId
  wallActorIds: readonly string[]
  cavalryActorIds: readonly string[]
  /** Optional PR8 attack roster; Crew are included automatically and may also be listed here. */
  attackerActorIds?: readonly string[]
}
/** `gate-infantry` storms its own gate only: it hacks at the closed gate and never takes a docked ramp. */
export type TownSiegeAttackerRole = 'siege-infantry' | 'gate-infantry' | 'gate-cavalry' | 'ranged' | 'air'
export type TownSiegeGate = Pick<CampaignGateController, 'state' | 'siegeObstacle' | 'open' | 'close' | 'destroy' | 'onStateChange'>
  & { readonly damageable: { readonly currentHp: number; takeDamage(amount: number): unknown } }
/** The opt-in siege TownWorld parts this adapter reads and mutates. */
export interface TownSiegeWorld {
  readonly obstacles: ObstacleData[]
  readonly siegeDockPassages?: Pick<TownDockPassages, 'configure' | 'setOpen' | 'isRailObstacle'>
  readonly siegeAirspace?: Pick<TownSiegeAirspace, 'add' | 'remove'>
  readonly fortifications: { readonly rampartLayout: TownRampartLayout }
  readonly gates: ReadonlyMap<TownGateId, TownSiegeGate>
}
export type TownSiegeNavigation = Pick<NavigationWorld, 'townNav' | 'areConnected' | 'sync'>
export interface TownFourGateSiegeOptions {
  /** Builds one vehicle; production renders a MobileSiegeRamp into the Town scene. */
  createRamp(assignment: TownSiegeRampAssignment, placement: TownSiegeRampPlacement, faction: 'roman' | 'viking',
    shared: ObstacleData[], changed: (ramp: MobileSiegeRamp<TownSiegeRampId>, state: MobileSiegeRampState) => void): MobileSiegeRamp<TownSiegeRampId>
  world: TownSiegeWorld
  navigation: TownSiegeNavigation
  /** Reuse the caller's once-per-frame grid, never scan the army separately per vehicle. */
  grid: SpatialGrid<NPC>
  actors(): readonly NPC[]
  sectors: readonly TownSiegeSectorRoster[]
  /** Official authority / native duty owner decides; HR ownership is never transferred. */
  acceptsOrders(npc: NPC): boolean
  /** Opt-in mission roles; legacy callers retain the original breach routing. */
  attackerRole?(npc: NPC): TownSiegeAttackerRole
  /** Also constrains layered-navigation fallback, not just the preferred route. */
  allowMountedRamps?: boolean
  /** Which vehicles stand where; the original layout puts one either side of every gate. */
  lanes?: readonly TownSiegeLaneSpec[]
  /** Commander V starts the complete convoy at the map edge; PR7 callers retain the near-wall approach. */
  approach?: TownSiegeApproach
  escortClearance?: TownSiegeEscortClearance
  /** A mission-owned temporary formation retains movement/target ownership. */
  externalMovementOwns?(npc: NPC): boolean
  /** Runs before a sector's breach orders: the caller breaks up blocks whose soldiers must now answer it. */
  beforeBreach?(event: TownGateBreachEvent): void
  /** Commander V may restore old equipment-derived roles; receipts remain in their original same-gate lists. */
  registerHit(ramp: MobileSiegeRamp<TownSiegeRampId>): void
  unregisterHit(ramp: MobileSiegeRamp<TownSiegeRampId>): void
  blockers?(): readonly EntityCollisionBody[]
}

/** Opt-in scene adapter. Vehicles, crew readiness, moving platforms, damage and
 * convoy avoidance remain the Campaign production owners; this owns Town topology/events only.
 */
export class TownFourGateSiege {
  readonly ramps = new Map<TownSiegeRampId, MobileSiegeRamp<TownSiegeRampId>>()
  readonly policy: TownGateBreachPolicy
  private readonly rampList: MobileSiegeRamp<TownSiegeRampId>[] = []
  private readonly crewRamps = new Map<string, MobileSiegeRamp<TownSiegeRampId>>()
  private readonly actorsById = new Map<string, NPC>()
  private readonly pending = new Set<string>()
  private readonly departedActors = new Map<string, TownSiegeActorCheckpoint>()
  private readonly routeEligibility = new Map<string, boolean>()
  private readonly targetPlaces = new WeakMap<object, TargetPlace>()
  private readonly playerCommands = new Set<string>()
  private readonly convoy = new SiegeConvoy<TownSiegeRampId>()
  private readonly neighbors: NPC[] = []
  private readonly unsubscribe: (() => void)[] = []
  private readonly saved?: TownFourGateSiegeCheckpoint
  private readonly hitRegistered = new Set<TownSiegeRampId>()
  private readonly sectorById = new Map<TownGateId, TownSiegeSectorRoster>()
  private readonly attackerIds = new Set<string>()
  private readonly actorSectors = new Map<string, TownGateId>()
  private restoring = false
  private disposed = false
  private prepared = false
  private faction: 'roman' | 'viking' = 'roman'
  private observedRevision = -1

  constructor(private readonly options: TownFourGateSiegeOptions, checkpoint?: unknown) {
    if (!options.world.siegeDockPassages || !options.navigation.townNav) throw new Error('Four-gate siege requires an opt-in TownWorld and Town navigation')
    for (const sector of options.sectors) {
      if (this.sectorById.has(sector.gateId) || !TOWN_GATES.some(g => g.id === sector.gateId)) throw new Error('Duplicate/invalid siege sector')
      this.sectorById.set(sector.gateId, sector)
      for (const id of [...sector.wallActorIds, ...sector.cavalryActorIds, ...(sector.attackerActorIds ?? [])]) {
        if (this.actorSectors.has(id)) throw new Error('Actor belongs to multiple siege sectors')
        this.actorSectors.set(id, sector.gateId)
      }
      for (const id of sector.attackerActorIds ?? []) this.attackerIds.add(id)
    }
    if (checkpoint !== undefined) {
      // Expanded four-gate sectors exceed the legacy 1024 default (640 attackers + 400 defenders = 1040);
      // bound the checkpoint to the configured sectors plus the 80 ramp crew slots.
      this.saved = parseTownFourGateSiegeCheckpoint(checkpoint, Math.max(1024, this.actorSectors.size + this.lanes.length * 10), this.lanes)
      if (!this.saved) throw new Error('Invalid Town four-gate checkpoint')
    }
    this.policy = new TownGateBreachPolicy(event => this.dispatch(event), this.saved?.gates)
    for (const id of this.saved?.playerCommandedActorIds ?? []) this.playerCommands.add(id)
  }
  private get lanes(): readonly TownSiegeLaneSpec[] { return this.options.lanes ?? TOWN_FOUR_GATE_SIEGE_LANES }
  get entrances() { return this.options.navigation.townNav!.siegeEntrances }
  get ready(): boolean { return this.prepared && !this.disposed && this.pending.size === 0 }
  get savedActors() { return this.saved?.actors }
  setGrid(grid: SpatialGrid<NPC>): void { this.options.grid = grid }

  /** Plans and validates every vehicle before creating a vehicle or cutting any rail. */
  prepare(slots: TownSiegeCrewSlot[]): void {
    if (this.prepared || this.disposed) throw new Error('Town siege already prepared/disposed')
    const { world, navigation } = this.options, passages = world.siegeDockPassages!
    const assignments = allocateTownSiegeCrews(slots, this.lanes)
    this.faction = slots[0].spec.characterFaction
    if (slots.some(s => s.spec.characterFaction !== this.faction) || this.saved && this.saved.faction !== this.faction) throw new Error('Town siege faction mismatch')
    for (const gate of this.saved?.gates ?? []) {
      const sector = this.sectorById.get(gate.gateId)
      if (!townSiegeSectorReceiptsMatch(sector, gate)) throw new Error('Checkpoint released actor is outside its sector')
    }
    const approach = this.options.approach
    const placements = planTownSiegeRamps(world.fortifications.rampartLayout, world.obstacles, obstacle => passages.isRailObstacle(obstacle), approach, this.options.escortClearance, this.lanes)
    for (const assignment of assignments) {
      const saved = this.saved?.ramps.find(r => r.assignment.id === assignment.id)
      if (this.saved && (!saved || !this.sameCrew(assignment, saved.assignment))) throw new Error('Checkpoint crew differs from mission roster')
      if (saved) {
        const p = placements.find(p => p.id === assignment.id)!
        const expected = p.start.clone().addScaledVector(new THREE.Vector3(p.dirX!, 0, p.dirZ), saved.distance)
        const expectedY = siegeRampDeckHeightAt(p, saved.position.x, saved.position.z)
        if (Math.abs(saved.position.y - expectedY) > .01 || Math.abs(saved.stagingZ - p.start.z) > .01 || Math.hypot(expected.x - saved.position.x, expected.z - saved.position.z) > .01
          || Math.abs(saved.travelDistance - p.start.distanceTo(p.dock.clone().setY(p.start.y))) > .01) throw new Error('Checkpoint does not match Town ramp geometry')
      }
    }
    this.restoring = true
    try {
      passages.configure(placements.map(p => p.passage))
      for (const assignment of assignments) {
        const placement = placements.find(p => p.id === assignment.id)!
        const ramp = this.options.createRamp(assignment, placement, this.faction, world.obstacles,
          (vehicle, state) => this.onRampState(vehicle, state))
        this.ramps.set(assignment.id, ramp); this.rampList.push(ramp)
        const saved = this.saved?.ramps.find(r => r.assignment.id === assignment.id)
        if (saved) ramp.restore(saved)
        world.siegeAirspace?.add(ramp.obstacles)
        const specs = slots.map(slot => slot.spec)
        placeSiegeRampCrew(specs, assignment, placement)
        for (const id of [...assignment.pusherIds, ...assignment.assaultIds]) {
          if (this.actorSectors.has(id) && (!this.attackerIds.has(id) || this.actorSectors.get(id) !== assignment.gateId)) throw new Error('Crew cannot also be a Town defender or another sector')
          this.attackerIds.add(id)
          this.actorSectors.set(id, (assignment as TownSiegeRampAssignment).gateId)
          this.crewRamps.set(id, ramp)
          const actor = this.saved?.actors[id]
          if (actor?.status === 'dead' || actor?.status === 'exited') {
            ramp.controller.register({ combatantId: id, dead: true })
          } else {
            if (this.playerCommands.has(id)) ramp.controller.register({ combatantId: id, dead: true })
            this.pending.add(id)
          }
        }
        if (!ramp.damageable.destroyed) { this.options.registerHit(ramp); this.hitRegistered.add(assignment.id) }
        if (ramp.controller.state === 'DOCKED') this.onRampState(ramp, 'DOCKED')
      }
      for (const id of this.actorSectors.keys()) {
        if (this.crewRamps.has(id)) continue
        const actor = this.saved?.actors[id]
        if (actor?.status !== 'dead' && actor?.status !== 'exited') this.pending.add(id)
      }
      for (const [id, gate] of world.gates) {
        const saved = this.saved?.gates.find(g => g.gateId === id)
        if (saved?.gateState === 'destroyed') gate.destroy()
        else {
          if (saved?.gateState === 'open') gate.open(); else gate.close()
          if (saved && saved.hp < gate.damageable.currentHp) gate.damageable.takeDamage(gate.damageable.currentHp - saved.hp)
        }
        this.refreshGate(id)
        this.unsubscribe.push(gate.onStateChange(() => this.refreshGate(id)))
      }
      this.prepared = true
      navigation.townNav!.siegeActive = true
      navigation.sync(world.obstacles)
    } catch (error) { this.dispose(); throw error }
    finally { this.restoring = false }
  }
  private sameCrew(a: TownSiegeRampAssignment, b: TownSiegeRampAssignment): boolean {
    return a.id === b.id && a.gateId === b.gateId && a.side === b.side && a.lane === b.lane
      && a.pusherIds.every(id => b.pusherIds.includes(id)) && a.assaultIds.every(id => b.assaultIds.includes(id))
  }

  /** Call once from the original scheduler job, after the actor's saved resources are restored. */
  register(npc: NPC): void {
    if (!this.prepared || this.disposed || this.actorsById.has(npc.combatantId) || this.departedActors.has(npc.combatantId)) throw new Error('Invalid Town siege actor registration')
    this.actorsById.set(npc.combatantId, npc)
    npc.townSiegeGateId = npc.mount?.isFlyingMount || this.options.attackerRole?.(npc) === 'air'
      ? null : this.actorSectors.get(npc.combatantId) ?? null
    const saved = this.saved?.actors[npc.combatantId]
    if (saved) {
      if (saved.status === 'dead' || saved.status === 'exited') throw new Error('Cannot respawn a departed siege actor')
      restoreCommandActor(npc, saved)
      npc.campaignEntranceId = saved.entranceId; npc.campaignBreachCompleted = saved.breachCompleted
    }
    const ramp = this.crewRamps.get(npc.combatantId)
    if (ramp) {
      if (!this.playerCommands.has(npc.combatantId)) ramp.register(npc)
      if (ramp.controller.state === 'ABANDONED') {
        evacuateAbandonedRamp(npc, ramp)
        this.route(npc)
      }
      if (ramp.controller.state === 'DOCKED' && !saved) this.route(npc, ramp.assignment.id)
    }
    this.pending.delete(npc.combatantId)
  }
  /** A caller-owned departure preserves this identity/resources and permanently removes its pushing contribution. */
  exit(npc: NPC): void {
    if (this.actorsById.get(npc.combatantId) !== npc) return
    this.crewRamps.get(npc.combatantId)?.releaseCrew(npc)
    this.convoy.release(npc)
    this.departedActors.set(npc.combatantId, { ...snapshotCommandActor(npc, undefined, 'exited'),
      entranceId: npc.campaignEntranceId, breachCompleted: npc.campaignBreachCompleted })
    this.actorsById.delete(npc.combatantId)
    npc.campaignEntranceId = null; npc.townSiegeGateId = null; this.clearTargetPriority(npc)
  }
  /** Caller must forward every explicit player command, including Defend. */
  notifyPlayerOrder(npc: NPC): void {
    if (!this.actorsById.has(npc.combatantId)) return
    this.playerCommands.add(npc.combatantId); this.convoy.release(npc)
    this.clearTargetPriority(npc)
    this.crewRamps.get(npc.combatantId)?.releaseCrew(npc)
    npc.campaignEntranceId = null; npc.assignSiegeObstacle(null)
  }
  /** Dismiss returns authority to the mission; the caller restores its native duty/order. */
  notifyPlayerReturn(npc: NPC): void {
    if (!this.actorsById.has(npc.combatantId)) return
    this.playerCommands.delete(npc.combatantId)
    this.routeEligibility.delete(npc.combatantId)
  }
  resumeExternalMovement(npc: NPC, preferred?: TownSiegeRampId): void {
    this.routeEligibility.delete(npc.combatantId)
    this.route(npc, preferred)
  }
  private accepts(npc: NPC): boolean {
    return !npc.dead && !this.departedActors.has(npc.combatantId) && npc.combatOwnership !== 'player-personal' && !this.playerCommands.has(npc.combatantId)
      && npc.tacticalOrder !== 'follow' && !npc.hasFormationTarget && !this.options.externalMovementOwns?.(npc) && this.options.acceptsOrders(npc)
  }
  private dispatch(event: TownGateBreachEvent): string[] {
    const sector = this.sectorById.get(event.gateId)
    if (!sector || this.restoring) return []
    this.options.beforeBreach?.(event)
    const issued: string[] = []
    for (const id of event.kind === 'wall' ? sector.wallActorIds : sector.cavalryActorIds) {
      const npc = this.actorsById.get(id)
      if (!npc || !this.accepts(npc)) continue
      if (event.kind === 'wall') npc.releaseOutpostRampartGarrison()
      npc.setMissionCombatTarget(undefined)
      npc.setTacticalOrder(event.kind === 'wall' ? 'attack' : 'charge'); issued.push(id)
    }
    return issued
  }
  private refreshGate(gateId: TownGateId): void {
    const gate = this.options.world.gates.get(gateId)!, frame = townSiegeFrame(gateId), id = `town-siege-gate:${gateId}`
    if (gate.state === 'closed') this.options.world.siegeAirspace?.add([gate.siegeObstacle])
    else this.options.world.siegeAirspace?.remove([gate.siegeObstacle])
    if (gate.state === 'closed') this.entrances.remove(id)
    else {
      const position = new THREE.Vector3(frame.gate.x, getTerrainHeight(frame.gate.x, frame.gate.z), frame.gate.z)
      const approach = position.clone().addScaledVector(frame.outward, 5), exit = position.clone().addScaledVector(frame.inward, 5)
      approach.y = getTerrainHeight(approach.x, approach.z); exit.y = getTerrainHeight(exit.x, exit.z)
      this.entrances.set({ id, gateId, type: 'gate', position, approach, exit, portal: { halfWidth: TOWN_CITY.gateWidth / 2, halfDepth: TOWN_CITY.gateDepth / 2 }, walkable: true, mounted: true, faction: null, connectionId: id })
    }
    if (!this.restoring) this.policy.gate(gateId, gate.state)
    else this.policy.gates.get(gateId)!.gateState = gate.state
  }
  private gateRampsDisabled(gateId: TownGateId): boolean {
    let count = 0
    for (const ramp of this.rampList) {
      if ((ramp.assignment as TownSiegeRampAssignment).gateId !== gateId) continue
      count++
      const state = ramp.controller.state
      if (state !== 'ABANDONED' && state !== 'DESTROYED') return false
    }
    return count > 0
  }
  private onRampState(ramp: MobileSiegeRamp<TownSiegeRampId>, state: MobileSiegeRampState): void {
    const assignment = ramp.assignment as TownSiegeRampAssignment, passages = this.options.world.siegeDockPassages!
    if (state === 'DOCKED') {
      if (!isTownSiegeDockConnected(this.options.world.fortifications.rampartLayout, ramp.bridgeSurface, ramp.placement.deckConnection))
        throw new Error(`Town siege bridge failed physical dock contact: ${assignment.id}`)
      const s = ramp.surface
      passages.setOpen(assignment.id, true)
      const approach = new THREE.Vector3(s.startX - s.dirX * 2.2, s.startY, s.startZ - s.dirZ * 2.2)
      approach.y = getTerrainHeight(approach.x, approach.z)
      this.entrances.set({ id: assignment.id, gateId: assignment.gateId, type: 'siege-ramp', position: ramp.position.clone(), approach,
        exit: ramp.placement.deckConnection.clone(), walkable: true, mounted: this.options.allowMountedRamps !== false, faction: null, connectionId: assignment.id,
        surface: s, bridgeSurface: ramp.bridgeSurface, side: assignment.side })
      if (!this.restoring) this.policy.ramp(assignment.gateId, assignment.id, true)
    } else if (state === 'ABANDONED') {
      passages.setOpen(assignment.id, false); this.entrances.remove(assignment.id)
      this.options.navigation.sync(this.options.world.obstacles)
      if (!this.restoring && this.gateRampsDisabled(assignment.gateId)) this.policy.releaseWall(assignment.gateId)
    } else if (state === 'DESTROYED') {
      passages.setOpen(assignment.id, false); this.entrances.remove(assignment.id)
      this.options.world.siegeAirspace?.remove(ramp.obstacles)
      if (this.hitRegistered.delete(assignment.id)) this.options.unregisterHit(ramp)
      if (!this.restoring) {
        this.policy.ramp(assignment.gateId, assignment.id, false)
        if (this.gateRampsDisabled(assignment.gateId)) this.policy.releaseWall(assignment.gateId)
        for (const npc of this.options.actors()) fallFromDestroyedRamp(npc, ramp)
      }
    }
    if (!this.restoring && ['DOCKED', 'ABANDONED', 'DESTROYED'].includes(state)) for (const npc of ramp.crew.values()) {
      if (state === 'ABANDONED') evacuateAbandonedRamp(npc, ramp)
      this.route(npc, state === 'DOCKED' ? assignment.id : undefined)
    }
  }
  private clearTargetPriority(npc: NPC): void {
    npc.combatTargetPriority = undefined
    npc.combatTargetPriorityReach = undefined
  }
  /** Where a body stands, shared by every attacker ranking it; recomputed only once it has moved. */
  private placeOf(body: NPC | import('../player/Player').Player, p: THREE.Vector3): TargetPlace {
    let place = this.targetPlaces.get(body)
    if (place && place.x === p.x && place.y === p.y && place.z === p.z) return place
    if (!place) this.targetPlaces.set(body, place = { x: 0, y: 0, z: 0, outside: false, elevated: false, ground: false, sector: TOWN_GATES[0].id })
    place.x = p.x; place.y = p.y; place.z = p.z
    place.outside = p.x <= TOWN_CITY.minX || p.x >= TOWN_CITY.maxX || p.z <= TOWN_CITY.minZ || p.z >= TOWN_CITY.maxZ
    place.elevated = this.options.navigation.townNav!.isElevated(p)
    place.ground = Math.abs(p.y - getTerrainHeight(p.x, p.z)) < 1.1
    // Closest authored gate defines the local sector, independent of unit IDs.
    let distance = Infinity
    for (const gate of TOWN_GATES) {
      const d = (p.x - gate.x) ** 2 + (p.z - gate.z) ** 2
      if (d < distance) { place.sector = gate.id; distance = d }
    }
    return place
  }
  /** Mirrors cavalryTargetPriority: from the ground every rank 0 is a close ground contact, and until
   * the gate falls nothing farther ranks at all. On the wall, rank 0 has no distance limit. */
  private cavalryPriorityReach(npc: NPC): CombatTargetPriorityReach | null {
    if (this.placeOf(npc, npc.combatPosition).elevated) return null
    return this.options.world.gates.get(this.actorSectors.get(npc.combatantId)!)!.state === 'closed' ? CLOSED_GATE_REACH : BREACHED_GATE_REACH
  }
  /** Local ground interception is an exception to the gate task, not a new march owner. */
  private cavalryTargetPriority(npc: NPC, target: NPC | import('../player/Player').Player): number | null {
    if ('mount' in target && target.mount?.isFlyingMount
      || 'currentMount' in target && target.currentMount?.isFlyingMount) return null
    const nav = this.options.navigation, p = target.combatPosition, from = npc.combatPosition
    const gateId = this.actorSectors.get(npc.combatantId)!
    const breached = this.options.world.gates.get(gateId)!.state !== 'closed', elevated = this.placeOf(npc, from).elevated
    const distSq = from.distanceToSquared(p)
    if (!breached && !elevated && distSq > LOCAL_INTERCEPT_RANGE ** 2) return null
    const place = this.placeOf(target, p), { outside, ground } = place
    if (!breached && !outside && !elevated) return null
    const local = place.sector === gateId
    // Target priority does not use ground components to reject an actor on a
    // tower/wall. Layered navigation owns the actual reachable descent/ascent.
    if (local && ground && distSq <= LOCAL_INTERCEPT_RANGE ** 2
      && (outside || breached)) return 0
    // Ground contact may cross the nearest-gate boundary, but never leave a
    // fixed 24m overlap of the assigned sector. Keep both bodies local and use
    // the existing ground connectivity only for this ground-to-ground exception.
    if (!local && outside && ground && distSq <= 20 ** 2
      && Math.abs(npc.combatPosition.y - getTerrainHeight(npc.combatPosition.x, npc.combatPosition.z)) < 1.1
      && withinTownSiegeSector(npc.combatPosition, gateId, 24) && withinTownSiegeSector(p, gateId, 24)
      && nav.areConnected(npc.combatPosition, p)) return 0
    // A cavalryman already fighting on the wall may finish the local engagement.
    if (local && elevated && place.elevated) return 0
    if (!breached) return null
    // Through the broken gate, not up a vehicle: from the ground, a defender on the wall or a tower
    // is last choice, after every defender left on the ground anywhere.
    if (place.elevated && !elevated) return 3
    if (local) return 1
    // Other sectors compete only after all valid local targets are gone.
    return 2
  }
  private route(npc: NPC, preferred?: TownSiegeRampId): void {
    if (!this.attackerIds.has(npc.combatantId) || npc.siegeTransport || !this.accepts(npc)) return
    const role = this.options.attackerRole?.(npc)
    // Gate attackers keep to their own gate: no chasing the wall walk before the gate falls.
    if (role === 'gate-cavalry' || role === 'gate-infantry') {
      npc.combatTargetPriority = target => this.cavalryTargetPriority(npc, target)
      npc.combatTargetPriorityReach = () => this.cavalryPriorityReach(npc)
    }
    if (npc.campaignBreachCompleted) return
    // Air keeps its flight owner; archers keep normal ranged targeting and LOS.
    // Neither is assigned a melee obstacle or a charge when a ramp docks.
    if (npc.mount?.isFlyingMount || role === 'air') {
      npc.campaignEntranceId = null; npc.assignSiegeObstacle(null)
      return
    }
    const gateId = this.actorSectors.get(npc.combatantId)!, nav = this.options.navigation
    if (role === 'ranged') {
      // Ranged keeps Attack/LOS and never receives a melee obstacle. Retain only
      // the narrow physical crossing owner; normal outside/interior targeting stays free.
      npc.campaignEntranceId = nav.townNav!.isElevated(npc.combatPosition) ? null
        : crossingGateBreach(this.entrances.entries.values(), npc.combatPosition, npc.isMounted, gateId)?.id ?? null
      npc.assignSiegeObstacle(null)
      return
    }
    const preferredId = preferred ?? npc.campaignEntranceId
    const routePosition = npc.siegeEvacuation ?? npc.combatPosition
    // Same-gate routes only. PR8 may explicitly opt into a verified cross-sector policy later.
    const entry = this.entrances.select(routePosition, npc.isMounted, npc.characterFaction,
      point => nav.townNav!.isElevated(routePosition) || nav.areConnected(routePosition, point), preferredId,
      candidate => candidate.gateId === gateId && (role !== 'gate-cavalry' && role !== 'gate-infantry' || candidate.type === 'gate'))
    const previous = npc.campaignEntranceId
    npc.campaignEntranceId = entry?.id ?? null
    if (entry) {
      npc.assignSiegeObstacle(null)
      if (previous !== entry.id) npc.setTacticalOrder(npc.aiType === AIType.RANGED ? 'attack' : 'charge')
    } else if (this.options.world.gates.get(gateId)!.state === 'closed') npc.assignSiegeObstacle(this.options.world.gates.get(gateId)!.siegeObstacle)
  }

  update(dt: number): void {
    if (!this.ready) return
    const { world, grid, navigation } = this.options, blockers = this.options.blockers?.() ?? []
    for (const ramp of this.ramps.values()) {
      // Enough radius for the full sloped carrier; reuse caller grid and scratch array.
      const radius = ramp.surface.length + ramp.surface.landing + 10
      ramp.update(dt, grid.getNearbyInto(ramp.position, radius, this.neighbors), blockers)
    }
    for (const [gateId, gateState] of this.policy.gates) {
      if (!gateState.wallEventHandled && this.gateRampsDisabled(gateId)) this.policy.releaseWall(gateId)
    }
    // Observe moving ground footprints before this frame's actor routes. The
    // navigation owner ignores sub-cell motion and retains the existing budget.
    navigation.sync(world.obstacles)
    if (this.observedRevision !== this.entrances.revision) {
      this.observedRevision = this.entrances.revision
      for (const npc of this.actorsById.values()) this.route(npc)
    }
    // A deployment/formation hold may end without a topology revision. Admit
    // newly released AI actors once, while retaining explicit player receipts.
    for (const npc of this.actorsById.values()) {
      if (!this.attackerIds.has(npc.combatantId)) continue
      const eligible = !npc.siegeTransport && this.accepts(npc)
      if (eligible && !this.routeEligibility.get(npc.combatantId)) this.route(npc)
      this.routeEligibility.set(npc.combatantId, eligible)
      if (!eligible || npc.mount?.isFlyingMount || this.options.attackerRole?.(npc) === 'air' || npc.hasTacticalCombatPriority) {
        this.convoy.release(npc)
        continue
      }
      this.convoy.update(npc, this.rampList)
    }
  }
  snapshot(): TownFourGateSiegeCheckpoint {
    if (!this.ready) throw new Error('Cannot checkpoint partial Town siege deployment')
    const actors = { ...this.saved?.actors, ...Object.fromEntries(this.departedActors) }
    for (const npc of this.actorsById.values()) actors[npc.combatantId] = { ...snapshotCommandActor(npc),
      entranceId: npc.campaignEntranceId, breachCompleted: npc.campaignBreachCompleted }
    return { version: 1, faction: this.faction,
      ramps: [...this.ramps.values()].map(ramp => ({ ...ramp.snapshot(), assignment: structuredClone(ramp.assignment as TownSiegeRampAssignment), travelDistance: ramp.controller.travelDistance })),
      gates: this.policy.snapshot().map(gate => ({ ...gate, hp: this.options.world.gates.get(gate.gateId)!.damageable.currentHp })),
      actors, playerCommandedActorIds: [...this.playerCommands] }
  }
  dispose(): void {
    if (this.disposed) return
    this.disposed = true; this.convoy.dispose()
    for (const off of this.unsubscribe.splice(0)) off()
    for (const ramp of this.ramps.values()) {
      this.options.world.siegeDockPassages!.setOpen(ramp.assignment.id, false)
      if (this.hitRegistered.delete(ramp.assignment.id)) this.options.unregisterHit(ramp)
      ramp.dispose()
      this.options.world.siegeAirspace?.remove(ramp.obstacles)
    }
    this.entrances.clear(); this.options.navigation.townNav!.siegeActive = false
    for (const npc of this.actorsById.values()) { npc.campaignEntranceId = null; npc.townSiegeGateId = null; npc.siegeBypassTarget = null; this.clearTargetPriority(npc) }
    this.ramps.clear(); this.rampList.length = 0; this.crewRamps.clear(); this.pending.clear(); this.attackerIds.clear(); this.routeEligibility.clear(); this.actorsById.clear(); this.departedActors.clear()
  }
}
