import * as THREE from 'three'
import type { CharacterFaction } from '../world/CharacterVisuals'
import type { NpcSpawnSpec } from '../battle/BattleSpawner'
import { officialFollowLocalOffset, returnFollowLocalOffset } from '../battle/FollowOrder'
import { BattleStatsTracker, type BattleStatsSnapshot } from '../combat/BattleStatsTracker'
import { CombatEventStream } from '../combat/CombatAttribution'
import { XONGKORO } from '../movement/XongkoroConfig'
import type { NavigationWorld } from '../navigation/NavigationWorld'
import type { Player } from '../player/Player'
import type { TownCavalryPatrolController } from '../town/TownCavalryPatrolController'
import { TOWN_CENTER, TOWN_GATES, townGatePoint, type TownGateId } from '../town/TownLayout'
import { combatAllegiancesHostile, Faction } from '../combat/CombatFaction'
import { FOUR_GATE_GROUND_FRONT } from '../town/TownGateBarricades'
import { BATTLE_FORMATION } from '../battle/BattleFormation'
import type { BattleFormationLeader } from '../battle/BattleFormationRuntime'
import { battleFormationTraitsOf } from '../battle/FormationController'
import { OpeningBattleFormations, openingFormationCenter } from '../battle/OpeningBattleFormation'
import type { CampaignGateState } from '../campaign/CampaignGate'
import type { FourGateHudEnemyGroupKey, FourGateHudSource } from './FourGateDefenseHudModel'
import { isAutonomousTownGuard, isCommanderFourGateHallTrooper, isTownEagleRider } from '../town/TownNativeGuardIdentity'
import { isCivilian } from '../town/TownRules'
import type { TownOutskirtsWarfareController } from '../town/TownOutskirtsWarfareController'
import { townWartimePeers } from '../town/TownWartime'
import type { Mount } from '../world/Mount'
import type { NPC } from '../world/NPC'
import type { CombatEventSink } from '../combat/CombatAttribution'
import { gameplayNpcSpawns, trackNpcSpawn, type NpcSpawnBatch, type NpcSpawnScheduler } from '../world/NpcSpawnScheduler'
import { SpatialGrid } from '../world/SpatialGrid'
import { getTerrainHeight, type EntityCollisionBody } from '../world/Terrain'
import { blocksPlayerSideDefeat, hasAerialCombatPower } from './CaptainEagleBattleOutcome'
import type { CaptainEagleCheckpoint } from './CaptainEagleCheckpoint'
import type { CareerActorFactory } from './CareerActorFactory'
import { restoreCommandActor, snapshotCommandActor } from './CareerCommandActorCheckpoint'
import { officialActorSquadId, officialCommandIsPlayerControlled } from './CareerCommandAuthority'
import { CareerMissionCheckpoint } from './CareerMissionCheckpoint'
import { acceptsCareerMissionStat, careerMissionCommandMeritPolicy, type ActiveCareerMission, type CareerMissionOutcome } from './CareerMissionState'
import type { PersonalActorCheckpoint } from './CareerPersonalSquadMission'
import type { CareerProfile } from './CareerProfile'
import { FOUR_GATE_SIEGE_ESCORT_CLEARANCE, planCommanderFourGateDefenseDeployment } from './CommanderFourGateDefenseDeployment'
import { COMMANDER_FOUR_GATE_DEFENSE_ENEMIES, COMMANDER_FOUR_GATE_DEFENSE_ENEMY_ROSTER_VERSION, commanderFourGateAttackedGates, commanderFourGateSiegeLanes, createCommanderFourGateReserveRiders, FOUR_GATE_RESERVE_SQUAD, commanderFourGateDefenseSlots, commanderFourGateNativeSquadIds, commanderFourGateMissionSquads, createCommanderFourGateCurtainArchers, createCommanderFourGateNorthReserveArchers, createCommanderFourGateDefenseRoster, createCommanderFourGateGarrison, createCommanderFourGateHallTroops, type CommanderEnemyRosterVersion, type CommanderFourGateDefenseSlot } from './CommanderFourGateDefenseRoster'
import { evaluateFourGateObjective, fourGateAssignedSquadActorIds, fourGatePreparationSeconds, isTieredFourGateDefenseId, type FourGateDefenseSquadId } from './FourGateSiegeAssignment'
import { townGateRoomShortfall, townSiegeFrame, townSiegeRampId, TOWN_SIEGE_DOCK_INWARD } from './TownFourGateSiegePolicy'
import { SIEGE_RAMP, type TownSiegeRampId } from '../campaign/MobileSiegeRampPolicy'
import type { MobileSiegeRampState } from '../campaign/MobileSiegeRampController'
import { advanceCommanderFourGateDefenseCombat, advanceCommanderFourGateDefensePreparation, skipCommanderFourGateDefensePreparation, COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS, fourGateHeavyCavalryChargedAt, fourGateRemainingTargets, fourGateTargetsAccounted, recordNativeTownGuardCombat, resolveCommanderFourGateDefenseOutcome } from './CommanderFourGateDefenseState'
import { FOUR_GATE_DEFENDER_CHARGE, fourGateGateHeavyCavalryShouldCharge, fourGateGatePlazaShouldCharge, fourGateGateReserveShouldCharge, fourGateGateTallies, fourGateHalfDown, fourGateHallShouldCharge, fourGateReserveArcherOutOfArrows, fourGateSiegeVehicleDisabled, type FourGateGateTally } from './CommanderFourGateDefenderCharge'
import { advanceCommanderInfantryEscort, COMMANDER_INFANTRY_ESCORT, commanderInfantryEscortAssignments, commanderInfantryEscortTarget, createCommanderInfantryEscort, isCommanderInfantryEscorting, moveCommanderInfantryEscort, type CommanderInfantryEscortRampFrame } from './CommanderInfantryEscort'
import type { CommanderTownResident } from './CommanderTownMissionController'
import { TownFourGateSiege, type TownFourGateSiegeOptions, type TownSiegeNavigation, type TownSiegeWorld } from './TownFourGateSiege'

export interface CommanderFourGateDefenseContext {
  world: TownSiegeWorld
  /** Builds each of the eight siege vehicles; production renders them into the Town scene. */
  createRamp: TownFourGateSiegeOptions['createRamp']
  patrol?: TownCavalryPatrolController
  outskirts?: TownOutskirtsWarfareController
  blockers?(): readonly EntityCollisionBody[]
  registerHit: TownFourGateSiegeOptions['registerHit']
  unregisterHit: TownFourGateSiegeOptions['unregisterHit']
  /** Routes the opening testudos' blocks (and finds the wall walks they form on); without it they hold in place. */
  formationNavigation?: () => NavigationWorld | null
  /** Build the attackers' bodies while the mission loads, so their arrival only places them. Off for a co-op guest. */
  prebuildAttackers?: boolean
  /** Walkable town-center floor. The hall testudo stands on it. */
  townCenterFloorY?: number
}

/** Shelter/muster cells plus everything the siege adapter routes through. */
export type CommanderFourGateNavigation = TownSiegeNavigation & { grid: Pick<NavigationWorld['grid'], 'findNearestWalkableCell' | 'cellToWorld'> }

/** The formal home-Town mission owns deployment and Career transactions. The siege adapter remains
 * the sole owner of the four vehicles, passages, convoy, topology and breach events. */
/** The barricade testudo's front rank stands this far behind the barricade line (m). */
const DEFENDER_TESTUDO_BARRICADE_GAP = 1.2
/** The barricade testudo plugs the 14m gateway. */
const BARRICADE_TESTUDO_MAX_WIDTH = 14
/** A ramp testudo marches no wider than its vehicle's deck. */
const RAMP_TESTUDO_MAX_WIDTH = 8
/**
 * The four gate testudos: two abreast either side of the gate lane, the second pair this far behind;
 * each halts this far outside the gate and storms it from there.
 */
/** `chargeDistance`: a block breaks into its charge at the gate this far out (m). */
/** A wall testudo walking to another vehicle's mouth: the pace of its lead point (m/s) and when it has arrived (m). */
const WALL_TESTUDO_MARCH = { pace: 1.6, arrival: .5 } as const
const GATE_TESTUDO = { lateral: 5, rearGap: 20, standoff: 8, minimumPace: 1.6, chargeDistance: 50 } as const
/** Archers and heavy cavalry muster this far outside the south wall (m), behind the army; the gate
 * testudos start level with the vehicles' fronts (`vanguardFront`). */
const MUSTER = { archers: 196, heavyCavalry: 226 } as const
/**
 * Muster depths are authored for the gate with the most room before the world edge (south); a gate
 * nearer the border musters as far from the edge instead, so its back ranks stay inside the world.
 */
/** A garrison soldier's body at its post; a rider (the full siege's plaza riders) is built in the saddle. */
export function spawnCommanderGarrisonBody(factory: CareerActorFactory, spec: NpcSpawnSpec, station: { x: number; y: number; z: number; yaw: number },
  emit: CombatEventSink): { npc: NPC; mount?: Mount } {
  const id = spec.actorId!, npc = trackNpcSpawn(factory.npc(spec, id, emit, { y: station.y }))
  if (!spec.loadout?.mountId) return { npc }
  const mount = trackNpcSpawn(factory.mount(spec.loadout.mountId, station.x, station.z, undefined, id))
  mount.temporaryCombatId = `${id}:mount`; mount.group.rotation.y = station.yaw
  npc.mountVehicle(mount)
  return { npc, mount }
}

const musterDepth = (gateId: TownGateId, role: keyof typeof MUSTER) => MUSTER[role] - townGateRoomShortfall(gateId)

/** Authored muster of an archer or heavy rider: archers behind the ramp testudos, heavy cavalry last. */
export function commanderFourGateRearMuster(slot: Pick<CommanderFourGateDefenseSlot, 'gateId' | 'role' | 'slot'>): { x: number; z: number } {
  const index = slot.slot - 1
  // Four loose ranks behind the ramp testudos, either side of the heavy cavalry on the gate lane.
  const [lateral, outward] = slot.role === 'archer'
    ? [(index % 2 ? 1 : -1) * (10 + Math.floor(index / 2) % 24 * 1.7), musterDepth(slot.gateId, 'archers') + Math.floor(index / 48) * 2.5]
    : [HEAVY_CAVALRY_LANE + (index % 6 - 2.5) * 3.5, musterDepth(slot.gateId, 'heavyCavalry') + Math.floor(index / 6) * 4]
  const { gate, outward: out, tangent } = townSiegeFrame(slot.gateId)
  return { x: gate.x + out.x * outward + tangent.x * lateral, z: gate.z + out.z * outward + tangent.z * lateral }
}
/** The heavy cavalry halt in their wedge this far outside the wall (m). */
const HEAVY_CAVALRY_HOLD_DISTANCE = 100
const EMPTY_GATE_TALLY: FourGateGateTally = { total: 0, down: 0, climbers: 0, climbersDown: 0, gate: 0, gateDown: 0 }
/** The heavy cavalry keep to their own lane this far right of the gate, clear of the gate testudos (m). */
const HEAVY_CAVALRY_LANE = 22
/**
 * The archers' fire posts: ranks this far outside the wall, spread evenly along the wall between
 * `from` and `to` (laterals, m), clear of the gate lane, the heavy cavalry lane and every vehicle's lane.
 * They march there at `pace` (a little faster than the vehicles, from further back) and shoot on arrival.
 */
const ARCHER_POSTS = { outward: [56, 59.5, 63, 66.5], from: -100, to: 110, step: 1.6, gateLane: 12, vehicleLane: 8, cavalryLane: 7, pace: 2.4 } as const
const ARCHER_COMMAND_ID = -4960

/** The gate a siege vehicle belongs to (`town-siege-ramp:<gate>:<side>`). */
const rampGateId = (rampId: string): TownGateId => rampId.split(':')[1] as TownGateId

export class CommanderFourGateDefenseController {
  readonly events = new CombatEventStream()
  readonly enemies: NPC[] = []
  readonly enemyMounts: Mount[] = []
  /** Horses of the mission's own mounted garrison (the full siege's plaza riders). */
  readonly garrisonMounts: Mount[] = []
  readonly waitingEnemies: NPC[] = []
  readonly groups: { id: typeof TOWN_GATES[number]['id']; members: NPC[]; cavalry: NPC[]; leader: NPC | null }[] = []
  personalActors: () => readonly NPC[] = () => []
  civilianCommandOwns: (npc: NPC) => boolean = () => false
  fourGateSiege?: TownFourGateSiege
  /** Additional wall and gate soldiers in the eight official infantry squads. */
  readonly reinforcements: NPC[] = []
  private state?: NonNullable<ActiveCareerMission['fourGateDefense']>
  private deployment?: ReturnType<typeof planCommanderFourGateDefenseDeployment>
  /** The attacker roster is only needed once attackers spawn; start validates the same slot identities. */
  private rosterSource?: { missionId: string; faction: CharacterFaction; version: CommanderEnemyRosterVersion }
  private builtRoster?: ReturnType<typeof createCommanderFourGateDefenseRoster>
  private get roster(): ReturnType<typeof createCommanderFourGateDefenseRoster> | undefined {
    const source = this.rosterSource
    if (!this.builtRoster && source) this.builtRoster = createCommanderFourGateDefenseRoster(source.missionId, source.faction, source.version)
    return this.builtRoster
  }
  private readonly actorMounts = new Map<string, Mount>()
  private readonly actorsById = new Map<string, NPC>()
  private readonly playerIssuedCommands = new Set<string>()
  private readonly nativeReturns = new Set<string>()
  private readonly releaseNativeEventBindings: (() => void)[] = []
  private readonly originalSquads = new Map<NPC, NPC['squadId']>()
  private readonly plannedPositions: THREE.Vector3[] = []
  private tracker: BattleStatsTracker | null = null
  private nativeStatsFrozen = false
  private spawnBatch?: NpcSpawnBatch
  /** Attacker bodies built while the mission loads, kept out of the scene until they arrive. */
  private prebuildBatch?: NpcSpawnBatch
  private readonly prebuilt = new Map<string, { npc: NPC; mount?: Mount; parent: THREE.Object3D }>()
  private startedMissionId?: string
  private friendlyReady = false
  private preparationElapsed?: number
  private missionElapsed = 0
  private infantryAssignments: ReturnType<typeof commanderInfantryEscortAssignments> = []
  private pendingEscortReleases?: readonly string[]
  private readonly checkpoint: CareerMissionCheckpoint
  private readonly autoSave: boolean
  private cachedFieldNpcs: NPC[] | null = null
  private cachedFieldNpcSet: Set<NPC> | null = null
  private cachedFieldCounts: readonly [number, number, number] = [-1, -1, -1]
  private cachedResidentTownPeople: NPC[] | null = null
  private cachedTargetsAccountedRefs?: { targetIds: readonly string[]; registered: readonly string[]; deadLen: number; enemiesLen: number; value: boolean }
  private escortEnemyActors = new Map<string, { dead: boolean; position: THREE.Vector3 }>()
  private escortRampSnapshots = new Map<TownSiegeRampId, CommanderInfantryEscortRampFrame>()
  private escortCachesRefreshedThisTick = false
  private readonly cachedPeersByKey = new Map<string, NPC[]>()
  /**
   * Opening formations: the four wall testudos, the barricade testudo and the town-center company;
   * on the attack, each vehicle's ramp testudo, the four gate testudos and the heavy cavalry wedge.
   */
  private openingFormations?: OpeningBattleFormations<NPC>
  /** Attacker formations already tried (by key); one that later broke up is never re-formed. */
  private readonly attackerFormationKeys = new Set<string>()
  /** Attackers spawned fresh this session, stood straight onto their seats when their testudo forms. */
  private readonly freshAttackerIds = new Set<string>()
  /** Attackers this mission still moves itself (gate testudos, heavy cavalry), out of siege routing. */
  private readonly heldAttackers = new Set<string>()
  /** Each gate testudo while it marches: its members and the point it follows. */
  private readonly vanguards = new Map<string, { key: string; members: NPC[]; position: THREE.Vector3; group: { rotation: { y: number } }; stop: THREE.Vector3 }>()
  /** Each gate's heavy cavalry wedge leader point while it waits. */
  private readonly heavyWedges = new Map<TownGateId, { key: string; position: THREE.Vector3; group: { rotation: { y: number } } }>()
  /** Each wall testudo sent in: the docked vehicle whose mouth it now fights at (its own, or the nearest). */
  private readonly wallTestudoOrders = new Map<TownSiegeRampId, TownSiegeRampId>()
  /** Wall testudos marching along the walk to another vehicle's mouth: the point their block follows. */
  private readonly wallTestudoMarches = new Map<TownSiegeRampId, { position: THREE.Vector3; group: { rotation: { y: number } }; end: THREE.Vector3 }>()

