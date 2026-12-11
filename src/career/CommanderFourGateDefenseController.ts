import * as THREE from 'three'
import type { CharacterFaction } from '../world/CharacterVisuals'
import type { NpcSpawnSpec } from '../battle/BattleSpawner'
import { followSlotWorldPosition, officialFollowLocalOffset, returnFollowLocalOffset } from '../battle/FollowOrder'
import { BattleStatsTracker, type BattleStatsSnapshot } from '../combat/BattleStatsTracker'
import { CombatEventStream } from '../combat/CombatAttribution'
import { XONGKORO } from '../movement/XongkoroConfig'
import type { NavigationWorld } from '../navigation/NavigationWorld'
import type { Player } from '../player/Player'
import { WEAPONS } from '../rpg/WeaponDatabase'
import type { TownCavalryPatrolController } from '../town/TownCavalryPatrolController'
import { TOWN_CENTER, TOWN_CITY, TOWN_GATES, townGatePoint, type TownGateId } from '../town/TownLayout'
import { architectureLocalToWorld, architectureSpec } from '../town/architecture/ArchitectureSpecs'
import { combatAllegiancesHostile, Faction } from '../combat/CombatFaction'
import { FOUR_GATE_GROUND_FRONT } from '../town/TownGateBarricades'
import { BATTLE_FORMATION } from '../battle/BattleFormation'
import type { BattleFormationLeader } from '../battle/BattleFormationRuntime'
import { battleFormationTraitsOf } from '../battle/FormationController'
import { OpeningBattleFormations, openingFormationCenter } from '../battle/OpeningBattleFormation'
import type { CampaignGateState } from '../campaign/CampaignGate'
import type { FourGateHudSource } from './FourGateDefenseHudModel'
import { isAutonomousTownGuard, isTownEagleRider } from '../town/TownNativeGuardIdentity'
import { isCivilian } from '../town/TownRules'
import type { TownOutskirtsWarfareController } from '../town/TownOutskirtsWarfareController'
import { townWartimePeers } from '../town/TownWartime'
import type { Mount } from '../world/Mount'
import type { NPC } from '../world/NPC'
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
import { advanceCommanderCavalryEscort, COMMANDER_CAVALRY_ESCORT, commanderCavalryEscortAssignments, commanderCavalryEscortTarget, createCommanderCavalryEscort, isCommanderCavalryEscorting } from './CommanderCavalryEscort'
import { planCommanderFourGateDefenseDeployment } from './CommanderFourGateDefenseDeployment'
import { COMMANDER_FOUR_GATE_DEFENSE_ENEMIES, COMMANDER_FOUR_GATE_DEFENSE_ENEMY_ROSTER_VERSION, FOUR_GATE_RESERVE_SQUAD, commanderArcherScreenSide, commanderArcherScreenTarget, commanderFourGateDefenseSlots, commanderFourGateGarrisonSlots, createCommanderFourGateCurtainArchers, createCommanderFourGateDefenseRoster, createCommanderFourGateGarrison, createCommanderFourGateHallTroops, type CommanderEnemyRosterVersion } from './CommanderFourGateDefenseRoster'
import { planTownSiegeRamps, TOWN_SIEGE_WORLD_EDGE_INSET, townSiegeFrame, townSiegeRampId, withinTownSiegeSector, type TownSiegeEscortClearance, type TownSiegeRampPlacement } from './TownFourGateSiegePolicy'
import type { TownSiegeRampId } from '../campaign/MobileSiegeRampPolicy'
import { advanceCommanderFourGateDefenseCombat, advanceCommanderFourGateDefensePreparation, skipCommanderFourGateDefensePreparation, COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS, fourGateRemainingTargets, fourGateTargetsAccounted, recordNativeTownGuardCombat, resolveCommanderFourGateDefenseOutcome } from './CommanderFourGateDefenseState'
import { FOUR_GATE_DEFENDER_CHARGE, fourGateGateEnemiesHalved, fourGateHallShouldCharge, fourGateSiegeVehicleDisabled } from './CommanderFourGateDefenderCharge'
import { FOUR_GATE_RESERVE, fourGateReserveBreached, fourGateReserveLeader, nextFourGateReservePhase, type FourGateReserve } from './CommanderFourGateReserve'
import { advanceCommanderInfantryEscort, COMMANDER_INFANTRY_ESCORT, CommanderInfantryWings, commanderInfantryEscortAssignments, commanderInfantryEscortTarget, commanderInfantryWingTarget, createCommanderInfantryEscort, isCommanderInfantryEscorting, moveCommanderInfantryEscort } from './CommanderInfantryEscort'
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
  /** Walkable town-center floor. The hall testudo stands on it. */
  townCenterFloorY?: number
}

/** Shelter/muster cells plus everything the siege adapter routes through. */
export type CommanderFourGateNavigation = TownSiegeNavigation & { grid: Pick<NavigationWorld['grid'], 'findNearestWalkableCell' | 'cellToWorld'> }

/** The formal home-Town mission owns deployment and Career transactions. PR7 remains
 * the sole owner of the eight vehicles, passages, convoy, topology and breach events. */
/** The ground testudo's front rank stands this far behind the barricade line (m). */
const DEFENDER_TESTUDO_BARRICADE_GAP = 1.2
/** The escort rows' rear room and corridor that the siege plans its vehicles around. */
const FOUR_GATE_ESCORT_CLEARANCE: TownSiegeEscortClearance = {
  rear: COMMANDER_INFANTRY_ESCORT.requiredRearClearance, halfWidth: COMMANDER_CAVALRY_ESCORT.halfWidth,
  releaseDistance: COMMANDER_CAVALRY_ESCORT.clearanceEndDistance, bodyRadius: COMMANDER_CAVALRY_ESCORT.bodyRadius,
  lateralOffset: COMMANDER_CAVALRY_ESCORT.lateralOffset,
}
/** A flank wing's testudo: front rank this far behind its vehicle's tail, centred this far out to its side (m). */
const WING_TESTUDO = { behind: 16, outside: 12 } as const
/** A gate's vanguard marches in testudo between its two vehicles until its leader point stands this far outside the gate (m). */
const VANGUARD_TESTUDO_GATE_STANDOFF = 8
/** Formation command ids of each gate's reserve captain marching on the town center. */
const RESERVE_MARCH_COMMAND_ID = -5100