  constructor(private readonly actorFactory: CareerActorFactory, private readonly residents: readonly CommanderTownResident[],
    private readonly player: () => Player, private readonly readProfile: () => CareerProfile,
    private readonly commit: (profile: CareerProfile) => boolean, private readonly navigation: CommanderFourGateNavigation,
    private readonly context: CommanderFourGateDefenseContext, private readonly scheduler: NpcSpawnScheduler = gameplayNpcSpawns,
    autoSave = true) {
    this.autoSave = autoSave
    this.checkpoint = new CareerMissionCheckpoint(() => this.readProfile(), profile => this.commit(profile), { autoSave })
  }

  get active(): ActiveCareerMission | undefined {
    const active = this.readProfile().activeMission
    return active?.kind === 'commander-four-gate-defense' ? active : undefined
  }
  get phase() {
    const active = this.active
    if (!active) return null
    if (active.result) return active.phase
    return this.autoSave === false ? (this.state?.phase ?? active.phase) : active.phase
  }
  get assault(): boolean { return false }
  get ready(): boolean { return Boolean(this.startedMissionId && this.spawnBatch?.status !== 'failed') }
  private get attackersReady(): boolean {
    const batch = this.spawnBatch
    // Asked many times a frame: a finished batch has nobody left to count.
    return Boolean(this.startedMissionId && this.fourGateSiege?.ready && batch
      && (batch.ready || batch.status === 'pending' && batch.pending === 0))
  }
  get combatEnabled(): boolean {
    return this.attackersReady && this.state?.attackStarted === true && this.phase === 'ATTACKING' && !this.active?.result
  }
  get spawnBatches(): readonly NpcSpawnBatch[] { return this.spawnBatch ? [this.spawnBatch] : [] }
  get preparationRemaining(): number { return this.state?.preparationRemainingSeconds ?? fourGatePreparationSeconds(this.active?.templateId ?? '') }
  get survivalRemaining(): number { return Math.max(0, COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS - (this.state?.combatElapsedSeconds ?? 0)) }
  get military(): NPC[] {
    const ids = new Set([...(this.active?.friendlyActorIds ?? []), ...(this.active?.fourGateDefense?.autonomousActorIds ?? [])])
    return [...this.residents.filter(r => ids.has(r.spec.id)).map(r => r.npc), ...this.reinforcements]
  }
  get defenders(): NPC[] { return this.military }
  get civilians(): NPC[] { return this.residents.filter(r => isCivilian(r.spec.role)).map(r => r.npc) }
  private invalidateFieldNpcCache(): void {
    this.cachedFieldNpcs = null
    this.cachedFieldNpcSet = null
  }
  private ensureFieldNpcCache(): { list: NPC[]; set: Set<NPC> } {
    const rLen = this.residents.length, rfLen = this.reinforcements.length, eLen = this.enemies.length
    if (!this.cachedFieldNpcs || !this.cachedFieldNpcSet
      || this.cachedFieldCounts[0] !== rLen || this.cachedFieldCounts[1] !== rfLen || this.cachedFieldCounts[2] !== eLen) {
      const list: NPC[] = []
      const set = new Set<NPC>()
      for (const r of this.residents) { list.push(r.npc); set.add(r.npc) }
      for (const npc of this.reinforcements) { list.push(npc); set.add(npc) }
      for (const npc of this.enemies) { list.push(npc); set.add(npc) }
      this.cachedFieldNpcs = list
      this.cachedFieldNpcSet = set
      this.cachedFieldCounts = [rLen, rfLen, eLen]
    }
    return { list: this.cachedFieldNpcs, set: this.cachedFieldNpcSet }
  }
  get fieldNpcs(): NPC[] { return this.ensureFieldNpcCache().list }
  isMissionActor(npc: NPC): boolean { return this.ensureFieldNpcCache().set.has(npc) }
  get playerEnemies(): NPC[] { return this.enemies }
  get civilianDeaths(): number { return this.civilians.filter(npc => npc.dead).length }
  get civilianSurvived(): number { return this.civilians.length - this.civilianDeaths }
  get enemyRosterVersion(): CommanderEnemyRosterVersion { return COMMANDER_FOUR_GATE_DEFENSE_ENEMY_ROSTER_VERSION }
  get enemyTotal(): number { return this.active?.targetActorIds.length ?? COMMANDER_FOUR_GATE_DEFENSE_ENEMIES }
  /** Gates under attack: the south gate, or all four in the full siege. */
  private get attackedGates(): readonly TownGateId[] { return commanderFourGateAttackedGates(this.active?.id ?? '') }
  /** Per-gate formation and charge key. The single-gate siege keeps its original key names. */
  private gateKey(base: string, gateId: TownGateId): string { return this.attackedGates.length > 1 ? `${base}:${gateId}` : base }
  get remainingEnemies(): number {
    return fourGateRemainingTargets(this.active?.targetActorIds ?? [], this.active?.deadTargetActorIds ?? [], this.enemies)
  }
  get remainingAirAttackers(): number { return 0 }
  get reserveHasCharged(): boolean { return this.state?.heavyCavalryCharged === true }
  get servicesLocked(): boolean { return Boolean(this.active && !this.active.result) }
  get deploymentPositions(): readonly THREE.Vector3[] { return [...this.fieldNpcs.filter(n => !n.dead).map(n => n.combatPosition), ...this.plannedPositions] }
  get personalContribution() { return this.tracker?.commandCheckpoint() }
  get officialContribution() { return this.tracker?.officialCommandCheckpoint() }

  /** HUD 唯讀來源：守軍以部署時的原始城門歸屬（城牆＋地面＋任務守軍）計算，不隨玩家調動改變；
   * 尚未生成的敵軍不在 enemies 內，但仍在 targetActorIds 中，因此不會被當成已死亡。 */
  hudSource(spectating: boolean, gateOf: (id: TownGateId) => { state: CampaignGateState; hpRatio: number } | undefined): FourGateHudSource {
    const friendly = new Set<string>()
    let friendlyAlive = this.player().dead ? 0 : 1
    for (const npc of [...this.military, ...this.personalActors()]) {
      if (npc.dead || friendly.has(npc.combatantId)) continue
      friendly.add(npc.combatantId); friendlyAlive++
    }
    const ramps = this.fourGateSiege?.ramps
    const active = this.active
    let objective: FourGateHudSource['objective']
    if (active && isTieredFourGateDefenseId(active.templateId)) {
      const player = this.tracker?.checkpoint() ?? active.playerStats ?? { damageDealt: 0, kills: 0 }
      const official = this.officialContribution ?? active.officialSquad?.contribution
      const personal = this.personalContribution ?? active.personalSquad?.contribution
      const command = {
        damageDealt: player.damageDealt + (official?.damageDealt ?? 0) + (personal?.damageDealt ?? 0),
        kills: player.kills + (official?.kills ?? 0) + (personal?.kills ?? 0),
      }
      const evaluation = evaluateFourGateObjective(active.templateId, this.state?.objectiveProgress, player, command)
      if (evaluation) objective = { achieved: evaluation.achieved, summary: evaluation.summary }
    }
    return {
      phase: this.phase, preparationRemaining: this.preparationRemaining, survivalRemaining: this.survivalRemaining, spectating,
      friendlyAlive, enemyAlive: this.remainingEnemies, enemyTotal: this.enemyTotal,
      heavyCavalryCharged: Boolean(this.state?.heavyCavalryCharged),
      gates: this.attackedGates.map(gateId => {
        const gate = gateOf(gateId)
        return { id: gateId, gateState: gate?.state, gateHpRatio: gate?.hpRatio ?? 1,
          // Left to right along the wall: outer left, left, right, outer right.
          ramps: ([[-1, 1], [-1, 0], [1, 0], [1, 1]] as const).map(([side, lane]): MobileSiegeRampState | undefined =>
            ramps?.get(townSiegeRampId(gateId, side, lane))?.controller.state) }
      }),
      enemyGroups: this.enemyGroupCounts(),
      ...(objective ? { objective } : {}),
    }
  }
  private hudSlots?: { missionId: string; groups: Map<string, FourGateHudEnemyGroupKey> }
  /** Survivors of each attacker group the defenders' charges answer to; unspawned attackers count as alive. */
  private enemyGroupCounts(): FourGateHudSource['enemyGroups'] {
    const active = this.active
    if (!active) return []
    if (this.hudSlots?.missionId !== active.id) {
      const groups = new Map<string, FourGateHudEnemyGroupKey>()
      for (const slot of commanderFourGateDefenseSlots(active.id, this.enemyRosterVersion)) {
        groups.set(slot.actorId, slot.role === 'vanguard' ? 'vanguard' : slot.role === 'archer' ? 'archers'
          : slot.role === 'heavy-cavalry' ? 'heavy-cavalry' : 'climbers')
      }
      this.hudSlots = { missionId: active.id, groups }
    }
    const keys = ['climbers', 'vanguard', 'archers', 'heavy-cavalry'] as const
    const total = new Map<FourGateHudEnemyGroupKey, number>(keys.map(key => [key, 0])), down = new Map(total)
    const dead = new Set(active.deadTargetActorIds ?? [])
    for (const npc of this.enemies) if (npc.dead) dead.add(npc.combatantId)
    for (const [id, key] of this.hudSlots.groups) {
      total.set(key, total.get(key)! + 1)
      if (dead.has(id)) down.set(key, down.get(key)! + 1)
    }
    return keys.map(key => ({ key, total: total.get(key)!, alive: total.get(key)! - down.get(key)! }))
  }

  startActiveMission(): boolean {
    const active = this.active
    if (!active?.fourGateDefense || active.result) return false
    if (this.startedMissionId === active.id) return this.spawnBatch?.status !== 'failed'
    this.disposeRuntime()
    this.state = structuredClone(active.fourGateDefense)
    // A fresh mission creates the ramp testudos' receipt before the enemy arrives.
    if (!this.state.attackStarted && !this.state.siege && this.state.registeredTargetActorIds.length === 0
      && !this.state.infantryEscort) this.state.infantryEscort = createCommanderInfantryEscort(active.id)
    this.infantryAssignments = commanderInfantryEscortAssignments(active.id)
    const friendlyIds = new Set(active.friendlyActorIds)
    const native = this.residents.filter(r => friendlyIds.has(r.spec.id))
    // A missing native member is a recoverable deployment error, never permission to shrink the army.
    // The mission garrison and the full siege's plaza riders are spawned below, never Town residents.
    if (new Set(native.map(r => r.spec.id)).size !== commanderFourGateNativeSquadIds(active.id, active.friendlyActorIds).length) return false
    this.deployment = planCommanderFourGateDefenseDeployment(active.id, native.map(r => r.spec),
      this.context.world.fortifications.rampartLayout, this.context.world.obstacles, obstacle => this.context.world.siegeDockPassages?.isRailObstacle(obstacle) ?? false,
      this.readProfile().faction, this.context.townCenterFloorY)
    // roster.all holds exactly one attacker per defense slot (grouped by role, not slot order).
    const version = this.enemyRosterVersion, attackerSlots = commanderFourGateDefenseSlots(active.id, version)
    this.rosterSource = { missionId: active.id, faction: this.readProfile().faction === 'roman' ? 'viking' : 'roman', version }
    this.builtRoster = undefined
    const targetIds = new Set(active.targetActorIds)
    if (targetIds.size !== attackerSlots.length || attackerSlots.some(slot => !targetIds.has(slot.actorId))) return false
    this.startedMissionId = active.id
    this.context.patrol?.recallForSiege()
    this.restoreNativeActors(active)
    this.spawnGarrison(active)
    this.tracker = new BattleStatsTracker(this.events, false, event => acceptsCareerMissionStat(this.active ?? active, event),
      active.playerStats, careerMissionCommandMeritPolicy(active, () => this.active ?? active))
    for (const npc of [...this.military, ...this.personalActors()]) this.tracker.registerNpc(npc, true)
    const officialIds = new Set(active.officialSquad?.actorIds)
    const nativeIds = new Set(this.military.filter(npc => isAutonomousTownGuard(npc.combatantId) && !officialIds.has(npc.combatantId)).map(npc => npc.combatantId))
    const cavalryTargetIds = new Set(attackerSlots.filter(slot => slot.role === 'heavy-cavalry').map(slot => slot.actorId))
    const countedCavalryKills = new Set<string>()
    this.releaseNativeEventBindings.push(this.events.subscribe(event => {
      if (!this.state || this.nativeStatsFrozen || !this.combatEnabled) return
      const stats = this.state.nativeCombatStats ??= { damageDealt: 0, damageTaken: 0, kills: 0 }
      recordNativeTownGuardCombat(stats, event, nativeIds, targetIds)
      const current = this.active ?? active
      if (!isTieredFourGateDefenseId(current.templateId) || !acceptsCareerMissionStat(current, event)) return
      if (event.type === 'damage_applied' && event.source.actorType === 'player' && event.method === 'projectile' && event.appliedDamage > 0
        && (targetIds.has(event.target.targetId) || Boolean(event.target.ownerActorId && targetIds.has(event.target.ownerActorId)))) {
        const progress = this.state.objectiveProgress ??= { arrowHits: 0, cavalryKills: 0 }
        progress.arrowHits += 1
      } else if (event.type === 'actor_killed' && event.target.targetType === 'npc'
        && cavalryTargetIds.has(event.target.targetId) && !countedCavalryKills.has(event.target.targetId)) {
        countedCavalryKills.add(event.target.targetId)
        const progress = this.state.objectiveProgress ??= { arrowHits: 0, cavalryKills: 0 }
        progress.cavalryKills += 1
      }
    }))
    if (this.state.phase === 'SPAWNING' || this.state.phase === 'ATTACKING') this.beginAttackers()
    else this.prebuildAttackers()
    return true
  }

  /** Loading waits for the attackers' bodies; a failure there only means they are built on arrival instead. */
  async waitForPrebuiltAttackers(progress: (completed: number, total: number) => void = () => {}): Promise<void> {
    const batch = this.prebuildBatch
    if (!batch) return
    try { await this.scheduler.wait(batch, progress) }
    catch (error) { if (batch.status === 'failed') console.error('Four-gate attackers will be built on arrival', error) }
  }

  /** Every attacker without a saved body, built now but kept out of the scene (no update, no render, no hits). */
  private prebuildAttackers(): void {
    const roster = this.roster, state = this.state
    if (!this.context.prebuildAttackers || !roster || !state) return
    const batch = this.scheduler.batch(() => this.disposePrebuiltAttackers())
    this.prebuildBatch = batch
    for (const spec of roster.all) {
      const id = spec.actorId!
      if (state.actors[id]) continue
      batch.enqueue(`${id}:prebuild`, () => {
        const npc = trackNpcSpawn(this.actorFactory.npc(spec, id, this.events.emit, spec.spawnY === undefined ? undefined : { y: spec.spawnY }))
        const mount = spec.loadout?.mountId ? trackNpcSpawn(this.actorFactory.mount(spec.loadout.mountId, spec.x, spec.z, undefined, id)) : undefined
        const parent = npc.group.parent
        if (!parent) throw new Error(`Attacker ${id} was built outside a scene`)
        npc.group.removeFromParent(); mount?.group.removeFromParent()
        this.prebuilt.set(id, { npc, mount, parent })
      })
    }
    batch.seal()
  }

  /** Attackers built but not arrived yet. */
  get reserveAttackers(): Iterable<{ npc: NPC; mount?: Mount }> { return this.prebuilt.values() }

  private disposePrebuiltAttackers(): void {
    this.prebuildBatch?.cancel(); this.prebuildBatch = undefined
    for (const { npc, mount } of this.prebuilt.values()) { npc.dispose(); mount?.dispose() }
    this.prebuilt.clear()
  }

  /** Only called after the zero-second arrival intent is durable. */
  private beginAttackers(): void {
    try { this.createAttackers() }
    catch (error) {
      // Geometry/materialization setup failures use the same visible retry owner
      // as scheduler failures, while the durable SPAWNING checkpoint stays intact.
      this.disposeAttackers()
      const failed = this.scheduler.batch(() => { this.disposeAttackers(); this.spawnBatch = failed })
      this.spawnBatch = failed
      failed.enqueue('four-gate-arrival', () => { throw error })
      failed.seal()
    }
  }

  private createAttackers(): void {
    const active = this.active
    if (!active || !this.state || !this.roster || !this.deployment || this.spawnBatch || this.fourGateSiege) return
    const roster = this.roster, state = this.state
    const crewIds = new Set(roster.crew.map(slot => slot.spec.actorId!))
    const rangedIds = new Set(roster.archers.map(spec => spec.actorId!)), vanguardIds = new Set(roster.vanguard.map(spec => spec.actorId!))
    const cavalryIds = new Set(roster.heavyCavalry.map(spec => spec.actorId!))
    const enemyIds = new Set(roster.all.map(spec => spec.actorId!))
    const sectors = this.deployment.sectors.map(sector => ({ ...sector,
      attackerActorIds: roster.ground.filter(spec => roster.gateByActorId.get(spec.actorId!) === sector.gateId).map(spec => spec.actorId!) }))
    this.fourGateSiege = new TownFourGateSiege({ createRamp: this.context.createRamp, world: this.context.world,
      navigation: this.navigation, grid: new SpatialGrid<NPC>(), actors: () => this.fieldNpcs,
      sectors, lanes: commanderFourGateSiegeLanes(active.id),
      // Defenders answer only to this mission (their formations and charge rules), never to the siege's breach orders.
      acceptsOrders: npc => enemyIds.has(npc.combatantId) && !this.civilianCommandOwns(npc),
      // The gate testudos and the cavalry reserve storm the gate itself, never a docked ramp.
      attackerRole: npc => rangedIds.has(npc.combatantId) ? 'ranged' : vanguardIds.has(npc.combatantId) ? 'gate-infantry'
        : cavalryIds.has(npc.combatantId) ? 'gate-cavalry' : 'siege-infantry', allowMountedRamps: true, approach: 'world-edge',
      // The siege plans each vehicle with rear room for its ramp testudo.
      escortClearance: FOUR_GATE_SIEGE_ESCORT_CLEARANCE,
      externalMovementOwns: npc => this.isEscorting(npc) || this.heldAttackers.has(npc.combatantId),
      registerHit: this.context.registerHit, unregisterHit: this.context.unregisterHit, blockers: this.context.blockers,
    }, state.siege)
    this.fourGateSiege.prepare(roster.crew)
    const sectorIds = new Set(this.deployment.sectors.flatMap(s => [...s.wallActorIds, ...s.cavalryActorIds]))
    for (const npc of this.military) {
      if (sectorIds.has(npc.combatantId) && (!npc.dead || !state.siege?.actors[npc.combatantId])) this.fourGateSiege.register(npc)
      if (this.playerIssuedCommands.has(npc.combatantId)) this.fourGateSiege.notifyPlayerOrder(npc)
    }
    for (const spec of roster.infantry) {
      if (state.actors[spec.actorId!]?.position) continue
      this.freshAttackerIds.add(spec.actorId!)
      const assignment = this.infantryAssignments.find(a => a.actorId === spec.actorId)!
      const ramp = this.fourGateSiege.ramps.get(assignment.rampId)!
      const target = commanderInfantryEscortTarget(assignment.slot,
        { x: ramp.surface.startX, z: ramp.surface.startZ }, { x: ramp.surface.dirX, z: ramp.surface.dirZ })
      spec.x = target.x; spec.z = target.z
    }
    // Held until this mission releases them: the gate testudos and the heavy cavalry. The archers start
    // behind the army on Attack like everyone else and close to their own bow range.
    for (const spec of [...roster.vanguard, ...roster.heavyCavalry]) this.heldAttackers.add(spec.actorId!)
    const occupied = roster.crew.map(slot => new THREE.Vector3(slot.spec.x, 0, slot.spec.z))
    for (const spec of [...roster.infantry, ...roster.vanguard, ...roster.archers, ...roster.heavyCavalry]) {
      const saved = state.actors[spec.actorId!]
      if (saved?.position) { spec.x = saved.position.x; spec.z = saved.position.z; continue }
      // Ramp testudo rows are planned with the vehicle's rear envelope; never scatter them.
      if (roster.infantry.includes(spec)) { occupied.push(new THREE.Vector3(spec.x, 0, spec.z)); continue }
      this.freshAttackerIds.add(spec.actorId!)
      const muster = this.attackerMuster(spec.actorId!)
      const point = this.legalGroundPoint(new THREE.Vector3(muster.x, 0, muster.z), occupied, spec.cavalry ? 4 : 1.6)
      spec.x = point.x; spec.z = point.z; occupied.push(point)
    }
    // Bodies still unbuilt are built on arrival instead.
    this.prebuildBatch?.cancel(); this.prebuildBatch = undefined
    const batch = this.scheduler.batch(() => { this.disposeAttackers(); this.spawnBatch = batch })
    this.spawnBatch = batch; this.startedMissionId = active.id
    for (const spec of roster.all) {
      const saved = state.actors[spec.actorId!]
      if (saved?.status === 'dead' || active.deadTargetActorIds?.includes(spec.actorId!)) {
        // A rider corpse is accounted by the ledger; its surviving orphan mount is still physical.
        if (saved?.mount && saved.mount.hp > 0 && spec.loadout?.mountId) batch.enqueue(`${spec.actorId}:mount`, () => this.materializeMount(spec, saved))
        continue
      }
      this.plannedPositions.push(new THREE.Vector3(spec.x, spec.spawnY ?? getTerrainHeight(spec.x, spec.z), spec.z))
      batch.enqueue(spec.actorId!, () => this.materializeEnemy(spec, crewIds.has(spec.actorId!)))
    }
    batch.seal(() => {
      if (!this.fourGateSiege?.ready) throw new Error('Four-gate sectors did not finish deployment')
      this.plannedPositions.length = 0
    })
  }

  /** Point `outward` metres outside `gateId`'s wall, `lateral` metres along it (+: the gate's right). */
  private outsidePoint(gateId: TownGateId, lateral: number, outward: number): THREE.Vector3 {
    const { gate, outward: out, tangent } = townSiegeFrame(gateId)
    return new THREE.Vector3(gate.x + out.x * outward + tangent.x * lateral, 0, gate.z + out.z * outward + tangent.z * lateral)
  }

  /** How far outside `gateId`'s wall `point` stands (m). */
  private outwardDistance(gateId: TownGateId, point: { x: number; z: number }): number {
    const { gate, outward } = townSiegeFrame(gateId)
    return (point.x - gate.x) * outward.x + (point.z - gate.z) * outward.z
  }

  /** Where the vehicles' fronts started (m outside the wall): the front gate testudos start level with them. */
  private vanguardFront(gateId: TownGateId): number {
    const ramps = this.gateRamps(gateId)
    return Math.min(...ramps.map(ramp => SIEGE_RAMP.bridgeLength - TOWN_SIEGE_DOCK_INWARD + ramp.controller.travelDistance))
  }

  /** Authored muster of a mustered attacker: gate testudos on the gate lane, archers and heavy cavalry behind them. */
  private attackerMuster(actorId: string): THREE.Vector3 {
    const slot = this.roster!.slotByActorId.get(actorId)!, gateId = slot.gateId
    if (slot.role === 'vanguard') {
      const block = slot.block!, index = slot.slot - 1, columns = 7
      const lateral = (block % 2 ? -1 : 1) * GATE_TESTUDO.lateral + (index % columns - 3) * 1.3
      return this.outsidePoint(gateId, lateral, this.vanguardFront(gateId) + (block > 2 ? GATE_TESTUDO.rearGap : 0) + Math.floor(index / columns) * 1.5)
    }
    const { x, z } = commanderFourGateRearMuster(slot)
    return new THREE.Vector3(x, 0, z)
  }

  private restoreNativeActors(active: ActiveCareerMission): void {
    const sectorIds = new Set(this.deployment!.sectors.flatMap(s => [...s.wallActorIds, ...s.cavalryActorIds]))
    const officialIds = new Set(active.officialSquad?.actorIds)
    for (const { npc, spec, homeMount } of this.residents) {
      this.releaseNativeEventBindings.push(npc.bindCombatEventSink(this.events.emit))
      this.actorsById.set(spec.id, npc)
      if (homeMount ?? npc.mount) this.actorMounts.set(spec.id, (homeMount ?? npc.mount)!)
      npc.respawnEnabled = false
      if (active.officialSquad && officialIds.has(spec.id) && (!isAutonomousTownGuard(spec.id) || isCommanderFourGateHallTrooper(spec.id))) {
        this.originalSquads.set(npc, npc.squadId)
        npc.setCommandSquad(officialActorSquadId(active.officialSquad, spec.id)); npc.combatOwnership = 'mission-official'
      }
      const saved = this.state!.actors[spec.id] ?? active.officialSquad?.members?.[spec.id]
      if (saved) restoreCommandActor(npc, saved, homeMount)
      if (active.deadFriendlyActorIds?.includes(spec.id) || active.deadCivilianActorIds?.includes(spec.id)) npc.restoreCombatHealth(0)
      const station = this.deployment!.stations.get(spec.id)
      if (!this.state!.deploymentComplete && !this.state!.actors[spec.id] && station && !npc.dead) {
        const mount = npc.mount
        if (mount) { mount.group.position.set(station.x, station.y, station.z); mount.group.rotation.y = station.yaw }
        npc.group.position.set(station.x, station.y, station.z); npc.group.rotation.y = station.yaw
        npc.setTacticalOrder('defend')
        if (station.kind === 'wall') npc.activateTownRampartGarrison('defend', true)
      }
      if (sectorIds.has(spec.id) && (!npc.dead || !this.state!.siege?.actors[spec.id])) this.fourGateSiege?.register(npc)
      if ((!isAutonomousTownGuard(spec.id) || isCommanderFourGateHallTrooper(spec.id))
        && (this.state!.siege?.playerCommandedActorIds.includes(spec.id) || saved && this.isPlayerCommanded(npc))) {
        this.playerIssuedCommands.add(spec.id); this.fourGateSiege?.notifyPlayerOrder(npc)
        if (saved?.order === 'follow') this.assignOfficialFollow(npc)
      }
      if (spec.duty === 'watchtower_guard') npc.activateTownRampartGarrison()
      if (station?.kind === 'hall' && spec.role === 'civilian') {
        const weapon = npc.rangedWeaponId ?? npc.meleeWeaponId
        if (weapon) npc.armTownCivilian(weapon)
      }
      npc.setMissionCombatTarget(null)
    }
    for (const sector of this.deployment!.sectors) this.groups.push({ id: sector.gateId,
      members: sector.wallActorIds.map(id => this.actorsById.get(id)!).filter(Boolean),
      cavalry: sector.cavalryActorIds.map(id => this.actorsById.get(id)!).filter(Boolean), leader: null })

  }