export class CommanderFourGateDefenseController {
  readonly events = new CombatEventStream()
  readonly enemies: NPC[] = []
  readonly enemyMounts: Mount[] = []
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
  private startedMissionId?: string
  private friendlyReady = false
  private preparationElapsed?: number
  private missionElapsed = 0
  private escortAssignments: ReturnType<typeof commanderCavalryEscortAssignments> = []
  private infantryAssignments: ReturnType<typeof commanderInfantryEscortAssignments> = []
  private pendingEscortReleases?: readonly string[]
  private readonly infantryWings = new CommanderInfantryWings()
  private readonly checkpoint: CareerMissionCheckpoint
  private readonly autoSave: boolean
  private cachedFieldNpcs: NPC[] | null = null
  private cachedFieldNpcSet: Set<NPC> | null = null
  private cachedFieldCounts: readonly [number, number, number] = [-1, -1, -1]
  private cachedResidentTownPeople: NPC[] | null = null
  private cachedTargetsAccountedRefs?: { targetIds: readonly string[]; registered: readonly string[]; deadLen: number; enemiesLen: number; value: boolean }
  private escortEnemyActors = new Map<string, { dead: boolean; position: THREE.Vector3 }>()
  private escortRampSnapshots = new Map<ReturnType<typeof townSiegeRampId>, {
    state: Parameters<typeof advanceCommanderCavalryEscort>[3] extends ReadonlyMap<ReturnType<typeof townSiegeRampId>, { state: infer S }> ? S : never
    position: THREE.Vector3
    distance: number
    alivePushers: number
  }>()
  private escortCachesRefreshedThisTick = false
  private readonly cachedPeersByKey = new Map<string, NPC[]>()
  /**
   * Opening testudos: each gate's two wall blocks and ground block; on the attack, each siege
   * vehicle's rear guard and flank wing, and each gate's vanguard.
   */
  private openingFormations?: OpeningBattleFormations<NPC>
  /** Attacker formations already tried (by key); one that later broke up is never re-formed. */
  private readonly attackerFormationKeys = new Set<string>()
  /** Attackers spawned fresh this session, stood straight onto their seats when their testudo forms. */
  private readonly freshAttackerIds = new Set<string>()
  /** Each gate's marching vanguard testudo: its members and the point it follows. */
  private readonly vanguards = new Map<TownGateId, { key: string; members: NPC[]; position: THREE.Vector3; group: { rotation: { y: number } } }>()
  /** Each gate's reserve testudo while it closes on and waits before its gate. */
  private readonly reserveTestudos = new Map<TownGateId, { key: string; position: THREE.Vector3; group: { rotation: { y: number } } }>()
  /** Runtime-only march state of a following reserve; a reload starts quiet and re-checks contact. */
  private readonly reserveMarches = new Map<TownGateId, { quiet: number; straggling: boolean; leaderId: string }>()
  /** Gates whose current reserve phase has already been applied to its soldiers this session. */
  private readonly reservePhaseApplied = new Map<TownGateId, string>()
  private readonly reserveNearby: NPC[] = []
  /** Each reserve follower's slot behind its leader, fixed when he is told to follow. */
  private readonly reserveFollowOffsets = new Map<string, THREE.Vector3>()
  private readonly reserveSlot = new THREE.Vector3()
  private reserveDoor?: THREE.Vector3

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
    return Boolean(this.startedMissionId && this.fourGateSiege?.ready && this.spawnBatch
      && this.spawnBatch.pending === 0 && (this.spawnBatch.ready || this.spawnBatch.status === 'pending'))
  }
  get combatEnabled(): boolean {
    return this.attackersReady && this.state?.attackStarted === true && this.phase === 'ATTACKING' && !this.active?.result
  }
  get spawnBatches(): readonly NpcSpawnBatch[] { return this.spawnBatch ? [this.spawnBatch] : [] }
  get preparationRemaining(): number { return this.state?.preparationRemainingSeconds ?? 180 }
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
  get remainingEnemies(): number {
    return fourGateRemainingTargets(this.active?.targetActorIds ?? [], this.active?.deadTargetActorIds ?? [], this.enemies)
  }
  get remainingAirAttackers(): number { return 0 }
  get reserveHasCharged(): boolean { return [...this.fourGateSiege?.policy.gates.values() ?? []].some(gate => gate.cavalryEventHandled) }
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
    const rosters = this.gateRosters()
    return {
      phase: this.phase, preparationRemaining: this.preparationRemaining, survivalRemaining: this.survivalRemaining, spectating,
      friendlyAlive, enemyAlive: this.remainingEnemies,
      gates: rosters.map(({ gateId, ids, npcs }) => {
        const gate = gateOf(gateId), ramps = this.fourGateSiege?.ramps
        const state = (side: 'left' | 'right') => ramps?.get(`town-siege-ramp:${gateId}:${side}`)?.controller.state
        return { id: gateId, defendersTotal: ids.length, defendersAlive: ids.length - npcs.reduce((n, npc) => n + (npc.dead ? 1 : 0), 0),
          gateState: gate?.state, gateHpRatio: gate?.hpRatio ?? 1, ramps: [state('left'), state('right')] as const }
      }),
    }
  }
  private gateRosterCache?: { gateId: TownGateId; ids: readonly string[]; npcs: NPC[] }[]
  /** 每門原始守軍名冊（部署時固定），NPC 實例只解析一次。 */
  private gateRosters() {
    if (!this.deployment) return []
    const cached = this.gateRosterCache
    if (cached && cached.every(g => g.npcs.length === g.ids.length)) return cached
    // 城牆（wall）與城門地面守軍（cavalry sector）合併為該門原始守軍，依 Actor ID 去重。
    return this.gateRosterCache = this.deployment.sectors.map(sector => {
      const curtain = this.deployment!.curtainArcherIds.get(sector.gateId) ?? []
      const ids = [...new Set([...sector.wallActorIds, ...sector.cavalryActorIds, ...curtain])]
      return { gateId: sector.gateId, ids, npcs: ids.map(id => this.actorsById.get(id)).filter((npc): npc is NPC => Boolean(npc)) }
    })
  }

  startActiveMission(): boolean {
    const active = this.active
    if (!active?.fourGateDefense || active.result) return false
    if (this.startedMissionId === active.id) return this.spawnBatch?.status !== 'failed'
    this.disposeRuntime()
    this.state = structuredClone(active.fourGateDefense)
    // A fresh mission creates both escorts before the enemy arrives.
    if (!this.state.attackStarted && !this.state.siege && this.state.registeredTargetActorIds.length === 0
      && !this.state.cavalryEscort) {
      this.state.cavalryEscort = createCommanderCavalryEscort(active.id)
      this.state.infantryEscort = createCommanderInfantryEscort(active.id)
    }
    this.escortAssignments = commanderCavalryEscortAssignments(active.id)
    this.infantryAssignments = commanderInfantryEscortAssignments(active.id)
    const friendlyIds = new Set(active.friendlyActorIds)
    const native = this.residents.filter(r => friendlyIds.has(r.spec.id))
    // A missing native member is a recoverable deployment error, never permission to shrink the army.
    // The mission garrison is spawned below, never a Town resident.
    const garrisonIds = new Set(commanderFourGateGarrisonSlots(active.id).map(slot => slot.actorId))
    if (new Set(native.map(r => r.spec.id)).size !== active.friendlyActorIds.filter(id => !garrisonIds.has(id)).length) return false
    const nativeById = new Map(native.map(r => [r.spec.id, r]))
    this.deployment = planCommanderFourGateDefenseDeployment(active.id, native.map(r => r.spec),
      this.context.world.fortifications.rampartLayout, this.context.world.obstacles, spec => {
        const npc = nativeById.get(spec.id)!.npc
        return { ranged: npc.hasActiveRangedWeapon, bow: npc.rangedCombatKind === 'bow',
          spear: npc.meleeWeaponId ? WEAPONS[npc.meleeWeaponId]?.combatKind === 'lance' : false }
      }, obstacle => this.context.world.siegeDockPassages?.isRailObstacle(obstacle) ?? false,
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
    const nativeIds = new Set(this.military.filter(npc => isAutonomousTownGuard(npc.combatantId)).map(npc => npc.combatantId))
    this.releaseNativeEventBindings.push(this.events.subscribe(event => {
      if (!this.state || this.nativeStatsFrozen || !this.combatEnabled) return
      const stats = this.state.nativeCombatStats ??= { damageDealt: 0, damageTaken: 0, kills: 0 }
      recordNativeTownGuardCombat(stats, event, nativeIds, targetIds)
    }))
    if (this.state.phase === 'SPAWNING' || this.state.phase === 'ATTACKING') this.beginAttackers()
    return true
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
    const crewIds = new Set(this.roster!.crew.map(slot => slot.spec.actorId!))
    const cavalryIds = new Set(this.roster!.cavalry.map(spec => spec.actorId!))
    const rangedIds = new Set(this.roster!.archers.map(spec => spec.actorId!))
    const sectors = this.deployment!.sectors.map(sector => ({ ...sector,
      attackerActorIds: this.roster!.ground.filter(spec => this.roster!.gateByActorId.get(spec.actorId!) === sector.gateId).map(spec => spec.actorId!) }))
    this.fourGateSiege = new TownFourGateSiege({ createRamp: this.context.createRamp, world: this.context.world,
      navigation: this.navigation, grid: new SpatialGrid<NPC>(), actors: () => this.fieldNpcs,
      sectors, acceptsOrders: npc => !this.playerIssuedCommands.has(npc.combatantId) && !this.civilianCommandOwns(npc)
        && !this.chargedDefenders.has(npc.combatantId)
        && this.deployment?.stations.get(npc.combatantId)?.kind !== 'cavalry',
      attackerRole: npc => cavalryIds.has(npc.combatantId) ? 'gate-cavalry'
        : rangedIds.has(npc.combatantId) ? 'ranged' : 'siege-infantry', allowMountedRamps: true, approach: 'world-edge',
      // Retain the existing rear room for the escort rows. The swept corridor keeps the
      // 50m clip near the wall (a full sweep proved illegal against real Town obstacles at west:left).
      escortClearance: FOUR_GATE_ESCORT_CLEARANCE,
      externalMovementOwns: npc => this.infantryWings.has(npc.combatantId) || this.isEscorting(npc) || this.inVanguardTestudo(npc)
        || this.reserveOwns(npc),
      // Enemies on the wall: that gate's wall testudos attack as testudos, shields up against the arrows,
      // and so keep out of the sector's breach orders. A fallen gate: ground infantry behind the gate
      // stay in their defensive circle (never charging) and unlock combat targeting to fight the breach.
      beforeBreach: event => {
        if (event.kind === 'wall') {
          for (const side of [-1, 1]) this.openingFormations?.command(`wall:${event.gateId}:${side}`, 'attack')
          return
        }
        const sector = this.deployment?.sectors.find(s => s.gateId === event.gateId)
        if (!sector) return
        for (const id of sector.cavalryActorIds) {
          const npc = this.actorsById.get(id)
          if (npc && !npc.dead && !this.isPlayerCommanded(npc)) npc.setMissionCombatTarget(undefined)
        }
      },
      registerHit: this.context.registerHit, unregisterHit: this.context.unregisterHit, blockers: this.context.blockers,
    }, this.state!.siege)
    this.fourGateSiege.prepare(this.roster!.crew)
    const sectorIds = new Set(this.deployment.sectors.flatMap(s => [...s.wallActorIds, ...s.cavalryActorIds]))
    for (const npc of this.military) {
      if (sectorIds.has(npc.combatantId) && (!npc.dead || !this.state.siege?.actors[npc.combatantId])) this.fourGateSiege.register(npc)
      if (this.playerIssuedCommands.has(npc.combatantId)) this.fourGateSiege.notifyPlayerOrder(npc)
    }
    if (this.state.cavalryEscort) for (const spec of this.roster.cavalry) {
      if (this.state.actors[spec.actorId!]?.position) continue
      const assignment = this.escortAssignments.find(a => a.actorId === spec.actorId)!
      const ramp = this.fourGateSiege.ramps.get(assignment.rampId)!
      const target = commanderCavalryEscortTarget(assignment.slot,
        { x: ramp.surface.startX, z: ramp.surface.startZ }, { x: ramp.surface.dirX, z: ramp.surface.dirZ })
      spec.x = target.x; spec.z = target.z
    }
    for (const spec of this.roster.infantry) {
      if (this.state.actors[spec.actorId!]?.position) continue
      this.freshAttackerIds.add(spec.actorId!)
      const assignment = this.infantryAssignments.find(a => a.actorId === spec.actorId)!
      const ramp = this.fourGateSiege.ramps.get(assignment.rampId)!
      const target = commanderInfantryEscortTarget(assignment.slot,
        { x: ramp.surface.startX, z: ramp.surface.startZ }, { x: ramp.surface.dirX, z: ramp.surface.dirZ })
      spec.x = target.x; spec.z = target.z
    }
    const archerSlots = new Map(commanderFourGateDefenseSlots(active.id, this.enemyRosterVersion)
      .filter(slot => slot.role === 'archer').map(slot => [slot.actorId, slot.slot]))
    for (const spec of this.roster.archers) {
      if (this.state.actors[spec.actorId!]?.position) continue
      const slot = archerSlots.get(spec.actorId!)!
      const gateId = this.roster.gateByActorId.get(spec.actorId!)!
      const ramp = this.fourGateSiege.ramps.get(townSiegeRampId(gateId, commanderArcherScreenSide(slot)))!
      const anchor = {
        x: ramp.position.x - ramp.surface.dirX * TOWN_SIEGE_WORLD_EDGE_INSET,
        z: ramp.position.z - ramp.surface.dirZ * TOWN_SIEGE_WORLD_EDGE_INSET,
      }
      const target = commanderArcherScreenTarget(slot, anchor, { x: ramp.surface.dirX, z: ramp.surface.dirZ })
      spec.x = target.x; spec.z = target.z
    }
    const occupied = this.roster.crew.map(slot => new THREE.Vector3(slot.spec.x, 0, slot.spec.z))
    for (const spec of [...this.roster.cavalry, ...this.roster.infantry, ...this.roster.archers, ...this.roster.vanguard, ...this.roster.reserve]) {
      const saved = this.state.actors[spec.actorId!]
      if (saved?.position) { spec.x = saved.position.x; spec.z = saved.position.z; continue }
      if (this.roster.vanguard.includes(spec) || this.roster.reserve.includes(spec)) this.freshAttackerIds.add(spec.actorId!)
      // Escort slots are planned with the complete vehicle+mounted rear envelope;
      // do not scatter them through the unrelated archer muster search.
      if (this.state.cavalryEscort && this.roster.cavalry.includes(spec) || this.roster.infantry.includes(spec)) {
        occupied.push(new THREE.Vector3(spec.x, 0, spec.z)); continue
      }
      const point = this.legalGroundPoint(new THREE.Vector3(spec.x, 0, spec.z), occupied, spec.cavalry ? 4 : 2)
      spec.x = point.x; spec.z = point.z; occupied.push(point)
    }
    this.placeInfantryWings(occupied)
    const batch = this.scheduler.batch(() => { this.disposeAttackers(); this.spawnBatch = batch })
    this.spawnBatch = batch; this.startedMissionId = active.id
    for (const spec of this.roster.all) {
      const saved = this.state.actors[spec.actorId!]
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

  private placeInfantryWings(occupied: THREE.Vector3[]): void {
    const ramps = this.fourGateSiege!.ramps
    const placements = [...ramps.values()].map(ramp => ramp.placement as TownSiegeRampPlacement)
    const clearances = placements.flatMap(placement => [placement.clearance, placement.escortClearance])
      .filter((box): box is THREE.Box3 => Boolean(box)).map(box => box.clone().expandByScalar(2))
    for (const { slot, formationSlot, spec } of this.roster!.flanks) {
      const id = slot.actorId, saved = this.state!.actors[id]
      if (saved?.status === 'dead') continue
      const side = slot.side!, rampId = townSiegeRampId(slot.gateId, side), { surface } = ramps.get(rampId)!
      if (saved?.position) { spec.x = saved.position.x; spec.z = saved.position.z }
      else {
        this.freshAttackerIds.add(id)
        const inward = { x: surface.dirX, z: surface.dirZ }
        const rear = { x: surface.startX, z: surface.startZ }
        const p = commanderInfantryWingTarget(formationSlot, side, rear, inward)
        const point = this.legalGroundPoint(new THREE.Vector3(p.x, 0, p.z), occupied, 2, candidate => {
          const dx = candidate.x - rear.x, dz = candidate.z - rear.z
          const behind = -dx * inward.x - dz * inward.z
          const outside = (dz * inward.x - dx * inward.z) * side
          return behind >= 14 && behind <= 33 && outside >= 7 && outside <= 18
            && withinTownSiegeSector(candidate, slot.gateId, 0)
            && clearances.every(box => candidate.x < box.min.x || candidate.x > box.max.x || candidate.z < box.min.z || candidate.z > box.max.z)
        })
        spec.x = point.x; spec.z = point.z; occupied.push(point)
      }
      this.infantryWings.enlist(rampId, id, formationSlot, saved)
    }
  }

  private restoreNativeActors(active: ActiveCareerMission): void {
    const sectorIds = new Set(this.deployment!.sectors.flatMap(s => [...s.wallActorIds, ...s.cavalryActorIds]))
    const officialIds = new Set(active.officialSquad?.actorIds)
    for (const { npc, spec, homeMount } of this.residents) {
      this.releaseNativeEventBindings.push(npc.bindCombatEventSink(this.events.emit))
      this.actorsById.set(spec.id, npc)
      if (homeMount ?? npc.mount) this.actorMounts.set(spec.id, (homeMount ?? npc.mount)!)
      npc.respawnEnabled = false
      if (active.officialSquad && officialIds.has(spec.id) && !isAutonomousTownGuard(spec.id)) {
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
      if (!isAutonomousTownGuard(spec.id)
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
      ...createCommanderFourGateHallTroops(active.id, this.readProfile().faction)]) {
      const id = spec.actorId!, saved = this.state!.actors[id], station = this.deployment!.stations.get(id)!
      spec.x = station.x; spec.z = station.z
      const npc = trackNpcSpawn(this.actorFactory.npc(spec, id, this.events.emit, { y: station.y }))
      npc.enableBattlefieldEngagement()
      npc.respawnEnabled = false
      // Commanded through the gate's official squad, exactly like the native members.
      if (active.officialSquad && officialIds.has(id)) {
        npc.setCommandSquad(officialActorSquadId(active.officialSquad, id)); npc.combatOwnership = 'mission-official'
      }
      if (saved) restoreCommandActor(npc, saved)
      else {
        npc.group.rotation.y = station.yaw
        npc.setTacticalOrder('defend')
        if (station.kind === 'wall') npc.activateTownRampartGarrison('defend', true)
      }
      npc.setMissionCombatTarget(null)
      this.reinforcements.push(npc); this.actorsById.set(id, npc); this.invalidateFieldNpcCache()
      if (sectorIds.has(id) && !npc.dead) this.fourGateSiege?.register(npc)
      if (!isAutonomousTownGuard(id) && (this.state!.siege?.playerCommandedActorIds.includes(id) || saved && this.isPlayerCommanded(npc))) {
        this.playerIssuedCommands.add(id); this.fourGateSiege?.notifyPlayerOrder(npc)
        if (saved?.order === 'follow') this.assignOfficialFollow(npc)
      }
    }
  }

  private materializeMount(spec: NpcSpawnSpec, saved?: PersonalActorCheckpoint): Mount | undefined {
    if (!spec.loadout?.mountId) return undefined
    const mount = trackNpcSpawn(this.actorFactory.mount(spec.loadout.mountId, spec.x, spec.z, undefined, spec.actorId!))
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
    const npc = trackNpcSpawn(this.actorFactory.npc(spec, id, this.events.emit, spec.spawnY === undefined ? undefined : { y: spec.spawnY }))
    npc.enableBattlefieldEngagement()
    npc.respawnEnabled = false
    const mount = this.materializeMount(spec)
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
    // start already formed up; a battle already under way keeps everyone where they were saved.
    if (!this.state.attackStarted) this.formDefenderTestudos(true)
  }

  /** Formations stand only in a scene that gives them its navigation (the Town scene does). */
  private get formations(): OpeningBattleFormations<NPC> | null {
    const navigation = this.context.formationNavigation
    if (!navigation) return null
    return this.openingFormations ??= new OpeningBattleFormations<NPC>(navigation, this.context.world.obstacles, battleFormationTraitsOf)
  }

  /**
   * Each gate's wall squad stands as two testudos along the battlements, one on either side of the
   * gate where a siege vehicle docks; its ground squad forms a circle behind the barricades, facing
   * the gate. The town-center company forms one defensive testudo facing the door. Plaza cavalry keep
   * the ranks planned for the square. Archers in the gate towers keep their sheltered posts, and anyone
   * the player has taken command of stays with the player's orders.
   */
  private formDefenderTestudos(snap: boolean): void {
    const formations = this.formations
    if (!this.deployment || !formations) return
    const docks = this.siegeDockPoints()
    const free = (id: string): NPC | undefined => {
      const npc = this.actorsById.get(id)
      return npc && !npc.dead && !this.isPlayerCommanded(npc) ? npc : undefined
    }
    for (const sector of this.deployment.sectors) {
      const { gate, outward, tangent } = townSiegeFrame(sector.gateId)
      const forward = { x: outward.x, z: outward.z }
      for (const side of [-1, 1] as const) {
        const posts = sector.wallActorIds.flatMap(id => {
          const npc = free(id), station = this.deployment!.stations.get(id)
          if (!npc || station?.kind !== 'wall' || station.tower) return []
          const lateral = (station.x - gate.x) * tangent.x + (station.z - gate.z) * tangent.z
          return lateral * side > 0 ? [{ npc, station }] : []
        })
        if (!posts.length) continue
        // Aimed at the point where this side's siege vehicle will dock, when the plan is known.
        const dock = docks?.get(townSiegeRampId(sector.gateId, side))
        if (dock) {
          formations.open({ key: `wall:${sector.gateId}:${side}`, actors: posts.map(post => post.npc), forward, mode: 'defend', snap,
            at: { center: { x: dock.x, y: dock.y, z: dock.z } } })
          continue
        }
        // Centre on the member post nearest the group's middle: a real wall-walk point, never a stair.
        const cx = posts.reduce((sum, post) => sum + post.station.x, 0) / posts.length
        const cz = posts.reduce((sum, post) => sum + post.station.z, 0) / posts.length
        const { station } = posts.reduce((best, post) => Math.hypot(post.station.x - cx, post.station.z - cz)
          < Math.hypot(best.station.x - cx, best.station.z - cz) ? post : best)
        formations.open({ key: `wall:${sector.gateId}:${side}`, actors: posts.map(post => post.npc), forward, mode: 'defend', snap,
          at: { center: { x: station.x, y: station.y, z: station.z } } })
      }
      const ground = sector.cavalryActorIds.map(free).filter((npc): npc is NPC => Boolean(npc))
      formations.open({ key: `ground:${sector.gateId}`, kind: 'circle', actors: ground, forward, mode: 'defend', snap,
        at: { front: townGatePoint(gate, 0, FOUR_GATE_GROUND_FRONT + DEFENDER_TESTUDO_BARRICADE_GAP) } })
    }
    const hall = this.deployment.hall
    const company = hall.actorIds.flatMap(id => {
      const npc = free(id), station = this.deployment!.stations.get(id)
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
   * Where each siege vehicle's bridge will meet the wall walk: the same deterministic plan the siege
   * builds its vehicles from. Null when it cannot be planned here (the testudos then centre on their posts).
   */
  private siegeDockPoints(): Map<TownSiegeRampId, THREE.Vector3> | null {
    const world = this.context.world, passages = world.siegeDockPassages
    if (!passages) return null
    try {
      const placements = planTownSiegeRamps(world.fortifications.rampartLayout, world.obstacles, obstacle => passages.isRailObstacle(obstacle),
        'world-edge', FOUR_GATE_ESCORT_CLEARANCE)
      return new Map(placements.map(placement => [placement.id, placement.deckConnection]))
    } catch { return null }
  }

  /**
   * Soldiers who march with a siege vehicle do it as one testudo: its front rank `behind` metres
   * behind the vehicle's tail and its centre `lateral` metres to the vehicle's right (negative:
   * left). The block's leader is a point on that line, so it keeps pace with the vehicle exactly
   * as the soldiers' own rows did. Tried once per key; false when they cannot form.
   */
  private openTrailingTestudo(key: string, rampId: ReturnType<typeof townSiegeRampId>, members: readonly NPC[],
    behind: number, lateral: number): boolean {
    const formations = this.formations, ramp = this.fourGateSiege?.ramps.get(rampId)
    this.attackerFormationKeys.add(key)
    if (!formations || !ramp) return false
    const inward = { x: ramp.surface.dirX, z: ramp.surface.dirZ }
    const front = { x: ramp.surface.startX - inward.x * behind + inward.z * lateral,
      z: ramp.surface.startZ - inward.z * behind - inward.x * lateral }
    const center = openingFormationCenter('testudo', members.map(battleFormationTraitsOf), front, inward)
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
    return formations.open({ key, actors: members, forward: inward, mode: 'follow', leader: follow,
      snap: members.every(npc => this.freshAttackerIds.has(npc.combatantId)), at: { center } }) !== null
  }

  /** Each vehicle's flank wing forms its testudo once, on the vehicle's outer side. */
  private formWingTestudos(): void {
    const siege = this.fourGateSiege
    if (!siege || !this.formations) return
    for (const [rampId, ids] of this.infantryWings.enlisted()) {
      const key = `wing:${rampId}`, ramp = siege.ramps.get(rampId)
      if (this.attackerFormationKeys.has(key) || !ramp?.controller.assigned) continue
      const members = ids.map(id => this.actorsById.get(id)).filter((npc): npc is NPC => Boolean(npc && !npc.dead))
      if (members.length) this.openTrailingTestudo(key, rampId, members, WING_TESTUDO.behind, -ramp.assignment.side * WING_TESTUDO.outside)
    }
  }

  private inVanguardTestudo(npc: NPC): boolean {
    for (const vanguard of this.vanguards.values()) if (vanguard.members.includes(npc)) return this.formations?.has(vanguard.key) ?? false
    return false
  }

  /**
   * Each gate's vanguard closes on the gate in a testudo, level with its two vehicles: the block
   * moves only while they are pushed, at their pace. It breaks up to storm the gate once it stands
   * before it, or as soon as a vehicle docks or stops, or the gate is no longer shut.
   */
  private updateVanguardTestudos(dt: number): void {
    const siege = this.fourGateSiege, formations = this.formations
    if (!siege || !formations || !this.roster) return
    for (const gate of TOWN_GATES) {
      const ramps = ([-1, 1] as const).map(side => siege.ramps.get(townSiegeRampId(gate.id, side)))
      const marching = ramps.every(ramp => ramp?.controller.assigned) && this.context.world.gates.get(gate.id)?.state === 'closed'
      const key = `vanguard:${gate.id}`, vanguard = this.vanguards.get(gate.id)
      if (vanguard) {
        if (!formations.has(key)) { this.vanguards.delete(gate.id); continue }
        const { outward } = townSiegeFrame(gate.id), { position } = vanguard
        const stop = { x: gate.x + outward.x * VANGUARD_TESTUDO_GATE_STANDOFF, z: gate.z + outward.z * VANGUARD_TESTUDO_GATE_STANDOFF }
        const remaining = Math.hypot(stop.x - position.x, stop.z - position.z)
        if (!marching || remaining < .5) { this.releaseVanguard(gate.id); continue }
        const pace = Math.max(...ramps.map(ramp => ramp!.controller.currentSpeed))
        const step = Math.min(remaining, pace * dt)
        position.x += (stop.x - position.x) / remaining * step
        position.z += (stop.z - position.z) / remaining * step
        vanguard.group.rotation.y = Math.atan2(stop.x - position.x, stop.z - position.z)
        continue
      }
      if (!marching || this.attackerFormationKeys.has(key)) continue
      this.attackerFormationKeys.add(key)
      const members = this.roster.vanguard.flatMap(spec => {
        const npc = this.actorsById.get(spec.actorId!)
        return npc && !npc.dead && this.roster!.gateByActorId.get(spec.actorId!) === gate.id ? [npc] : []
      })
      if (!members.length) continue
      const { inward } = townSiegeFrame(gate.id)
      const center = members.reduce((sum, npc) => sum.add(npc.group.position), new THREE.Vector3()).divideScalar(members.length).setY(0)
      const position = center.clone().addScaledVector(new THREE.Vector3(inward.x, 0, inward.z), BATTLE_FORMATION.followDistance)
      const group = { rotation: { y: Math.atan2(inward.x, inward.z) } }
      const leader: BattleFormationLeader = { combatPosition: position, group, dead: false }
      // Defend takes up the shield again: a Viking veteran already ordered to charge has slung his
      // (the charge on release slings it once more, to storm the gate).
      for (const npc of members) { npc.setTacticalOrder('defend'); npc.missionMovement = false; npc.setMissionCombatTarget(null); npc.assignSiegeObstacle(null) }
      const kind = formations.open({ key, actors: members, forward: { x: inward.x, z: inward.z }, mode: 'follow', leader: () => leader,
        snap: members.every(npc => this.freshAttackerIds.has(npc.combatantId)), at: { center } })
      if (kind) this.vanguards.set(gate.id, { key, members, position, group })
    }
  }

  private releaseVanguard(gateId: TownGateId): void {
    const vanguard = this.vanguards.get(gateId)
    if (!vanguard) return
    this.vanguards.delete(gateId)
    this.formations?.dissolve(vanguard.key)
    for (const npc of vanguard.members) {
      if (npc.dead) continue
      npc.setMissionCombatTarget(undefined); npc.setTacticalOrder('charge')
      this.fourGateSiege?.resumeExternalMovement(npc)
    }
  }

  /** A reserve soldier answers to his gate's reserve, not the siege AI, until the company charges. */
  private reserveOwns(npc: NPC): boolean {
    if (!npc.combatantId.includes(':reserve:')) return false
    const gateId = this.roster?.gateByActorId.get(npc.combatantId)
    return gateId !== undefined && this.state !== undefined && this.state.reserves[gateId].phase !== 'charging'
  }

  private reserveIdsByGate?: Map<TownGateId, string[]>
  /** One gate's reserve in command-succession order. */
  private reserveIdsOf(gateId: TownGateId): string[] {
    if (!this.reserveIdsByGate) {
      this.reserveIdsByGate = new Map(TOWN_GATES.map(gate => [gate.id, [] as string[]]))
      for (const spec of this.roster!.reserve) this.reserveIdsByGate.get(this.roster!.gateByActorId.get(spec.actorId!)!)!.push(spec.actorId!)
    }
    return this.reserveIdsByGate.get(gateId)!
  }

  /** Ground just past the foot of the town-center ramp, where a reserve column aims its march. */
  private reserveDoorPoint(): THREE.Vector3 {
    if (this.reserveDoor) return this.reserveDoor
    const { entrance } = architectureSpec(this.readProfile().faction, 'town-center')
    const local = architectureLocalToWorld(TOWN_CENTER, entrance.x, entrance.z + entrance.approach + 3)
    const requested = new THREE.Vector3(local.x, 0, local.z)
    const cell = this.navigation.grid.findNearestWalkableCell(requested, 4)
    const point = cell ? this.navigation.grid.cellToWorld(cell) : requested
    point.y = getTerrainHeight(point.x, point.z)
    return this.reserveDoor = point
  }

  /**
   * Each gate's reserve: a testudo that closes on its gate behind the army and waits there. Once the
   * gate is breached and its wall and ground squads are both down, the captain leads the company to
   * the town center (Follow me), and within reach of the door the whole company charges. A company
   * that has waited out its limit charges straight from its waiting point. Every change of phase or
   * arrival is saved before any soldier acts on it.
   */
  private updateReserves(dt: number, grid: SpatialGrid<NPC>): void {
    const siege = this.fourGateSiege, state = this.state
    if (!siege || !state || !this.roster || !this.deployment) return
    const door = this.reserveDoorPoint()
    const alive = (id: string) => { const npc = this.actorsById.get(id); return Boolean(npc && !npc.dead) }
    const commit = (gateId: TownGateId, reserve: FourGateReserve): boolean => {
      const previous = state.reserves
      state.reserves = { ...previous, [gateId]: reserve }
      if (this.autoSave === false || this.saveProgress(true)) return true
      state.reserves = previous
      return false
    }
    for (const gate of TOWN_GATES) {
      const ids = this.reserveIdsOf(gate.id)
      const leaderId = fourGateReserveLeader(ids, alive), leader = leaderId ? this.actorsById.get(leaderId)! : null
      const reserve = state.reserves[gate.id], sector = this.deployment.sectors.find(s => s.gateId === gate.id)!
      const next = nextFourGateReservePhase(reserve.phase, {
        breached: fourGateReserveBreached(siege.policy.gates.get(gate.id)!),
        wallCleared: !sector.wallActorIds.some(alive), groundCleared: !sector.cavalryActorIds.some(alive),
        underAttack: reserve.phase === 'waiting' && leader !== null
          && (!ids.every(alive) || this.groundContact(leader, grid, FOUR_GATE_RESERVE.contactRadius, FOUR_GATE_RESERVE.contactHeight)),
        waitedSeconds: reserve.arrivedAt === null ? null : state.combatElapsedSeconds - reserve.arrivedAt,
        leaderDoorDistance: leader ? Math.hypot(leader.combatPosition.x - door.x, leader.combatPosition.z - door.z) : null })
      if (next !== reserve.phase && !commit(gate.id, { ...reserve, phase: next })) continue
      if (!leader) continue
      const members = ids.flatMap(id => { const npc = this.actorsById.get(id); return npc && !npc.dead ? [npc] : [] })
      const current = state.reserves[gate.id]
      if (current.phase === 'waiting') {
        // The wait limit runs from the moment the testudo stands at its point (or broke up short of it).
        if (this.holdReserveTestudo(gate.id, members, dt) && current.arrivedAt === null) {
          commit(gate.id, { ...current, arrivedAt: state.combatElapsedSeconds })
        }
      }
      else if (current.phase === 'following') this.leadReserve(gate.id, leader, members, door, dt, grid)
      else if (this.reservePhaseApplied.get(gate.id) !== 'charging') this.chargeReserve(gate.id, members)
    }
  }

  /** Defenders who have left their formation and charge; the siege AI no longer posts them. */
  private readonly chargedDefenders = new Set<string>()
  /** Formation keys (and `plaza`) already sent in this session. */
  private readonly defenderChargeKeys = new Set<string>()
  private defenderChargeClock = 0

  /**
   * Defenders leave their formations once holding no longer pays (`CommanderFourGateDefenderCharge`).
   * Every trigger only ever becomes true, so after a reload the same charges are re-derived here.
   */
  private updateDefenderCharges(dt: number, grid: SpatialGrid<NPC>): void {
    const siege = this.fourGateSiege, deployment = this.deployment, active = this.active, roster = this.roster
    if (!siege || !deployment || !active || !roster) return
    this.defenderChargeClock -= dt
    if (this.defenderChargeClock > 0) return
    this.defenderChargeClock = .5
    const dead = new Set(active.deadTargetActorIds ?? [])
    for (const npc of this.enemies) if (npc.dead) dead.add(npc.combatantId)
    const total = new Map<TownGateId, number>(), remaining = new Map<TownGateId, number>()
    for (const id of active.targetActorIds) {
      const gateId = roster.gateByActorId.get(id)
      if (!gateId) continue
      total.set(gateId, (total.get(gateId) ?? 0) + 1)
      if (!dead.has(id)) remaining.set(gateId, (remaining.get(gateId) ?? 0) + 1)
    }
    for (const sector of deployment.sectors) {
      const gateId = sector.gateId
      const halved = fourGateGateEnemiesHalved(total.get(gateId) ?? 0, remaining.get(gateId) ?? 0)
      for (const side of [-1, 1] as const) {
        const ramp = siege.ramps.get(townSiegeRampId(gateId, side))
        if (halved || fourGateSiegeVehicleDisabled(ramp?.controller.state)) {
          this.chargeDefenders(`wall:${gateId}:${side}`, this.wallSideActorIds(sector, side))
        }
      }
      if (halved) this.chargeDefenders(`ground:${gateId}`, sector.cavalryActorIds)
    }
    if (fourGateHallShouldCharge(this.remainingEnemies)) {
      // The whole company goes out: heavy infantry, and the armed civilians and merchant with them.
      this.chargeDefenders('hall', deployment.hall.actorIds)
    }
    if (!this.defenderChargeKeys.has('plaza')) {
      const plaza = [...deployment.stations].flatMap(([id, station]) => station.kind === 'reserve' ? [id] : [])
      const { contactRadius, contactHeight } = FOUR_GATE_DEFENDER_CHARGE
      const hit = plaza.some(id => {
        const npc = this.actorsById.get(id)
        return npc !== undefined && (npc.dead || !this.isPlayerCommanded(npc) && this.groundContact(npc, grid, contactRadius, contactHeight))
      })
      if (hit) this.chargeDefenders('plaza', plaza)
    }
  }

  /** One side's wall soldiers of a gate, as its wall testudo takes them; the gate-tower archers keep their posts. */
  private wallSideActorIds(sector: { gateId: TownGateId; wallActorIds: readonly string[] }, side: -1 | 1): string[] {
    const { gate, tangent } = townSiegeFrame(sector.gateId)
    return sector.wallActorIds.filter(id => {
      const station = this.deployment!.stations.get(id)
      if (station?.kind !== 'wall' || station.tower) return false
      return ((station.x - gate.x) * tangent.x + (station.z - gate.z) * tangent.z) * side > 0
    })
  }

  private chargeDefenders(key: string, ids: readonly string[]): void {
    if (this.defenderChargeKeys.has(key)) return
    this.defenderChargeKeys.add(key)
    this.openingFormations?.dissolve(key)
    for (const id of ids) {
      const npc = this.actorsById.get(id)
      if (!npc || npc.dead) continue
      this.chargedDefenders.add(id)
      // Under the player's command he keeps the player's orders; released, he joins the charge.
      if (!this.isPlayerCommanded(npc) && !this.playerIssuedCommands.has(id)) this.applyDefenderCharge(npc)
    }
  }

  private applyDefenderCharge(npc: NPC): void {
    npc.missionMovement = false; npc.assignSiegeObstacle(null); npc.setMissionCombatTarget(undefined)
    // Bowmen and javelins shoot from where they stand (on the wall they keep their rampart duty).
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
    return grid.getNearbyInto(position, radius, this.reserveNearby).some(other => !other.dead
      && combatAllegiancesHostile(npc, other) && near(other.combatPosition))
  }

  /**
   * The testudo marches at its vehicles' pace (its own when none is pushed) and holds before the gate.
   * True once it stands at its waiting point, or has broken up and holds wherever its soldiers are.
   */
  private holdReserveTestudo(gateId: TownGateId, members: readonly NPC[], dt: number): boolean {
    this.reservePhaseApplied.set(gateId, 'waiting')
    const formations = this.formations, key = `reserve:${gateId}`, testudo = this.reserveTestudos.get(gateId)
    if (testudo) {
      if (!formations?.has(key)) { this.reserveTestudos.delete(gateId); return true }
      const gate = TOWN_GATES.find(g => g.id === gateId)!, { outward } = townSiegeFrame(gateId), { position } = testudo
      const stop = { x: gate.x + outward.x * FOUR_GATE_RESERVE.gateStandoff, z: gate.z + outward.z * FOUR_GATE_RESERVE.gateStandoff }
      const remaining = Math.hypot(stop.x - position.x, stop.z - position.z)
      if (remaining < .05) return true
      const ramps = ([-1, 1] as const).map(side => this.fourGateSiege!.ramps.get(townSiegeRampId(gateId, side)))
        .filter(ramp => ramp?.controller.assigned)
      // Never slower than its own march: a stalled vehicle must not hold the company short of its point.
      const pace = Math.max(FOUR_GATE_RESERVE.marchSpeed, ...ramps.map(ramp => ramp!.controller.currentSpeed))
      const step = Math.min(remaining, pace * dt)
      // Heading from before the step: the final step lands on the point and leaves no direction.
      testudo.group.rotation.y = Math.atan2(stop.x - position.x, stop.z - position.z)
      position.x += (stop.x - position.x) / remaining * step
      position.z += (stop.z - position.z) / remaining * step
      return false
    }
    // Tried once per session; a testudo that broke up leaves its soldiers holding where they stand.
    if (!formations || this.attackerFormationKeys.has(key) || !members.length) return this.attackerFormationKeys.has(key)
    this.attackerFormationKeys.add(key)
    const { inward } = townSiegeFrame(gateId)
    const center = members.reduce((sum, npc) => sum.add(npc.group.position), new THREE.Vector3()).divideScalar(members.length).setY(0)
    const position = center.clone().addScaledVector(new THREE.Vector3(inward.x, 0, inward.z), BATTLE_FORMATION.followDistance)
    const group = { rotation: { y: Math.atan2(inward.x, inward.z) } }
    const leader: BattleFormationLeader = { combatPosition: position, group, dead: false }
    for (const npc of members) { npc.setTacticalOrder('defend'); npc.missionMovement = false; npc.setMissionCombatTarget(null); npc.assignSiegeObstacle(null) }
    const kind = formations.open({ key, actors: members, forward: { x: inward.x, z: inward.z }, mode: 'follow', leader: () => leader,
      snap: members.every(npc => this.freshAttackerIds.has(npc.combatantId)), at: { center } })
    if (kind) this.reserveTestudos.set(gateId, { key, position, group })
    return !kind
  }

  /**
   * Follow me: the company trails its leader (the captain, or the next in line once he falls). The
   * leader marches on the town-center door but stops to fight while anyone is in contact, resumes
   * after a quiet spell, and waits for stragglers so the column arrives together.
   */
  private leadReserve(gateId: TownGateId, leader: NPC, members: readonly NPC[], door: THREE.Vector3, dt: number,
    grid: SpatialGrid<NPC>): void {
    let march = this.reserveMarches.get(gateId)
    if (this.reservePhaseApplied.get(gateId) !== 'following' || !march) {
      this.reservePhaseApplied.set(gateId, 'following')
      this.dissolveReserveTestudo(gateId)
      for (const npc of members) { npc.missionMovement = false; npc.setMissionCombatTarget(undefined); npc.assignSiegeObstacle(null) }
      march = { quiet: 0, straggling: false, leaderId: '' }
      this.reserveMarches.set(gateId, march)
    }
    if (march.leaderId !== leader.combatantId) {
      // A new leader stops where he is; the column closes on him before marching on.
      march.leaderId = leader.combatantId; march.quiet = 0
      leader.setTacticalOrder('defend')
    }
    const position = leader.combatPosition
    const fighting = this.groundContact(leader, grid, FOUR_GATE_RESERVE.contactRadius, FOUR_GATE_RESERVE.contactHeight)
      || members.some(npc => npc !== leader && npc.isFollowCombatActive)
    if (fighting) march.quiet = 0
    else march.quiet += dt
    // The whole company answers contact together, and closes back on its leader only once it has gone quiet.
    const regroup = march.quiet >= FOUR_GATE_RESERVE.quietSeconds
    let followers = 0, straggling = 0
    for (const npc of members) {
      if (npc === leader) continue
      const slot = followers++
      if (fighting) {
        const order = npc.hasActiveRangedWeapon ? 'attack' : 'charge'
        if (npc.tacticalOrder !== order && !npc.isFollowCombatActive) npc.setTacticalOrder(order)
        continue
      }
      let offset = this.reserveFollowOffsets.get(npc.combatantId)
      if (npc.activeFollowTarget !== leader || !offset) {
        if (!regroup) { straggling++; continue }
        // A compact six-file block, so the whole column stays within a short reach of its leader.
        offset = returnFollowLocalOffset(slot, members.length - 1)
        this.reserveFollowOffsets.set(npc.combatantId, offset)
        npc.assignFollowTarget(leader, slot, offset)
      }
      followSlotWorldPosition(position, leader.group.rotation.y, offset, this.reserveSlot)
      if (npc.combatPosition.distanceToSquared(this.reserveSlot) > FOUR_GATE_RESERVE.straggleDistance ** 2) straggling++
    }
    const share = followers ? straggling / followers : 0
    march.straggling = share > FOUR_GATE_RESERVE.straggleHalt || march.straggling && share > FOUR_GATE_RESERVE.straggleResume
    const commandId = RESERVE_MARCH_COMMAND_ID - TOWN_GATES.findIndex(gate => gate.id === gateId)
    if (fighting) {
      // Stopped by contact, the leader goes at it rather than standing off an enemy who holds too.
      if (leader.tacticalOrder !== 'charge') leader.setTacticalOrder('charge')
    } else if (march.quiet >= FOUR_GATE_RESERVE.quietSeconds && !march.straggling) {
      if (leader.formationCommandId !== commandId) {
        const facing = new THREE.Vector3(door.x - position.x, 0, door.z - position.z)
        leader.assignFormationTarget(commandId, door.clone(), facing.lengthSq() > 1e-6 ? facing.normalize() : new THREE.Vector3(0, 0, 1),
          undefined, 'defend')
      }
    } else if (leader.formationCommandId === commandId || leader.tacticalOrder === 'charge') leader.setTacticalOrder('defend')
  }

  /** At the door the company is handed to the siege AI, exactly as a released vanguard is. */
  private chargeReserve(gateId: TownGateId, members: readonly NPC[]): void {
    this.reservePhaseApplied.set(gateId, 'charging')
    this.dissolveReserveTestudo(gateId)
    this.reserveMarches.delete(gateId)
    for (const npc of members) {
      npc.missionMovement = false; npc.setMissionCombatTarget(undefined)
      npc.setTacticalOrder(npc.hasActiveRangedWeapon ? 'attack' : 'charge')
      // Inside the walls already: no gate entrance to route through. A straggler outside still takes one.
      const p = npc.combatPosition
      if (p.x > TOWN_CITY.minX && p.x < TOWN_CITY.maxX && p.z > TOWN_CITY.minZ && p.z < TOWN_CITY.maxZ) npc.campaignBreachCompleted = true
      this.fourGateSiege?.resumeExternalMovement(npc)
    }
  }

  private dissolveReserveTestudo(gateId: TownGateId): void {
    const testudo = this.reserveTestudos.get(gateId)
    if (!testudo) return
    this.reserveTestudos.delete(gateId)
    this.formations?.dissolve(testudo.key)
  }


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
      if (station.kind !== 'wall' && station.kind !== 'cavalry') {
        npc.setTacticalOrder('defend')
        npc.setMissionCombatTarget(station.kind === 'hall' ? undefined : null)
        continue
      }
      const gate = this.fourGateSiege!.policy.gates.get(station.gateId)!
      if (station.kind === 'wall') {
        npc.activateTownRampartGarrison('defend', true)
        if (gate.wallEventHandled) { npc.releaseOutpostRampartGarrison(); npc.setTacticalOrder('attack') }
        npc.setMissionCombatTarget(undefined)
      } else if (gate.cavalryEventHandled) { npc.setMissionCombatTarget(undefined) }
    }
    this.fourGateSiege!.setGrid(grid)
    this.fourGateSiege!.update(dt)
    this.escortCachesRefreshedThisTick = false
    this.updateCavalryEscort(this.missionElapsed)
    this.updateInfantryEscort(this.missionElapsed)
    this.escortCachesRefreshedThisTick = false
    const siege = this.fourGateSiege!
    this.formWingTestudos()
    this.infantryWings.update(siege.ramps, id => this.actorsById.get(id), (npc, rampId) => siege.resumeExternalMovement(npc, rampId),
      rampId => this.formations?.has(`wing:${rampId}`) ?? false)
    this.updateVanguardTestudos(dt)
    this.updateReserves(dt, grid)
    this.updateDefenderCharges(dt, grid)
    this.openingFormations?.update(dt)
  }

  private ensureEscortSnapshotCaches(): {
    actors: Map<string, { dead: boolean; position: THREE.Vector3 }>
    ramps: Map<ReturnType<typeof townSiegeRampId>, {
      state: Parameters<typeof advanceCommanderCavalryEscort>[3] extends ReadonlyMap<ReturnType<typeof townSiegeRampId>, { state: infer S }> ? S : never
      position: THREE.Vector3
      distance: number
      alivePushers: number
    }>
  } {
    const actors = this.escortEnemyActors ??= new Map()
    const ramps = this.escortRampSnapshots ??= new Map()
    if (this.escortCachesRefreshedThisTick) return { actors, ramps }
    this.escortCachesRefreshedThisTick = true
    for (let i = 0; i < this.enemies.length; i++) {
      const npc = this.enemies[i]
      const pos = npc.combatPosition
      const existing = actors.get(npc.combatantId)
      if (existing) {
        existing.dead = npc.dead
        if (pos) existing.position.set(pos.x, pos.y ?? 0, pos.z)
      } else {
        actors.set(npc.combatantId, {
          dead: npc.dead,
          position: pos ? new THREE.Vector3(pos.x, pos.y ?? 0, pos.z) : new THREE.Vector3(),
        })
      }
    }
    for (const [id, ramp] of this.fourGateSiege!.ramps) {
      const rPos = ramp.position
      const existing = ramps.get(id)
      if (existing) {
        existing.state = ramp.controller.state
        if (rPos) existing.position.set(rPos.x, rPos.y ?? 0, rPos.z)
        existing.distance = ramp.controller.distance
        existing.alivePushers = ramp.controller.alivePushers
      } else {
        ramps.set(id, {
          state: ramp.controller.state,
          position: rPos ? new THREE.Vector3(rPos.x, rPos.y ?? 0, rPos.z) : new THREE.Vector3(),
          distance: ramp.controller.distance,
          alivePushers: ramp.controller.alivePushers,
        })
      }
    }
    return { actors, ramps }
  }

  isEscorting(npc: NPC): boolean {
    return !npc.dead && (isCommanderCavalryEscorting(this.state?.cavalryEscort, npc.combatantId)
      || isCommanderInfantryEscorting(this.state?.infantryEscort, npc.combatantId))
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
        npc.missionMovement = false; npc.setMissionCombatTarget(undefined); npc.setTacticalOrder('charge')
        this.fourGateSiege.resumeExternalMovement(npc)
      }
    }
    const guards = new Map<ReturnType<typeof townSiegeRampId>, NPC[]>()
    for (const assignment of this.infantryAssignments) {
      const npc = this.actorsById.get(assignment.actorId)
      if (!npc || npc.dead || !isCommanderInfantryEscorting(this.state!.infantryEscort, assignment.actorId)) continue
      const group = guards.get(assignment.rampId)
      if (group) group.push(npc)
      else guards.set(assignment.rampId, [npc])
    }
    const inTestudo = new Set<ReturnType<typeof townSiegeRampId>>()
    for (const [rampId, members] of guards) {
      const key = `escort:${rampId}`
      if (this.formations?.has(key)) { inTestudo.add(rampId); continue }
      // A block that broke up keeps its survivors on the ordinary escort rows below.
      if (this.attackerFormationKeys.has(key)) continue
      if (this.openTrailingTestudo(key, rampId, members, COMMANDER_INFANTRY_ESCORT.firstRowBehind, 0)) inTestudo.add(rampId)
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

  private updateCavalryEscort(dt: number): void {
    const previous = this.state?.cavalryEscort
    if (!previous || !this.fourGateSiege) return
    const { actors, ramps } = this.ensureEscortSnapshotCaches()
    for (const assignment of this.escortAssignments) if (!actors.has(assignment.actorId)
      && this.state!.actors[assignment.actorId]?.status === 'dead') {
      const saved = this.state!.actors[assignment.actorId].position!
      actors.set(assignment.actorId, { dead: true, position: new THREE.Vector3(saved.x, saved.y ?? 0, saved.z) })
    }
    const advanced = advanceCommanderCavalryEscort(previous, dt, actors, ramps, COMMANDER_CAVALRY_ESCORT.releaseDistance)
    this.state!.cavalryEscort = advanced.checkpoint
    if (advanced.releasedActorIds.length) {
      let saved = true
      if (this.autoSave !== false) {
        // Stage the one-shot receipt and gate orders together before changing live AI.
        this.pendingEscortReleases = advanced.releasedActorIds
        saved = this.saveProgress(true)
        this.pendingEscortReleases = undefined
      }
      if (!saved) this.state!.cavalryEscort = previous
      else for (const id of advanced.releasedActorIds) {
        const npc = this.actorsById.get(id)
        if (!npc || npc.dead) continue
        npc.missionMovement = false; npc.setMissionCombatTarget(undefined); npc.setTacticalOrder('charge')
        this.fourGateSiege.resumeExternalMovement(npc)
      }
    }
    for (let i = 0; i < this.escortAssignments.length; i++) {
      const assignment = this.escortAssignments[i]
      const npc = this.actorsById.get(assignment.actorId)
      if (!npc || !this.isEscorting(npc)) continue
      const ramp = this.fourGateSiege.ramps.get(assignment.rampId)
      if (!ramp) continue
      const target = commanderCavalryEscortTarget(assignment.slot,
        { x: ramp.surface.startX, z: ramp.surface.startZ }, { x: ramp.surface.dirX, z: ramp.surface.dirZ })
      const saved = npc.combatFormationCheckpoint
      const commandId = -4900 - i
      npc.missionMovement = false; npc.setMissionCombatTarget(null); npc.assignSiegeObstacle(null)
      // Keep navigation paths between meaningful carrier advances, including reload.
      if (saved?.commandId === commandId && Math.hypot(saved.position.x - target.x, saved.position.z - target.z) < 1) continue
      const position = new THREE.Vector3(target.x, getTerrainHeight(target.x, target.z), target.z)
      const facing = new THREE.Vector3(ramp.surface.dirX, 0, ramp.surface.dirZ)
      const speed = Math.max(.1, ramp.controller.currentSpeed)
      if (!npc.refreshFormationTarget(commandId, position, facing, speed, 'defend')) {
        npc.assignFormationTarget(commandId, position, facing, speed, 'defend')
      }
    }
  }

  private releaseCombat(restoring: boolean): void {
    for (const npc of this.fieldNpcs) {
      if (npc.dead) continue
      if (this.isEscorting(npc) || this.infantryWings.has(npc.combatantId) || this.inVanguardTestudo(npc)) { npc.setMissionCombatTarget(null); continue }
      // The reserve's own update applies its phase (testudo, column or charge) on the next frame.
      if (this.reserveOwns(npc)) continue
      const station = this.deployment?.stations.get(npc.combatantId)
      const cavalryHeld = station?.kind === 'cavalry' && !this.fourGateSiege?.policy.gates.get(station.gateId)?.cavalryEventHandled
        && !this.playerIssuedCommands.has(npc.combatantId)
      // The plaza cavalry hold until hit; a saved charge stays a charge.
      const reserveHeld = station?.kind === 'reserve' && !this.playerIssuedCommands.has(npc.combatantId)
        && !this.chargedDefenders.has(npc.combatantId) && npc.tacticalOrder !== 'charge'
      npc.setMissionCombatTarget(cavalryHeld || reserveHeld ? null : undefined)
      if (this.enemies.includes(npc) && !npc.siegeTransport) {
        if (!restoring) npc.setTacticalOrder(npc.hasActiveRangedWeapon ? 'attack' : 'charge')
        if (npc.mount?.isFlyingMount) npc.setEagleFlightOrder(null)
      }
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
    const native = this.military.filter(npc => isAutonomousTownGuard(npc.combatantId))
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
    const reserve = authority?.squads?.find(squad => squad.squadId === FOUR_GATE_RESERVE_SQUAD)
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
    npc.releaseOutpostRampartGarrison()
    npc.missionMovement = false; npc.assignSiegeObstacle(null); npc.setMissionCombatTarget(undefined)
  }
  returnPlayerCommand(npc: NPC): void {
    const id = npc.combatantId
    if (this.isPlayerCommanded(npc) || npc.dead || this.actorsById.get(id) !== npc) return
    const station = this.deployment?.stations.get(id)
    if (!station || npc.mount?.isFlyingMount) return
    this.playerIssuedCommands.delete(id); this.fourGateSiege?.notifyPlayerReturn(npc)
    const gate = station.kind === 'wall' || station.kind === 'cavalry' ? this.fourGateSiege?.policy.gates.get(station.gateId) : undefined
    const released = station.kind === 'cavalry' ? gate?.cavalryEventHandled : station.kind === 'wall' && gate?.wallEventHandled
    npc.setMissionCombatTarget(this.combatEnabled && (station.kind === 'wall' || released) ? undefined : null)
    if (this.combatEnabled && released) npc.setTacticalOrder(station.kind === 'cavalry' ? 'charge' : 'attack')
    else {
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
    if (!saved) return
    const player = this.player()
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
    if (state.siege) state.siege.playerCommandedActorIds = state.siege.playerCommandedActorIds.filter(id => !isAutonomousTownGuard(id))
    // The durable start transaction includes initial AI intent before any live combat is released.
    // Reload can then retain those orders without replaying the start or gate events.
    if (state.attackStarted && !active.fourGateDefense?.attackStarted) {
      for (const npc of this.enemies) if (!npc.siegeTransport && !npc.dead) {
        const order = this.isEscorting(npc) || this.infantryWings.has(npc.combatantId) || this.reserveOwns(npc) ? 'defend'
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
    this.reserveTestudos.clear(); this.reserveMarches.clear(); this.reservePhaseApplied.clear(); this.reserveDoor = undefined
    this.chargedDefenders.clear(); this.defenderChargeKeys.clear(); this.defenderChargeClock = 0
    this.reserveFollowOffsets.clear()
    this.reserveIdsByGate = undefined
    this.spawnBatch?.cancel(); this.spawnBatch = undefined
    this.fourGateSiege?.dispose(); this.fourGateSiege = undefined
    for (const npc of this.enemies) { this.actorsById.delete(npc.combatantId); this.actorMounts.delete(npc.combatantId); npc.dispose() }
    for (const mount of this.enemyMounts) mount.dispose()
    this.enemies.length = 0; this.enemyMounts.length = 0; this.plannedPositions.length = 0
    this.invalidateFieldNpcCache()
    this.infantryWings.clear()
  }
  private disposeRuntime(): void {
    this.disposeAttackers(); this.openingFormations?.clear(); this.openingFormations = undefined; this.startedMissionId = undefined; this.friendlyReady = false; this.preparationElapsed = undefined; this.escortAssignments = []; this.infantryAssignments = []; this.pendingEscortReleases = undefined
    this.tracker?.dispose(); this.tracker = null; this.nativeStatsFrozen = false
    for (const release of this.releaseNativeEventBindings.splice(0)) release()
    for (const npc of this.reinforcements) npc.dispose()
    this.reinforcements.length = 0
    this.enemies.length = 0; this.enemyMounts.length = 0; this.groups.length = 0; this.plannedPositions.length = 0
    this.invalidateFieldNpcCache()
    this.gateRosterCache = undefined
    this.cachedResidentTownPeople = null
    this.cachedTargetsAccountedRefs = undefined
    this.escortEnemyActors.clear()
    this.escortRampSnapshots.clear()
    this.actorsById.clear(); this.actorMounts.clear(); this.playerIssuedCommands.clear(); this.nativeReturns.clear(); this.checkpoint.reset()
  }
  dispose(): void { this.disposeRuntime() }
}