  /** The mission garrison stands at its planned posts; a saved battle restores its exact bodies. */
  private spawnGarrison(active: ActiveCareerMission): void {
    const sectorIds = new Set(this.deployment!.sectors.flatMap(s => [...s.wallActorIds, ...s.cavalryActorIds]))
    const officialIds = new Set(active.officialSquad?.actorIds)
    for (const spec of [...createCommanderFourGateGarrison(active.id, this.readProfile().faction),
      ...createCommanderFourGateCurtainArchers(active.id, this.readProfile().faction),
      ...createCommanderFourGateNorthReserveArchers(active.id, this.readProfile().faction),
      ...createCommanderFourGateHallTroops(active.id, this.readProfile().faction),
      ...createCommanderFourGateReserveRiders(active.id, this.readProfile().faction)]) {
      const id = spec.actorId!, saved = this.state!.actors[id], station = this.deployment!.stations.get(id)!
      spec.x = station.x; spec.z = station.z
      const { npc, mount } = spawnCommanderGarrisonBody(this.actorFactory, spec, station, this.events.emit)
      npc.enableBattlefieldEngagement()
      npc.respawnEnabled = false
      if (mount) { this.garrisonMounts.push(mount); this.actorMounts.set(id, mount) }
      // Commanded through the gate's official squad, exactly like the native members.
      if (active.officialSquad && officialIds.has(id)) {
        npc.setCommandSquad(officialActorSquadId(active.officialSquad, id)); npc.combatOwnership = 'mission-official'
      }
      if (saved) restoreCommandActor(npc, saved, mount)
      else {
        npc.group.rotation.y = station.yaw
        npc.setTacticalOrder('defend')
        if (station.kind === 'wall') npc.activateTownRampartGarrison('defend', true)
      }
      npc.setMissionCombatTarget(null)
      this.reinforcements.push(npc); this.actorsById.set(id, npc); this.invalidateFieldNpcCache()
      if (sectorIds.has(id) && !npc.dead) this.fourGateSiege?.register(npc)
      if ((!isAutonomousTownGuard(id) || isCommanderFourGateHallTrooper(id)) && (this.state!.siege?.playerCommandedActorIds.includes(id) || saved && this.isPlayerCommanded(npc))) {
        this.playerIssuedCommands.add(id); this.fourGateSiege?.notifyPlayerOrder(npc)
        if (saved?.order === 'follow') this.assignOfficialFollow(npc)
      }
    }
  }

  private materializeMount(spec: NpcSpawnSpec, saved?: PersonalActorCheckpoint, body?: { mount?: Mount; parent: THREE.Object3D }): Mount | undefined {
    if (!spec.loadout?.mountId) return undefined
    let mount = body?.mount
    if (mount) { trackNpcSpawn(mount); body!.parent.add(mount.group); mount.relocateUnspawned(spec.x, spec.z) }
    else mount = trackNpcSpawn(this.actorFactory.mount(spec.loadout.mountId, spec.x, spec.z, undefined, spec.actorId!))
    mount.temporaryCombatId = `${spec.actorId}:mount`
    this.enemyMounts.push(mount); this.actorMounts.set(spec.actorId!, mount)
    if (saved?.mount) {
      const state = saved.mount, p = state.position
      mount.restoreArmor(state.armorImpactRemaining)
      mount.group.position.set(p.x, p.y ?? getTerrainHeight(p.x, p.z), p.z); mount.group.rotation.y = p.yaw
      if (state.hp <= 0) mount.takeDamage(mount.maxHp + 1)
      else mount.currentHp = Math.min(mount.maxHp, state.hp)
      if (state.flight && mount.flight) mount.flight.restore(state.flight)
    }
    return mount
  }

  private materializeEnemy(spec: NpcSpawnSpec, crew: boolean): void {
    const id = spec.actorId!, saved = this.state!.actors[id]
    // A body built while loading only takes its planned point; otherwise it is built here.
    const body = this.prebuilt.get(id)
    this.prebuilt.delete(id)
    let npc: NPC
    if (body) {
      npc = trackNpcSpawn(body.npc)
      body.parent.add(npc.group); npc.relocateUnspawned(spec.x, spec.z, spec.spawnY)
    } else npc = trackNpcSpawn(this.actorFactory.npc(spec, id, this.events.emit, spec.spawnY === undefined ? undefined : { y: spec.spawnY }))
    npc.enableBattlefieldEngagement()
    npc.respawnEnabled = false
    const mount = this.materializeMount(spec, undefined, body)
    if (mount) npc.mountVehicle(mount)
    if (saved) restoreCommandActor(npc, saved, mount)
    else if (mount?.flight) {
      const altitude = XONGKORO.aiCruiseHeight
      const yaw = this.roster!.gateByActorId.get(id) === 'north' ? 0 : this.roster!.gateByActorId.get(id) === 'south' ? Math.PI
        : this.roster!.gateByActorId.get(id) === 'east' ? -Math.PI / 2 : Math.PI / 2
      mount.group.position.y = getTerrainHeight(spec.x, spec.z) + altitude
      mount.group.rotation.y = yaw
      mount.flight.restore({ phase: 'cruise', yaw, pitch: 0, bank: 0, speed: XONGKORO.cruiseSpeed,
        velocity: { x: Math.sin(yaw) * XONGKORO.cruiseSpeed, y: 0, z: Math.cos(yaw) * XONGKORO.cruiseSpeed } })
      npc.setEagleCruiseAltitude(altitude)
    }
    if (!mount?.isFlyingMount) this.fourGateSiege?.register(npc)
    this.enemies.push(npc); this.actorsById.set(id, npc); this.invalidateFieldNpcCache()
    npc.setMissionCombatTarget(null)
    if (!crew && !saved) npc.setTacticalOrder('defend')
    if (mount?.isFlyingMount) npc.setEagleFlightOrder({ kind: 'hold', cruiseAltitude: XONGKORO.aiCruiseHeight })
  }

  /** One atomic deployment acknowledgement; failure leaves the saved mission retryable. */
  completeInitialDeployment(): void {
    if (!this.ready || !this.active || !this.state) throw new Error('Four-gate deployment is incomplete')
    this.friendlyReady = true
    const previous = this.state
    if (previous.phase === 'DEPLOYING') this.state = { ...previous, phase: 'PREPARING' }
    if (!this.saveProgress(true)) { this.state = previous; throw new Error('Four-gate deployment checkpoint could not be saved') }
    if (this.state.attackStarted && this.attackersReady) this.releaseCombat(true)
    for (const npc of this.military) {
      if (npc.formationCommandId === -4801 && !this.isPlayerCommanded(npc)) this.nativeReturns.add(npc.combatantId)
      if (!this.isPlayerCommanded(npc) && this.state.actors[npc.combatantId]?.order === 'defend'
        && !this.state.actors[npc.combatantId]?.formation && !npc.isTownRampartGarrisonActive) this.returnPlayerCommand(npc)
    }
    // Formations are not saved: before the assault they snap straight onto their seats so defenders
    // start already formed up; a battle already under way keeps everyone where they were saved, and
    // only the town-center company (which holds until the army is nearly gone) forms up again where it
    // stands. Its charge trigger is re-derived on the next update and breaks it up again if due.
    if (!this.state.attackStarted) this.formDefenderTestudos(true)
    else if (!fourGateHallShouldCharge(this.remainingEnemies)) this.formHallTestudo(false)
  }

  /** Formations stand only in a scene that gives them its navigation (the Town scene does). */
  private get formations(): OpeningBattleFormations<NPC> | null {
    const navigation = this.context.formationNavigation
    if (!navigation) return null
    return this.openingFormations ??= new OpeningBattleFormations<NPC>(navigation, this.context.world.obstacles, battleFormationTraitsOf)
  }

  /**
   * The south gate's defenders: a testudo on the wall walk at each vehicle's dock, a testudo behind
   * the barricades plugging the gateway, and the town-center company facing the door. Archers on the
   * wall and in the gate towers, the ranged arc behind the gate and the cavalry behind the town center
   * keep their posts, and anyone the player has taken command of stays with the player's orders.
   */
  private formDefenderTestudos(snap: boolean): void {
    const formations = this.formations, deployment = this.deployment
    if (!deployment || !formations) return
    const free = (id: string): NPC | undefined => {
      const npc = this.actorsById.get(id)
      return npc && !npc.dead && !this.isPlayerCommanded(npc) ? npc : undefined
    }
    for (const [rampId, ids] of deployment.wallTestudos) {
      const { outward } = townSiegeFrame(rampGateId(rampId)), forward = { x: outward.x, z: outward.z }
      const dock = deployment.docks.get(rampId)
      const members = ids.map(free).filter((npc): npc is NPC => Boolean(npc))
      if (!dock || !members.length) continue
      formations.open({ key: `wall:${rampId}`, actors: members, forward, mode: 'defend', snap, at: { center: { x: dock.x, y: dock.y, z: dock.z } } })
    }
    for (const sector of deployment.sectors) {
      const { gate, outward } = townSiegeFrame(sector.gateId)
      const barricade = sector.cavalryActorIds.filter(id => deployment.seats.get(id)?.post === 'barricade')
        .map(free).filter((npc): npc is NPC => Boolean(npc))
      formations.open({ key: `ground:${sector.gateId}`, actors: barricade, forward: { x: outward.x, z: outward.z }, mode: 'defend', snap,
        maxWidth: BARRICADE_TESTUDO_MAX_WIDTH, at: { front: townGatePoint(gate, 0, FOUR_GATE_GROUND_FRONT + DEFENDER_TESTUDO_BARRICADE_GAP) } })
    }
    this.formHallTestudo(snap)
  }

  /** The town-center company's testudo facing the door. */
  private formHallTestudo(snap: boolean): void {
    const formations = this.formations, deployment = this.deployment
    if (!deployment || !formations) return
    const free = (id: string): NPC | undefined => {
      const npc = this.actorsById.get(id)
      return npc && !npc.dead && !this.isPlayerCommanded(npc) ? npc : undefined
    }
    const hall = deployment.hall
    const company = hall.actorIds.flatMap(id => {
      const npc = free(id), station = deployment.stations.get(id)
      if (!npc || station?.kind !== 'hall') return []
      // Stand them on the planned floor post before the formation reads positions.
      // A seat dropped to the terrain under the floor is pushed out through the door.
      if (snap) {
        npc.group.position.set(station.x, station.y, station.z)
        npc.group.rotation.y = station.yaw
      }
      return [npc]
    })
    formations.open({ key: 'hall', actors: company, forward: hall.forward, mode: 'defend', snap, maxWidth: hall.maxWidth,
      at: { center: hall.center } })
  }

  /**
   * Each wall testudo goes at the enemy once its own vehicle docks. If its own vehicle is destroyed or
   * abandoned before it docks, the testudo re-forms at the nearest vehicle still docked, marching there
   * shields toward its way (not sidling square to the wall) and turning out to the field on arrival.
   * Once the vehicle it fights at (its own, or the one it moved to) has docked and then falls, the wall
   * there is already a melee: the testudo breaks up and charges. With every vehicle lost all of them
   * charge. Derived from the vehicles' saved states alone, so a reload reaches the same posts.
   */
  private updateWallTestudos(dt: number): void {
    const siege = this.fourGateSiege, formations = this.formations, deployment = this.deployment
    if (!siege || !formations || !deployment) return
    const lost = new Map<TownGateId, boolean>()
    for (const [rampId, ids] of deployment.wallTestudos) {
      const gateId = rampGateId(rampId)
      if (this.defenderChargeKeys.has(this.gateKey('wall', gateId))) continue
      if (!lost.has(gateId)) {
        const ramps = this.gateRamps(gateId)
        lost.set(gateId, ramps.length > 0 && ramps.every(ramp => fourGateSiegeVehicleDisabled(ramp.controller.state)))
      }
      const allLost = lost.get(gateId)!
      const key = `wall:${rampId}`
      if (this.defenderChargeKeys.has(key) || !formations.has(key)) { this.wallTestudoMarches.delete(rampId); continue }
      if (allLost) { this.wallTestudoMarches.delete(rampId); this.chargeDefenders(key, ids); continue }
      const post = this.wallTestudoOrders.get(rampId) ?? rampId
      const vehicle = siege.ramps.get(post)?.controller, state = vehicle?.state
      if (!this.wallTestudoOrders.has(rampId) && state === 'DOCKED') {
        this.wallTestudoOrders.set(rampId, rampId); formations.command(key, 'attack'); continue
      }
      if (!fourGateSiegeVehicleDisabled(state)) {
        const march = this.wallTestudoMarches.get(rampId)
        if (march && this.advanceWallTestudoMarch(march, dt)) {
          this.wallTestudoMarches.delete(rampId)
          this.formWallTestudoAt(key, ids, deployment.docks.get(post)!)
        }
        continue
      }
      // A vehicle that had docked (its docking run complete) fell with the fight already on the wall.
      if (vehicle && vehicle.dockingProgress >= 1) {
        this.wallTestudoMarches.delete(rampId); this.chargeDefenders(key, ids); continue
      }
      const from = deployment.docks.get(post)!
      let target: TownSiegeRampId | undefined, best = Infinity
      for (const [other, ramp] of siege.ramps) {
        const dock = deployment.docks.get(other)
        // A wall testudo only ever moves along its own gate's wall.
        if (other === post || rampGateId(other) !== gateId || ramp.controller.state !== 'DOCKED' || !dock) continue
        const distance = Math.hypot(dock.x - from.x, dock.z - from.z)
        if (distance < best) { best = distance; target = other }
      }
      if (!target) continue
      this.wallTestudoOrders.set(rampId, target)
      this.marchWallTestudo(rampId, key, ids, deployment.docks.get(target)!)
    }
  }

  private wallTestudoMembers(ids: readonly string[]): NPC[] {
    return ids.map(id => this.actorsById.get(id)).filter((npc): npc is NPC => Boolean(npc && !npc.dead && !this.isPlayerCommanded(npc)))
  }

  /** Forms the block at `dock` facing the field, and sends it at the enemy. */
  private formWallTestudoAt(key: string, ids: readonly string[], dock: THREE.Vector3): void {
    const { outward } = townSiegeFrame(rampGateId(key.slice('wall:'.length)))
    this.formations?.dissolve(key)
    this.formations?.open({ key, actors: this.wallTestudoMembers(ids), forward: { x: outward.x, z: outward.z }, mode: 'attack',
      at: { center: { x: dock.x, y: dock.y, z: dock.z } } })
  }

  /**
   * Re-forms the block where it stands facing `dock`, then walks it there behind a point that moves
   * along the wall walk: a block facing along the walk is a plain column, so the shields lead the way.
   */
  private marchWallTestudo(rampId: TownSiegeRampId, key: string, ids: readonly string[], dock: THREE.Vector3): void {
    const members = this.wallTestudoMembers(ids)
    this.wallTestudoMarches.delete(rampId)
    if (!members.length) return
    const start = members.reduce((sum, npc) => sum.add(npc.combatPosition), new THREE.Vector3()).divideScalar(members.length)
    const dx = dock.x - start.x, dz = dock.z - start.z, length = Math.hypot(dx, dz)
    if (length < WALL_TESTUDO_MARCH.arrival) { this.formWallTestudoAt(key, ids, dock); return }
    const ahead = BATTLE_FORMATION.followDistance / length
    // The block trails the point by the follow distance, so the point runs that far past each end.
    const position = new THREE.Vector3(start.x + dx * ahead, dock.y, start.z + dz * ahead)
    const end = new THREE.Vector3(dock.x + dx * ahead, dock.y, dock.z + dz * ahead)
    const group = { rotation: { y: Math.atan2(dx, dz) } }
    const leader: BattleFormationLeader = { combatPosition: position, group, dead: false }
    this.formations?.dissolve(key)
    if (!this.formations?.open({ key, actors: members, forward: { x: dx / length, z: dz / length }, mode: 'follow', leader: () => leader,
      at: { center: { x: start.x, y: start.y, z: start.z } } })) { this.formWallTestudoAt(key, ids, dock); return }
    this.wallTestudoMarches.set(rampId, { position, group, end })
  }

  /** Moves the march point on; true once the block has reached the mouth. */
  private advanceWallTestudoMarch(march: { position: THREE.Vector3; end: THREE.Vector3 }, dt: number): boolean {
    const { position, end } = march
    const remaining = Math.hypot(end.x - position.x, end.z - position.z)
    if (remaining < WALL_TESTUDO_MARCH.arrival) return true
    const step = Math.min(remaining, WALL_TESTUDO_MARCH.pace * dt) / remaining
    position.x += (end.x - position.x) * step
    position.z += (end.z - position.z) * step
    return false
  }


  /**
   * Soldiers who march with a siege vehicle do it as one testudo: its front rank `behind` metres
   * behind the vehicle's tail and its centre `lateral` metres to the vehicle's right (negative:
   * left). The block's leader is a point on that line, so it keeps pace with the vehicle exactly
   * as the soldiers' own rows did. Tried once per key; false when they cannot form.
   */
  private openTrailingTestudo(key: string, rampId: TownSiegeRampId, members: readonly NPC[],
    behind: number, lateral: number, maxWidth?: number): boolean {
    const formations = this.formations, ramp = this.fourGateSiege?.ramps.get(rampId)
    this.attackerFormationKeys.add(key)
    if (!formations || !ramp) return false
    const inward = { x: ramp.surface.dirX, z: ramp.surface.dirZ }
    const front = { x: ramp.surface.startX - inward.x * behind + inward.z * lateral,
      z: ramp.surface.startZ - inward.z * behind - inward.x * lateral }
    const center = openingFormationCenter('testudo', members.map(battleFormationTraitsOf), front, inward, 'front', maxWidth)
    const lead = behind + Math.hypot(front.x - center.x, front.z - center.z) - BATTLE_FORMATION.followDistance
    const position = new THREE.Vector3(), group = { rotation: { y: 0 } }
    const leader: BattleFormationLeader = { combatPosition: position, group, dead: false }
    const follow = (): BattleFormationLeader | null => {
      const live = this.fourGateSiege?.ramps.get(rampId)
      if (!live) return null
      const { surface } = live
      position.set(surface.startX - surface.dirX * lead + surface.dirZ * lateral, 0,
        surface.startZ - surface.dirZ * lead - surface.dirX * lateral)
      group.rotation.y = Math.atan2(surface.dirX, surface.dirZ)
      return leader
    }
    for (const npc of members) { npc.missionMovement = false; npc.setMissionCombatTarget(null); npc.assignSiegeObstacle(null) }
    return formations.open({ key, actors: members, forward: inward, mode: 'follow', leader: follow, maxWidth,
      snap: members.every(npc => this.freshAttackerIds.has(npc.combatantId)), at: { center } }) !== null
  }

  /** `gateId`'s siege vehicles. */
  private gateRamps(gateId: TownGateId) {
    return [...this.fourGateSiege?.ramps ?? []].flatMap(([id, ramp]) => rampGateId(id) === gateId ? [ramp] : [])
  }

  /**
   * How far the army has come, 0..1: the progress of the furthest vehicle. A docked vehicle counts as
   * arrived; lost ones no longer count; with none left, 1. Derived from the saved vehicles alone, so a
   * reload resumes the same pace.
   */
  private armyProgress(gateId: TownGateId): number {
    let most = -1
    for (const ramp of this.gateRamps(gateId)) {
      const { state, distance, travelDistance } = ramp.controller
      if (fourGateSiegeVehicleDisabled(state) || !ramp.controller.assigned) continue
      most = Math.max(most, state === 'DOCKED' || travelDistance <= 0 ? 1 : distance / travelDistance)
    }
    return most < 0 ? 1 : most
  }

  /**
   * The army's marching speed: the fastest rolling vehicle's, never below a testudo's own advance. Once
   * no vehicle is rolling (all docked or lost) the army marches at the vehicles' full speed, so the
   * gate testudos and heavy cavalry still close in rather than crawl.
   */
  private armyPace(gateId: TownGateId): number {
    let pace = -1
    for (const ramp of this.gateRamps(gateId)) {
      const state = ramp.controller.state
      if (state === 'DOCKED' || fourGateSiegeVehicleDisabled(state) || !ramp.controller.assigned) continue
      pace = Math.max(pace, ramp.controller.currentSpeed)
    }
    return pace < 0 ? SIEGE_RAMP.speed : Math.max(GATE_TESTUDO.minimumPace, pace)
  }

  private gateClosed(gateId: TownGateId): boolean {
    return this.context.world.gates.get(gateId)?.state === 'closed'
  }

  /** Hands a held attacker to the siege's routing: storm the gate or climb, shoot from range. */
  private releaseAttacker(npc: NPC, preferred?: TownSiegeRampId): void {
    if (!this.heldAttackers.delete(npc.combatantId) || npc.dead) return
    npc.missionMovement = false; npc.setMissionCombatTarget(undefined)
    npc.setTacticalOrder(npc.hasActiveRangedWeapon ? 'attack' : 'charge')
    this.fourGateSiege?.resumeExternalMovement(npc, preferred)
  }

  /**
   * The four gate testudos close on the gate in step with the vehicles: a block never gets further
   * ahead than the furthest vehicle, and halts until it catches up. Each block storms the gate
   * once it is 50m out; all of them go in as soon as a vehicle docks or the gate is down.
   */
  private updateVanguardTestudos(dt: number): void {
    const formations = this.formations, roster = this.roster
    if (!this.fourGateSiege || !roster) return
    for (const gateId of this.attackedGates) {
    const closed = this.gateClosed(gateId), progress = this.armyProgress(gateId), pace = this.armyPace(gateId)
    // The first vehicle at this wall sends every block in: they storm the gate instead of standing as targets.
    const docked = this.gateRamps(gateId).some(ramp => ramp.controller.state === 'DOCKED')
    for (let block = 1; block <= 4; block++) {
      const key = this.attackedGates.length > 1 ? `vanguard:${gateId}:${block}` : `vanguard:${block}`, vanguard = this.vanguards.get(key)
      const members = () => roster.vanguard.flatMap(spec => {
        const npc = this.actorsById.get(spec.actorId!), slot = roster.slotByActorId.get(spec.actorId!)!
        return npc && !npc.dead && slot.gateId === gateId && slot.block === block ? [npc] : []
      })
      if (vanguard) {
        if (!formations?.has(key) || !closed || docked) { this.releaseVanguard(key); continue }
        const { position, stop } = vanguard
        const remaining = Math.hypot(stop.x - position.x, stop.z - position.z)
        // 50m out, the block charges the gate.
        if (remaining < .5 || this.outwardDistance(gateId, position) <= GATE_TESTUDO.chargeDistance) { this.releaseVanguard(key); continue }
        // In step: no further from the gate than the share of the march the furthest vehicle has made.
        const halt = this.outwardDistance(gateId, stop), muster = this.vanguardFront(gateId) + (block > 2 ? GATE_TESTUDO.rearGap : 0)
        const ahead = this.outwardDistance(gateId, position) - (halt + (1 - progress) * Math.max(0, muster - halt))
        if (ahead <= 0) continue
        const step = Math.min(remaining, ahead, pace * dt)
        vanguard.group.rotation.y = Math.atan2(stop.x - position.x, stop.z - position.z)
        position.x += (stop.x - position.x) / remaining * step
        position.z += (stop.z - position.z) / remaining * step
        continue
      }
      if (this.attackerFormationKeys.has(key) || !closed || docked || !formations) {
        for (const npc of members()) this.releaseAttacker(npc)
        continue
      }
      this.attackerFormationKeys.add(key)
      const living = members()
      if (!living.length) continue
      const { inward } = townSiegeFrame(gateId)
      const center = living.reduce((sum, npc) => sum.add(npc.group.position), new THREE.Vector3()).divideScalar(living.length).setY(0)
      const position = center.clone().addScaledVector(new THREE.Vector3(inward.x, 0, inward.z), BATTLE_FORMATION.followDistance)
      const group = { rotation: { y: Math.atan2(inward.x, inward.z) } }
      const leader: BattleFormationLeader = { combatPosition: position, group, dead: false }
      const lateral = (block % 2 ? -1 : 1) * GATE_TESTUDO.lateral
      const stop = this.outsidePoint(gateId, lateral, GATE_TESTUDO.standoff + (block > 2 ? GATE_TESTUDO.rearGap : 0))
      // Defend takes up the shield again (a Viking veteran's charge order slings it).
      for (const npc of living) { npc.setTacticalOrder('defend'); npc.missionMovement = false; npc.setMissionCombatTarget(null); npc.assignSiegeObstacle(null) }
      const kind = formations.open({ key, actors: living, forward: { x: inward.x, z: inward.z }, mode: 'follow', leader: () => leader,
        snap: living.every(npc => this.freshAttackerIds.has(npc.combatantId)), at: { center } })
      if (kind) this.vanguards.set(key, { key, members: living, position, group, stop })
      else for (const npc of living) this.releaseAttacker(npc)
    }
    }
  }

  private releaseVanguard(key: string): void {
    const vanguard = this.vanguards.get(key)
    if (!vanguard) return
    this.vanguards.delete(key)
    this.formations?.dissolve(vanguard.key)
    for (const npc of vanguard.members) this.releaseAttacker(npc)
  }

  /**
   * The heavy cavalry ride in a wedge on their own lane right of the gate, behind the army, and halt
   * 100m out. Each gate's wedge charges on its own gate's battle (saved once per gate): once that gate's
   * attackers have lost 40%, that gate is down, or anyone strikes one of its riders. Charging, they go up the
   * docked vehicle nearest their lane and down the wall's inner stairs, never through the gate testudos; with
   * no vehicle in, at the closed gate itself, or through the open gate as a wedge on Attack that charges
   * whatever it meets.
   */
  private updateHeavyCavalry(dt: number): void {
    const roster = this.roster, state = this.state, active = this.active, siege = this.fourGateSiege
    if (!roster || !state || !active || !siege) return
    const riders = roster.heavyCavalry.flatMap(spec => { const npc = this.actorsById.get(spec.actorId!); return npc ? [npc] : [] })
    if (!riders.some(npc => !npc.dead && this.heldAttackers.has(npc.combatantId))) return
    const gateOf = (npc: NPC) => roster.slotByActorId.get(npc.combatantId)?.gateId
    const gates = this.attackedGates
    if (gates.some(gateId => !fourGateHeavyCavalryChargedAt(state, gateId))) {
      let tallies: Map<TownGateId, FourGateGateTally> | undefined
      const charging = gates.filter(gateId => {
        if (fourGateHeavyCavalryChargedAt(state, gateId)) return false
        tallies ??= fourGateGateTallies(commanderFourGateDefenseSlots(active.id, this.enemyRosterVersion), this.deadAttackerIds())
        const struck = riders.some(npc => gateOf(npc) === gateId && (npc.dead || npc.hp < npc.maxHp))
        return fourGateGateHeavyCavalryShouldCharge(tallies.get(gateId) ?? EMPTY_GATE_TALLY, !this.gateClosed(gateId), struck)
      })
      if (charging.length) {
        const charged = state.heavyCavalryCharged, chargedGates = state.heavyCavalryChargedGates
        state.heavyCavalryChargedGates = gates.filter(gateId => charging.includes(gateId) || fourGateHeavyCavalryChargedAt(state, gateId))
        state.heavyCavalryCharged = true
        if (this.autoSave !== false && !this.saveProgress(true)) {
          if (charged) state.heavyCavalryCharged = charged; else delete state.heavyCavalryCharged
          if (chargedGates) state.heavyCavalryChargedGates = chargedGates; else delete state.heavyCavalryChargedGates
          return
        }
      }
    }
    for (const gateId of gates) {
      const held = riders.filter(npc => !npc.dead && this.heldAttackers.has(npc.combatantId) && gateOf(npc) === gateId)
      if (held.length) this.updateHeavyWedge(gateId, held, dt)
    }
  }

  /** Attackers down: the saved casualties and anyone killed since. */
  private deadAttackerIds(): Set<string> {
    const dead = new Set(this.active?.deadTargetActorIds ?? [])
    for (const npc of this.enemies) if (npc.dead) dead.add(npc.combatantId)
    return dead
  }

  /** One gate's wedge: wait behind its army, then charge that gate. */
  private updateHeavyWedge(gateId: TownGateId, held: NPC[], dt: number): void {
    const state = this.state!, formations = this.formations, key = this.gateKey('heavy-cavalry', gateId)
    const { inward } = townSiegeFrame(gateId)
    if (!this.heavyWedges.has(gateId) && !this.attackerFormationKeys.has(key) && formations) {
      this.attackerFormationKeys.add(key)
      const center = held.reduce((sum, npc) => sum.add(npc.group.position), new THREE.Vector3()).divideScalar(held.length).setY(0)
      const position = center.clone().addScaledVector(new THREE.Vector3(inward.x, 0, inward.z), BATTLE_FORMATION.followDistance)
      const group = { rotation: { y: Math.atan2(inward.x, inward.z) } }
      const leader: BattleFormationLeader = { combatPosition: position, group, dead: false }
      for (const npc of held) { npc.setTacticalOrder('defend'); npc.missionMovement = false; npc.setMissionCombatTarget(null); npc.assignSiegeObstacle(null) }
      if (formations.open({ key, actors: held, forward: { x: inward.x, z: inward.z }, mode: 'follow', leader: () => leader,
        snap: held.every(npc => this.freshAttackerIds.has(npc.combatantId)), at: { center } }) === 'wedge') {
        this.heavyWedges.set(gateId, { key, position, group })
      } else formations.dissolve(key)
    }
    const saved = this.heavyWedges.get(gateId), wedge = saved && formations?.has(key) ? saved : undefined
    if (!fourGateHeavyCavalryChargedAt(state, gateId)) {
      if (!wedge) return
      // Behind the army at its pace, never closer than the halt line.
      const muster = musterDepth(gateId, 'heavyCavalry')
      const outward = Math.max(HEAVY_CAVALRY_HOLD_DISTANCE, muster - this.armyProgress(gateId) * (muster - HEAVY_CAVALRY_HOLD_DISTANCE))
      const ahead = this.outwardDistance(gateId, wedge.position) - outward
      if (ahead > 0) {
        const step = Math.min(ahead, this.armyPace(gateId) * 1.5 * dt)
        wedge.position.x += inward.x * step; wedge.position.z += inward.z * step
        wedge.group.rotation.y = Math.atan2(inward.x, inward.z)
      }
      return
    }
    if (this.gateClosed(gateId)) {
      // The gate still stands: they hack at it (the siege gate AI) beside the gate testudos until it falls.
      if (wedge) { formations!.dissolve(key); this.heavyWedges.delete(gateId) }
      for (const npc of held) this.releaseAttacker(npc)
      return
    }
    if (!wedge) { for (const npc of held) this.releaseAttacker(npc); return }
    // The gate is down: the wedge rides in on the attack command and breaks into a charge on contact.
    if (!this.heavyWedgeOrders.has(gateId)) {
      this.heavyWedgeOrders.add(gateId)
      for (const npc of held) npc.setMissionCombatTarget(undefined)
      formations!.command(key, 'attack')
      formations!.setFallbackGoal(key, { x: TOWN_CENTER.x, z: TOWN_CENTER.z })
    }
  }
  /** Gates whose wedge has been sent into the town. */
  private readonly heavyWedgeOrders = new Set<TownGateId>()

  /** Defenders who have left their formation and charge. */
  private readonly chargedDefenders = new Set<string>()
  /** Charge groups (and formation keys) already sent in this session. */
  private readonly defenderChargeKeys = new Set<string>()
  private defenderChargeClock = 0

  /**
   * Defenders leave their formations once holding no longer pays (`CommanderFourGateDefenderCharge`). Each
   * gate's defenders answer only to their own gate's battle: its wall once half its climbers (crews and ramp
   * testudos) are down; its barricade testudo and ranged arc once half its gate testudos are down; its plaza
   * cavalry once half its barricade testudo is down, once anyone reaches them, or once its enemy heavy cavalry
   * charge; its town reserve archers once few of its attackers remain, and each of them once his own arrows run
   * out. The town-center company alone answers to the whole army. Every trigger only ever becomes true, so after
   * a reload the same charges are re-derived here.
   */
  private updateDefenderCharges(grid: SpatialGrid<NPC>, dt: number): void {
    const siege = this.fourGateSiege, deployment = this.deployment, active = this.active, roster = this.roster
    if (!siege || !deployment || !active || !roster) return
    this.defenderChargeClock -= dt
    if (this.defenderChargeClock > 0) return
    this.defenderChargeClock = .5
    const tallies = fourGateGateTallies(commanderFourGateDefenseSlots(active.id, this.enemyRosterVersion), this.deadAttackerIds())
    const { contactRadius, contactHeight } = FOUR_GATE_DEFENDER_CHARGE
    for (const sector of deployment.sectors) {
      const gateId = sector.gateId, tally = tallies.get(gateId)
      if (!tally) continue
      if (fourGateHalfDown(tally.climbers, tally.climbersDown)) {
        this.chargeDefenders(this.gateKey('wall', gateId), [...sector.wallActorIds, ...deployment.curtainArcherIds.get(gateId) ?? []],
          [...deployment.wallTestudos.keys()].filter(rampId => rampGateId(rampId) === gateId).map(rampId => `wall:${rampId}`))
      }
      if (fourGateHalfDown(tally.gate, tally.gateDown)) {
        this.chargeDefenders(this.gateKey('gate', gateId), sector.cavalryActorIds, [`ground:${gateId}`])
      }
      // The gate's reserve archer block goes after the last of its attackers.
      if (fourGateGateReserveShouldCharge(tally)) {
        this.chargeDefenders(this.gateKey('north', gateId), deployment.northReserveArcherIds.filter(id => deployment.reserveGates.get(id) === gateId), [])
      }
      const plazaKey = this.gateKey('plaza', gateId)
      if (!this.defenderChargeKeys.has(plazaKey)) {
        const plaza = [...deployment.stations].flatMap(([id, station]) => station.kind === 'reserve' && deployment.reserveGates.get(id) === gateId ? [id] : [])
        const barricade = sector.cavalryActorIds.filter(id => deployment.seats.get(id)?.post === 'barricade')
        const barricadeDown = barricade.filter(id => this.actorsById.get(id)?.dead).length
        const hit = plaza.some(id => {
          const npc = this.actorsById.get(id)
          return npc !== undefined && (npc.dead || !this.isPlayerCommanded(npc)
            && (npc.hp < npc.maxHp || this.groundContact(npc, grid, contactRadius, contactHeight)))
        })
        if (fourGateGatePlazaShouldCharge(hit, barricade.length, barricadeDown, fourGateHeavyCavalryChargedAt(this.state, gateId))) {
          this.chargeDefenders(plazaKey, plaza, [])
        }
      }
    }
    // A town reserve archer whose arrows run out charges before his block does.
    for (const id of deployment.northReserveArcherIds) {
      const npc = this.actorsById.get(id)
      if (npc && !npc.dead && !this.chargedDefenders.has(id) && fourGateReserveArcherOutOfArrows(npc)) this.chargeDefenders(`north:${id}`, [id], [])
    }
    if (fourGateHallShouldCharge(this.remainingEnemies)) {
      // The whole company goes out: heavy infantry, and the armed civilians and merchant with them.
      this.chargeDefenders('hall', deployment.hall.actorIds)
    }
  }

  private chargeDefenders(key: string, ids: readonly string[], formationKeys: readonly string[] = [key]): void {
    if (this.defenderChargeKeys.has(key)) return
    this.defenderChargeKeys.add(key)
    for (const formation of formationKeys) this.openingFormations?.dissolve(formation)
    for (const id of ids) {
      const npc = this.actorsById.get(id)
      // A reserve archer who already charged on an empty quiver keeps the fight he is in.
      if (!npc || npc.dead || this.chargedDefenders.has(id)) continue
      this.chargedDefenders.add(id)
      // Under the player's command he keeps the player's orders; released, he joins the charge.
      if (!this.isPlayerCommanded(npc) && !this.playerIssuedCommands.has(id)) this.applyDefenderCharge(npc)
    }
  }

  private applyDefenderCharge(npc: NPC): void {
    npc.missionMovement = false; npc.assignSiegeObstacle(null); npc.setMissionCombatTarget(undefined)
    // Off the wall and out of the gate towers: everyone goes after the enemy, bowmen shooting as they close.
    if (this.deployment?.stations.get(npc.combatantId)?.kind === 'wall') npc.releaseOutpostRampartGarrison()
    npc.setTacticalOrder(npc.hasActiveRangedWeapon ? 'attack' : 'charge')
  }

  /**
   * A hostile (the player included) within `radius` of `npc` on about his own level: ground he can
   * reach, never archers on a wall walk or gate tower overhead.
   */
  private groundContact(npc: NPC, grid: SpatialGrid<NPC>, radius: number, level: number): boolean {
    const position = npc.combatPosition
    const near = (p: THREE.Vector3) => Math.abs(p.y - position.y) <= level && (p.x - position.x) ** 2 + (p.z - position.z) ** 2 <= radius ** 2
    const player = this.player()
    // The player fights only the attackers; to his own side he is never contact.
    if (npc.faction === Faction.ENEMY && !player.dead && near(player.position)) return true
    return grid.getNearbyInto(position, radius, this.nearby).some(other => !other.dead
      && combatAllegiancesHostile(npc, other) && near(other.combatPosition))
  }
  private readonly nearby: NPC[] = []

  setPreparationElapsed(seconds: number): void { this.preparationElapsed = seconds }

  /** Ends the remaining PREPARING countdown; the next updateFlow saves SPAWNING and starts the attackers. */
  skipPreparation(): boolean {
    if (!this.ready || !this.friendlyReady || !this.state || !this.active || this.active.result) return false
    const next = skipCommanderFourGateDefensePreparation(this.state)
    if (next === this.state) return false
    this.state = next
    return true
  }

  updateFlow(dt: number, _cameraYaw: number): void {
    const elapsed = this.preparationElapsed ?? dt
    this.preparationElapsed = undefined
    this.missionElapsed = elapsed
    if (!this.ready || !this.friendlyReady || !this.state || !this.active || this.active.result) return
    this.checkpoint.advance(elapsed)
    const previous = this.state
    // Only an already released battle earns this frame. Preparation/loading and
    // the SPAWNING -> ATTACKING transaction cannot consume survival time.
    this.state = advanceCommanderFourGateDefenseCombat(previous, elapsed, this.combatEnabled)
    this.state = advanceCommanderFourGateDefensePreparation(this.state, elapsed, true)
    if (this.state.phase === 'SPAWNING' && previous.phase === 'PREPARING') {
      if (this.autoSave !== false) {
        if (!this.saveProgress(true)) { this.state = { ...previous, preparationRemainingSeconds: 0 }; return }
        this.state = structuredClone(this.active.fourGateDefense!)
      }
      this.beginAttackers()
    }
    if (this.state.phase === 'SPAWNING' && this.attackersReady) {
      const spawning = this.state
      this.state = { ...spawning, phase: 'ATTACKING', attackStarted: true, deploymentComplete: true,
        registeredTargetActorIds: [...this.active.targetActorIds] }
      if (this.autoSave !== false && !this.saveProgress(true)) { this.state = spawning; return }
      this.releaseCombat(false)
    }
    this.saveProgress(false)
  }

  updateSiege(dt: number, grid: SpatialGrid<NPC>): void {
    this.cachedPeersByKey.clear()
    if (!this.combatEnabled) return
    for (const id of this.nativeReturns) {
      const npc = this.actorsById.get(id), station = this.deployment?.stations.get(id)
      if (!npc || npc.dead || !station || this.isPlayerCommanded(npc)) { this.nativeReturns.delete(id); continue }
      if (npc.formationCommandId === -4801 && !npc.isFormationTargetReached(-4801)) continue
      this.nativeReturns.delete(id)
      // Back from the player's command after his group has charged: he joins the charge.
      if (this.chargedDefenders.has(id)) { this.applyDefenderCharge(npc); continue }
      npc.setTacticalOrder('defend')
      if (station.kind === 'wall') npc.activateTownRampartGarrison('defend', true)
      npc.setMissionCombatTarget(this.defenderHeld(id) ? null : undefined)
    }
    this.fourGateSiege!.setGrid(grid)
    this.fourGateSiege!.update(dt)
    this.escortCachesRefreshedThisTick = false
    this.updateInfantryEscort(this.missionElapsed)
    this.escortCachesRefreshedThisTick = false
    this.updateVanguardTestudos(dt)
    this.updateArchers()
    this.updateHeavyCavalry(dt)
    this.updateWallTestudos(dt)
    this.updateDefenderCharges(grid, dt)
    this.openingFormations?.update(dt)
  }

  private ensureEscortSnapshotCaches(): {
    actors: Map<string, { dead: boolean; position: THREE.Vector3 }>
    ramps: Map<TownSiegeRampId, CommanderInfantryEscortRampFrame>
  } {
    const actors = this.escortEnemyActors, ramps = this.escortRampSnapshots
    if (this.escortCachesRefreshedThisTick) return { actors, ramps }
    this.escortCachesRefreshedThisTick = true
    for (const npc of this.enemies) {
      const existing = actors.get(npc.combatantId)
      if (existing) { existing.dead = npc.dead; existing.position.copy(npc.combatPosition) }
      else actors.set(npc.combatantId, { dead: npc.dead, position: npc.combatPosition.clone() })
    }
    for (const [id, ramp] of this.fourGateSiege!.ramps) {
      ramps.set(id, { state: ramp.controller.state, distance: ramp.controller.distance, alivePushers: ramp.controller.alivePushers })
    }
    return { actors, ramps }
  }

  isEscorting(npc: NPC): boolean {
    return !npc.dead && isCommanderInfantryEscorting(this.state?.infantryEscort, npc.combatantId)
  }

  /** Rear guard of each vehicle: follows its own ramp tail, released only by that ramp (docked/destroyed/abandoned/stalled). */
  private updateInfantryEscort(dt: number): void {
    const previous = this.state?.infantryEscort
    if (!previous || !this.fourGateSiege) return
    const { actors, ramps } = this.ensureEscortSnapshotCaches()
    for (const assignment of this.infantryAssignments) if (!actors.has(assignment.actorId)
      && this.state!.actors[assignment.actorId]?.status === 'dead') {
      actors.set(assignment.actorId, { dead: true, position: new THREE.Vector3() })
    }
    const advanced = advanceCommanderInfantryEscort(previous, dt, actors, ramps)
    this.state!.infantryEscort = advanced.checkpoint
    if (advanced.releasedActorIds.length) {
      let saved = true
      if (this.autoSave !== false) {
        // Same one-shot receipt transaction as the cavalry; a failed save restores the previous owner.
        this.pendingEscortReleases = [...(this.pendingEscortReleases ?? []), ...advanced.releasedActorIds]
        saved = this.saveProgress(true)
        this.pendingEscortReleases = undefined
      }
      if (!saved) this.state!.infantryEscort = previous
      else for (const id of advanced.releasedActorIds) {
        const npc = this.actorsById.get(id)
        if (!npc || npc.dead) continue
        // Docked: up their own vehicle. Otherwise the siege routes them to the gate (or another docked vehicle).
        const rampId = this.infantryAssignments.find(a => a.actorId === id)?.rampId
        const docked = rampId && this.fourGateSiege.ramps.get(rampId)?.controller.state === 'DOCKED' ? rampId : undefined
        npc.missionMovement = false; npc.setMissionCombatTarget(undefined); npc.setTacticalOrder('charge')
        this.fourGateSiege.resumeExternalMovement(npc, docked)
      }
    }
    const guards = new Map<TownSiegeRampId, NPC[]>()
    for (const assignment of this.infantryAssignments) {
      const npc = this.actorsById.get(assignment.actorId)
      if (!npc || npc.dead || !isCommanderInfantryEscorting(this.state!.infantryEscort, assignment.actorId)) continue
      const group = guards.get(assignment.rampId)
      if (group) group.push(npc)
      else guards.set(assignment.rampId, [npc])
    }
    const inTestudo = new Set<TownSiegeRampId>()
    for (const [rampId, members] of guards) {
      const key = `escort:${rampId}`
      if (this.formations?.has(key)) { inTestudo.add(rampId); continue }
      // A block that broke up keeps its survivors on the ordinary escort rows below.
      if (this.attackerFormationKeys.has(key)) continue
      if (this.openTrailingTestudo(key, rampId, members, COMMANDER_INFANTRY_ESCORT.firstRowBehind, 0, RAMP_TESTUDO_MAX_WIDTH)) inTestudo.add(rampId)
    }
    for (let i = 0; i < this.infantryAssignments.length; i++) {
      const assignment = this.infantryAssignments[i]
      if (inTestudo.has(assignment.rampId)) continue
      const npc = this.actorsById.get(assignment.actorId)
      if (!npc || npc.dead || !isCommanderInfantryEscorting(this.state!.infantryEscort, assignment.actorId)) continue
      const ramp = this.fourGateSiege.ramps.get(assignment.rampId)
      if (!ramp) continue
      const target = commanderInfantryEscortTarget(assignment.slot,
        { x: ramp.surface.startX, z: ramp.surface.startZ }, { x: ramp.surface.dirX, z: ramp.surface.dirZ })
      const commandId = -5000 - i
      npc.missionMovement = false; npc.setMissionCombatTarget(null); npc.assignSiegeObstacle(null)
      moveCommanderInfantryEscort(npc, ramp, target, commandId, 'defend')
    }
  }

  /** A defender who holds fire: the barricade testudo until the gate opens, the cavalry until it charges. */
  private defenderHeld(id: string): boolean {
    if (this.playerIssuedCommands.has(id) || this.chargedDefenders.has(id)) return false
    const station = this.deployment?.stations.get(id)
    if (station?.kind === 'reserve') return this.actorsById.get(id)?.tacticalOrder !== 'charge'
    const seat = this.deployment?.seats.get(id)
    return seat?.post === 'barricade' && this.gateClosed(seat.gateId)
  }

  /** Each archer's fire post (by actor id), evenly spread along his gate's wall within bow range. */
  private archerPostCache?: Map<string, THREE.Vector3>
  private archerPosts(): Map<string, THREE.Vector3> {
    if (this.archerPostCache) return this.archerPostCache
    const roster = this.roster!, deployment = this.deployment!, posts = new Map<string, THREE.Vector3>()
    for (const gateId of this.attackedGates) {
    const { gate, tangent } = townSiegeFrame(gateId)
    const vehicles = [...deployment.docks].flatMap(([rampId, dock]) => rampGateId(rampId) === gateId
      ? [(dock.x - gate.x) * tangent.x + (dock.z - gate.z) * tangent.z] : [])
    const laterals: number[] = []
    for (let lateral = ARCHER_POSTS.from; lateral <= ARCHER_POSTS.to; lateral += ARCHER_POSTS.step) {
      if (Math.abs(lateral) < ARCHER_POSTS.gateLane || Math.abs(lateral - HEAVY_CAVALRY_LANE) < ARCHER_POSTS.cavalryLane
        || vehicles.some(v => Math.abs(lateral - v) < ARCHER_POSTS.vehicleLane)) continue
      laterals.push(lateral)
    }
    const archers = roster.archers.filter(spec => roster.gateByActorId.get(spec.actorId!) === gateId)
    const ranks = ARCHER_POSTS.outward.length, perRank = Math.ceil(archers.length / ranks), occupied: THREE.Vector3[] = []
    archers.forEach((spec, index) => {
      // Rank by rank, each rank spread over the whole wall; ranks stagger by half a post.
      const rank = index % ranks, file = Math.floor(index / ranks)
      const at = Math.min(laterals.length - 1, Math.floor((file + (rank % 2) / 2) * laterals.length / perRank))
      const requested = this.outsidePoint(gateId, laterals[at], ARCHER_POSTS.outward[rank])
      const point = this.legalGroundPoint(requested, occupied, 1.2)
      occupied.push(point); posts.set(spec.actorId!, point)
    })
    }
    return this.archerPostCache = posts
  }

  /** Sends an archer to his fire post; true if he is on the way (or is being restored on the way there). */
  private sendArcherToPost(npc: NPC, restoring: boolean): boolean {
    if (this.roster?.slotByActorId.get(npc.combatantId)?.role !== 'archer' || this.isPlayerCommanded(npc)) return false
    if (restoring && npc.tacticalOrder !== 'formation') return false
    const post = this.archerPosts().get(npc.combatantId)
    if (!post) return false
    const { inward } = townSiegeFrame(this.roster!.gateByActorId.get(npc.combatantId)!)
    npc.assignFormationTarget(ARCHER_COMMAND_ID, post, new THREE.Vector3(inward.x, 0, inward.z), ARCHER_POSTS.pace)
    return true
  }

  /** An archer at his post, or one struck on the way, starts shooting. */
  private updateArchers(): void {
    const roster = this.roster
    if (!roster) return
    for (const spec of roster.archers) {
      const npc = this.actorsById.get(spec.actorId!)
      if (!npc || npc.dead || npc.formationCommandId !== ARCHER_COMMAND_ID) continue
      if (!npc.isFormationTargetReached(ARCHER_COMMAND_ID) && npc.hp >= npc.maxHp) continue
      npc.setMissionCombatTarget(undefined); npc.setTacticalOrder('attack')
    }
  }

  private releaseCombat(restoring: boolean): void {
    for (const npc of this.fieldNpcs) {
      if (npc.dead) continue
      if (this.enemies.includes(npc)) {
        if (this.isEscorting(npc) || this.heldAttackers.has(npc.combatantId)) { npc.setMissionCombatTarget(null); continue }
        npc.setMissionCombatTarget(undefined)
        if (this.sendArcherToPost(npc, restoring)) continue
        if (!npc.siegeTransport && !restoring) npc.setTacticalOrder(npc.hasActiveRangedWeapon ? 'attack' : 'charge')
        if (npc.mount?.isFlyingMount) npc.setEagleFlightOrder(null)
        continue
      }
      npc.setMissionCombatTarget(this.defenderHeld(npc.combatantId) ? null : undefined)
    }
  }

  evaluate(playerDead: boolean, personalAlive = 0): CareerMissionOutcome | null {
    if (!this.combatEnabled || !this.state || !this.active) return null
    const targetIds = this.active.targetActorIds
    const deadTargetIds = this.active.deadTargetActorIds ?? []
    const registeredIds = this.state.registeredTargetActorIds
    let complete: boolean
    const cached = this.cachedTargetsAccountedRefs
    if (cached && cached.targetIds === targetIds && cached.registered === registeredIds
      && cached.deadLen === deadTargetIds.length && cached.enemiesLen === this.enemies.length) {
      complete = cached.value
    } else {
      const presentIds: string[] = []
      for (let i = 0; i < this.enemies.length; i++) presentIds.push(this.enemies[i].combatantId)
      complete = fourGateTargetsAccounted(targetIds, registeredIds, deadTargetIds, presentIds)
      this.cachedTargetsAccountedRefs = {
        targetIds,
        registered: registeredIds,
        deadLen: deadTargetIds.length,
        enemiesLen: this.enemies.length,
        value: complete,
      }
    }
    let residentPool = this.cachedResidentTownPeople
    if (!residentPool) {
      const seenIds = new Set<string>()
      residentPool = []
      for (let i = 0; i < this.residents.length; i++) {
        const r = this.residents[i]
        if (isTownEagleRider(r.npc.combatantId)
          || r.spec?.duty === 'eagle_garrison'
          || r.spec?.eagle
          || hasAerialCombatPower(r.npc)
          || seenIds.has(r.npc.combatantId)) continue
        seenIds.add(r.npc.combatantId)
        residentPool.push(r.npc)
      }
      this.cachedResidentTownPeople = residentPool
    }
    let aliveTownPeople = 0
    for (let i = 0; i < residentPool.length; i++) if (!residentPool[i].dead) aliveTownPeople++
    for (let i = 0; i < this.reinforcements.length; i++) if (!this.reinforcements[i].dead) aliveTownPeople++
    let remaining = 0
    if (complete && this.enemies.length === targetIds.length) {
      for (let i = 0; i < this.enemies.length; i++) if (!this.enemies[i].dead) remaining++
    } else {
      remaining = this.remainingEnemies
    }
    return resolveCommanderFourGateDefenseOutcome(playerDead, complete, remaining,
      aliveTownPeople, personalAlive, this.state.combatElapsedSeconds ?? 0)
  }

  peersFor(npc: NPC): NPC[] {
    const key = `${npc.faction}:${npc.combatOwnership || npc.coopPuppet ? 1 : 0}:${npc.hostileToPlayer === true ? 1 : 0}`
    let cached = this.cachedPeersByKey.get(key)
    if (!cached) {
      cached = townWartimePeers(npc, this.fieldNpcs)
      this.cachedPeersByKey.set(key, cached)
    }
    return cached
  }
  registerPersonalActor(npc: NPC): void { this.tracker?.registerNpc(npc, true) }
  freezeStats(): void { this.nativeStatsFrozen = true; this.tracker?.freeze() }
  snapshot(): BattleStatsSnapshot {
    for (const npc of this.personalActors()) this.tracker?.registerNpc(npc, true)
    const snapshot = this.tracker?.snapshot([...this.fieldNpcs, ...this.personalActors()], this.player()) ?? {
      player: { damageDealt: 0, damageTaken: 0, kills: 0, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0, survived: !this.player().dead }, squads: [] }
    const officialIds = new Set(this.active?.officialSquad?.actorIds)
    const native = this.military.filter(npc => isAutonomousTownGuard(npc.combatantId) && !officialIds.has(npc.combatantId))
    return { ...snapshot, nativeDefenders: { startingMembers: native.length, survivors: native.filter(npc => !npc.dead).length,
      casualties: native.filter(npc => npc.dead).length, ...(this.state?.nativeCombatStats ?? { damageDealt: 0, damageTaken: 0, kills: 0 }) } }
  }
  private isPlayerCommanded(npc: NPC): boolean {
    const authority = this.active?.officialSquad
    return Boolean(authority && authority.missionId === this.active?.id && officialCommandIsPlayerControlled(authority, npc.combatantId))
  }
  assignOfficialFollow(npc: NPC): void {
    const authority = this.active?.officialSquad, actorId = npc.combatantId
    const index = authority?.actorIds.indexOf(actorId) ?? -1
    if (index < 0) return
    const mounted = npc.isMounted, hasPersonal = Boolean(this.readProfile().personalSquad?.members.length)
    const reserve = this.active ? commanderFourGateMissionSquads(this.active.id).find(squad => squad.squadId === FOUR_GATE_RESERVE_SQUAD) : undefined
    const localIndex = reserve?.actorIds.indexOf(actorId) ?? -1
    const offset = localIndex >= 0 ? returnFollowLocalOffset(localIndex, reserve!.actorIds.length, mounted)
      : officialFollowLocalOffset(index, mounted, hasPersonal)
    if (localIndex >= 0 && hasPersonal) offset.x += 12
    npc.assignFollowTarget(this.player(), index, offset)
  }
  releasePlayerCommand(npc: NPC): void {
    if (!this.isPlayerCommanded(npc) || npc.dead || this.actorsById.get(npc.combatantId) !== npc) return
    this.nativeReturns.delete(npc.combatantId)
    this.playerIssuedCommands.add(npc.combatantId); this.fourGateSiege?.notifyPlayerOrder(npc)
    if (this.deployment?.hall.actorIds.includes(npc.combatantId)) this.openingFormations?.dissolve('hall')
    npc.releaseOutpostRampartGarrison()
    npc.missionMovement = false; npc.assignSiegeObstacle(null); npc.setMissionCombatTarget(undefined)
  }
  returnPlayerCommand(npc: NPC): void {
    const id = npc.combatantId
    if (this.isPlayerCommanded(npc) || npc.dead || this.actorsById.get(id) !== npc) return
    const station = this.deployment?.stations.get(id)
    if (!station || npc.mount?.isFlyingMount) return
    this.playerIssuedCommands.delete(id); this.fourGateSiege?.notifyPlayerReturn(npc)
    // Back after his group has charged: he joins the charge where he stands.
    if (this.combatEnabled && this.chargedDefenders.has(id)) this.applyDefenderCharge(npc)
    else {
      npc.setMissionCombatTarget(this.combatEnabled && !this.defenderHeld(id) ? undefined : null)
      this.nativeReturns.add(npc.combatantId)
      npc.assignFormationTarget(-4801, new THREE.Vector3(station.x, station.y, station.z),
        new THREE.Vector3(Math.sin(station.yaw), 0, Math.cos(station.yaw)), undefined, 'defend')
    }
  }
  snapshotCommandActor(npc: NPC): PersonalActorCheckpoint | undefined {
    return this.active?.officialSquad?.actorIds.includes(npc.combatantId)
      ? snapshotCommandActor(npc, this.actorMounts.get(npc.combatantId)) : undefined
  }
  // Slot 0 is governed by official commands. Civilian evacuation cannot take its actors.
  claimCivilianCommand(_npc: NPC): void {}
  returnCivilianCommand(_npc: NPC): void {}
  noteEffectiveFriendlyDamage(_target: NPC): void {}
  updateCivilianOrder(_npc: NPC): void {}

  private legalGroundPoint(requested: THREE.Vector3, occupied: readonly THREE.Vector3[], spacing: number,
    allowed?: (candidate: THREE.Vector3) => boolean): THREE.Vector3 {
    for (let i = 0; i < 120; i++) {
      const radius = Math.floor(i / 12) * 3, angle = i * Math.PI / 6
      const sample = requested.clone().add(new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius))
      const cell = this.navigation.grid.findNearestWalkableCell(sample, 2)
      if (!cell) continue
      const point = this.navigation.grid.cellToWorld(cell)
      if (allowed && !allowed(point)) continue
      if (occupied.some(other => Math.hypot(other.x - point.x, other.z - point.z) < spacing)) continue
      if ([...this.fourGateSiege!.ramps.values()].some(ramp => {
        const s = ramp.surface, dx = point.x - s.startX, dz = point.z - s.startZ
        const along = dx * s.dirX + dz * s.dirZ, lateral = dx * s.dirZ - dz * s.dirX
        return along >= -6 && along <= s.length + s.landing + ramp.controller.travelDistance + 4 && Math.abs(lateral) < s.halfWidth + spacing
      })) continue
      point.y = getTerrainHeight(point.x, point.z); return point
    }
    throw new Error(`No legal four-gate attacker muster near (${requested.x.toFixed(1)}, ${requested.z.toFixed(1)})`)
  }

  private playerCheckpoint(): CaptainEagleCheckpoint['player'] {
    const player = this.player(), mount = player.currentMount, position = player.position
    const mountActorId = mount ? [...this.actorMounts].find(([, owned]) => owned === mount)?.[0]
      ?? this.personalActors().find(npc => npc.mount === mount)?.combatantId : undefined
    return { hp: player.hp, stamina: player.staminaValue, dead: player.dead,
      position: { x: position.x, y: position.y, z: position.z, yaw: player.facingYaw },
      ammo: player.arrowCount, shieldImpact: player.shield.shieldImpactRemaining,
      ...(player.isFalling ? { fall: player.fallSnapshot } : {}), ...(mountActorId ? { mountActorId } : {}),
      ...(mount ? { mountHp: mount.dead ? 0 : mount.currentHp, mount: { armorImpactRemaining: mount.armorImpactRemaining, hp: mount.dead ? 0 : mount.currentHp, mounted: true,
        position: { x: mount.group.position.x, y: mount.group.position.y, z: mount.group.position.z, yaw: mount.group.rotation.y },
        ...(mount.flight ? { flight: mount.flight.snapshot() } : {}) } } : {}) }
  }
  preparePlayerDeployment(): void {
    const saved = this.state?.player
    const player = this.player()
    if (!saved) {
      const assignedSquadId = this.state?.assignedSquadId
      const active = this.active
      if (assignedSquadId === undefined || !active || !this.deployment) return
      const assignedIds = fourGateAssignedSquadActorIds(active.id, assignedSquadId as FourGateDefenseSquadId)
      const stations = assignedIds?.map(id => this.deployment!.stations.get(id)).filter((station): station is NonNullable<typeof station> => Boolean(station)) ?? []
      const station = stations[Math.floor(stations.length / 2)]
      if (!station) return
      const footOnly = station.kind === 'wall' || station.kind === 'hall'
      if (footOnly && player.currentMount) player.dismountFromMount()
      if (!footOnly && player.currentMount && !player.currentMount.isFlyingMount) {
        const mount = player.currentMount
        mount.group.position.set(station.x, getTerrainHeight(station.x, station.z), station.z)
        mount.group.rotation.y = station.yaw
        player.faceDirection(Math.sin(station.yaw), Math.cos(station.yaw))
        player.syncMountTransform()
      } else {
        player.standOn(station.x, station.y, station.z)
        player.faceDirection(Math.sin(station.yaw), Math.cos(station.yaw))
      }
      return
    }
    if (!saved.dead) player.setHp(saved.hp)
    player.setStamina(saved.stamina); player.setArrowCount(saved.ammo)
    player.shield.shieldImpactRemaining = Math.min(player.shield.shieldImpactMax, saved.shieldImpact)
    const mount = saved.mountActorId ? this.actorMounts.get(saved.mountActorId)
      ?? this.personalActors().find(npc => npc.combatantId === saved.mountActorId)?.mount : player.currentMount
    if (mount && saved.mount) {
      mount.restoreArmor(saved.mount.armorImpactRemaining)
      const p = saved.mount.position
      if (saved.mount.hp <= 0) { if (!mount.dead) mount.takeDamage(mount.maxHp + 1); player.dismountFromMount() }
      else {
        if (saved.mount.mounted && !saved.dead && player.currentMount !== mount) {
          const owner = this.actorsById.get(saved.mountActorId ?? '') ?? this.personalActors().find(npc => npc.combatantId === saved.mountActorId)
          if (owner?.mount === mount) owner.dismountFromMount()
          if (mount.flight) mount.flight.restore({ phase: 'grounded', yaw: p.yaw, pitch: 0, bank: 0, speed: 0, velocity: { x: 0, y: 0, z: 0 } })
          player.mountVehicle(mount)
        }
        mount.currentHp = Math.min(mount.maxHp, saved.mount.hp)
        mount.group.position.set(p.x, p.y ?? getTerrainHeight(p.x, p.z), p.z); mount.group.rotation.y = p.yaw
        if (saved.mount.flight && mount.flight) mount.flight.restore(saved.mount.flight)
      }
    } else if (!saved.mount && player.currentMount) player.dismountFromMount({ preserveWorldPosition: true })
    const p = saved.position
    player.position.set(p.x, p.y ?? getTerrainHeight(p.x, p.z) + .9, p.z); player.faceDirection(Math.sin(p.yaw), Math.cos(p.yaw))
    if (saved.fall) player.restorePendingFall(saved.fall)
    if (player.currentMount) player.syncMountTransform()
  }

  persistRuntimeProgress(forceStats = false, mountState?: ActiveCareerMission['mountState']): void { this.saveProgress(forceStats, mountState, true) }
  /** Phase transactions and early flow saves cannot acknowledge the later combat frame. */
  private saveProgress(force: boolean, mountState?: ActiveCareerMission['mountState'], completeRuntime = false): boolean {
    const active = this.active
    if (!this.ready || !this.state || !active || active.result) return false
    return this.checkpoint.persist(() => this.snapshotActiveMission(mountState),
      { immediate: force, periodic: true, force,
        deathMissionId: completeRuntime && this.player().dead ? active.id : undefined })
  }

  /** Stage the final frame into the same save transaction as result/reward claim. */
  snapshotActiveMission(mountState?: ActiveCareerMission['mountState']): ActiveCareerMission {
    const active = this.active
    if (!this.ready || !this.state || !active) throw new Error('Four-gate mission is not ready to snapshot')
    const state = structuredClone(this.state!)
    // Partial scheduler work is transient: retain the durable arrival intent until every enemy actor exist.
    if (this.attackersReady) {
      state.siege = this.fourGateSiege!.snapshot()
      state.registeredTargetActorIds = [...active.targetActorIds]
    }
    state.player = this.playerCheckpoint()
    for (const npc of [...this.residents.map(r => r.npc), ...this.reinforcements, ...(this.attackersReady ? this.enemies : []), ...this.personalActors()]) {
      state.actors[npc.combatantId] = snapshotCommandActor(npc, this.actorMounts.get(npc.combatantId))
      const mount = state.actors[npc.combatantId].mount
      if (mount?.hp === 0) mount.mounted = false
    }
    // A saved SPAWNING batch can still be materializing on reload. Keep its
    // native rows synchronized while allies can receive new orders.
    if (state.siege && !this.attackersReady) {
      for (const { npc } of this.residents) {
        const ground = state.siege.actors[npc.combatantId]
        if (ground) Object.assign(ground, state.actors[npc.combatantId])
      }
      state.siege.playerCommandedActorIds = [...this.playerIssuedCommands].filter(id => Boolean(state.siege!.actors[id]))
    }
    if (state.siege) state.siege.playerCommandedActorIds = state.siege.playerCommandedActorIds.filter(id =>
      !isAutonomousTownGuard(id) || (isCommanderFourGateHallTrooper(id) && Boolean(active.officialSquad?.actorIds.includes(id))))
    // The durable start transaction includes initial AI intent before any live combat is released.
    // Reload can then retain those orders without replaying the start or gate events.
    if (state.attackStarted && !active.fourGateDefense?.attackStarted) {
      for (const npc of this.enemies) if (!npc.siegeTransport && !npc.dead) {
        const order = this.isEscorting(npc) || this.heldAttackers.has(npc.combatantId) ? 'defend'
          : this.roster?.slotByActorId.get(npc.combatantId)?.role === 'archer' ? 'formation'
          : npc.hasActiveRangedWeapon ? 'attack' : 'charge'
        state.actors[npc.combatantId].order = order
        const ground = state.siege?.actors[npc.combatantId]
        if (ground) ground.order = order
      }
    }
    for (const id of this.pendingEscortReleases ?? []) {
      for (const actor of [state.actors[id], state.siege?.actors[id]]) if (actor && actor.status !== 'dead') {
        actor.order = 'charge'; delete actor.formation
      }
    }
    // Preserve orphan mounts owned by killed riders without creating a second NPC.
    for (const [id, mount] of this.actorMounts) if (state.actors[id]?.status === 'dead') state.actors[id].mount = {
      hp: mount.dead ? 0 : mount.currentHp, mounted: false,
      position: { x: mount.group.position.x, y: mount.group.position.y, z: mount.group.position.z, yaw: mount.group.rotation.y },
      ...(mount.flight ? { flight: mount.flight.snapshot() } : {}) }
    // Capture the reason in the same final-frame transaction as casualties/reward.
    // The store verifies the deadline, living defenders and remaining enemies.
    if (this.evaluate(this.player().dead, this.personalActors().filter(blocksPlayerSideDefeat).length) === 'victory') {
      state.victoryReason = this.remainingEnemies === 0 ? 'elimination' : 'survival'
    } else delete state.victoryReason
    const authority = active.officialSquad ? structuredClone(active.officialSquad) : undefined
    if (authority) {
      authority.members = { ...authority.members }
      const memberIds = new Set(authority.actorIds)
      for (const npc of this.military) if (memberIds.has(npc.combatantId)) authority.members[npc.combatantId] = state.actors[npc.combatantId]
      authority.contribution = this.officialContribution ?? authority.contribution
      const contributions = new Map(this.tracker?.officialSquadCheckpoints().map(s => [s.squadId, s.contribution]))
      for (const squad of authority.squads ?? []) squad.contribution = contributions.get(squad.squadId) ?? squad.contribution
    }
    const deadTargets = active.targetActorIds.filter(id => state.actors[id]?.status === 'dead' || active.deadTargetActorIds?.includes(id))
    const playerStats = this.tracker?.checkpoint() ?? active.playerStats
    return { ...active, phase: state.phase, fourGateDefense: state,
      commanderMission: { ...active.commanderMission!, deploymentComplete: state.deploymentComplete },
      ...(authority ? { officialSquad: authority } : {}), ...(mountState ? { mountState } : {}),
      deadTargetActorIds: deadTargets, deadFriendlyActorIds: this.military.filter(n => n.dead && active.friendlyActorIds.includes(n.combatantId)).map(n => n.combatantId),
      deadCivilianActorIds: this.civilians.filter(n => n.dead).map(n => n.combatantId),
      civilianActorIds: this.civilians.map(n => n.combatantId), playerDead: this.player().dead || active.playerDead,
      playerHp: this.player().hp, playerStamina: this.player().staminaValue, ...(playerStats ? { playerStats } : {}) }
  }

  cleanupMission(): void {
    this.disposeRuntime()
    for (const [npc, squad] of this.originalSquads) { npc.setCommandSquad(squad); npc.combatOwnership = undefined }
    this.originalSquads.clear()
    for (const { npc } of this.residents) { npc.setMissionCombatTarget(undefined); npc.missionMovement = false; npc.assignSiegeObstacle(null); npc.endExternalThreat() }
    this.context.patrol?.releaseSiegeOwnership(); this.context.outskirts?.releaseSiegeOwnership()
  }
  /** Co-op guest: the host simulates the attack; this page's own vehicles and attackers give way to its mirror. */
  releaseForCoopGuest(): void { this.disposeAttackers() }
  private disposeAttackers(): void {
    for (const key of this.attackerFormationKeys) this.openingFormations?.dissolve(key)
    this.attackerFormationKeys.clear(); this.freshAttackerIds.clear(); this.vanguards.clear()
    this.heldAttackers.clear(); this.archerPostCache = undefined; this.heavyWedges.clear(); this.heavyWedgeOrders.clear(); this.wallTestudoOrders.clear(); this.wallTestudoMarches.clear()
    this.chargedDefenders.clear(); this.defenderChargeKeys.clear(); this.defenderChargeClock = 0
    this.spawnBatch?.cancel(); this.spawnBatch = undefined
    this.disposePrebuiltAttackers()
    this.fourGateSiege?.dispose(); this.fourGateSiege = undefined
    for (const npc of this.enemies) { this.actorsById.delete(npc.combatantId); this.actorMounts.delete(npc.combatantId); npc.dispose() }
    for (const mount of this.enemyMounts) mount.dispose()
    this.enemies.length = 0; this.enemyMounts.length = 0; this.plannedPositions.length = 0
    this.invalidateFieldNpcCache()
  }
  private disposeRuntime(): void {
    this.disposeAttackers(); this.openingFormations?.clear(); this.openingFormations = undefined; this.startedMissionId = undefined; this.friendlyReady = false; this.preparationElapsed = undefined; this.infantryAssignments = []; this.pendingEscortReleases = undefined
    this.tracker?.dispose(); this.tracker = null; this.nativeStatsFrozen = false
    for (const release of this.releaseNativeEventBindings.splice(0)) release()
    for (const npc of this.reinforcements) npc.dispose()
    for (const mount of this.garrisonMounts) mount.dispose()
    this.reinforcements.length = 0; this.garrisonMounts.length = 0
    this.enemies.length = 0; this.enemyMounts.length = 0; this.groups.length = 0; this.plannedPositions.length = 0
    this.invalidateFieldNpcCache()
    this.hudSlots = undefined
    this.cachedResidentTownPeople = null
    this.cachedTargetsAccountedRefs = undefined
    this.escortEnemyActors.clear()
    this.escortRampSnapshots.clear()
    this.actorsById.clear(); this.actorMounts.clear(); this.playerIssuedCommands.clear(); this.nativeReturns.clear(); this.checkpoint.reset()
  }
  dispose(): void { this.disposeRuntime() }
}
