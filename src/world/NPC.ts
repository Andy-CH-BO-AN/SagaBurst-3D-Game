import { LiveActorRegistry } from './LiveActorRegistry'
import { RangedSightReuse, RangedValueReuse } from '../combat/RangedSightReuse'
import { obstacleTopologyRevision } from './ObstacleTopology'
import { traceFistStrike, UNARMED_ATTACK_DISTANCE, UNARMED_DAMAGE, UNARMED_RANGE, UNARMED_STOP_DISTANCE } from '../combat/UnarmedCombat'
import { resolveOrdinaryNpcHp } from '../combat/OrdinarySoldierProfile'
import { resolveCharacterIdentity, type CharacterIdentity, type CharacterTier, type HeroArchetype } from '../combat/CharacterIdentity'
import { FriendlyMovementBypass } from '../navigation/FriendlyMovementBypass'
import { INFANTRY_MOVE_SPEED } from '../movement/MovementBalance'
import { activeWeather } from './Weather'
import { combatAllegiancesHostile, combatAttitudeTowardPlayer } from '../combat/CombatFaction'
import { RANGED_ATTACK_MIN, chooseReversibleWeaponMode, needsWeaponModeDecision, withinRangedMeleeThreatReach } from '../combat/ReversibleWeaponMode'
import { CIVILIAN_PROFILE } from '../town/TownRules'
import { townMerchantLoadout, isTownMerchantLoadout, isTownMerchantMountId, chooseMerchantMelee } from '../town/TownMerchantEquipment'
import { ARMORS } from '../rpg/ArmorDatabase'
import { applyEquipmentAttachment } from './EquipmentAttachmentContract'
/**
 * NPC.ts
 * Generic NPC AI unit (Faction System, Melee/Ranged).
 * Calibrated with getTerrainHeight(x, z) for procedural heightmap terrain.
 */
import * as THREE from 'three'
import { ShieldState, ShieldCollider, WeaponSweep } from '../combat/ShieldBlocking'
import { DeathFadeController, skipHiddenCorpseMatrices, skipMatrixWorldWhenHidden } from './DeathFade'
import { BOW_RELEASE_WINDUP, FAR_RIDER_CLEARANCE, FAR_SIGHT_REUSE_SCALE, FAR_THOUGHT_DISTANCE, LONGEST_FRAME, farThoughtInterval } from '../combat/FarThought'
import { farBodyLook, type FarCrowdAnimation } from './FarCrowd'
import { carryRigidVisual } from './RigidVisualCarry'
import { HeldItemDrop } from './HeldItemDrop'
import { SKIP_HIDDEN_MATRIX_SUBTREES } from './RenderExperiments'
import { FarAnimationCadence, OFF_FRUSTUM_VISUAL_SLEEP_DISTANCE, OFFSCREEN_SIEGE_STEP_DISTANCE, OFFSCREEN_SIEGE_STEP_INTERVAL } from './CharacterLODPolicy'
import type { Player } from '../player/Player'
import type { SpatialGrid } from './SpatialGrid'
import type { HpBar } from '../ui/HpBar'
import {
  clampToPlayableWorld,
  getScenePlayableWorldBound,
  getWalkRampHeight,
  getLocalCollisionObstacles,
  findBlockingObstacleAlongPath,
  findBlockingProjectileObstacleAlongPath,
  findObstacleDetourPlan,
  getObstacleAvoidanceDirection,
  getTerrainHeight,
  ObstacleData,
  resolveObstacleCollision,
  resolveEntityCollision,
  type ObstacleDetourPlan,
  type ObstacleDetourSide,
} from './Terrain'
import { applyCharacterMountedPose, buildCharacterVisual, polishWeaponMaterials } from './CharacterVisuals'
import type { CharacterRig, MountedPoseKind, CharacterFaction } from './CharacterVisuals'
import { HumanoidAssetRegistry, disposeHumanoidInstanceSkeletons } from './HumanoidAssetRegistry'
import type { HeroAssetId } from './HeroAssetCatalog'
import { resolveT4UnitLoadout } from '../battle/T4HeroCatalog'
import {
  acquireEquipmentDemand, isEquipmentUsable, releaseAllEquipmentDemands,
  releaseEquipmentDemand, resolveEquipmentSlot,
} from './HighTierEquipment'
import { applyHeroIncomingDamage, applyHeroOutgoingDamage, applyHeroMeleeDamage, heroMeleeAttackSpeed, getHeroCombatModifiers, type HeroCombatProfileId } from '../battle/HeroCombatProfile'
import { AIM_RAYCAST_LAYER } from './AimTargetRegistry'

let npcAimGeometry: THREE.CylinderGeometry | undefined
let npcAimMaterial: THREE.MeshBasicMaterial | undefined
import { CharacterCombatAnimator, meleeActionTimeScale, type CombatAction } from './CharacterCombatAnimator'
import { CharacterBowVisual } from './CharacterBowVisual'
import { applyAttachmentContract } from './HumanoidAttachmentContract'
import { applySwordAttachment, weaponGripWorld, weaponTipWorld } from './SwordAttachmentContract'
import { applyBowAttachment } from './BowAttachmentContract'
import { Mount } from './Mount'
import { EquipmentVisualLODController } from './EquipmentVisualLODController'
import { WeaponMeshFactory } from './WeaponMeshFactory'
import { getUnitCombatProfile, BattleUnitType } from '../battle/BattleConfig'
import { getDirectionalMovementFromVector, getEffectiveSpeedMultiplier } from '../movement/DirectionalMovement'
import type { NpcSubphaseCollector } from '../debug/NpcSubphaseProfiler'
import { actorOtherProbe, actorRuntimeProbe, chargeRuntime, chargeRuntimeSpan, chargeRuntimeState, chargeTownPeace, chargeTownTravel, markRuntime, type ActorRuntimeStateBranch } from '../debug/actorOtherProbe'
import {
  COMBAT_BALANCE,
  getRangedCombatKind,
  getRangedDamageMultiplier,
  getNpcRangedAttackRange,
  getRangedCooldown,
  getBerserkerModifiers,
} from '../combat/CombatBalance'
import { calculateNpcMeleeDamage } from '../combat/PlayerMeleeDamage'
import type { BaseUnitTier, UnitLoadout, UnitPresetId, UnitTier } from '../battle/UnitPresetCatalog'
import type { SquadIdentity as SquadId } from '../battle/CommandTarget'
import { DEFAULT_TACTICAL_ORDER, type TacticalOrder } from '../battle/TacticalOrder'
import { RampartDuty } from '../battle/RampartDuty'
import { createFormationTarget, formationCheckpoint, refreshFormationTarget, type FormationCheckpoint, type FormationTarget } from '../battle/FormationOrder'
import { hasOutpostMeleeConnection } from '../combat/MeleeContactQuery'
import { FOLLOW_THRESHOLDS, followLocalOffset, followSlotWorldPosition } from '../battle/FollowOrder'
import { FORMATION_ARRIVAL_DISTANCE } from '../battle/FormationMath'
import type { BattleFormationSeatState, BattleShieldPose } from '../battle/BattleFormation'
import {
  MAX_STAMINA,
  SPRINT_MULTIPLIER,
  STAMINA_DRAIN,
  WEDGE_CHARGE_SPRINT_MULTIPLIER,
  WEDGE_CHARGE_STAMINA_MULTIPLIER,
  STAMINA_REGEN,
  STAMINA_SPRINT_MIN,
} from '../movement/MovementBalance'
import { WEAPONS, type WeaponCombatKind } from '../rpg/WeaponDatabase'
import { resolveMeleeSkillId, skillDamageMultiplier, skillHpBonus, unarmedSkillDamageMultiplier, type SkillState } from '../rpg/SkillManager'
import type { NavigationWorld } from '../navigation/NavigationWorld'
import type { ChaseTargetCoordinator } from '../navigation/ChaseTargetCoordinator'
import { PursuitBlockList } from '../navigation/PursuitBlockList'
import { DETECTION_RADIUS, isElevatedSiegeOrFlyingTarget, isObstacleAttackableByActor, isWithinEngagementRange, pursuitMayBreachGate, shouldRetainLayeredPursuitTarget } from '../navigation/PursuitPolicy'
import { TargetReacquireSchedule } from '../navigation/TargetReacquireSchedule'
import { NavigationPathFollower, type NavigationRouteKind } from '../navigation/NavigationPathFollower'
import { LayeredNavigationRoute, type LayeredNavigationRequest, type LayeredNavigationStep } from '../navigation/LayeredNavigationRoute'
import { applyTownRampSeparation } from '../navigation/TownLayeredNavigation'
import {
  clampFollowSlotToDeck,
  clampFollowSlotToBridge,
  clampFollowSlotToStair,
  isRampartLayer,
  isStairLayer,
  layerSide,
} from '../navigation/OutpostLayeredNavigation'
import { damageObstacle, damageNpc, damageMount } from '../combat/DamageRouter'
import { CombatEventSinkStack, createNpcCombatActorRef, type CombatEventSink, type CombatDamageContext } from '../combat/CombatAttribution'
import { FallingRider, riderFallDamage, type FallingRiderSnapshot } from '../movement/FallingRider'
import { CorpseSupportWatch } from '../movement/CorpseSupport'
import { EagleFlightAI, type EagleFlightCommand, type EagleTactic } from '../movement/EagleFlightAI'
import type { EagleTraffic } from './EagleAirspace'
import { collectBallisticPathObstacles, BallisticIntercept, createProjectileFlightBudget, type ProjectileFlightBudget } from '../combat/ProjectileBallistics'
import { projectileAmmoAfterLaunch, type ProjectileLaunchResult } from '../combat/ProjectileAdmission'
import { XONGKORO } from '../movement/XongkoroConfig'
import type { PhysicalCombatTarget } from '../combat/ShieldBlocking'
import { fitStandingRider } from './StandingRider'
import { angleDifference, steerOrbitForward, orbitRadius, writeOrbitDirection, canUseMountedBowOrbit, isWithinMountedBowOrbitRange, MOUNTED_BOW_MAX_PITCH } from '../movement/MountedArcherOrbit'
import {
  isEligibleMeleeCavalry,
  isTargetInForwardCone,
  findCavalryChargeTarget,
  layeredStepSuppressesCharge,
  CAVALRY_PASSTHROUGH_DURATION,
} from '../movement/ContinuousCavalryCharge'

/** What a state handler knows about the current target: where it is, whether it is gone, and who it is. */
type NpcTargetInfo = { position: THREE.Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC }

export enum AIState {
  IDLE = 'IDLE',
  ALERT = 'ALERT',
  CHASE = 'CHASE',
  ATTACK = 'ATTACK',
  DEAD = 'DEAD',
}

export { Faction } from '../combat/CombatFaction'
import { Faction } from '../combat/CombatFaction'
import { allegianceRimAttitude, bindAllegianceRimLight, type AllegianceRimAttitude } from '../rendering/AllegianceRimLight'
import { ReactiveGuard, guardChance, guardThreatFrom } from '../combat/ReactiveGuard'
import { selectShieldBashTargets, shieldBashOutcome, shieldBashPushAt, SHIELD_BASH_DAMAGE, SHIELD_BASH_GUARD_BREAK_SECONDS, SHIELD_BASH_PUSH_SECONDS, SHIELD_BASH_RECOVERY_SECONDS } from '../combat/ShieldBash'

// Re-exported for the existing `NPC` import API; the enum is owned by NpcAIType.ts.
export { AIType } from './NpcAIType'
import { AIType } from './NpcAIType'

export type NpcEagleFlightOrder = { kind: 'return'; target: THREE.Vector3; cruiseAltitude?: number; landingYaw: number }
  | { kind: 'patrol'; target: THREE.Vector3; cruiseAltitude?: number }
  | { kind: 'hold'; cruiseAltitude?: number }

export type BanditAggroState = 'idle' | 'alerted' | 'provoked' | 'returning'

/**
 * Evaluates whether a candidate mount is a valid hostile target for an attacking NPC's melee weapon sweep.
 * Fail-closed policy:
 * - Own mount, dead, or disposed mounts are excluded.
 * - Mount with NPC rider: hostile via combatAllegiancesHostile and combatTargetAllowed.
 * - Mount with Player rider: requires attacker hostileToPlayer, player targetable/alive, and combatTargetAllowed.
 * - Riderless mount: requires verifiable combatOwner:
 *   - Player-owned: requires attacker hostileToPlayer, player targetable/alive, and combatTargetAllowed.
 *   - Evaluated via combatAllegiancesHostile against owner's faction and combatOwnership.
 * - Truly unowned/neutral scene mounts (no rider and no combatOwner) are strictly excluded.
 */
export function isHostileCombatMount(attacker: NPC, mount: Mount, player?: Player): boolean {
  if (!mount || mount.dead || mount.disposed || mount === attacker.mount) return false

  if (mount.riderNpc) {
    if (mount.riderNpc === attacker) return false
    if (!combatAllegiancesHostile(attacker, mount.riderNpc)) return false
    if (attacker.combatTargetAllowed?.(mount.riderNpc) === false) return false
    return true
  }

  if (mount.riderPlayer) {
    if (!attacker.hostileToPlayer) return false
    if (player && (!player.targetable || player.dead)) return false
    if (player && attacker.combatTargetAllowed?.(player) === false) return false
    return true
  }

  if (mount.combatOwner) {
    if (mount.combatOwner.actorType === 'player') {
      if (!attacker.hostileToPlayer) return false
      if (player && (!player.targetable || player.dead)) return false
      if (player && attacker.combatTargetAllowed?.(player) === false) return false
    }
    return combatAllegiancesHostile(attacker, {
      faction: mount.combatOwner.allegiance,
      combatOwnership: mount.combatOwner.ownership,
    })
  }

  return false
}

const RANGED_AIM_LIFT_PER_METER_SQ = 0.015
const PROJECTILE_GRAVITY = 9.8
const NPC_FALLBACK_PROJECTILE_SPEED = 20.0

const CHASE_SPEED      = INFANTRY_MOVE_SPEED
const ELEVATED_FIRE_POST_REFRESH_SECONDS = 0.4
const FORMATION_MOVE_SPEED = CHASE_SPEED
const PATROL_SPEED     = 2.2
const AI_ATTACK_GAP    = 0.35
const MELEE_CONTACT_MARGIN = 0.2
const MELEE_MISS_APPROACH_STEP = 0.3
const RESPAWN_TIME     = 10.0

const NPC_FOOT_OBSTACLE_RADIUS = 0.5
const NPC_FOOT_OBSTACLE_HEIGHT = 2.3
const NPC_MOUNTED_OBSTACLE_RADIUS = 1.0
/** Riders advance past an A* waypoint within this radius; several mounts
 * cannot all squeeze into the default sub-cell radius of one shared cell. */
const NPC_MOUNTED_PATH_ARRIVAL = 3.0
const NPC_MOUNTED_OBSTACLE_HEIGHT = 2.6
const NPC_DETOUR_FOOT_LOOKAHEAD = 5.0
const NPC_DETOUR_MOUNTED_LOOKAHEAD = 8.0
const NPC_DETOUR_STUCK_SECONDS = 0.75
const NPC_DETOUR_FOOT_PROGRESS_DISTANCE = 0.25
const NPC_DETOUR_MOUNTED_PROGRESS_DISTANCE = 0.45
const NPC_RANGED_VISIBLE_TARGET_HOLD_FRAMES = 24
/** Frames a blocked archer waits for the worker to name another target before searching himself. */
const NPC_RANGED_SCAN_MAX_WAITS = 3
/** A blocked melee pursuit first takes a hostile it can walk straight to within this reach. */
const NPC_ADJACENT_RETARGET_RANGE = 8
/** Grid buckets hold frame-start positions; search this much wider so a body that just crossed a cell is not missed. */
const PRIORITY_SEARCH_MARGIN = 2
/** Same-floor tolerance; anyone higher or lower than this is the layered route's problem. */
const NPC_ADJACENT_RETARGET_MAX_RISE = 1.2
/** Chase frames between adjacent scans while a blocked pursuit keeps hacking a structure. */
const NPC_ADJACENT_RETARGET_INTERVAL_FRAMES = 12
const RANGED_TRAJECTORY_SEGMENT_LENGTH = 3.0
const RANGED_TRAJECTORY_MAX_SEGMENTS = 16
export const RANGED_AI_LAUNCH_HEIGHT = 1.25
const RANGED_AI_TARGET_HEIGHT = 1.4

let cachedSiegeRampSource: readonly ObstacleData[] | null = null
let cachedSiegeRampRevision = -1
let cachedSiegeRampCount = -1
const cachedSiegeRamps: ObstacleData[] = []

function getCachedSiegeRampObstacles(obstacles: readonly ObstacleData[]): readonly ObstacleData[] {
  const rev = obstacleTopologyRevision(obstacles)
  if (cachedSiegeRampSource === obstacles && cachedSiegeRampRevision === rev && cachedSiegeRampCount === obstacles.length) {
    return cachedSiegeRamps
  }
  cachedSiegeRampSource = obstacles
  cachedSiegeRampRevision = rev
  cachedSiegeRampCount = obstacles.length
  cachedSiegeRamps.length = 0
  for (let i = 0; i < obstacles.length; i++) {
    if (obstacles[i].damageable?.kind === 'siege_ramp') cachedSiegeRamps.push(obstacles[i])
  }
  return cachedSiegeRamps
}

export const NPC_SEPARATION_RADIUS = 1.2
/** Seat speed² (m²/s²) above which a battle-formation seat counts as marching. */
const BATTLE_SEAT_MARCHING_SQ = .15 * .15
/** How hard a marching soldier closes the gap to his seat (1/s): 2 halves the gap in about a third of a second. */
const BATTLE_SEAT_GAIN = 2
/** Turn rates (rad/s) of marching battle-formation soldiers. */
const BATTLE_FOOT_TURN_RATE = 5
const BATTLE_RIDER_TURN_RATE = 2.5
/** A formation archer shoots only within this distance (m, squared) of his seat. */
const BATTLE_RANGED_SEAT_LEASH_SQ = 2.5 * 2.5
export const NPC_NEIGHBOR_QUERY_RADIUS = 2.0

/** Spawn point (on the terrain unless placed on a floor) and the two patrol points beside it. */
function npcSpawnWaypoints(x: number, z: number, y?: number): THREE.Vector3[] {
  return [new THREE.Vector3(x, y ?? getTerrainHeight(x, z), z),
    new THREE.Vector3(x - 10, getTerrainHeight(x - 10, z - 8), z - 8),
    new THREE.Vector3(x + 8, getTerrainHeight(x + 8, z - 12), z - 12)]
}

export function computeDeterministicPhase(spawnX: number, spawnZ: number, name: string): number {
  let hash = 2166136261 >>> 0
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  const xInt = Math.round(spawnX * 100) | 0
  const zInt = Math.round(spawnZ * 100) | 0
  hash ^= xInt
  hash = Math.imul(hash, 16777619) >>> 0
  hash ^= zInt
  hash = Math.imul(hash, 16777619) >>> 0
  return (hash >>> 0) / 4294967296
}

interface CombatEquipmentSnapshot {
  tier: UnitTier
  squadId?: SquadId
  presetId?: UnitPresetId
  meleeWeaponId: string | null
  meleeDamageOverride: number | undefined
  rangedWeaponId: string | undefined
  rangedDamage: number
  shieldId: string | null
  ammo: number
  rangedActive: boolean
}

/** Every rank-0 target lies within `topPriorityRange`; `ranksBeyond` is false when nothing farther ranks at all. */
export interface CombatTargetPriorityReach {
  readonly topPriorityRange: number
  readonly ranksBeyond: boolean
}

/** Co-op: the serializable construction arguments a peer needs to build the same-looking actor. */
export interface NpcNetworkDescriptor {
  x: number
  z: number
  y?: number
  faction: Faction
  characterFaction: CharacterFaction
  aiType: AIType
  name: string
  tier: UnitTier
  cavalry?: boolean
  loadout?: UnitLoadout
  presetId?: UnitPresetId
  squadId?: SquadId
  combatantId?: string
  visualAssetId?: HeroAssetId
  combatProfileId?: HeroCombatProfileId
  specialCombatProfile?: 'maki-ranger'
  townCategory?: 'civilian'
  civilianStyle?: CharacterFaction
  townCombatRole?: 'merchant'
  characterTier?: CharacterTier
  heroArchetype?: HeroArchetype
}

/** Co-op: one peer-owned presentation frame (already smoothed by the caller). */
export interface NpcPuppetFrame {
  x: number
  y: number
  z: number
  yaw: number
  speed: number
  action: CombatAction
  ranged: boolean
  shieldRaised: boolean
  sprinting: boolean
  draw: number
  hp: number
  dead: boolean
  /** The peer's battle-formation shield pose (testudo roof, crouched front rank), held while the shield is raised. */
  shieldPose?: BattleShieldPose | null
  /** Players only: weapon/shield put away; undefined keeps the NPC's own equipment visibility. */
  meleeStowed?: boolean
  shieldStowed?: boolean
  /** Town civilians only: the peer's copy has taken up its weapons; undefined keeps this mirror's own state. */
  townArmed?: boolean
  /** The peer's held shield is broken; undefined keeps this mirror's own shield state. */
  shieldBroken?: boolean
}

/** Bumped at every NPC simulation entry; scopes `blockerMemo` to one actor update. */
let blockerQuerySerial = 0
const blockerMemo = {
  npc: null as object | null, serial: -1, obstacles: null as object | null, revision: -1, speed: 0, mountedHigh: false,
  ox: 0, oy: 0, oz: 0, tx: 0, ty: 0, tz: 0, value: null as ObstacleData | null,
}

export class NPC {
  private offFrustumVisualSleep = false
  /** This far body is drawn from a shared pose; its own meshes are out of the scene. */
  farCrowdDrawn = false
  private mountedOrbitActive = false
  private mountedBowCircling = false
  private readonly mountedBowAim = { yaw: 0, pitch: 0 }
  private cavalryPassthroughTimer = 0
  private readonly cavalryContactPoint = new THREE.Vector3()
  private static readonly _cavalryCandidates: NPC[] = []
  private static readonly _cavalrySweepTargets: PhysicalCombatTarget[] = []
  private static readonly _cavalryHostileMounts: Mount[] = []
  readonly pendingFall = new FallingRider()
  /** Drops a corpse whose support (a siege ramp, a walkway) was removed under it. */
  private readonly corpseSupport = new CorpseSupportWatch()
  private fallContext: CombatDamageContext | undefined
  private readonly eaglePilot = new EagleFlightAI()
  private readonly eagleNeighbors: THREE.Vector3[] = []
  /** Other airborne eagles by live reference, for the shared take-off/landing column check. */
  private readonly eagleTraffic: EagleTraffic[] = []
  private readonly eagleTargets: PhysicalCombatTarget[] = []
  private readonly eagleNpcCandidates: NPC[] = []
  private readonly eagleGoal = new THREE.Vector3()
  private readonly eagleAnchor = new THREE.Vector3()
  private eagleAnchorSet = false
  private eagleFlightOrder: NpcEagleFlightOrder | null = null
  /** Owner opt-in: this rider's eagle takes off on the spot and lands vertically on its assigned pad. */
  eagleVerticalFlight = false
  private readonly eagleCommand: EagleFlightCommand = { kind: 'cruise', destination: this.eagleGoal }
  private readonly eagleTargetVelocity = new THREE.Vector3()
  private readonly eagleLastTargetPosition = new THREE.Vector3()
  private eagleLastTarget: NPC | Player | undefined
  private readonly eagleMountNeighbors: Mount[] = []
  private readonly eagleNeighborPoints: THREE.Vector3[] = []

  get eagleTactic(): EagleTactic | null { return this.eaglePilot.tactic }
  setEagleCruiseAltitude(altitude: number): void { this.eaglePilot.setCruiseAltitude(altitude) }
  /** A retiring actor releases only its own references, never another owner's target. */
  releaseCombatTarget(target: NPC): void {
    if (this.missionCombatTarget === target) this.setMissionCombatTarget(undefined)
    if (this._cachedTargetNpc === target) {
      this._cachedTargetNpc = null
      this._targetAcquisitionInitialized = false
      this._rangedVisibleTargetHoldFrames = 0
    }
    if (this.eagleLastTarget === target) this.eagleLastTarget = undefined
  }
  setEagleFlightOrder(order: NpcEagleFlightOrder | null): void {
    this.eagleFlightOrder = order && 'target' in order ? { ...order, target: order.target.clone() } : order
    if (order?.cruiseAltitude !== undefined) this.eaglePilot.setCruiseAltitude(order.cruiseAltitude)
    this.eaglePilot.reset()
    this.eagleAnchorSet = false
  }
  private fallObstacles: ObstacleData[] = []
  get isFalling(): boolean { return this.pendingFall.active }
  get fallSnapshot(): FallingRiderSnapshot | undefined { return this.pendingFall.active ? this.pendingFall.snapshot() : undefined }
  restorePendingFall(value: FallingRiderSnapshot): void { this.pendingFall.restore(value) }
  private static nextCombatantSerial = 1

  // Visuals
  group: THREE.Group
  characterVisualGroup: THREE.Group
  private _faction: Faction
  get faction(): Faction { return this._faction }
  readonly characterFaction: CharacterFaction
  private _aiType: AIType
  get aiType(): AIType { return this._aiType }
  readonly name: string
  private _tier: UnitTier
  get tier(): UnitTier { return this._tier }
  readonly visualAssetId?: HeroAssetId
  readonly combatProfileId?: HeroCombatProfileId
  readonly specialCombatProfile?: 'maki-ranger'
  presetId?: UnitPresetId
  private _squadId?: SquadId
  get squadId(): SquadId | undefined { return this._squadId }
  /** Command membership changes independently of weapons, HP and mount state. */
  setCommandSquad(squadId: SquadId | undefined): void { this._squadId = squadId }
  combatOwnership?: import('../combat/CombatFaction').CombatOwnership
  readonly combatantId: string
  private readonly combatEvents: CombatEventSinkStack
  private get combatEventSink(): CombatEventSink | undefined { return this.combatEvents.current }

  /** Borrowed ownership replaces routing for its lifetime without subscribing a second listener. */
  bindCombatEventSink(sink: CombatEventSink): () => void { return this.combatEvents.bind(sink) }

  private _meleeDamageOverride: number | undefined
  get meleeDamage(): number {
    if (this.duelUnarmed) return UNARMED_DAMAGE
    const damage = this._meleeDamageOverride ?? WEAPONS[this.meleeWeaponId ?? '']?.damageMax ?? 20
    return this.personalSkills ? Math.round(damage * this.personalMeleeMultiplier()) : damage
  }
  set meleeDamage(value: number) { this._meleeDamageOverride = value }
  private _rangedDamage: number
  get rangedDamage(): number {
    return this.personalSkills ? Math.round(this._rangedDamage * skillDamageMultiplier(this.personalSkills.ranged.level)) : this._rangedDamage
  }
  /**
   * Private-squad member's combat skills (#630), read when it attacks: the Player's damage, HP,
   * Blocking and Armor Break formulas. Every other NPC leaves this unset.
   */
  personalSkills?: SkillState
  private personalSkillBaseMaxHp?: number
  private personalMeleeMultiplier(): number {
    const weapon = WEAPONS[this.meleeWeaponId ?? '']
    if (!weapon) return unarmedSkillDamageMultiplier(this.personalSkills!.unarmed.level)
    return skillDamageMultiplier(this.personalSkills![resolveMeleeSkillId(weapon, this.hasActiveShield)].level)
  }
  /** Mount charges and Xongkoro talons train and scale with Mounted Impact. */
  personalMountedImpactMultiplier(): number {
    return this.personalSkills ? skillDamageMultiplier(this.personalSkills.mountedImpact.level) : 1
  }
  /** Spawn and HR upgrades: max HP gains the skill bonus while damage already taken stays taken. */
  applyPersonalSkills(skills: SkillState): void {
    this.personalSkills = skills
    const base = this.personalSkillBaseMaxHp ??= this._maxHp
    const maxHp = base + skillHpBonus(skills)
    if (maxHp === this._maxHp) return
    const lost = this._maxHp - this.currentHp
    this._maxHp = maxHp
    if (!this.dead) this.currentHp = Math.max(1, Math.min(maxHp, maxHp - lost))
  }
  private _generatedAsCavalry: boolean
  get generatedAsCavalry(): boolean { return this._generatedAsCavalry }
  public mount: Mount | null = null
  public meleeAttackRadius = 1.8
  public isUsingLance = false
  /** What this actor has selected, and what it really holds. They differ only while a selected item's model is loading. */
  private selectedMeleeWeaponId: string | null = 'steel_sword'
  private heldMeleeWeaponId: string | null = 'steel_sword'
  private equipmentDisposed = false
  get meleeWeaponId(): string | null { return this.heldMeleeWeaponId }
  set meleeWeaponId(id: string | null) {
    if (this.selectedMeleeWeaponId && this.selectedMeleeWeaponId !== id) {
      releaseEquipmentDemand(this.selectedMeleeWeaponId, this)
    }
    this.selectedMeleeWeaponId = id
    // A disposed NPC has released all demand and must never re-acquire it.
    const demandOwner = this.equipmentDisposed ? undefined : this
    if (id && demandOwner) acquireEquipmentDemand(id, demandOwner)
    this.heldMeleeWeaponId = resolveEquipmentSlot(id, this.heldMeleeWeaponId, demandOwner)
  }
  public rangedWeaponId?: string
  public loadout?: UnitLoadout
  private originalCombatEquipment: CombatEquipmentSnapshot | null = null
  private careerRangedAmmo?: number
  private get equipmentRequiredForCombat(): boolean { return Boolean(this.loadout) || this.combatOwnership === 'player-personal' || this.townCategory === 'civilian' }
  public tacticalOrder: TacticalOrder = DEFAULT_TACTICAL_ORDER
  /** Mission transport owns movement while combat still uses this world-space root. */
  siegeTransport: string | null = null
  siegeTransportSpeed = 0
  siegeRampPassenger = false
  siegeEvacuation: THREE.Vector3 | null = null
  siegeBypassTarget: THREE.Vector3 | null = null
  townSiegeGateId: import('../town/TownLayout').TownGateId | null = null
  campaignEntranceId: string | null = null
  campaignBreachCompleted = false
  private readonly rampartDuty = new RampartDuty()
  get isTownRampartGarrisonActive(): boolean { return this.rampartDuty.isTownActive(this) }
  get isMountedTownRampartGarrisonEnabled(): boolean { return this.rampartDuty.isMountedTownEnabled }
  activateTownRampartGarrison(order: 'defend' | 'attack' = 'defend', allowMounted = false): void {
    this.setTacticalOrder(order)
    this.rampartDuty.activateTown(allowMounted)
  }
  get alertRange(): number { return this.isTownRampartGarrisonActive ? this.maxRangedAttackDistance : DETECTION_RADIUS }
  private battlefieldEngagementRangeSq: number | null = null

  /** Game opts formal battle actors in once, including newly spawned/restored waves. */
  enableBattlefieldEngagement(): void {
    const side = this.playableWorldBound * 2
    this.battlefieldEngagementRangeSq = side * side * 2
  }

  private _isTargetWithinEngagementRange(position: THREE.Vector3, chasing: boolean): boolean {
    return isWithinEngagementRange(this, this.battlefieldEngagementRangeSq,
      Boolean(this.encounterOrigin) || Boolean(this.mount?.isFlyingMount), position, chasing)
  }
  get isOutpostRampartGarrisonActive(): boolean { return this.rampartDuty.isOutpostActive }
  activateOutpostRampartGarrison(order: 'defend' | 'attack' = 'defend'): void {
    this.setTacticalOrder(order)
    this.rampartDuty.activateOutpost()
  }
  releaseOutpostRampartGarrison(): void { this.rampartDuty.release() }
  private rampartThreat: ObstacleData | null = null
  private rampartScanFrames = 0
  private _rampartScanStaggered = false
  private readonly obstacleLocalToWorld = new THREE.Matrix4()
  get holdsRampartPosition(): boolean { return this.rampartDuty.holdsPosition(this) }

  get holdsRampartFirePosition(): boolean {
    return this.aiType === AIType.RANGED && this.rampartDuty.holdsFirePosition(this)
  }
  get standsOnOutpostRampart(): boolean {
    const nav = this._activeNavigationWorld?.outpostNav
    return Boolean(nav && isRampartLayer(nav.getNavLayer(this.combatPosition)))
  }

  private formationTarget: FormationTarget | null = null
  private followTarget: NPC | Player | null = null
  private followSlotIndex = -1
  private followLocalOffset = new THREE.Vector3()
  private readonly followSmoothedLeaderPosition = new THREE.Vector3()
  private followSmoothedLeaderYaw = 0
  private followCombatActive = false
  private followNavigationActive = false
  private followNavigationCheckRemaining = 0
  private followGoalSyncRemaining = 0
  private readonly followNavigationGoal = new THREE.Vector3()

  get meleeCombatKind(): 'sword' | 'lance' {
    const w = this.meleeWeaponId ? WEAPONS[this.meleeWeaponId] : null
    return w?.combatKind === 'lance' || this.isUsingLance ? 'lance' : 'sword'
  }

  get rangedCombatKind(): 'bow' | 'javelin' | null {
    const weapon = this.rangedWeaponId ? WEAPONS[this.rangedWeaponId] : undefined
    return getRangedCombatKind(weapon)
  }

  get hasActiveRangedWeapon(): boolean {
    return this.rangedActive && Boolean(this.rangedWeaponId) && this.arrows > 0
  }

  /** Ownership stays in shieldId; ranged recovery keeps both hands free until it finishes. */
  get hasActiveShield(): boolean {
    return Boolean(this.shieldId) && !this.rangedActive && (this.townCategory !== 'civilian' || this.townArmed)
  }

  /** Formation rank. A broken shield does not hold the front. */
  get shieldActive(): boolean {
    return this.hasActiveShield && !this.shield.shieldBroken
  }

  /** Formation rank. A drawn bow stays with the archers; melee joins the shield ranks. */
  get formationRanged(): boolean {
    return Boolean(this.rangedWeaponId) && this.rangedActive
  }

  get combatAmmo(): number { return this.arrows }
  get combatAmmoCapacity(): number { return this.rangedWeaponId ? 30 : 0 }

  /** Restores saved ammunition after selecting a runtime loadout, without changing its canonical equipment. */
  restoreCombatAmmo(ammo: number): void {
    this._cancelEquipmentCombatState()
    this.arrows = this.rangedWeaponId && Number.isFinite(ammo) ? Math.max(0, Math.floor(ammo)) : 0
    this.rangedActive = Boolean(this.rangedWeaponId) && this.arrows > 0
    this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    this.bowPivot.visible = this.hasActiveRangedWeapon
    this._refreshActiveShield()
    if (this.townCategory === 'civilian' && !this.townArmed) {
      this.swordPivot.visible = this.bowPivot.visible = this.shieldPivot.visible = false
    }
  }

  get staminaValue(): number { return this.stamina }
  restoreCombatStamina(value: number): void { this.stamina = Math.max(0, Math.min(MAX_STAMINA, value)) }
  get staminaRatio(): number { return this.stamina / MAX_STAMINA }
  get sprinting(): boolean { return this.isSprinting }
  get currentLod(): number { return this.equipmentVisualLOD.currentLevel }

  get activeCombatKind(): WeaponCombatKind | null {
    if (this.hasActiveRangedWeapon && this.rangedCombatKind) {
      return this.rangedCombatKind
    }
    return this.meleeCombatKind
  }

  get maxRangedAttackDistance(): number {
    const range = getNpcRangedAttackRange(this.rangedCombatKind, this.isMounted, this.combatProfileId, this.mount?.type, this.rangedWeaponId)
    if (!this.rangedCombatKind) return range
    const post = this.elevatedFirePost && this.rangedCombatKind === 'bow' ? COMBAT_BALANCE.elevatedBowRangeMultiplier : 1
    return range * post * activeWeather().rangedRangeMultiplier
  }

  /** On a wall walk, watchtower or Outpost rampart; refreshed a few times a second from the navigation layers. */
  private elevatedFirePost = false
  private elevatedFirePostTimer = 0

  private _refreshElevatedFirePost(dt: number, navigationWorld: NavigationWorld | null): void {
    if (this.rangedCombatKind !== 'bow' || !navigationWorld || this.mount?.isFlyingMount) { this.elevatedFirePost = false; return }
    this.elevatedFirePostTimer -= dt
    if (this.elevatedFirePostTimer > 0) return
    this.elevatedFirePostTimer = ELEVATED_FIRE_POST_REFRESH_SECONDS
    this.elevatedFirePost = navigationWorld.isElevatedFirePost(this.combatPosition)
  }

  get rangedProjectileSpeed(): number {
    const weapon = this.rangedWeaponId ? WEAPONS[this.rangedWeaponId] : undefined
    return weapon?.arrowSpeedMax ?? NPC_FALLBACK_PROJECTILE_SPEED
  }

  private readonly eagleBallisticIntercept = new BallisticIntercept()
  private readonly eagleRangedOrigin = new THREE.Vector3()
  private readonly eagleRangedAim = new THREE.Vector3()
  private readonly eagleRangedTarget = new THREE.Vector3()
  private readonly eagleRangedVelocity = new THREE.Vector3()
  private readonly eagleRangedCandidates: NPC[] = []
  private eagleShotCheckRemaining = 0
  private eagleShotClear = false

  private bodyMesh: THREE.Group
  private headMesh: THREE.Mesh
  private rig: CharacterRig
  private externalPelvisHeight = 0
  private animator: CharacterCombatAnimator

  private swordPivot: THREE.Group
  private swordGripPivot: THREE.Group
  private readonly swordTipLocal = new THREE.Vector3(0, 1.04, 0)
  private bowPivot: THREE.Group
  private bowGripPivot: THREE.Group
  private bowVisual?: CharacterBowVisual
  private shieldPivot: THREE.Group
  readonly shield = new ShieldState(() => this.hasActiveShield)
  shieldCollider!: ShieldCollider
  readonly weaponSweep = new WeaponSweep()
  combatMountGrid: SpatialGrid<Mount> | null = null
  private readonly combatMountCandidates: Mount[] = []
  bodyHitNodes: THREE.Object3D[] = []
  headHitNode?: THREE.Object3D
  private readonly sweepGrip = new THREE.Vector3()
  private rangedTargetHeightOffset = 0
  private selectedShieldId: string | null = null
  private heldShieldId: string | null = null
  get shieldId(): string | null { return this.heldShieldId }
  /** The shield this actor was given, whether or not its model has arrived yet. */
  get requestedShieldId(): string | null { return this.selectedShieldId }
  set shieldId(id: string | null) {
    if (this.selectedShieldId && this.selectedShieldId !== id) {
      releaseEquipmentDemand(this.selectedShieldId, this)
    }
    this.selectedShieldId = id
    const demandOwner = this.equipmentDisposed ? undefined : this
    if (id && demandOwner) acquireEquipmentDemand(id, demandOwner)
    this.heldShieldId = resolveEquipmentSlot(id, this.heldShieldId, demandOwner)
  }
  readonly equipmentVisualLOD = new EquipmentVisualLODController()
  private builtShieldId: string | null | undefined = undefined

  private _maxHp: number
  get maxHp(): number { return this._maxHp }
  private _characterTier: CharacterTier
  readonly heroArchetype?: HeroArchetype
  get characterTier(): CharacterTier { return this._characterTier }
  get characterIdentity(): CharacterIdentity {
    return { characterFaction: this.characterFaction, characterTier: this.characterTier, heroArchetype: this.heroArchetype,
      visualAssetId: this.visualAssetId, combatProfileId: this.combatProfileId, specialCombatProfile: this.specialCombatProfile }
  }
  private originalOrdinaryTier?: 1 | 2 | 3
  private currentHp: number

  private state: AIState = AIState.IDLE
  private encounterOrigin: THREE.Vector3 | null = null
  private encounterAggro: BanditAggroState = 'alerted'
  private playerHitFocus = 0
  private encounterLeash = Infinity
  private alertTimer = 0
  private attackTimer = 0
  private attackHitProcessed = false
  private meleeApproachLimit = Infinity
  private meleeApproachTarget: Player | NPC | null = null
  private meleeApproachMounted = false
  private meleeApproachTargetMounted = false
  public pendingLanceChargeSpeed = 0

  private respawnTimer = 0
  private readonly deathFade = new DeathFadeController(true)
  /** A corpse's weapon, shield and bow lie on the ground instead of in its hands. */
  private readonly heldDrop = new HeldItemDrop()
  /** Empty frame in the shield pivot that arrows stuck in the shield ride. */
  private readonly shieldModelFrame = new THREE.Group()
  public respawnEnabled = true
  public readonly aimCollider: THREE.Mesh
  public readonly onDeathCallbacks: Array<(npc: NPC) => void> = []
  public readonly onRespawnCallbacks: Array<(npc: NPC) => void> = []

  private spawnX: number
  private spawnZ: number
  private waypoints: THREE.Vector3[] = []
  private currentWaypointIdx = 0

  private arrows: number = 0
  private rangedActive = false
  private stamina = MAX_STAMINA
  private isSprinting = false
  private chargeSprintLatched = false
  private bowArrowReleased = false
  private velY = 0
  private onGround = false
  private visualMovementSpeed = 0

  // ── Reusable temporary vectors (P-1: avoid per-frame GC pressure) ──
  private readonly _tmpMoveDir = new THREE.Vector3()
  private readonly _tmpSep = new THREE.Vector3()
  private readonly _tmpPush = new THREE.Vector3()
  private readonly _tmpRangedOrigin = new THREE.Vector3()
  private readonly _tmpRangedTarget = new THREE.Vector3()
  private readonly pendingPilumTarget = new THREE.Vector3()
  private readonly _tmpRangedDirection = new THREE.Vector3()
  private readonly _tmpWeaponTip = new THREE.Vector3()
  private readonly _tmpPelvisWorld = new THREE.Vector3()
  private readonly _tmpFacing = new THREE.Vector3()
  private readonly _tmpToTarget = new THREE.Vector3()
  private readonly _tmpPreviousPosition = new THREE.Vector3()
  private readonly _tmpPatrolDir = new THREE.Vector3()
  private readonly _tmpFaceDir = new THREE.Vector3()
  private readonly _tmpDismountPosition = new THREE.Vector3()
  private readonly _tmpTargetPosition = new THREE.Vector3()
  private readonly _meleeTargetSupportPosition = new THREE.Vector3()
  private readonly _liveTargetInfo: { position: THREE.Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC } = {
    position: new THREE.Vector3(),
    isDead: false,
    isPlayer: false,
    npc: undefined,
  }
  private _cachedTargetIsPlayer: boolean = false
  private _cachedTargetNpc: NPC | null = null
  private _targetAcquisitionInitialized: boolean = false
  private readonly targetReacquire = new TargetReacquireSchedule()
  private _initialStaggerPhase: number
  private readonly _detourWaypoint = new THREE.Vector3()
  private readonly _detourProgressAnchor = new THREE.Vector3()
  private _detourActive = false
  private _detourObstacle: ObstacleData | null = null
  private _detourSide: ObstacleDetourSide = 1
  private _detourStuckElapsed = 0
  private readonly _friendlyBypass = new FriendlyMovementBypass()
  private readonly _bypassSample = new THREE.Vector3()
  private readonly _bypassSegmentClear = (from: THREE.Vector3, to: THREE.Vector3): boolean => {
    const obstacles = this.fallObstacles
    const radius = this._movementObstacleRadius() + .2, height = this._movementObstacleHeight()
    const steps = Math.max(1, Math.ceil(from.distanceTo(to) / .35))
    let lastY = getTerrainHeight(from.x, from.z)
    for (let i = 0; i <= steps; i++) {
      const p = this._bypassSample.copy(from).lerp(to, i / steps)
      if (Math.abs(p.x) > this.playableWorldBound || Math.abs(p.z) > this.playableWorldBound) return false
      const y = getTerrainHeight(p.x, p.z)
      if (Math.abs(y - lastY) > .4) return false
      lastY = y; p.y = y
      // Keep all special surfaces (including siege platforms) with their own navigator.
      for (const obstacle of getLocalCollisionObstacles(obstacles, p.x, p.z, radius)) {
        if (obstacle.physicalPassable) continue
        if (obstacle.walkSurface && getWalkRampHeight(obstacle.walkSurface, p.x, p.z) !== null) return false
        const b = obstacle.box
        if (b.max.y > y + .15 && b.min.y < y + height && p.x > b.min.x - radius && p.x < b.max.x + radius
          && p.z > b.min.z - radius && p.z < b.max.z + radius) return false
      }
      const grid = this._activeNavigationWorld?.grid, cell = grid?.worldToCell(p)
      if (grid && (!cell || grid.isBlocked(cell))) return false
    }
    return true
  }
  private readonly _navigationPath = new NavigationPathFollower()
  private readonly _layeredNavigationRoute = new LayeredNavigationRoute(this._navigationPath)
  private readonly _chaseNavigation: { route: NavigationRouteKind; step: LayeredNavigationStep | null } = { route: 'direct', step: null }
  private readonly _gateDamageAllowed = (obstacle: ObstacleData): boolean => this._isAttackableObstacle(obstacle)
  private readonly _tmpNavigationTarget = new THREE.Vector3()
  private _activeNavigationWorld: NavigationWorld | null = null

  // Temporary destructible blocker target. NPCs never scan for structures;
  // they only react to the first blocker on the route to their human target.
  private _siegeTargetObstacle: ObstacleData | null = null
  /** Urgent mission travel: sprint to the destination, defending immediate contact without abandoning the order. */
  missionMovement = false
  /** Siege attackers may answer aircraft while retaining their assigned march. */
  missionAerialDefense = false
  /** Seat in a player battle formation (testudo / wedge); any other order clears it. */
  battleFormation: BattleFormationSeatState | null = null
  private _battleScanFrames = 0
  private _battleTargetNpc: NPC | null = null
  private _battleTargetPlayer = false
  /** undefined uses normal AI; null holds fire; an actor restricts mission combat to that target. */
  private missionCombatTarget: NPC | Player | null | undefined = undefined
  /** Town duty policy: false rejects, 'defend' accepts without pursuit, true retains normal combat. */
  combatTargetAllowed?: (target: NPC | Player) => boolean | 'defend'
  /** Mission-owned priority; null excludes a target without changing allegiance. */
  combatTargetPriority?: (target: NPC | Player) => number | null
  /** Where combatTargetPriority can currently rank a target, so acquisition need not rank the whole
   * army; null when it promises nothing. Set and cleared together with combatTargetPriority. */
  combatTargetPriorityReach?: () => CombatTargetPriorityReach | null
  private priorityCombatTarget: NPC | Player | null = null
  private layeredCombatMovement = false
  private readonly pursuitBlockedTargets = new PursuitBlockList<NPC | Player>()
  private _pursuitTargetAllowed(target: NPC | Player): boolean {
    if (this.combatTargetPriority?.(target) === null) return false
    return this.pursuitBlockedTargets.allows(target, this.combatPosition, this._activeNavigationWorld)
  }
  private _deferUnreachableTarget(target: NPC | Player): void {
    const world = this._activeNavigationWorld
    if (!world) return
    this.pursuitBlockedTargets.defer(target, this.combatPosition, world)
  }
  setMissionCombatTarget(target: NPC | Player | null | undefined): void {
    if (this.missionCombatTarget === target) return
    this.pursuitBlockedTargets.clear()
    this.missionCombatTarget = target
    this._targetAcquisitionInitialized = false
    this._cachedTargetIsPlayer = false
    this._cachedTargetNpc = null
    this._rangedVisibleTargetHoldFrames = 0
    this._clearNavigationPath()
    this._clearObstacleDetour()
    this._clearSiegeFallback()
  }
  private assignedSiegeObstacle: ObstacleData | null = null
  get siegeObstacle(): ObstacleData | null { return this.assignedSiegeObstacle }
  get hasTacticalCombatPriority(): boolean {
    const target = this.priorityCombatTarget
    return Boolean(target && !target.dead && this.combatTargetPriority?.(target) === 0)
  }
  get hasSiegeObstacle(): boolean {
    return this._isAttackableObstacle(this.assignedSiegeObstacle) && !this.hasTacticalCombatPriority
  }
  clearFollowTarget(): void {
    this.followTarget = null
    this.followSlotIndex = -1
    this.followCombatActive = false
    this._resetFollowNavigation()
    this._friendlyBypass.clear()
  }
  assignSiegeObstacle(obstacle: ObstacleData | null): void {
    if (this.assignedSiegeObstacle === obstacle) return
    this.assignedSiegeObstacle = obstacle
    this._clearNavigationPath(); this._clearSiegeFallback()
    if (obstacle) { this._siegeTargetObstacle = obstacle; this.state = AIState.CHASE }
  }
  private readonly _tmpSiegeTarget = new THREE.Vector3()
  private readonly _tmpSiegeCandidateCenter = new THREE.Vector3()
  private readonly _tmpRangedLosTarget = new THREE.Vector3()
  private readonly _tmpRangedArcPrevious = new THREE.Vector3()
  private readonly _tmpRangedArcPoint = new THREE.Vector3()
  private readonly _rangedPathBounds = new THREE.Box3()
  private readonly _rangedPathObstacles: ObstacleData[] = []
  /** Simulation seconds for short-lived ranged sight reuse (marching contact, rampart shot). */
  private _sightClock = 0
  private readonly _missionSight = new RangedSightReuse()
  private readonly _rampartSight = new RangedSightReuse()
  private readonly _rampartThreatSight = new RangedSightReuse()
  private readonly _attackSight = new RangedSightReuse()
  private readonly _chaseBlockerReuse = new RangedValueReuse<ObstacleData | null>()
  private _chaseRangedScanFrames = 0
  private _chaseRangedScanWaits = 0
  private _adjacentRetargetFrames = 0
  private readonly _adjacentRetargetCandidates: NPC[] = []
  private _chaseRangedScanStaggered = false
  private _lastControlledDirX = 0
  private _lastControlledDirZ = 0
  private _lastControlledSpeed = 0
  private readonly _offscreenSiegeCadence = new FarAnimationCadence()
  /** Seconds saved up since this actor last ran its update. */
  private _savedStepSeconds = 0
  private _sightReuseScale = 1
  private _outerSiegeTierSafeFrames = 0
  private readonly _rampScanCandidates: ObstacleData[] = []
  private readonly _rampScanDistances: number[] = []
  private readonly _rampScanOrder: number[] = []
  private readonly _rangedTargetCandidates: NPC[] = []
  private readonly _rangedTargetEligible: NPC[] = []
  private readonly _rangedTargetEligibleDistSq: number[] = []
  private readonly _rangedTargetEligibleOrder: number[] = []
  private _rangedVisibleTargetHoldFrames = 0

  private static readonly _UP = new THREE.Vector3(0, 1, 0)

  get hp(): number { return this.currentHp }
  get hpRatio(): number { return Math.max(0, this.currentHp / this.maxHp) }
  get currentState(): AIState { return this.state }
  get dead(): boolean { return this.state === AIState.DEAD }
  /** Completion comes from the death update, never normal visibility or visual LOD. */
  get deathPresentationComplete(): boolean {
    return this.dead && this.deathFade.completed && (this.rig.animation?.isDeathSettled?.() ?? true)
  }
  /** Presentation-only node for directional stagger and the death turn; the gameplay root never rotates. */
  get reactionVisual(): THREE.Object3D { return this.characterVisualGroup }
  /** Shield raised on the AI's own reading of its target, outside a Defend order. Battle-local. */
  private readonly reactiveGuard = new ReactiveGuard()
  /** Mid-swing with a melee weapon: a nearby shield bearer may guard against it. */
  get meleeSwinging(): boolean { return !this.dead && !this.hasActiveRangedWeapon && this.animator.busy }
  /** Drawing or loosing a bow / javelin at its current target. */
  get rangedAttacking(): boolean { return !this.dead && this.hasActiveRangedWeapon && this.state === AIState.ATTACK }
  /** A shot aimed at this soldier lands in about `etaSeconds`; it may raise its shield in time. */
  warnIncomingProjectile(etaSeconds: number): void {
    if (this.dead || !this.shield.active || this.isMounted) return
    this.reactiveGuard.warnProjectile(etaSeconds, guardChance(this.tier))
  }
  /** A perfect parry broke this attacker's swing: drop the attack and wait before the next one. */
  applyParryStun(seconds: number): void {
    if (this.dead) return
    if (!this.hasActiveRangedWeapon && this.animator.busy) this.animator.cancel()
    this.attackHitProcessed = true
    this.reactiveGuard.drop()
    this.attackTimer = Math.max(this.attackTimer, seconds)
  }
  /** Seconds a shield bash keeps this soldier's shield down, overriding Defend, formations and its own guard. */
  private guardBrokenTimer = 0
  get shieldRaised(): boolean { return this.shield.shieldRaised }
  get guardBroken(): boolean { return this.guardBrokenTimer > 0 }
  /** A shield bash knocked the guard aside: shield down and no attack until it recovers. */
  applyGuardBreak(seconds: number): void {
    if (this.dead) return
    this.applyParryStun(seconds)
    this.guardBrokenTimer = Math.max(this.guardBrokenTimer, seconds)
    this.shield.shieldRaised = false
    this.animator.setShieldRaised(false)
    this.shieldCollider.refreshVisibility()
  }
  /** Testudo / circle front-row shield bearers take turns: shield bash, then swing. Battle-local. */
  private formationBashNext = true
  /** Seconds since this soldier's last shield bash: drives the shield-arm push. */
  private bashPushElapsed = Infinity
  private get _isFormationFrontShield(): boolean {
    const seat = this.battleFormation
    return Boolean(seat && (seat.kind === 'testudo' || seat.kind === 'circle')
      && (seat.shieldPose === 'front' || seat.shieldPose === 'crouchFront')
      && this.shield.active && !this.isMounted && !this.hasActiveRangedWeapon && !this.guardBroken)
  }
  /**
   * Shoves the current target with the shield when it stands on foot within reach: a raised guard is
   * knocked aside (the player's, or a soldier's up to the tier cap). Damage goes through the scene's
   * usual NPC melee callback as a body contact, so no shield absorbs the shove itself.
   */
  private _tryFormationShieldBash(player: Player, targetInfo: NpcTargetInfo,
    onHitEntity: (damage: number, isPlayer: boolean, targetNpc?: NPC, targetMount?: Mount) => void): boolean {
    const target = targetInfo.isPlayer ? player : targetInfo.npc
    if (!target || target.dead) return false
    const toTarget = Math.atan2(targetInfo.position.x - this.combatPosition.x, targetInfo.position.z - this.combatPosition.z)
    if (selectShieldBashTargets(this.combatPosition, toTarget, [target]).length === 0) return false
    const guardBreak = target instanceof NPC
      ? shieldBashOutcome(target) === 'guard-break'
      : target.shieldRaised
    Object.assign(this.weaponSweep.contact, { kind: 'body', time: 0, target, mount: undefined, attackSource: undefined, headshot: undefined })
    const hpBefore = target.hp
    onHitEntity(SHIELD_BASH_DAMAGE, targetInfo.isPlayer, target instanceof NPC ? target : undefined)
    const hpAfter = target.hp
    if (guardBreak && hpAfter < hpBefore && !target.dead) target.applyGuardBreak(SHIELD_BASH_GUARD_BREAK_SECONDS)
    this.attackHitProcessed = true
    this.attackTimer = SHIELD_BASH_PUSH_SECONDS + SHIELD_BASH_RECOVERY_SECONDS
    this.bashPushElapsed = 0
    return true
  }
  /** A lean reads on a standing body that is not mid-swing (the lean must not move a live weapon tip). */
  get canStagger(): boolean {
    return !this.dead && !this.isMounted && !this.pendingFall.active && this.currentLod < 2 && !this.animator.meleeHitActive
  }
  /** World heading (atan2(dx, dz)) the death clip carries the head toward; undefined when it barely moves sideways. */
  deathFallHeading(): number | undefined {
    const head = this.rig.head
    if (!head || !this.rig.animation?.deathFallOffset?.(head, this._tmpDeathFall)) return undefined
    const { x, z } = this._tmpDeathFall
    return Math.hypot(x, z) < 0.25 ? undefined : Math.atan2(x, z)
  }
  private readonly _tmpDeathFall = new THREE.Vector3()
  /** Upper torso bone: a projectile stuck in the body rides it, including the death fall. */
  get torsoAnchor(): THREE.Object3D | undefined { return this.rig.upperChest ?? this.rig.spine ?? this.rig.pelvis }

  /** Diagnostics only: whom this actor's combat AI is currently after (the mission target wins). */
  get combatTargetForDebug(): NPC | 'player' | null {
    const target = this.missionCombatTarget !== undefined ? this.missionCombatTarget : this._cachedTargetNpc ?? (this._cachedTargetIsPlayer ? 'player' : null)
    return target instanceof NPC || target === 'player' || target === null ? target : 'player'
  }

  /** Native travel can use CHASE animation/state without an enemy. Service callers need actual targets. */
  get hasLiveCombatTarget(): boolean {
    if (this.missionCombatTarget !== undefined) return Boolean(this.missionCombatTarget && !this.missionCombatTarget.dead)
    if (this.eagleFlightOrder) return false
    return this._cachedTargetIsPlayer || Boolean(this._cachedTargetNpc && !this._cachedTargetNpc.dead
      || this.eagleLastTarget && !this.eagleLastTarget.dead)
  }
  get inCombat(): boolean {
    return this.state === AIState.CHASE || this.state === AIState.ATTACK
  }
  get position(): THREE.Vector3 { return this.group.position }
  get combatPosition(): THREE.Vector3 { return this.mount && !this.mount.isFlyingMount ? this.mount.group.position : this.group.position }
  get isMounted(): boolean { return this.mount !== null && !this.mount.dead }
  get combatAnimationAction(): CombatAction { return this.animator.currentAction }
  get formationDestination(): Readonly<THREE.Vector3> | undefined { return this.formationTarget?.position }
  get formationCommandId(): number | null { return this.formationTarget?.commandId ?? null }
  get hasFormationTarget(): boolean { return this.formationTarget !== null }
  get activeFollowTarget(): NPC | Player | null { return this.followTarget }
  get activeFollowSlotIndex(): number { return this.followSlotIndex }
  /** A follower that broke off to fight a nearby enemy and will rejoin its leader afterwards. */
  get isFollowCombatActive(): boolean { return this.tacticalOrder === 'follow' && this.followCombatActive }
  get activeFollowLocalOffset(): THREE.Vector3 { return this.followLocalOffset.clone() }
  get combatFormationCheckpoint(): FormationCheckpoint | undefined {
    const target = this.formationTarget
    if (!target || this.tacticalOrder === 'follow') return undefined
    return formationCheckpoint(target)
  }
  get encounterIsAlerted(): boolean { return this.encounterOrigin !== null && this.encounterAggro !== 'idle' }
  get encounterAggroState(): BanditAggroState { return this.encounterAggro }

  /** Keeps camp Bandits on the existing combat AI while gating target knowledge until alert. */
  configureBanditEncounter(origin: THREE.Vector3, patrolWaypoints: readonly THREE.Vector3[] = [], leash = 58): void {
    this.encounterOrigin = origin.clone()
    this.encounterLeash = leash
    this.encounterAggro = 'idle'
    this.playerHitFocus = 0
    if (patrolWaypoints.length > 0) {
      this.waypoints = patrolWaypoints.map(point => point.clone())
      this.currentWaypointIdx = 0
    }
    if (!this.dead) this.state = AIState.IDLE
    this._cachedTargetIsPlayer = false
    this._cachedTargetNpc = null
    this._targetAcquisitionInitialized = false
  }

  /** Release encounter targeting before another owner takes over travel or Town hostility. */
  clearEncounter(): void {
    this.encounterOrigin = null
    this.encounterLeash = Infinity
    this.encounterAggro = 'idle'
    this.playerHitFocus = 0
    this._cachedTargetIsPlayer = false
    this._cachedTargetNpc = null
    this._targetAcquisitionInitialized = false
    if (!this.dead) this.state = AIState.IDLE
  }

  triggerEncounterAlert(): void {
    if (this.dead) return
    if (this.encounterAggro === 'provoked' || this.encounterAggro === 'alerted') return
    if (this.encounterAggro === 'returning') return
    this.encounterAggro = 'alerted'
    this.formationTarget = null
    this.tacticalOrder = 'attack'
    if (this.state === AIState.IDLE) {
      this.state = AIState.ALERT
      this.alertTimer = .4
    }
    this._targetAcquisitionInitialized = false
  }

  provokeEncounter(): void {
    if (this.dead || !this.encounterOrigin) return
    const firstDetection = this.encounterAggro === 'idle'
    this.encounterAggro = 'provoked'
    this.formationTarget = null
    this.tacticalOrder = 'attack'
    if (firstDetection && this.state === AIState.IDLE) {
      this.state = AIState.ALERT
      this.alertTimer = .2
    }
    this._targetAcquisitionInitialized = false
    this._clearNavigationPath()
  }

  /** Squad controllers share the same encounter return semantics as camp Bandits. */
  returnFromEncounter(): void { this._beginEncounterReturn() }

  /** An effective Player hit interrupts a stale NPC target and makes Player the combat target. */
  retaliateAgainstPlayer(): void {
    if (this.dead || !this.targetsPlayer) return
    this.playerHitFocus = 10
    this._cachedTargetIsPlayer = true
    this._cachedTargetNpc = null
    this._targetAcquisitionInitialized = true
    this.targetReacquire.expedite()
    if (this.missionMovement || this.battleFormation) return
    this.formationTarget = null
    if (this.state === AIState.IDLE) this.state = AIState.CHASE
    this._clearNavigationPath()
  }

  isFormationTargetReached(commandId: number): boolean {
    return this.formationTarget?.commandId === commandId && this.formationTarget.reached
  }

  settlePose(): void { this.animator?.settlePose?.() }

  getWeaponTipPosition(): THREE.Vector3 {
    this.settlePose()
    if (this.banditHammerTip) return this.banditHammerTip.getWorldPosition(this._tmpWeaponTip)
    return weaponTipWorld(this.swordGripPivot, this.swordTipLocal, this._tmpWeaponTip, this.rig.meleeTipFollowsVisual)
  }

  getWeaponGripPosition(target: THREE.Vector3): THREE.Vector3 {
    this.settlePose()
    if (this.banditHammerGrip) return this.banditHammerGrip.getWorldPosition(target)
    return weaponGripWorld(this.swordGripPivot, target)
  }

  private readonly playableWorldBound: number

  constructor(
    scene: THREE.Scene,
    spawnX: number,
    spawnZ: number,
    faction: Faction,
    characterFaction: CharacterFaction,
    aiType: AIType,
    name: string,
    tier: UnitTier,
    cavalry?: boolean,
    loadout?: UnitLoadout,
    presetId?: UnitPresetId,
    squadId?: SquadId,
    combatantId?: string,
    combatEventSink?: CombatEventSink,
    visualAssetId?: HeroAssetId,
    combatProfileId?: HeroCombatProfileId,
    specialCombatProfile?: 'maki-ranger',
    readonly townCategory?: 'civilian',
    civilianStyle?: CharacterFaction,
    readonly townCombatRole?: 'merchant',
    spawnPlacement?: { y: number },
    characterTier?: CharacterTier,
    heroArchetype?: HeroArchetype,
  ) {
    this.networkDescriptor = {
      x: spawnX, z: spawnZ, y: spawnPlacement?.y, faction, characterFaction, aiType, name, tier, cavalry,
      loadout: loadout ? { ...loadout } : undefined, presetId, squadId, combatantId, visualAssetId, combatProfileId,
      specialCombatProfile, townCategory, civilianStyle, townCombatRole, characterTier, heroArchetype,
    }
    const identity = resolveCharacterIdentity({ characterFaction, characterTier, heroArchetype, tier,
      visualAssetId, combatProfileId, specialCombatProfile })
    this._characterTier = identity.characterTier
    this.heroArchetype = identity.heroArchetype
    visualAssetId = identity.visualAssetId
    combatProfileId = identity.combatProfileId
    specialCombatProfile = identity.specialCombatProfile
    if (townCombatRole === 'merchant') loadout = townMerchantLoadout(isTownMerchantMountId(loadout?.mountId) ? loadout.mountId : null)
    this.playableWorldBound = getScenePlayableWorldBound(scene)
    this.spawnX = spawnX
    this.spawnZ = spawnZ
    this._faction = faction
    this.characterFaction = characterFaction
    this._aiType = aiType
    this.name = name
    this._tier = tier
    this.visualAssetId = visualAssetId
    this.combatProfileId = combatProfileId
    this.specialCombatProfile = specialCombatProfile
    this._maxHp = resolveOrdinaryNpcHp({ faction: characterFaction, tier: this.characterTier, civilian: townCategory === 'civilian',
      special: faction === Faction.BANDIT || Boolean(visualAssetId || combatProfileId || specialCombatProfile || townCombatRole) },
      townCategory === 'civilian' ? CIVILIAN_PROFILE.hp : getHeroCombatModifiers(combatProfileId)?.maxHp ?? COMBAT_BALANCE.hp.npcDefault)
    this.currentHp = this.maxHp
    loadout ??= specialCombatProfile === 'maki-ranger' ? resolveT4UnitLoadout(`${characterFaction}_archer`) : undefined
    this.loadout = loadout
    this.presetId = presetId
    this._squadId = squadId
    this.combatantId = combatantId ?? `npc-${NPC.nextCombatantSerial++}`
    this.combatEvents = new CombatEventSinkStack(combatEventSink)
    this._generatedAsCavalry = loadout ? Boolean(loadout.mountId) : (cavalry ?? Math.random() < 0.4)
    this._initialStaggerPhase = computeDeterministicPhase(spawnX, spawnZ, name)

    if (loadout) {
      this.heldMeleeWeaponId = null // A newly spawned actor holds nothing until its own selected item is usable.
      this.meleeWeaponId = loadout.meleeWeaponId ?? null
      this.rangedWeaponId = loadout.rangedWeaponId ?? undefined
      this.shieldId = loadout.shieldId ?? null
      const meleeData = this.meleeWeaponId ? WEAPONS[this.meleeWeaponId] : null
      this.isUsingLance = meleeData?.combatKind === 'lance'
      const baseRangedDamage = this.rangedWeaponId ? (WEAPONS[this.rangedWeaponId]?.damageMax ?? 20) : 0
      const weapon = this.rangedWeaponId ? WEAPONS[this.rangedWeaponId] : undefined
      const rangedKind = getRangedCombatKind(weapon)
      this._rangedDamage = this.rangedWeaponId
        ? applyHeroOutgoingDamage(baseRangedDamage * getRangedDamageMultiplier(rangedKind), combatProfileId)
        : 0
      this.arrows = this.rangedWeaponId ? 30 : 0
    } else {
      const unitType: BattleUnitType = this.generatedAsCavalry
        ? (this.aiType === AIType.RANGED ? 'horseArcher' : 'cavalry')
        : (this.aiType === AIType.RANGED ? 'archer' : 'infantry')
      const combatProfile = getUnitCombatProfile(this.characterFaction, unitType, (this.tier >= 4 ? 3 : this.tier) as BaseUnitTier)

      this.meleeWeaponId = combatProfile.meleeWeaponId
      this.rangedWeaponId = combatProfile.rangedWeaponId
      this._rangedDamage = combatProfile.rangedDamage ?? 0
      this.isUsingLance = combatProfile.isUsingLance
      this.shieldId = combatProfile.shieldId
      this.arrows = this.aiType === AIType.RANGED ? 30 : 0
    }

    this.rangedActive = Boolean(this.rangedWeaponId)
    this._syncActiveMeleeEquipment()

    this.waypoints = npcSpawnWaypoints(spawnX, spawnZ, spawnPlacement?.y)

    this.group = new THREE.Group()
    NPC.live.add(this)
    this.group.name = `npc_${faction}_${aiType}`
    skipHiddenCorpseMatrices(this.group, () => this.deathPresentationComplete || this.offFrustumVisualSleep)

    this.characterVisualGroup = new THREE.Group()
    this.characterVisualGroup.rotation.y = 0 // Shared +Z gameplay heading; no per-faction flip.
    skipHiddenCorpseMatrices(this.characterVisualGroup, () =>
      this.offFrustumVisualSleep || this.farCrowdDrawn || (this.dead && (this.rig.animation?.isDeathSettled?.() ?? true)))
    this.group.add(this.characterVisualGroup)

    this.aimCollider = new THREE.Mesh(npcAimGeometry ??= new THREE.CylinderGeometry(0.45, 0.45, 1.85, 8),
      npcAimMaterial ??= new THREE.MeshBasicMaterial())
    this.aimCollider.name = `aim_proxy_${faction}_${name}`
    this.aimCollider.position.set(0, 0.925, 0)
    this.aimCollider.layers.set(AIM_RAYCAST_LAYER)
    this.group.add(this.aimCollider)

    const visualConfig = {
      faction: townCategory === 'civilian' ? civilianStyle ?? this.characterFaction : this.characterFaction,
      tier: this.characterTier >= 4 ? 3 : this.characterTier as 1 | 2 | 3,
      isPlayer: false,
      ordinarySoldier: !(faction === Faction.BANDIT || visualAssetId || combatProfileId || specialCombatProfile || townCombatRole),
      civilian: townCategory === 'civilian',
      civilianStyle,
    } as const
    const allowLegacyFixture = import.meta.env.MODE === 'test'
      || (import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('legacyhumanoids'))
    const visual = HumanoidAssetRegistry.ready
      ? HumanoidAssetRegistry.createCharacterVisual(this.characterVisualGroup, visualConfig, faction === Faction.BANDIT ? 'bandit' : this.visualAssetId)
      : allowLegacyFixture
        ? buildCharacterVisual(this.characterVisualGroup, visualConfig)
        : (() => { throw new Error(`${visualConfig.faction} humanoid assets were not preloaded`) })()
    this.bodyMesh = visual.bodyMesh as THREE.Group
    this.headMesh = visual.headMesh as THREE.Mesh
    this.rig = visual.rig
    this.bodyHitNodes = [this.rig.left.elbow, this.rig.left.wrist, this.rig.right.elbow, this.rig.right.wrist, this.rig.leftLeg.ankle, this.rig.rightLeg.ankle]
    this.headHitNode = this.rig.head
    if (faction === Faction.BANDIT) {
      this.banditHammerTip = this.bodyMesh.getObjectByName('hammer_tip')
      this.banditHammerGrip = this.bodyMesh.getObjectByName('hammer_grip')
    }
    if (HumanoidAssetRegistry.ready && this.rig.pelvis) {
      this.characterVisualGroup.updateWorldMatrix(true, true)
      this.rig.pelvis.getWorldPosition(this._tmpPelvisWorld)
      this.externalPelvisHeight = this.characterVisualGroup.worldToLocal(this._tmpPelvisWorld).y
    }

    // Create Weapon Pivots
    this.swordPivot = new THREE.Group()
    this.swordGripPivot = new THREE.Group()
    this.swordPivot.add(this.swordGripPivot)
    applyAttachmentContract(this.rig.right.handSocket, 'r', this.swordPivot, 'melee', this.characterFaction === 'viking' ? 0.15 : 0.10)
    this.swordPivot.userData.swordAttachmentOwned = false
    this.rig.right.handSocket.add(this.swordPivot)

    this.bowPivot = new THREE.Group()
    skipMatrixWorldWhenHidden(this.bowPivot)
    this.bowGripPivot = new THREE.Group()
    this.bowPivot.add(this.bowGripPivot)
    const rangedKind = this.rangedCombatKind
    this._rebuildActiveRangedVisual()

    this.shieldPivot = new THREE.Group()
    this.shieldModelFrame.name = 'shield-model-frame'
    this.shieldCollider = new ShieldCollider(this.shieldPivot, this.shield,
      () => this.hasActiveShield, this.shieldModelFrame)
    this.rig.left.handSocket.add(this.shieldPivot)
    this.shieldPivot.position.set(0, 0.124, 0.019)
    this.shieldPivot.rotation.set(-1.42, Math.PI, -0.12)

    this.animator = new CharacterCombatAnimator(this.rig, this.swordPivot, this.bowPivot)

    this._rebuildActiveMeleeVisual()
    polishWeaponMaterials(this.swordPivot)
    polishWeaponMaterials(this.bowPivot)

    if (this.hasActiveRangedWeapon) {
      this.swordPivot.visible = false
      this.bowPivot.visible = true
    } else {
      this.swordPivot.visible = true
      this.bowPivot.visible = false
      if (this.isUsingLance) {
        this.animator.poseMountedLanceReady()
      }
    }

    this.rebuildShield()
    this.equipmentVisualLOD.register(this.isUsingLance ? 'lance' : 'sword', this.swordGripPivot)
    this.equipmentVisualLOD.register(rangedKind === 'javelin' ? 'pilum' : 'bow', this.bowGripPivot)
    // Equipment proxies are siblings of this LOD, so its render-time selection
    // reaches the detail children before the renderer submits those proxies.
    const humanoidLOD = this.bodyMesh.children.find((child): child is THREE.LOD => child instanceof THREE.LOD)
    if (humanoidLOD) {
      this.equipmentVisualLOD.followHumanoid(humanoidLOD)
      bindAllegianceRimLight(humanoidLOD, () => allegianceRimAttitude(this))
    }
    if (SKIP_HIDDEN_MATRIX_SUBTREES) {
      const origGroupUpdate = this.group.updateMatrixWorld
      this.group.updateMatrixWorld = (force?: boolean): void => {
        if (!force && !this.mount) {
          if (this.offFrustumVisualSleep) {
            this.group.matrixWorldNeedsUpdate = true
            return
          }
          if (this.farCrowdDrawn) {
            if (this.group.matrixAutoUpdate) this.group.updateMatrix()
            if (this.group.parent === null) this.group.matrixWorld.copy(this.group.matrix)
            else this.group.matrixWorld.multiplyMatrices(this.group.parent.matrixWorld, this.group.matrix)
            this.group.matrixWorldNeedsUpdate = false
            return
          }
        }
        origGroupUpdate.call(this.group, force)
      }
    }

    carryRigidVisual(this.characterVisualGroup, {
      active: () => !this.dead && !this.offFrustumVisualSleep && !this.farCrowdDrawn && this.animator.isFarRigidCarryEligible
        && this.rig.animation?.isSkeletonDirty !== undefined,
      posed: () => this.rig.animation!.isSkeletonDirty!(),
      pivots: [this.swordPivot, this.bowPivot, this.shieldPivot],
      // Axes and hammers are rolled about the grip by the attachment contract on every animator update.
      live: () => this.swordPivot.visible && this.swordPivot.userData.axeVisual ? this.swordPivot : null,
    })

    this.group.position.copy(this.waypoints[0])
    scene.add(this.group)
  }

  /** A body built ahead of its spawn and never yet updated takes the spawn point it would have been built at. */
  relocateUnspawned(x: number, z: number, y?: number): void {
    this.spawnX = x
    this.spawnZ = z
    this.networkDescriptor.x = x; this.networkDescriptor.z = z; this.networkDescriptor.y = y
    this._initialStaggerPhase = computeDeterministicPhase(x, z, this.name)
    this.waypoints = npcSpawnWaypoints(x, z, y)
    this.group.position.copy(this.waypoints[0])
  }

  private townArmed = false
  private banditHammerTip?: THREE.Object3D
  private banditHammerGrip?: THREE.Object3D
  private townHostile = false
  private duelHostile = false
  duelUnarmed = false
  /** Encounter-owned, ordinary allegiance targeting; never changes the 1v1 Duel rule. */
  battlefieldUnarmed = false
  unarmedContact?: import('../combat/ShieldBlocking').CombatContact
  setUnarmedDuel(enabled: boolean): void {
    this._cancelEquipmentCombatState()
    this.duelUnarmed = enabled
    this.unarmedContact = undefined
    if (enabled) {
      this.dismountFromMount()
      this.meleeAttackRadius = UNARMED_RANGE
      this.animator.setEquipment(false, false)
    } else this._syncActiveMeleeEquipment()
  }

  /** Shared fist pursuit; Duel selects only the player, battlefield encounters use allegiance targeting. */
  private updateUnarmedDuel(dt: number, player: Player | NPC | null, obstacles: ObstacleData[], cameraDistance: number,
    hit: (damage: number, isPlayer: boolean, targetNpc?: NPC) => void, navigationWorld: NavigationWorld | null = null): void {
    const previous = this.group.position.clone()
    const delta = player ? player.combatPosition.clone().sub(this.combatPosition).setY(0) : new THREE.Vector3()
    const canAttack = player && !player.dead && (player instanceof NPC || player.targetable) && this.combatTargetAllowed?.(player) !== false
    if (!canAttack) {
      this.animator.cancel()
      this._clearNavigationPath(); this._clearObstacleDetour()
    } else {
      const distance = delta.length()
      if (distance > .001) this._faceDirection(delta.clone().normalize())
      // Pursuit never waits for a punch combo: the clip keeps playing (locomotion yields to busy actions)
      // while the body closes the distance, and a new combo only starts once the previous one is done.
      if (distance > UNARMED_ATTACK_DISTANCE) {
        this.state = AIState.CHASE
        // Same ground A*/path-follow/detour services as ordinary melee chase; only the fist reach differs.
        const moveDir = this._tmpMoveDir.set(0, 0, 0)
        const route = this._resolveNavigationMoveTarget(player.combatPosition, obstacles, navigationWorld)
        if (route === 'path') moveDir.copy(this._tmpNavigationTarget).sub(this.combatPosition).setY(0).normalize()
        else if (route === 'direct') moveDir.copy(delta).normalize()
        else if (route === 'unreachable') {
          this._applyPersistentObstacleDetour(moveDir, player.combatPosition, dt, obstacles)
          if (!this._detourActive) moveDir.set(0, 0, 0)
        }
        if (route === 'path' || route === 'direct') this._clearObstacleDetour()
        if (moveDir.lengthSq() > .0001) {
          this._faceDirection(moveDir.clone())
          // Stop inside the punch trigger: stopping exactly on it would leave float error above it forever.
          this._moveByDirection(moveDir, CHASE_SPEED, dt, false, route === 'direct' ? distance - UNARMED_STOP_DISTANCE : Infinity)
        }
      } else if (!this.animator.busy) {
        this._clearNavigationPath(); this._clearObstacleDetour()
        this.state = AIState.ATTACK
        this.animator.start('punchCombo', 1)
      }
    }
    this._updateFootPhysics(previous, dt, obstacles)
    this.visualMovementSpeed = dt > 0 ? Math.hypot(this.group.position.x - previous.x, this.group.position.z - previous.z) / dt : 0
    this.animator.setLocomotion(this.visualMovementSpeed, false)
    const events = this.animator.update(dt, cameraDistance)
    if (!canAttack || !player) return
    for (const strike of events.fists) {
      const contact = traceFistStrike(strike, this.combatPosition, [player], obstacles)
      if (!contact) continue
      this.unarmedContact = contact
      try {
        if (player instanceof NPC) hit(UNARMED_DAMAGE, false, player)
        else hit(UNARMED_DAMAGE, true)
      } finally { this.unarmedContact = undefined }
    }
  }
  armTownCivilian(weaponId: string): void {
    if (this.townCategory !== 'civilian' || this.dead) return
    if (!this.townArmed) {
      const equipped = this.loadout?.meleeWeaponId
      const ranged = this.loadout?.rangedWeaponId
      this._setActiveMeleeWeapon(equipped && WEAPONS[equipped]?.type === 'melee' ? equipped
        : ranged && WEAPONS[ranged]?.type === 'ranged' ? null : weaponId)
      this.rangedActive = Boolean(this.rangedWeaponId) && this.arrows > 0
    }
    this.townArmed = true
    this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    this.bowPivot.visible = this.hasActiveRangedWeapon
    this._refreshActiveShield()
    this.shieldCollider.refreshVisibility()
  }
  /** A Town civilian holds its weapons only once a battle or retaliation has armed it. */
  get townWeaponsDrawn(): boolean { return this.townCategory === 'civilian' && this.townArmed }
  /** Peace sheathes equipment; only the saved canonical loadout owns civilian weapons. */
  disarmTownCivilian(): void {
    if (this.townCategory !== 'civilian' || this.dead) return
    this.townArmed = false
    this._refreshActiveShield()
    this._setActiveMeleeWeapon(this.loadout?.meleeWeaponId ?? null)
    this.swordPivot.visible = false
    this.bowPivot.visible = false
    this.shieldPivot.visible = false
  }
  /** Town retaliation and a duel both turn this actor on the Player; the shared attitude rule decides. */
  private get targetsPlayer(): boolean { return combatAttitudeTowardPlayer(this.faction, this.townHostile || this.duelHostile) === 'hostile' }
  get hostileToPlayer(): boolean { return this.targetsPlayer }
  /** Only town resident command handoffs change allegiance; appearance and identity stay intact. */
  setCommandAllegiance(faction: Faction.PLAYER | Faction.TOWN): void {
    if (this._faction !== Faction.PLAYER && this._faction !== Faction.TOWN) return
    if (this._faction === faction) return
    this._faction = faction
    this._cachedTargetIsPlayer = false
    this._cachedTargetNpc = null
    this._targetAcquisitionInitialized = false
    this._rangedVisibleTargetHoldFrames = 0
    this.playerHitFocus = 0
    if (this.mount) this.mount.setNpcRider(this, faction)
  }
  /** Local duel hostility never activates Town retaliation or targets other actors. */
  setDuelHostility(active: boolean): void {
    if (this.duelHostile === active) return
    this.duelHostile = active
    // Duel resolution releases hostility after lethal damage; preserve the death clip.
    if (this.dead) return
    this._cancelEquipmentCombatState()
    this.setTacticalOrder('attack')
    this._cachedTargetIsPlayer = false
    this._cachedTargetNpc = null
    this._targetAcquisitionInitialized = false
    this._rangedVisibleTargetHoldFrames = 0
    this.playerHitFocus = 0
    if (!this.dead) this.state = active ? AIState.CHASE : AIState.IDLE
    this._restoreCombatReadyRangedVisual()
  }
  setTownPeaceful(): void {
    this.townHostile = false
    this.duelHostile = false
    this.respawnEnabled = false
    if (!this.dead) this.animator.cancel()
    if (this.townCategory === 'civilian') this.disarmTownCivilian()
  }
  beginExternalThreat(): void {
    if (this.dead || this.townHostile || this.duelHostile) return
    this.animator.cancel()
    this.setTacticalOrder(this.isTownRampartGarrisonActive ? 'defend' : 'charge')
    this.state = AIState.CHASE
    this._targetAcquisitionInitialized = false
    this._restoreCombatReadyRangedVisual()
  }
  endExternalThreat(): void {
    if (this.dead || this.townHostile || this.duelHostile) return
    this.setTownPeaceful()
    this.setTacticalOrder('attack')
    this.state = AIState.IDLE
    this._cachedTargetIsPlayer = false
    this._cachedTargetNpc = null
    this._targetAcquisitionInitialized = false
  }
  beginTownHostility(): void {
    this.townHostile = true
    this.respawnEnabled = false
    if (this.dead) return
    this.clearEncounter()
    this.setMissionCombatTarget(undefined)
    this.missionMovement = false
    this.animator.cancel()
    this.setTacticalOrder(this.isTownRampartGarrisonActive ? 'defend' : 'charge')
    this.state = AIState.CHASE
    this._restoreCombatReadyRangedVisual()
    if (this.townCategory === 'civilian') this.armTownCivilian(CIVILIAN_PROFILE.retaliationWeapon)
  }
  /** Peace uses animation and assigned motion only: no battle target search or A*. */
  updateTownPeace(dt: number, distance: number, training: boolean, startAttack: boolean, speed = 0, trainingPhase = 0, inFrustum = true): boolean {
    const probe = import.meta.env.DEV ? actorOtherProbe : null
    const peaceStarted = probe ? performance.now() : 0
    // Peace never receives obstacles; an actor that never moved through a world has none to lose.
    if (this.dead && this.fallObstacles.length > 0) this.corpseSupport.check(this.group.position, this.fallObstacles, this.pendingFall)
    if (this.pendingFall.active) {
      this.setOffFrustumVisualSleep?.(false)
      this._updateRiderFall(dt, this.fallObstacles)
      this.animator.update(dt, distance, true)
      if (probe) chargeTownPeace(probe, peaceStarted)
      return false
    }
    if (this.dead) {
      this._sleepUnseenCorpse?.(distance, inFrustum)
      this.heldDrop.update(dt)
      if (!this.deathFade.update(this.group, dt) || this.rig.animation?.isDeathSettled?.() === false) this.animator.update(dt, distance, true)
      if (probe) chargeTownPeace(probe, peaceStarted)
      return false
    }
    if (this.mount) this.mount.setInFrustum?.(inFrustum)
    const shouldSleepVisual = !inFrustum
      && distance > OFF_FRUSTUM_VISUAL_SLEEP_DISTANCE
      && !this.animator.busy
      && !this.mount?.isFlyingMount
    this.setOffFrustumVisualSleep?.(shouldSleepVisual)
    this.animator.setEquipment(this.isUsingLance, this.hasActiveShield && this.townCategory !== 'civilian', this.mount?.type as MountedPoseKind)
    this.animator.setLocomotion(speed, this.isMounted, this.isSprinting && speed > 0)
    if (training && startAttack && !this.animator.busy) {
      if (this.rangedCombatKind === 'javelin') this._restoreCombatReadyRangedVisual()
      this.animator.start(this.hasActiveRangedWeapon ? (this.rangedCombatKind === 'javelin' ? 'pilumThrow' : 'bowRelease') : this._meleeAction())
    }
    if (training && this.hasActiveRangedWeapon && this.rangedCombatKind === 'bow' && !this.animator.busy) {
      const charge = Math.min(1, trainingPhase / 1.3)
      this.animator.poseBow(charge)
      if (!this.offFrustumVisualSleep) {
        this._tmpRangedTarget.set(0, 1.3, 4).applyQuaternion(this.group.quaternion).add(this.group.position)
        this.bowVisual?.update(charge, this._tmpRangedTarget, true)
      }
    }
    const events = this.animator.update(dt, distance, inFrustum)
    if (training && this.rangedCombatKind === 'javelin' && events.projectileRelease) this.bowPivot.visible = false
    if (this.isMounted) this._syncToMount()
    if (this.townCategory === 'civilian' && !this.townArmed) {
      this.swordPivot.visible = false; this.bowPivot.visible = false; this.shieldPivot.visible = false
    }
    if (probe) chargeTownPeace(probe, peaceStarted)
    return events.projectileRelease
  }
  /** Physical boarding is a temporary movement override, preserving the player's exact air order. */
  updateTownEagleBoarding(dt: number, distance: number, destination: THREE.Vector3,
    nearby: NPC[], obstacles: ObstacleData[], navigation: NavigationWorld): void {
    const formation = this.formationTarget, order = this.tacticalOrder, follow = this.followTarget
    this.formationTarget = { commandId: -7, position: destination.clone(), facing: new THREE.Vector3(0, 0, 1), reached: false, speedLimit: 3.5 }
    this.tacticalOrder = 'formation'; this.followTarget = null
    try { this.updateTownTravel(dt, distance, nearby, obstacles, navigation) }
    finally { this.formationTarget = formation; this.tacticalOrder = order; this.followTarget = follow }
  }
  /** Reuses tactical formation/follow movement without combat acquisition or attacks. */
  updateTownTravel(dt: number, distance: number, nearby: NPC[], obstacles: ObstacleData[], navigation: NavigationWorld,
    followAnchor?: { position: THREE.Vector3; yaw: number }, inFrustum = true): void {
    const probe = import.meta.env.DEV ? actorOtherProbe : null
    const travelStarted = probe ? performance.now() : 0
    const peaceBefore = probe ? probe.townPeaceMs : 0
    this.fallObstacles = obstacles
    if (this.dead) this.corpseSupport.check(this.group.position, obstacles, this.pendingFall)
    if (this.pendingFall.active) {
      this.setOffFrustumVisualSleep?.(false)
      this._updateRiderFall(dt, obstacles)
      this.animator.update(dt, distance, true)
      if (probe) chargeTownTravel(probe, travelStarted, peaceBefore)
      return
    }
    if (this.dead) {
      this.updateTownPeace(dt, distance, false, false, 0, 0, true)
      if (probe) chargeTownTravel(probe, travelStarted, peaceBefore)
      return
    }
    if (this.mount?.dead) this.dismountFromMount()
    if (this.mount?.flight) {
      this._updateEagleTravel(dt, nearby, obstacles, followAnchor)
      this.updateTownPeace(dt, distance, false, false, this.mount.movementSpeed, 0, inFrustum)
      if (probe) chargeTownTravel(probe, travelStarted, peaceBefore)
      return
    }
    const previousPosition = this._tmpPreviousPosition.copy(this.group.position)
    this.visualMovementSpeed = 0
    this._lastControlledSpeed = 0
    this.isSprinting = false
    this.mount?.setCameraDistance(distance)
    this.mount?.setInFrustum?.(inFrustum)
    this.mount?.beginControlledFrame()
    this._activeNavigationWorld = navigation
    this._updateFormationMovement(dt, nearby, obstacles, false, navigation, followAnchor)
    for (const other of nearby) {
      if (other === this || other.dead) continue
      resolveEntityCollision(
        { position: this.combatPosition, radius: this.isMounted ? 1 : .5, height: this.isMounted ? 2.6 : 2.3, bottomOffset: 0, walkSurfaces: !this.isMounted },
        { position: other.combatPosition, radius: other.isMounted ? 1 : .42, height: other.isMounted ? 2.6 : 1.8, bottomOffset: 0, anchored: true, walkSurfaces: !other.isMounted },
        obstacles,
      )
    }
    if (this.mount) this.mount.finishControlledFrame(dt, obstacles)
    else this._updateFootPhysics(previousPosition, dt, obstacles)
    this._updateMovementStamina(dt)
    this._syncBattleShield()
    this.updateTownPeace(dt, distance, false, false, this.mount?.movementSpeed ?? this.visualMovementSpeed, 0, inFrustum)
    if (probe) chargeTownTravel(probe, travelStarted, peaceBefore)
  }

  /** Every constructed, undisposed NPC; co-op scene snapshots read it. */
  static readonly live = new LiveActorRegistry<NPC>()
  /** Co-op wire identity; see NPC.fromNetworkDescriptor. */
  readonly networkDescriptor: NpcNetworkDescriptor
  /** Co-op: a peer owns this actor's movement and actions; Game never runs its AI. */
  coopPuppet = false
  /** Co-op host: the guest commands this actor (its proxy and its own squad); the host's command menu never does. */
  coopRemoteCommand = false
  /**
   * Co-op guest mirror only: the host's allegiance rim attitude for this actor. Presentation only;
   * `hostileToPlayer`, targeting and damage never read it.
   */
  coopRimAttitude?: AllegianceRimAttitude
  /** Co-op proxy: the guest player's own Blocking skill level, used by DamageRouter shield mitigation. */
  coopBlockingLevel?: number
  private coopLastAction: CombatAction = 'idle'

  static fromNetworkDescriptor(scene: THREE.Scene, d: NpcNetworkDescriptor, combatEventSink?: CombatEventSink): NPC {
    return new NPC(scene, d.x, d.z, d.faction, d.characterFaction, d.aiType, d.name, d.tier, d.cavalry, d.loadout,
      d.presetId, d.squadId, d.combatantId, combatEventSink, d.visualAssetId, d.combatProfileId, d.specialCombatProfile,
      d.townCategory, d.civilianStyle, d.townCombatRole, d.y !== undefined ? { y: d.y } : undefined, d.characterTier, d.heroArchetype)
  }

  /** Co-op proxy: the guest player's own max HP; current HP keeps its ratio. */
  applyCoopMaxHp(maxHp: number): void {
    if (!Number.isFinite(maxHp) || maxHp <= 0 || maxHp === this._maxHp || this.dead) return
    const ratio = this.currentHp / this._maxHp
    this._maxHp = maxHp
    this.currentHp = Math.max(1, Math.round(maxHp * ratio))
  }

  /** Co-op proxy rebuild: restore exact HP, maxHP and death state without ratio-scaling into a free heal. */
  restoreCoopHealth(hp: number, maxHp: number, dead: boolean): void {
    if (Number.isFinite(maxHp) && maxHp > 0) this._maxHp = maxHp
    if (dead) {
      this.currentHp = 0
      this.state = AIState.DEAD
      this.formationTarget = null
      this._clearObstacleDetour()
      this._clearSiegeFallback()
      this.dismountFromMount()
      this.deathFade.start(this.group)
      this.animator.cancel()
      this.animator.setEquipment(false, false, undefined, false)
      this.rig.animation?.setEquipmentState?.({ mounted: false })
      this.rig.animation?.play('death', { fadeSeconds: 0.12, loop: false })
      return
    }
    this.currentHp = Math.max(1, Math.min(this._maxHp, Number.isFinite(hp) ? Math.round(hp) : this._maxHp))
  }

  /** Planar presentation speed this frame (feet), for co-op snapshots. */
  get networkMovementSpeed(): number { return this.visualMovementSpeed }

  /** The battle-formation shield pose a peer must show while this shield is raised. */
  get networkShieldPose(): BattleShieldPose | null { return this.shield.shieldRaised ? this._battleShieldPose() : null }

  /** Current weapons, for a peer that must show the same held equipment. */
  get networkEquipment(): { melee: string | null; ranged: string | null; shield: string | null } {
    return { melee: this.meleeWeaponId, ranged: this.rangedWeaponId ?? null, shield: this.selectedShieldId }
  }

  /** Co-op mirror/proxy: present a peer-owned frame. No AI, targeting, navigation or damage runs here. */
  updateCoopPuppet(dt: number, cameraDistance: number, frame: NpcPuppetFrame): void {
    if (this.pendingFall.active) this.pendingFall.clear()
    if (frame.dead) {
      if (!this.dead) this._applyDamage(Infinity, true)
      // The host's corpse still moves: it drops when a destroyed siege tower or walkway leaves it
      // in the air (CorpseSupportWatch). Its dropped weapons lie under the same root and come along.
      if (!this.isMounted) this.group.position.set(frame.x, frame.y, frame.z)
      this.heldDrop.update(dt)
      if (!this.deathFade.update(this.group, dt) || this.rig.animation?.isDeathSettled?.() === false) this.animator.update(dt, cameraDistance)
      this.coopLastAction = 'idle'
      return
    }
    if (this.dead) this.respawn({ x: frame.x, y: frame.y, z: frame.z, yaw: frame.yaw })
    this._adoptPeerHp(frame.hp)
    if (this.mount?.dead) this.dismountFromMount()
    if (this.selectedMeleeWeaponId !== this.heldMeleeWeaponId || this.selectedShieldId !== this.heldShieldId) this._adoptLoadedEquipment()
    const wantsRanged = frame.ranged && Boolean(this.rangedWeaponId)
    if (wantsRanged) this.arrows = Math.max(this.arrows, 1)
    this._adoptPeerTownArmed(frame.townArmed)
    this._adoptPeerWeaponMode(wantsRanged)
    if (frame.shieldBroken !== undefined) this.shield.adoptPeerBroken(frame.shieldBroken)
    const shieldOn = this.shield.active && frame.shieldStowed !== true
    this.shield.shieldRaised = shieldOn && frame.shieldRaised
    this.shieldCollider.refreshVisibility()
    this.animator.setEquipment(this.isUsingLance && frame.meleeStowed !== true, shieldOn, this.mount?.type as MountedPoseKind | undefined, true)
    this.animator.setShieldRaised(this.shield.shieldRaised, frame.shieldPose ?? null)
    this.rig.animation?.setEquipmentState?.({ mounted: this.isMounted })
    if (!this.isMounted) {
      this.group.position.set(frame.x, frame.y, frame.z)
      this.group.rotation.set(0, frame.yaw, 0)
    }
    this.visualMovementSpeed = frame.speed
    this.isSprinting = frame.sprinting
    this.animator.setLocomotion(frame.speed, this.isMounted, frame.sprinting && frame.speed > 0)
    // Actions start on the peer's edge only, so a finished clip never replays.
    if (frame.action !== this.coopLastAction && frame.action !== 'idle' && frame.action !== 'bowAim') {
      if (this.animator.busy) this.animator.cancel()
      this.animator.start(frame.action)
    }
    this.coopLastAction = frame.action
    if (frame.action === 'bowAim' && this.hasActiveRangedWeapon && this.rangedCombatKind === 'bow' && !this.animator.busy) {
      this.animator.poseBow(frame.draw)
      this._tmpRangedTarget.set(0, 1.3, 6).applyQuaternion(this.group.quaternion).add(this.group.position)
      this.bowVisual?.update(frame.draw, this._tmpRangedTarget, true)
    } else if (!this.animator.busy && this.isUsingLance && !this.hasActiveRangedWeapon && frame.meleeStowed !== true) this.animator.poseLanceReady(this.isMounted)
    this.animator.update(dt, cameraDistance)
    if (this.isMounted) this._syncToMount()
    // A player's put-away weapons stay out of its hands on the peer's screen too.
    if (frame.meleeStowed !== undefined) this.swordPivot.visible = !frame.meleeStowed && this.meleeWeaponId !== null && !this.rangedActive
    if (frame.shieldStowed !== undefined) this.shieldPivot.visible = shieldOn
  }

  /**
   * Co-op mirror: take up the peer's weapon once its committed release or swing ends. A drawn bow
   * is not committed, so putting the bow away also ends its aim; the peer did the same on its side.
   */
  private _adoptPeerWeaponMode(wantsRanged: boolean): void {
    if (wantsRanged === this.rangedActive || this.animator.busy) return
    if (wantsRanged) { this.rangedActive = true; this._restoreCombatReadyRangedVisual() }
    else this._switchToMelee()
  }

  /**
   * Co-op mirror: a Town civilian is built unarmed, and only the peer's mission arms it. Without this
   * the mirror keeps its weapons hidden and draws and swings with empty hands. Weapons stay as the peer sent them.
   */
  private _adoptPeerTownArmed(armed: boolean | undefined): void {
    if (armed === undefined || this.townCategory !== 'civilian' || armed === this.townArmed) return
    this.townArmed = armed
    this.swordPivot.visible = armed && !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    this.bowPivot.visible = armed && this.hasActiveRangedWeapon
    this._refreshActiveShield()
    if (!armed) this.shieldPivot.visible = false
  }

  /** A mirror never takes the peer's hits itself, so a drop in its HP is what makes it flinch. */
  private _adoptPeerHp(hp: number): void {
    const next = Math.max(1, Math.min(this.maxHp, hp))
    if (next < this.currentHp - .5 && this.currentLod < 2) this.rig.animation?.playHitReaction?.()
    this.currentHp = next
  }

  /** Co-op mirror: the same body takes up other weapons. */
  reequipCoopMirror(melee: string | null, ranged: string | null, shield: string | null): void {
    this._cancelEquipmentCombatState()
    this._setActiveMeleeWeapon(melee)
    if ((this.rangedWeaponId ?? null) !== ranged) {
      this.rangedWeaponId = ranged ?? undefined
      if (!ranged) this.rangedActive = false
      this._rebuildActiveRangedVisual()
    }
    this.shieldId = shield
    this.rebuildShield()
    this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    this.bowPivot.visible = this.hasActiveRangedWeapon
  }

  /** Co-op mirror: whether this page draws it; a corpse keeps its fall until that has played out. */
  setCoopSeen(seen: boolean, cameraDistance: number): void {
    if (this.dead) this._sleepUnseenCorpse(cameraDistance, seen)
    else this.setOffFrustumVisualSleep(!seen)
  }

  /** Co-op mirror: a frame that only moves the body; its action and pose catch up with the next updateCoopPuppet. */
  moveCoopPuppet(x: number, y: number, z: number, yaw: number, hp: number, seen: boolean): void {
    this._adoptPeerHp(hp)
    if (this.isMounted) { if (seen) this._syncToMount(); return }
    this.group.position.set(x, y, z)
    this.group.rotation.set(0, yaw, 0)
  }

  dispose(): void {
    NPC.live.delete(this)
    this.equipmentDisposed = true
    releaseAllEquipmentDemands(this)
    this.bowVisual?.dispose()
    this.combatEvents.close()
    this.pendingFall.clear()
    this.fallContext = undefined
    this.mount?.releaseRider()
    this.mount = null
    this.animator.cancel()
    this.rig.animation?.stop()
    disposeHumanoidInstanceSkeletons(this.characterVisualGroup)
    this.group.removeFromParent()
  }

  mountVehicle(mount: Mount): void {
    if (this.pendingFall.active || this.mount?.isAirborne || mount.isAirborne || mount.dead || mount.disposed || mount.riderPlayer || mount.riderNpc && mount.riderNpc !== this) return
    if (this.mount && this.mount !== mount) this.dismountFromMount()
    if (this.mount && this.mount !== mount) return
    this.mount = mount
    this.mount.setNpcRider(this, this.faction)
    this._alignExternalVisualToMount(true)
    this.animator?.setEquipment?.(this.isUsingLance, this.shield?.active, this.mount.type as MountedPoseKind, true)
    this.animator?.setLocomotion?.(0, true, false, { fadeSeconds: 0 })
    this.animator?.sampleInitialPose?.()
    this._syncToMount()
    this.fitMountedSeat?.()
  }

  /**
   * DEV-only diagnostic hook to replace character and equipment materials with simple diagnostic materials.
   */
  devApplySimpleMaterials(getDiagnosticMaterial: (sourceMat: THREE.Material, isSkinned: boolean) => THREE.Material): void {
    if (!import.meta.env.DEV) return

    const replaceMaterial = (mesh: THREE.Mesh): void => {
      const isSkinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh === true
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((mat) => getDiagnosticMaterial(mat, isSkinned))
      } else if (mesh.material) {
        mesh.material = getDiagnosticMaterial(mesh.material, isSkinned)
      }
    }

    const roots = [this.bodyMesh, this.swordPivot, this.bowPivot, this.shieldPivot]
    for (const root of roots) {
      if (!root) continue
      root.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          replaceMaterial(child as THREE.Mesh)
        }
      })
    }

    if (this.headMesh?.isMesh) replaceMaterial(this.headMesh)
  }

  /** Releases this NPC from its mount and returns it to a normal walking body. */
  dismountFromMount({ forceFall = false }: { forceFall?: boolean } = {}): void {
    this.pendingLanceChargeSpeed = 0
    this.cavalryPassthroughTimer = 0
    if (!this.mount) return
    const oldMount = this.mount
    // HP reaches zero before this actor's normal death state/callback transition.
    const airborne = oldMount.isFlyingMount && (oldMount.isAirborne || oldMount.dead || this.currentHp <= 0 || forceFall)
    const mountPosition = this._tmpDismountPosition.copy(airborne ? this.group.position : oldMount.group.position)
    if (oldMount.isFlyingMount && !airborne && !oldMount.findGroundDismountPosition(mountPosition, this.fallObstacles)) return
    if (airborne && oldMount.flight) {
      oldMount.getRiderStandingSeatWorld(mountPosition)
      this.pendingFall.begin(mountPosition, oldMount.flight.velocity)
      this.fallContext = oldMount.knockdownContext
    }
    this.mount.releaseRider()
    this.mount = null
    if (!this.rig.equipmentGripFrames) applyCharacterMountedPose(this.rig, false)
    this.rig.animation?.setEquipmentState?.({ mounted: false })
    if (!this.dead) this.animator.setLocomotion(0, false)
    this.rig.animation?.update(0)
    this._alignExternalVisualToMount(false)
    this.group.position.copy(mountPosition)
    this.group.rotation.x = this.group.rotation.z = 0
  }

  rebuildShield(): void {
    if (this.builtShieldId === this.shieldId) {
      this.shieldCollider.refreshVisibility()
      return
    }
    this.builtShieldId = this.shieldId
    this.shield.equip(this.shieldId)
    this.shieldCollider.setModel(this.shieldId)
    if (!this.dead) this.animator?.cancel()
    if (this.bowVisual) {
      this.bowArrowReleased = false
      this.attackTimer = 0
      this.bowVisual.hideArrow()
      this.bowPivot.visible = this.hasActiveRangedWeapon
      this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    }

    while (this.shieldPivot.children.length > 0) {
      this.shieldPivot.remove(this.shieldPivot.children[0])
    }
    // Moves with the shield model, also when a corpse drops it.
    this.shieldPivot.add(this.shieldModelFrame)
    if (this.shieldId) {
      WeaponMeshFactory.buildShield(this.shieldId, this.shieldPivot)
      polishWeaponMaterials(this.shieldPivot)
      if (this.rig.equipmentGripFrames) applyEquipmentAttachment(this.rig.left.handSocket, this.shieldPivot, this.shieldPivot, this.rig.equipmentGripFrames.shieldLeft, 'shield')
    }
    this.equipmentVisualLOD.register('shield', this.shieldPivot)
    this.shieldCollider.refreshVisibility()
    if (this.townCategory === 'civilian' && !this.townArmed) {
      this.swordPivot.visible = this.bowPivot.visible = this.shieldPivot.visible = false
    }
  }

  private _syncActiveMeleeEquipment(): void {
    const weapon = this.meleeWeaponId ? WEAPONS[this.meleeWeaponId] : undefined
    this.isUsingLance = weapon?.combatKind === 'lance'
    this.meleeAttackRadius = weapon?.range ?? (this.isUsingLance ? 3.9 : 1.8)
    this.meleeApproachLimit = Infinity
  }

  private _rebuildActiveMeleeVisual(): void {
    this.animator?.cancel()
    while (this.swordGripPivot.children.length > 0) {
      this.swordGripPivot.remove(this.swordGripPivot.children[0])
    }
    // A new weapon must not inherit the old blade's mounted/foot attachment.
    this.swordPivot.userData.swordAttachmentOwned = false
    delete this.swordPivot.userData.equipmentAttachmentOwned
    if (!this.meleeWeaponId || this.faction === Faction.BANDIT) return
    this.swordTipLocal.copy(
      WeaponMeshFactory.buildNpcMelee(
        this.characterFaction,
        this.aiType === AIType.RANGED ? 1 : this.tier === 4 ? 3 : this.tier,
        this.isUsingLance,
        this.swordGripPivot,
        this.meleeWeaponId ?? undefined,
      ),
    )
    this.swordGripPivot.position.set(0, 0, 0)
    this.swordGripPivot.rotation.set(0, 0, 0)
    if (this.rig.equipmentGripFrames && this.isUsingLance) {
      applyEquipmentAttachment(this.rig.right.handSocket, this.swordPivot, this.swordGripPivot, this.rig.equipmentGripFrames.lanceRight, 'lance')
    } else if (this.rig.swordGripFrame) {
      applySwordAttachment(this.rig.right.handSocket, this.swordPivot, this.swordGripPivot, this.rig.swordGripFrame, this.rig.equipmentGripFrames?.lanceRight.modelRotationLocal, this.rig.equipmentGripFrames?.lanceRight.axeMountedRotationLocal)
    }
    polishWeaponMaterials(this.swordPivot)
    this.equipmentVisualLOD.register(this.isUsingLance ? 'lance' : 'sword', this.swordGripPivot)
  }

  private _setActiveMeleeWeapon(weaponId: string | null): void {
    if (this.meleeWeaponId === weaponId) {
      this.selectedMeleeWeaponId = weaponId
      this._syncActiveMeleeEquipment()
      return
    }
    const held = this.meleeWeaponId
    this.meleeWeaponId = weaponId
    if (this.meleeWeaponId === held) {
      this._syncActiveMeleeEquipment()
      return
    }
    this._meleeDamageOverride = undefined
    this._syncActiveMeleeEquipment()
    this._rebuildActiveMeleeVisual()
  }

  /** Combat effect and model arrive together: both slots switch only once the selected item is usable. */
  private _adoptLoadedEquipment(): void {
    if (this.selectedMeleeWeaponId && this.selectedMeleeWeaponId !== this.heldMeleeWeaponId && isEquipmentUsable(this.selectedMeleeWeaponId)) {
      this._cancelEquipmentCombatState()
      this._setActiveMeleeWeapon(this.selectedMeleeWeaponId)
      this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    }
    if (this.selectedShieldId && this.selectedShieldId !== this.heldShieldId && isEquipmentUsable(this.selectedShieldId)) {
      this._cancelEquipmentCombatState()
      this.heldShieldId = this.selectedShieldId
      this.rebuildShield()
      this.animator.setEquipment(this.isUsingLance, this.hasActiveShield, this.mount?.type as MountedPoseKind)
    }
  }

  private _rebuildActiveRangedVisual(): void {
    this.bowVisual?.hideArrow()
    this.bowVisual?.dispose()
    this.bowVisual = undefined
    this.bowGripPivot.clear()
    this.bowGripPivot.position.set(0, 0, 0)
    this.bowGripPivot.rotation.set(0, 0, 0)
    this.bowGripPivot.scale.set(1, 1, 1)
    const kind = this.rangedCombatKind
    if (kind === 'javelin') {
      this.rig.right.handSocket.add(this.bowPivot)
      applyAttachmentContract(this.rig.right.handSocket, 'r', this.bowPivot, 'ranged', this.rig.rangedGripFrame ? .55 : 0, this.rig.rangedGripFrame)
      // The chosen weapon's tier controls its visual, independently of actor tier.
      WeaponMeshFactory.buildNpcRanged('roman', WEAPONS[this.rangedWeaponId!].tier, this.bowGripPivot)
    } else {
      this.rig.left.handSocket.add(this.bowPivot)
      applyBowAttachment(this.rig.left.handSocket, this.bowPivot)
      if (kind === 'bow') {
        this.bowVisual = new CharacterBowVisual(this.bowPivot, this.bowGripPivot, this.characterVisualGroup)
        this.bowVisual.rebuild(this.rangedWeaponId!, true)
        this.bowVisual.hideArrow()
      }
    }
    polishWeaponMaterials(this.bowPivot)
    this.equipmentVisualLOD.register(kind === 'javelin' ? 'pilum' : 'bow', this.bowGripPivot)
  }

  /** Read-only preflight, including temporary equipment ownership, before a caller moves any mounts. */
  canApplyCareerEquipment(loadout: UnitLoadout): boolean {
    if (this.dead || this.isFalling || this.originalCombatEquipment) return false
    const next = loadout
    if (this.townCombatRole === 'merchant' && !isTownMerchantLoadout(next)) return false
    return !(next.meleeWeaponId && WEAPONS[next.meleeWeaponId]?.type !== 'melee'
      || next.secondaryMeleeWeaponId && WEAPONS[next.secondaryMeleeWeaponId]?.type !== 'melee'
      || next.rangedWeaponId && WEAPONS[next.rangedWeaponId]?.type !== 'ranged'
      || next.shieldId && !ARMORS[next.shieldId])
  }

  /** Apply a saved permanent allocation. Resource repair and mount ownership stay with the caller. */
  applyCareerEquipment(loadout: UnitLoadout, tier?: 1 | 2 | 3 | 4): boolean {
    if (!this.canApplyCareerEquipment(loadout)) return false
    const next = { ...loadout }
    const slots = ['meleeWeaponId', 'secondaryMeleeWeaponId', 'rangedWeaponId', 'shieldId', 'mountId'] as const
    if (this.loadout && slots.every(slot => (next[slot] ?? null) === (this.loadout?.[slot] ?? null))
      && this.aiType === (next.rangedWeaponId ? AIType.RANGED : AIType.MELEE)
      && this.generatedAsCavalry === Boolean(next.mountId)
      && (tier === undefined || this.combatProfileId || this.specialCombatProfile || tier === this.tier)) return true
    const previousRanged = this.rangedWeaponId
    const ammo = this.arrows
    if (previousRanged) this.careerRangedAmmo = ammo
    this.loadout = next
    this._generatedAsCavalry = Boolean(next.mountId)
    this._aiType = next.rangedWeaponId ? AIType.RANGED : AIType.MELEE
    if (tier !== undefined && !this.combatProfileId && !this.specialCombatProfile) this._tier = tier
    this._cancelEquipmentCombatState()
    this._meleeDamageOverride = undefined
    this._setActiveMeleeWeapon(next.meleeWeaponId ?? null)
    this.rangedWeaponId = next.rangedWeaponId ?? undefined
    const rangedWeapon = this.rangedWeaponId ? WEAPONS[this.rangedWeaponId] : undefined
    this._rangedDamage = rangedWeapon
      ? applyHeroOutgoingDamage(rangedWeapon.damageMax * getRangedDamageMultiplier(this.rangedCombatKind), this.combatProfileId) : 0
    this.arrows = this.rangedWeaponId ? Math.min(30, previousRanged ? ammo : this.careerRangedAmmo ?? 30) : 0
    this.rangedActive = Boolean(this.rangedWeaponId) && this.arrows > 0
    if (previousRanged !== this.rangedWeaponId) this._rebuildActiveRangedVisual()
    this.shieldId = next.shieldId ?? null
    this.rebuildShield()
    this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    this.bowPivot.visible = this.hasActiveRangedWeapon
    if (this.townCategory === 'civilian' && !this.townArmed) {
      this.swordPivot.visible = this.bowPivot.visible = this.shieldPivot.visible = false
    }
    if (this.state === AIState.ATTACK) this.state = AIState.CHASE
    this.animator.setEquipment(this.isUsingLance, this.hasActiveShield, this.mount?.type as MountedPoseKind)
    this.rig.animation?.update(0)
    return true
  }

  /** Select between the Merchant's own weapons only between swings; never repair or remove the shield. */
  private _selectMerchantMeleeWeapon(target: Player | NPC | null): void {
    if (this.townCombatRole !== 'merchant' || this.originalCombatEquipment) return
    const id = chooseMerchantMelee(this.loadout, Boolean(target?.shield.active), this.animator.busy)
    if (id && id !== this.meleeWeaponId) this._setActiveMeleeWeapon(id)
  }

  /** Duel identity is temporary; equipment refits elsewhere never change a resident's body or HP. */
  applyTemporaryOrdinaryTier(tier: 1 | 2 | 3): void {
    if (this.townCategory || this.townCombatRole || this.visualAssetId || this.combatProfileId
      || this.specialCombatProfile || this.faction === Faction.BANDIT || this.characterTier >= 4) {
      throw new Error('Only ordinary soldiers can borrow a Duel character tier')
    }
    const original = this.originalOrdinaryTier ?? this.characterTier as 1 | 2 | 3
    this.replaceOrdinaryTier(tier)
    this.originalOrdinaryTier = original
  }

  restoreOrdinaryTier(): void {
    if (this.originalOrdinaryTier === undefined) return
    this.replaceOrdinaryTier(this.originalOrdinaryTier)
    this.originalOrdinaryTier = undefined
  }

  private replaceOrdinaryTier(tier: 1 | 2 | 3): void {
    if (tier === this.characterTier) return
    // Build first: a failed asset lookup must leave the existing resident intact.
    const staging = new THREE.Group()
    const config = { faction: this.characterFaction, tier, isPlayer: false, ordinarySoldier: true } as const
    const visual = HumanoidAssetRegistry.createCharacterVisual(staging, config)
    const ratio = this.hpRatio
    this.animator.cancel()
    this.rig.animation?.stop()
    this.swordPivot.removeFromParent()
    this.bowPivot.removeFromParent()
    this.shieldPivot.removeFromParent()
    this.bowVisual?.dispose()
    this.bowVisual = undefined
    disposeHumanoidInstanceSkeletons(this.characterVisualGroup)
    this.characterVisualGroup.clear()
    this.characterVisualGroup.add(...staging.children)
    this.bodyMesh = visual.bodyMesh as THREE.Group
    this.headMesh = visual.headMesh as THREE.Mesh
    this.rig = visual.rig
    this.bodyHitNodes = [this.rig.left.elbow, this.rig.left.wrist, this.rig.right.elbow, this.rig.right.wrist, this.rig.leftLeg.ankle, this.rig.rightLeg.ankle]
    this.headHitNode = this.rig.head
    this._characterTier = tier
    this._maxHp = resolveOrdinaryNpcHp({ faction: this.characterFaction, tier }, this.maxHp)
    this.currentHp = Math.min(this.maxHp, Math.max(0, ratio * this.maxHp))
    this.externalPelvisHeight = 0
    if (this.rig.pelvis) {
      this.characterVisualGroup.updateWorldMatrix(true, true)
      this.rig.pelvis.getWorldPosition(this._tmpPelvisWorld)
      this.externalPelvisHeight = this.characterVisualGroup.worldToLocal(this._tmpPelvisWorld).y
    }
    this.rig.right.handSocket.add(this.swordPivot)
    applyAttachmentContract(this.rig.right.handSocket, 'r', this.swordPivot, 'melee', this.characterFaction === 'viking' ? 0.15 : 0.10)
    this.swordPivot.userData.swordAttachmentOwned = false
    this.rig.left.handSocket.add(this.shieldPivot)
    this.shieldPivot.position.set(0, 0.124, 0.019)
    this.shieldPivot.rotation.set(-1.42, Math.PI, -0.12)
    this.builtShieldId = undefined
    this.rebuildShield()
    this.animator = new CharacterCombatAnimator(this.rig, this.swordPivot, this.bowPivot)
    this._rebuildActiveRangedVisual()
    this._rebuildActiveMeleeVisual()
    const lod = this.bodyMesh.children.find((child): child is THREE.LOD => child instanceof THREE.LOD)
    if (lod) {
      this.equipmentVisualLOD.followHumanoid(lod)
      bindAllegianceRimLight(lod, () => allegianceRimAttitude(this))
    }
    this.animator.setEquipment(this.isUsingLance, this.hasActiveShield, this.mount?.type as MountedPoseKind)
    this._alignExternalVisualToMount(Boolean(this.mount))
    this.rig.animation?.update(0)
  }

  /** Synchronizes combat values and visuals without replacing the Town loadout. Mounts are owned by the caller. */
  applyTemporaryCombatLoadout(loadout: UnitLoadout, tier?: UnitTier, squadId?: SquadId, presetId?: UnitPresetId): void {
    if (!this.originalCombatEquipment) {
      this.originalCombatEquipment = {
        tier: this.tier,
        squadId: this.squadId,
        presetId: this.presetId,
        meleeWeaponId: this.selectedMeleeWeaponId,
        meleeDamageOverride: this._meleeDamageOverride,
        rangedWeaponId: this.rangedWeaponId,
        rangedDamage: this._rangedDamage,
        shieldId: this.selectedShieldId,
        ammo: this.arrows,
        rangedActive: this.rangedActive,
      }
    }
    this._cancelEquipmentCombatState()
    if (tier !== undefined) this._tier = tier
    if (squadId !== undefined) this._squadId = squadId
    if (presetId !== undefined) this.presetId = presetId
    this._meleeDamageOverride = undefined
    this._setActiveMeleeWeapon(loadout.meleeWeaponId ?? null)
    this.rangedWeaponId = loadout.rangedWeaponId ?? undefined
    const rangedWeapon = this.rangedWeaponId ? WEAPONS[this.rangedWeaponId] : undefined
    this._rangedDamage = rangedWeapon
      ? applyHeroOutgoingDamage(rangedWeapon.damageMax * getRangedDamageMultiplier(this.rangedCombatKind), this.combatProfileId)
      : 0
    this.arrows = this.rangedWeaponId ? 30 : 0
    this.rangedActive = Boolean(this.rangedWeaponId)
    this._rebuildActiveRangedVisual()
    this.shieldId = loadout.shieldId ?? null
    this.rebuildShield()
    this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    this.bowPivot.visible = this.hasActiveRangedWeapon
    if (this.townCategory === 'civilian' && !this.townArmed) {
      this.swordPivot.visible = this.bowPivot.visible = this.shieldPivot.visible = false
    }
    if (this.state === AIState.ATTACK) this.state = AIState.CHASE
    this.animator.setEquipment(this.isUsingLance, this.hasActiveShield, this.mount?.type as MountedPoseKind)
    this.rig.animation?.update(0)
  }

  /** Multiple temporary selections still restore the equipment held before the first override. */
  restoreCombatLoadout(): void {
    const original = this.originalCombatEquipment
    if (!original) return
    this._cancelEquipmentCombatState()
    this._tier = original.tier
    this._squadId = original.squadId
    this.presetId = original.presetId
    this._setActiveMeleeWeapon(original.meleeWeaponId)
    this._meleeDamageOverride = original.meleeDamageOverride
    this.rangedWeaponId = original.rangedWeaponId
    this._rangedDamage = original.rangedDamage
    this.arrows = original.ammo
    this.rangedActive = original.rangedActive
    this._rebuildActiveRangedVisual()
    this.shieldId = original.shieldId
    this.rebuildShield()
    this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    this.bowPivot.visible = this.hasActiveRangedWeapon
    this.originalCombatEquipment = null
    if (this.townCategory === 'civilian' && !this.townArmed) {
      this.swordPivot.visible = this.bowPivot.visible = this.shieldPivot.visible = false
    }
    this.animator.setEquipment(this.isUsingLance, this.hasActiveShield, this.mount?.type as MountedPoseKind)
    this.rig.animation?.update(0)
  }

  private _cancelEquipmentCombatState(): void {
    this.animator.cancel()
    this.bowArrowReleased = false
    this.attackTimer = 0
    this.attackHitProcessed = false
    this.meleeApproachLimit = Infinity
    this.meleeApproachTarget = null
    this.pendingLanceChargeSpeed = 0
    this.bowVisual?.hideArrow()
  }

  private _refreshActiveShield(): void {
    this.shield.shieldRaised = this.shield.active && this.tacticalOrder === 'defend'
    this.shieldCollider.refreshVisibility()
    this.animator.setEquipment(this.isUsingLance, this.shield.active, this.mount?.type as MountedPoseKind)
    this.animator.setShieldRaised(this.shield.shieldRaised)
  }

  private _restoreCombatReadyRangedVisual(): void {
    if (!this.hasActiveRangedWeapon || this.townCategory === 'civilian' && !this.townArmed) return
    this.swordPivot.visible = false
    this.bowPivot.visible = true
    this._refreshActiveShield()
  }

  private _isVikingFootSpecialist(): boolean {
    return this.originalCombatEquipment === null && this.townCombatRole !== 'merchant' && this.specialCombatProfile !== 'maki-ranger' && this.characterFaction === 'viking'
      && !this.generatedAsCavalry
      && (this.presetId === 'viking_berserker' || this.presetId === 'viking_spearman' || this.presetId === 'viking_archer')
  }

  private _restoreVikingDefensiveStance(): void {
    if (!this._isVikingFootSpecialist() || !this.loadout) return
    this._cancelEquipmentCombatState()
    this._setActiveMeleeWeapon(this.loadout.meleeWeaponId ?? null)
    this.shieldId = this.loadout.shieldId ?? null
    this.rangedActive = Boolean(this.rangedWeaponId) && this.arrows > 0
    this.rebuildShield()
    this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    this.bowPivot.visible = this.hasActiveRangedWeapon
  }

  private _enterVikingChargeStance(): void {
    if (!this._isVikingFootSpecialist() || !this.loadout || this._usesReversibleRangedSwitch()) return
    this._cancelEquipmentCombatState()
    const chargeWeapon = this.presetId === 'viking_spearman' && WEAPONS[this.loadout.meleeWeaponId ?? '']?.combatKind === 'lance'
      ? (this.loadout.secondaryMeleeWeaponId ?? this.loadout.meleeWeaponId ?? null)
      : (this.loadout.meleeWeaponId ?? null)
    this._setActiveMeleeWeapon(chargeWeapon)
    this.shieldId = null
    this.rangedActive = false
    this.rebuildShield()
    this.swordPivot.visible = true
    this.bowPivot.visible = false
    if (this.state === AIState.ATTACK) {
      this.state = AIState.CHASE
      this.attackTimer = 0
      this.attackHitProcessed = false
    }
  }

  /** Charging out of an opened wedge: a faster, more tiring sprint, shield held up through each blow. */
  private wedgeChargeRelease = false
  private get wedgeChargeActive(): boolean {
    return this.wedgeChargeRelease && this.tacticalOrder === 'charge' && !this.battleFormation
  }

  /** A charge lasts as long as the sprint: out of stamina, the soldier fights on under Attack. */
  private _endSpentCharge(): void {
    // A rider released from a wedge charges on its ride-through cycle, which the wedge ends itself.
    if (this.tacticalOrder !== 'charge' || this.dead || this.stamina > 0 || this.wedgeChargeRelease) return
    this.setTacticalOrder('attack')
  }

  releaseWedgeCharge(): void {
    this.setTacticalOrder('charge')
    this.wedgeChargeRelease = !this.dead
  }

  setTacticalOrder(order: TacticalOrder): void {
    this.wedgeChargeRelease = false
    this.battleFormation = null
    this.pursuitBlockedTargets.clear()
    this.layeredCombatMovement = false
    if (order !== 'attack' && order !== 'defend') this.releaseOutpostRampartGarrison()
    if (this.mount?.isFlyingMount) this.setEagleFlightOrder(null)
    this.formationTarget = null
    this.followTarget = null
    this.followSlotIndex = -1
    this.followCombatActive = false
    this._resetFollowNavigation()
    this._friendlyBypass.clear()
    this._clearNavigationPath()
    this._clearObstacleDetour()
    this._clearSiegeFallback()
    this.tacticalOrder = order
    if (order === 'follow') this.assignSiegeObstacle(null)
    this.shield.shieldRaised = this.shield.active && order === 'defend'
    if (this.dead) return
    if (order === 'defend') this._restoreVikingDefensiveStance()
    else if (order === 'charge') {
      this._enterVikingChargeStance()
      this._targetAcquisitionInitialized = false
      if (this.state === AIState.IDLE || this.state === AIState.ALERT) this.state = AIState.CHASE
    }
    this._restoreCombatReadyRangedVisual()
  }

  assignFormationTarget(commandId: number, target: THREE.Vector3, facing: THREE.Vector3, speedLimit?: number, arrivalOrder?: TacticalOrder, reached = false): void {
    if (this.dead) return
    this.battleFormation = null
    this.pursuitBlockedTargets.clear()
    this.releaseOutpostRampartGarrison()
    this._clearNavigationPath()
    this._clearObstacleDetour()
    this._clearSiegeFallback()
    this._cancelEquipmentCombatState()
    this.assignSiegeObstacle(null)
    this.tacticalOrder = arrivalOrder ?? 'formation'
    this.followTarget = null
    this.followSlotIndex = -1
    this.followCombatActive = false
    this._resetFollowNavigation()
    this._friendlyBypass.clear()
    this.formationTarget = createFormationTarget(commandId, target, facing, speedLimit, arrivalOrder, reached)
    this.state = AIState.CHASE
    this._restoreCombatReadyRangedVisual()
  }

  /** Refresh a moving slot without restarting recovery for the same live order. */
  refreshFormationTarget(commandId: number, position: THREE.Vector3, facing: THREE.Vector3, speedLimit?: number, arrivalOrder?: TacticalOrder): boolean {
    // Local detours and stalled-friendly recovery keep their progress and
    // revalidate live blockers; only the moved endpoint's A* route is dropped.
    if (this.dead || !refreshFormationTarget(this.formationTarget, this.tacticalOrder, commandId, position, facing,
      speedLimit, arrivalOrder, this._navigationPath)) return false
    this.state = AIState.CHASE
    return true
  }

  /**
   * Keep this soldier on its battle-formation seat. A moving seat is refreshed in place; a soldier
   * that left its seat (a fight, a push) walks back only once its current blow has finished.
   * Unlike assignFormationTarget, a live swing or drawn bow is never cancelled here.
   */
  holdBattleFormationSeat(seat: BattleFormationSeatState, position: THREE.Vector3, facing: THREE.Vector3, speedLimit: number): void {
    if (this.dead) return
    // A wall-walk seat keeps (or takes up) the rampart duty of its wall; any other seat gives it up.
    if (seat.rampart && !this.isMounted) {
      if (this.standsOnOutpostRampart) { if (!this.rampartDuty.isOutpostActive) this.rampartDuty.activateOutpost() }
      else if (!this.isTownRampartGarrisonActive) this.rampartDuty.activateTown(false)
    } else if (this.isTownRampartGarrisonActive || this.rampartDuty.isOutpostActive) this.releaseOutpostRampartGarrison()
    if (this.battleFormation !== seat) {
      if (this.mount?.isFlyingMount) this.setEagleFlightOrder(null)
      this.assignSiegeObstacle(null)
      this.followTarget = null
      this.followSlotIndex = -1
      this.followCombatActive = false
      this._resetFollowNavigation()
      this.battleFormation = seat
      this._battleScanFrames = 0
      if (seat.meleeOnly && this.rangedActive && !this.animator.busy && this.meleeWeaponId) this._switchToMelee()
    }
    const target = this.formationTarget
    if (target && target.commandId === seat.commandId) {
      // A marching seat moves a little every frame: track it exactly (no step quantisation, which
      // made soldiers arrive, stop and restart several times a second).
      if (target.position.distanceToSquared(position) > 2.25) this._clearNavigationPath()
      if (target.position.distanceToSquared(position) > 1e-6) {
        target.position.copy(position)
        if (seat.velocity.x ** 2 + seat.velocity.z ** 2 <= BATTLE_SEAT_MARCHING_SQ) target.reached = false
      }
      target.facing.copy(facing).setY(0).normalize()
      target.speedLimit = speedLimit
      if (this.tacticalOrder !== 'formation' && this.state !== AIState.ATTACK) this.tacticalOrder = 'formation'
      return
    }
    if (this.animator.busy || this.state === AIState.ATTACK) return
    this._clearNavigationPath()
    this._clearObstacleDetour()
    this._friendlyBypass.clear()
    this.tacticalOrder = 'formation'
    this.formationTarget = createFormationTarget(seat.commandId, position, facing, speedLimit)
    this.state = AIState.CHASE
  }

  /** Stands the soldier directly onto his opening battle-formation seat without walking there. */
  snapToBattleFormationSeat(position: THREE.Vector3, heading: number): void {
    this.group.position.copy(position)
    this.group.rotation.y = heading
    if (this.formationTarget) {
      this.formationTarget.position.copy(position)
      this.formationTarget.facing.set(Math.sin(heading), 0, Math.cos(heading))
      this.formationTarget.reached = true
    }
    this.state = AIState.IDLE
  }

  /** Nearest enemy for a battle-formation seat, rescanned every few frames; the target in weapon reach, or null. */
  private _battleFormationContact(player: Player, allNPCs: NPC[], hostileNpcGrid: SpatialGrid<NPC> | null,
    playerBodyBaseOffset: number): NpcTargetInfo | null {
    const seat = this.battleFormation
    if (!seat) return null
    if (this._battleTargetNpc?.dead) this._battleScanFrames = 0
    if (--this._battleScanFrames <= 0) {
      this._battleScanFrames = 4 + Math.floor(this._initialStaggerPhase * 4)
      const found = this._findTarget(player, allNPCs, hostileNpcGrid)
      this._battleTargetNpc = found && !found.isDead ? found.npc ?? null : null
      this._battleTargetPlayer = Boolean(found && !found.isDead && found.isPlayer)
    }
    let info: NpcTargetInfo | null = null
    if (this._battleTargetPlayer && !player.dead && player.targetable) {
      info = { position: this._getPlayerPosition(player, this._tmpTargetPosition), isDead: false, isPlayer: true }
    } else if (this._battleTargetNpc && !this._battleTargetNpc.dead) {
      info = { position: this._battleTargetNpc.combatPosition, isDead: false, isPlayer: false, npc: this._battleTargetNpc }
    }
    seat.target = info ? { x: info.position.x, z: info.position.z } : null
    // Archers loose as soon as an enemy is inside their weapon's real range, but only from their
    // seats: one left behind by the march catches up first, then shoots again.
    const seated = !this.formationTarget || this.combatPosition.distanceToSquared(this.formationTarget.position) <= BATTLE_RANGED_SEAT_LEASH_SQ
    seat.contact = Boolean(info && (this.hasActiveRangedWeapon
      ? seated && this.combatPosition.distanceToSquared(info.position) <= this.maxRangedAttackDistance ** 2
      : this._isTargetInDefendRange(info.position, info.isPlayer ? playerBodyBaseOffset : 0)))
    return seat.contact ? info : null
  }

  assignFollowTarget(target: NPC | Player, slotIndex: number, localOffset = followLocalOffset(slotIndex, this.isMounted), marchSpeed?: number,
    anchor?: { position: THREE.Vector3; yaw: number }): void {
    if (this.dead || target === this) return
    this.battleFormation = null
    this.pursuitBlockedTargets.clear()
    this.releaseOutpostRampartGarrison()
    if (this.mount?.isFlyingMount) this.setEagleFlightOrder(null)
    this._clearNavigationPath()
    this._clearObstacleDetour()
    this._clearSiegeFallback()
    this._cancelEquipmentCombatState()
    this.assignSiegeObstacle(null)
    this.tacticalOrder = 'follow'
    this.followTarget = target
    this.followSlotIndex = Math.max(0, Math.floor(slotIndex))
    this.followLocalOffset.copy(localOffset)
    this.followSmoothedLeaderPosition.copy(anchor?.position ?? target.combatPosition)
    this.followSmoothedLeaderYaw = anchor?.yaw ?? target.group.rotation.y
    this.followCombatActive = false
    this._resetFollowNavigation()
    this._friendlyBypass.clear()
    this.followNavigationCheckRemaining = this._initialStaggerPhase * .6
    const position = followSlotWorldPosition(this.followSmoothedLeaderPosition, this.followSmoothedLeaderYaw, this.followLocalOffset)
    const layeredNav = this._activeNavigationWorld?.outpostNav
    if (layeredNav) {
      const leaderLayer = layeredNav.getNavLayer(this.followSmoothedLeaderPosition)
      const isDisallowedFromRamparts = Boolean(this.mount?.isFlyingMount || (this.isMounted || this.mount) && !layeredNav.hasMountedAccess || (this as any).isAnimal || (this as any).species)
      if (isRampartLayer(leaderLayer)) {
        if (!isDisallowedFromRamparts) {
          const side = layerSide(leaderLayer)
          const deck = side !== null ? layeredNav.getDeck(side) : layeredNav.layout.bridge
          const stair = side !== null ? layeredNav.getStair(side) : undefined
          if (deck) {
            if (leaderLayer === 'rampart_gate') {
              clampFollowSlotToBridge(position, this.followSmoothedLeaderPosition, this.followSlotIndex, layeredNav.layout)
            } else {
              clampFollowSlotToDeck(position, position, this.followSmoothedLeaderPosition, this.followSlotIndex, deck, this.followSmoothedLeaderYaw, stair)
            }
          }
        } else {
          position.y = getTerrainHeight(position.x, position.z)
        }
      } else if (isStairLayer(leaderLayer)) {
        if (!isDisallowedFromRamparts) {
          const side = layerSide(leaderLayer)!
          const stair = layeredNav.getStair(side)
          const deck = layeredNav.getDeck(side)
          if (stair) {
            clampFollowSlotToStair(position, this.followSmoothedLeaderPosition, this.followSlotIndex, stair, deck, this.followSmoothedLeaderYaw)
          }
        } else {
          position.y = getTerrainHeight(position.x, position.z)
        }
      }
    }
    if (!this.mount?.isFlyingMount) this._activeNavigationWorld?.townNav?.clampFollow(position, this.followSmoothedLeaderPosition, this.followSlotIndex, this.isMounted)
    if (layeredNav && this.isMounted && !this.mount?.isFlyingMount
      && layeredNav.hasMountedAccess && isRampartLayer(layeredNav.getNavLayer(this.followSmoothedLeaderPosition))) {
      layeredNav.clampMountedFollow(position, this.followSmoothedLeaderPosition, this.followSlotIndex, target)
    }
    this.formationTarget = {
      commandId: -1,
      position,
      facing: new THREE.Vector3(Math.sin(target.group.rotation.y), 0, Math.cos(target.group.rotation.y)),
      reached: false,
      speedLimit: marchSpeed,
    }
    this.state = AIState.IDLE
    this._restoreCombatReadyRangedVisual()
  }

  private _meleeAction(): Exclude<CombatAction, 'idle' | 'bowAim' | 'bowRelease'> {
    if (this.faction === Faction.BANDIT) return 'swordSlash'
    if (this.isUsingLance) return this.isMounted ? 'mountedLance' : 'lanceThrust'
    if (WEAPONS[this.meleeWeaponId ?? '']?.animationKind === 'axe') return this.hasActiveShield ? 'axeAttack1H' : 'axeAttack2H'
    return 'swordSlash'
  }

  private _getElevatedRangedAimPoint(targetWorld: THREE.Vector3): THREE.Vector3 {
    const origin = this._tmpRangedOrigin
    this.settlePose()
    if (this.bowVisual) this.bowVisual.getNockPosition(origin)
    else origin.copy(this.group.position).setY(this.group.position.y + 1.0)

    const aimPoint = this._tmpRangedTarget.copy(targetWorld)
    aimPoint.y += 1.4 + this.rangedTargetHeightOffset
    const dx = aimPoint.x - origin.x
    const dz = aimPoint.z - origin.z
    const horizontalDistanceSq = dx * dx + dz * dz
    const horizontalDistance = Math.sqrt(horizontalDistanceSq)

    if (this.rangedCombatKind && horizontalDistance > 1e-4) {
      const speed = this.rangedProjectileSpeed
      const speedSq = speed * speed
      const heightDelta = aimPoint.y - origin.y
      const discriminant = speedSq * speedSq
        - PROJECTILE_GRAVITY * (
          PROJECTILE_GRAVITY * horizontalDistanceSq
          + 2 * heightDelta * speedSq
        )

      if (discriminant >= 0) {
        const tanTheta = (speedSq - Math.sqrt(discriminant))
          / (PROJECTILE_GRAVITY * horizontalDistance)
        aimPoint.y = origin.y + horizontalDistance * tanTheta
        return aimPoint
      }
    }

    // Preserve the existing heuristic only as an unreachable/invalid-data fallback.
    aimPoint.y += horizontalDistanceSq * RANGED_AIM_LIFT_PER_METER_SQ
    return aimPoint
  }

  private _updateBowVisual(drawRatio: number, targetWorld: THREE.Vector3): void {
    const aim = this._getElevatedRangedAimPoint(targetWorld)
    this.bowVisual?.update(drawRatio, aim, this.hasActiveRangedWeapon && !this.bowArrowReleased)
  }

  /** Applies an exact saved combat HP value without reapplying T4 damage modifiers. */
  restoreCombatHealth(hp: number): void {
    const restoredHp = Math.min(this.maxHp, Math.max(0, Number.isFinite(hp) ? hp : this.maxHp))
    if (restoredHp === 0) {
      if (!this.dead) this.takeDamage(this.maxHp * 100)
      return
    }
    if (!this.dead) this.currentHp = restoredHp
  }

  /** Presentation hit-stop on this body's animation clock; total action time is unchanged. */
  holdForImpact(seconds: number): void { this.animator.holdForImpact(seconds) }

  takeDamage(amount: number): boolean {
    return this._applyDamage(amount, false)
  }

  takeFallDamage(amount: number): boolean { return this._applyDamage(amount, true) }

  private _applyDamage(amount: number, environmental: boolean): boolean {
    if (this.state === AIState.DEAD) return false

    this.currentHp = Math.max(0, this.currentHp - (environmental ? amount : applyHeroIncomingDamage(amount, this.combatProfileId)))
    // Every faction flinches; the additive upper-body recoil never cancels an attack or its hit clock.
    // LOD2 bodies are too small and coarse to read it, so they skip the extra mixer work.
    if (this.currentHp > 0 && amount > 0 && this.currentLod < 2) this.rig.animation?.playHitReaction?.()
    if (this.state === AIState.IDLE && !this.encounterOrigin) {
      this.state = AIState.ALERT
      this.alertTimer = 0.4
    }

    if (this.currentHp <= 0) {
      this.formationTarget = null
      this._clearObstacleDetour()
      this._clearSiegeFallback()
      this.dismountFromMount()
      this.state = AIState.DEAD
      this.deathFade.start(this.group)
      this.animator.cancel()
      // The corpse lets go of everything it held (see heldDrop below), so no grip or guard pose.
      this.animator.setEquipment(false, false, undefined, false)
      this.rig.animation?.setEquipmentState?.({ mounted: false })
      this.rig.animation?.play('death', { fadeSeconds: 0.12, loop: false })
      this.heldDrop.drop(this.group, [this.swordPivot, this.shieldPivot, this.bowPivot],
        this.rig.pelvis && this.torsoAnchor ? [this.rig.pelvis, this.torsoAnchor] : undefined)
      this.respawnTimer = RESPAWN_TIME
      for (const cb of this.onDeathCallbacks) cb(this)
    }
    return true
  }

  private _movementObstacleRadius(): number {
    return this.isMounted ? NPC_MOUNTED_OBSTACLE_RADIUS : NPC_FOOT_OBSTACLE_RADIUS
  }

  private _movementObstacleHeight(): number {
    return this.isMounted ? NPC_MOUNTED_OBSTACLE_HEIGHT : NPC_FOOT_OBSTACLE_HEIGHT
  }

  private _detourLookAhead(): number {
    return this.isMounted ? NPC_DETOUR_MOUNTED_LOOKAHEAD : NPC_DETOUR_FOOT_LOOKAHEAD
  }

  private _detourProgressDistance(): number {
    return this.isMounted ? NPC_DETOUR_MOUNTED_PROGRESS_DISTANCE : NPC_DETOUR_FOOT_PROGRESS_DISTANCE
  }

  private _clearObstacleDetour(): void {
    this._detourActive = false
    this._detourObstacle = null
    this._detourStuckElapsed = 0
  }

  private _activateObstacleDetour(plan: ObstacleDetourPlan): void {
    this._detourActive = true
    this._detourObstacle = plan.obstacle
    this._detourSide = plan.side
    this._detourWaypoint.copy(plan.waypoint)
    this._detourProgressAnchor.copy(this.combatPosition)
    this._detourStuckElapsed = 0
  }

  private _applyPersistentObstacleDetour(
    moveDir: THREE.Vector3,
    target: THREE.Vector3,
    dt: number,
    obstacles: ObstacleData[],
  ): void {
    const position = this.combatPosition
    const radius = this._movementObstacleRadius()
    const height = this._movementObstacleHeight()
    const lookAhead = this._detourLookAhead()
    const arrivalDistance = this.isMounted ? 1.1 : 0.65

    if (this._detourActive) {
      // Stop following the old waypoint as soon as its obstacle is no longer the
      // first blocker on the direct route. A different farther obstacle will get
      // its own detour only when it enters local look-ahead range.
      const directBlocker = findBlockingObstacleAlongPath(
        position,
        target,
        radius,
        height,
        0,
        obstacles,
      )
      if (directBlocker !== this._detourObstacle) {
        this._clearObstacleDetour()
      } else {
        const progressDistance = this._detourProgressDistance()
        if (position.distanceToSquared(this._detourProgressAnchor) >= progressDistance * progressDistance) {
          this._detourProgressAnchor.copy(position)
          this._detourStuckElapsed = 0
        } else {
          this._detourStuckElapsed += dt
        }

        // No meaningful progress while detouring: explicitly try the opposite side.
        if (this._detourStuckElapsed >= NPC_DETOUR_STUCK_SECONDS) {
          const alternateSide: ObstacleDetourSide = this._detourSide === 1 ? -1 : 1
          const alternatePlan = findObstacleDetourPlan(
            position,
            target,
            radius,
            height,
            0,
            obstacles,
            alternateSide,
            lookAhead * 2,
          )
          if (alternatePlan) {
            this._activateObstacleDetour(alternatePlan)
          } else {
            this._clearObstacleDetour()
          }
        }

        if (
          this._detourActive
          && position.distanceToSquared(this._detourWaypoint) <= arrivalDistance * arrivalDistance
        ) {
          const nextPlan = findObstacleDetourPlan(
            position,
            target,
            radius,
            height,
            0,
            obstacles,
            this._detourSide,
            lookAhead,
          )
          if (nextPlan) this._activateObstacleDetour(nextPlan)
          else this._clearObstacleDetour()
        }
      }
    }

    if (!this._detourActive) {
      const plan = findObstacleDetourPlan(
        position,
        target,
        radius,
        height,
        0,
        obstacles,
        undefined,
        lookAhead,
      )
      if (plan) this._activateObstacleDetour(plan)
    }

    if (this._detourActive) {
      moveDir.copy(this._detourWaypoint).sub(position)
      moveDir.y = 0
      if (moveDir.lengthSq() > 0.0001) moveDir.normalize()
    }
  }

  private _clearNavigationPath(): void {
    this._navigationPath.clear()
  }

  private _resetFollowNavigation(): void {
    this.followNavigationActive = false
    this.followNavigationCheckRemaining = 0
    this.followGoalSyncRemaining = 0
    this.followNavigationGoal.set(0, 0, 0)
  }

  private _resolveNavigationMoveTarget(
    humanTarget: THREE.Vector3,
    obstacles: ObstacleData[],
    navigationWorld: NavigationWorld | null,
  ): NavigationRouteKind {
    if (!navigationWorld) {
      this._tmpNavigationTarget.copy(humanTarget)
      return 'direct'
    }

    const directBlocker = findBlockingObstacleAlongPath(
      this.combatPosition,
      humanTarget,
      this._movementObstacleRadius(),
      this._movementObstacleHeight(),
      0,
      obstacles,
    )

    return this._navigationPath.resolveMoveTarget(
      this.combatPosition,
      humanTarget,
      navigationWorld,
      directBlocker !== null,
      this._tmpNavigationTarget,
      this.isMounted ? NPC_MOUNTED_PATH_ARRIVAL : undefined,
    )
  }

  /** Join human pursuit to the same follower's legal gate approach before
   * classifying the human as unreachable. Explicit travel/duty keeps its owner. */
  private _resolveChaseNavigation(request: LayeredNavigationRequest, obstacles: ObstacleData[]): typeof this._chaseNavigation {
    request.attackableGate = pursuitMayBreachGate(this, Boolean(this.encounterOrigin)) ? this._gateDamageAllowed : undefined
    const result = this._chaseNavigation
    result.step = this._layeredNavigationRoute.resolve(request, obstacles, this._tmpNavigationTarget)
    result.route = result.step?.route ?? (this.hasSiegeObstacle ? 'unreachable' : !request.skipGroundNavigation
      ? this._resolveNavigationMoveTarget(request.goal, obstacles, request.world) : 'direct')
    if (!result.step && request.skipGroundNavigation) this._tmpNavigationTarget.copy(request.goal)
    if (result.route === 'unreachable' && !this.hasSiegeObstacle) {
      result.step = this._layeredNavigationRoute.resolveBlockedPursuit(request, obstacles, this._tmpNavigationTarget) ?? result.step
      result.route = result.step?.route ?? result.route
    }
    return result
  }

  /** Gate shots use the existing ballistic LOS/range owner; melee first reaches
   * the safe exterior approach, then uses the ordinary structure attack point. */
  private _readyPursuitGate(step: LayeredNavigationStep | null, obstacles: ObstacleData[]): ObstacleData | null {
    const gate = step?.breach
    if (!gate || !this._isAttackableObstacle(gate)) return null
    if (!this.hasActiveRangedWeapon) return step.approachReached ? gate : null
    const aim = this._getObstacleAttackPoint(gate, this._tmpSiegeTarget)
    if (this._rangedObstacleDistance(aim) > this.maxRangedAttackDistance) return null
    const blocker = this._findRangedTrajectoryBlocker(aim, obstacles)
    return blocker === null || blocker === gate ? gate : null
  }

  private _clearSiegeFallback(): void {
    this._siegeTargetObstacle = null
  }

  private _isAttackableObstacle(obstacle: ObstacleData | null): obstacle is ObstacleData {
    return isObstacleAttackableByActor(
      obstacle?.damageable,
      this.characterFaction,
      this.hasActiveRangedWeapon,
      this.duelHostile,
    )
  }

  private _activateDirectObstacle(blocker: ObstacleData | null): boolean {
    if (!this._isAttackableObstacle(blocker)) return false

    this._siegeTargetObstacle = blocker
    this._clearObstacleDetour()
    this.attackTimer = 0
    this.attackHitProcessed = false
    return true
  }

  private _findDirectDamageableBlocker(
    humanTarget: THREE.Vector3,
    obstacles: ObstacleData[],
  ): ObstacleData | null {
    const blocker = findBlockingObstacleAlongPath(
      this.combatPosition,
      humanTarget,
      this._movementObstacleRadius(),
      this._movementObstacleHeight(),
      0,
      obstacles,
      this._detourLookAhead() * 2,
    )
    return this._isAttackableObstacle(blocker) ? blocker : null
  }

  private _distanceToObstacleXZ(obstacle: ObstacleData): number {
    const position = this.combatPosition
    const closestX = THREE.MathUtils.clamp(position.x, obstacle.box.min.x, obstacle.box.max.x)
    const closestZ = THREE.MathUtils.clamp(position.z, obstacle.box.min.z, obstacle.box.max.z)
    return Math.hypot(position.x - closestX, position.z - closestZ)
  }

  private _rangedObstacleDistance(point: THREE.Vector3): number {
    return Math.hypot(point.x - this.combatPosition.x,
      point.y + RANGED_AI_TARGET_HEIGHT - this.combatPosition.y, point.z - this.combatPosition.z)
  }

  private _getObstacleAttackPoint(obstacle: ObstacleData, out: THREE.Vector3): THREE.Vector3 {
    const projectileBoxes = obstacle.projectileBoxes
    if (this.hasActiveRangedWeapon && projectileBoxes && projectileBoxes.length > 0) {
      let closestDistSq = Infinity
      for (const box of projectileBoxes) {
        box.getCenter(this._tmpSiegeCandidateCenter)
        if (obstacle.projectileWorldToLocal) {
          this._tmpSiegeCandidateCenter.applyMatrix4(this.obstacleLocalToWorld.copy(obstacle.projectileWorldToLocal).invert())
        }
        const distSq = this.combatPosition.distanceToSquared(this._tmpSiegeCandidateCenter)
        if (distSq < closestDistSq) {
          closestDistSq = distSq
          out.copy(this._tmpSiegeCandidateCenter)
        }
      }
      out.y -= RANGED_AI_TARGET_HEIGHT
      return out
    }

    obstacle.box.clampPoint(this.combatPosition, out)
    out.y = (obstacle.box.min.y + obstacle.box.max.y) * 0.5
    return out
  }

  private _isObstacleInMeleeRange(obstacle: ObstacleData, extraReach = 0): boolean {
    return this._distanceToObstacleXZ(obstacle) <= this.meleeAttackRadius + extraReach
  }

  /**
   * The trace is a pure function of the shooter position, aim point, projectile speed and the
   * obstacle set, so repeated queries with identical inputs inside one simulation entry (the
   * rampart/attack/chase/mission sight caches are independent and tend to expire on the same
   * frame) return the first result instead of re-tracing. Nothing carries across entries, and
   * no entry open (serial 0) means no reuse.
   */
  private _findRangedTrajectoryBlocker(
    target: THREE.Vector3,
    obstacles: ObstacleData[],
  ): ObstacleData | null {
    const memo = blockerMemo
    const origin = this.combatPosition
    const speed = this.rangedProjectileSpeed
    const mountedHigh = this.isMountedTownRampartGarrisonEnabled && this.isMounted
    const revision = obstacleTopologyRevision(obstacles)
    const reusable = blockerQuerySerial > 0
    if (reusable && memo.npc === this && memo.serial === blockerQuerySerial && memo.obstacles === obstacles
      && memo.revision === revision && memo.speed === speed && memo.mountedHigh === mountedHigh
      && memo.ox === origin.x && memo.oy === origin.y && memo.oz === origin.z
      && memo.tx === target.x && memo.ty === target.y && memo.tz === target.z) return memo.value
    const value = this._traceRangedTrajectoryBlocker(target, obstacles)
    if (reusable) {
      memo.npc = this
      memo.serial = blockerQuerySerial
      memo.obstacles = obstacles
      memo.revision = revision
      memo.speed = speed
      memo.mountedHigh = mountedHigh
      memo.ox = origin.x; memo.oy = origin.y; memo.oz = origin.z
      memo.tx = target.x; memo.ty = target.y; memo.tz = target.z
      memo.value = value
    }
    return value
  }

  private _traceRangedTrajectoryBlocker(
    target: THREE.Vector3,
    obstacles: ObstacleData[],
  ): ObstacleData | null {
    // Match AI fireability to the real gravity-driven projectile instead of a
    // straight ray. The launch point is actor-stable so bow draw animation
    // cannot toggle clear/blocked between adjacent frames.
    const origin = this._tmpRangedOrigin
      .copy(this.combatPosition)
      .setY(this.combatPosition.y + (this.isMountedTownRampartGarrisonEnabled && this.isMounted ? 2.6 : RANGED_AI_LAUNCH_HEIGHT))
    const targetPoint = this._tmpRangedLosTarget
      .copy(target)
      .setY(target.y + RANGED_AI_TARGET_HEIGHT)

    const dx = targetPoint.x - origin.x
    const dz = targetPoint.z - origin.z
    const horizontalDistanceSq = dx * dx + dz * dz
    if (horizontalDistanceSq <= 1e-6) return null

    const horizontalDistance = Math.sqrt(horizontalDistanceSq)
    const speed = this.rangedProjectileSpeed
    const speedSq = speed * speed
    const heightDelta = targetPoint.y - origin.y
    const discriminant = speedSq * speedSq
      - PROJECTILE_GRAVITY * (
        PROJECTILE_GRAVITY * horizontalDistanceSq
        + 2 * heightDelta * speedSq
      )

    if (discriminant < 0) {
      return findBlockingProjectileObstacleAlongPath(origin, targetPoint, obstacles)
    }

    // Use the low-angle ballistic solution, matching the actual NPC aim helper.
    const tanTheta = (speedSq - Math.sqrt(discriminant))
      / (PROJECTILE_GRAVITY * horizontalDistance)
    const horizontalSpeed = speed / Math.sqrt(1 + tanTheta * tanTheta)
    if (horizontalSpeed <= 1e-6) {
      return findBlockingProjectileObstacleAlongPath(origin, targetPoint, obstacles)
    }

    const verticalSpeed = horizontalSpeed * tanTheta
    const unitX = dx / horizontalDistance
    const unitZ = dz / horizontalDistance
    const flightTime = horizontalDistance / horizontalSpeed
    const segmentCount = Math.min(
      RANGED_TRAJECTORY_MAX_SEGMENTS,
      Math.max(1, Math.ceil(horizontalDistance / RANGED_TRAJECTORY_SEGMENT_LENGTH)),
    )

    const previous = this._tmpRangedArcPrevious.copy(origin)
    const point = this._tmpRangedArcPoint
    try {
      // A single chord already scans once; keep its original direct trace.
      let pathObstacles: readonly ObstacleData[] = obstacles
      if (segmentCount > 1) {
        const endTime = flightTime * segmentCount / segmentCount
        point.set(
          origin.x + unitX * horizontalSpeed * endTime,
          origin.y + verticalSpeed * endTime - 0.5 * PROJECTILE_GRAVITY * endTime * endTime,
          origin.z + unitZ * horizontalSpeed * endTime,
        )
        pathObstacles = collectBallisticPathObstacles(origin, point, verticalSpeed,
          endTime, obstacles, this._rangedPathBounds, this._rangedPathObstacles)
        // The whole-arc candidate set is exhaustive: with none, no segment can be blocked.
        if (pathObstacles.length === 0) return null
      }
      for (let index = 1; index <= segmentCount; index++) {
        const t = flightTime * index / segmentCount
        point.set(
          origin.x + unitX * horizontalSpeed * t,
          origin.y + verticalSpeed * t - 0.5 * PROJECTILE_GRAVITY * t * t,
          origin.z + unitZ * horizontalSpeed * t,
        )

        const blocker = findBlockingProjectileObstacleAlongPath(previous, point, pathObstacles)
        if (blocker) return blocker
        previous.copy(point)
      }
      return null
    } finally {
      this._rangedPathObstacles.length = 0
    }
  }

  /** Real launch position, finite constant-velocity lead, low ballistic arc and physical clearance. */
  private _prepareEagleRangedShot(
    target: { position: THREE.Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC },
    targetVelocity: THREE.Vector3,
    obstacles: ObstacleData[],
  ): boolean {
    const flight = this.mount?.flight
    if (!flight || target.isDead || !this.hasActiveRangedWeapon || !this._isEagleTargetInBounds(target.position)
      || this.combatPosition.distanceToSquared(target.position) > this.maxRangedAttackDistance ** 2) return false
    const origin = this.eagleRangedOrigin
    if (this.bowVisual && this.rangedCombatKind === 'bow') this.bowVisual.getNockPosition(origin)
    else this.bowGripPivot.getWorldPosition(origin)
    this.eagleRangedTarget.copy(target.position).setY(target.position.y + RANGED_AI_TARGET_HEIGHT)
    // Bound prediction by physically supported actor speeds; observed motion is
    // sampled by the pilot, never used to steer an already-released projectile.
    this.eagleRangedVelocity.copy(targetVelocity).clampLength(0, XONGKORO.sprintSpeed)
    const solution = this.eagleBallisticIntercept
    if (!solution.solve(origin, this.eagleRangedTarget, this.eagleRangedVelocity, this.rangedProjectileSpeed)) return false
    if (Math.abs(solution.impactPoint.x) > this.playableWorldBound || Math.abs(solution.impactPoint.z) > this.playableWorldBound) return false
    const direction = solution.direction
    const aimYaw = Math.atan2(direction.x, direction.z)
    const yawError = Math.atan2(Math.sin(aimYaw - flight.yaw), Math.cos(aimYaw - flight.yaw))
    const pitchError = Math.atan2(direction.y, Math.hypot(direction.x, direction.z)) - flight.pitch
    if (Math.abs(yawError) > XONGKORO.rangedYawArc || Math.abs(pitchError) > XONGKORO.rangedPitchArc
      || !solution.isPathClear(origin, this.rangedProjectileSpeed, obstacles)) return false
    this.eagleRangedAim.copy(origin).addScaledVector(direction, this.rangedProjectileSpeed * solution.flightTime)
    return true
  }

  private _getActiveSiegeObstacle(
    humanTarget: THREE.Vector3,
    obstacles: ObstacleData[],
  ): ObstacleData | null {
    if (this.hasSiegeObstacle) { this._siegeTargetObstacle = this.assignedSiegeObstacle; return this.assignedSiegeObstacle }
    const pursuitGate = this._layeredNavigationRoute?.closedGateObstacle
    if (pursuitGate && pursuitGate === this._siegeTargetObstacle && this._isAttackableObstacle(pursuitGate)) return pursuitGate
    if (!this._isAttackableObstacle(this._siegeTargetObstacle)) {
      this._clearSiegeFallback()
      return null
    }

    const blocker = findBlockingObstacleAlongPath(
      this.combatPosition,
      humanTarget,
      this._movementObstacleRadius(),
      this._movementObstacleHeight(),
      0,
      obstacles,
      this._detourLookAhead() * 2,
    )

    if (!this._isAttackableObstacle(blocker)) {
      this._clearSiegeFallback()
      return null
    }

    // Always attack the first currently blocking destructible obstacle.
    this._siegeTargetObstacle = blocker
    return blocker
  }

  private _trySwitchToVisibleRangedTarget(
    player: Player,
    allNPCs: NPC[],
    hostileNpcGrid: SpatialGrid<NPC> | null,
    obstacles: ObstacleData[],
  ): boolean {
    if (this.missionCombatTarget !== undefined) return false
    const range = this.maxRangedAttackDistance
    const minRangeSq = RANGED_ATTACK_MIN * RANGED_ATTACK_MIN
    const maxRangeSq = range * range
    let bestIsPlayer = false
    let bestNpc: NPC | null = null
    let bestDistSq = Infinity

    if (
      this.targetsPlayer
      && !this._cachedTargetIsPlayer
      && player.targetable
      && !player.dead
      && this.combatTargetAllowed?.(player) !== false
    ) {
      const playerPos = this._getPlayerPosition(player, this._tmpTargetPosition)
      const distSq = this.combatPosition.distanceToSquared(playerPos)
      if (
        distSq >= minRangeSq
        && distSq <= maxRangeSq
        && this._findRangedTrajectoryBlocker(playerPos, obstacles) === null
      ) {
        bestIsPlayer = true
        bestDistSq = distSq
      }
    }

    // Fast-path: consume worker-precomputed nearest unobstructed hostile target.
    if (this._precomputedVisibleRangedReady && hostileNpcGrid) {
      const pre = this._precomputedVisibleRangedNpc
      const preValid = pre === null
        || (pre !== this && pre !== this._cachedTargetNpc && !pre.dead
          && combatAllegiancesHostile(this, pre) && this.combatTargetAllowed?.(pre) !== false)
      if (preValid) {
        if (pre !== null) {
          const dSq = this.combatPosition.distanceToSquared(pre.combatPosition)
          if (dSq >= minRangeSq && dSq <= maxRangeSq && dSq < bestDistSq) {
            bestIsPlayer = false
            bestNpc = pre
            bestDistSq = dSq
          }
        }
        if (!bestIsPlayer && bestNpc === null) return false
        this._cachedTargetIsPlayer = bestIsPlayer
        this._cachedTargetNpc = bestNpc
        this._rangedVisibleTargetHoldFrames = NPC_RANGED_VISIBLE_TARGET_HOLD_FRAMES
        this._clearObstacleDetour()
        this._clearNavigationPath()
        this._clearSiegeFallback()
        return true
      }
    }

    // Eligible candidates are traced nearest-first (ties in scan order), so the
    // first clear one is exactly the closest clear target the scan would keep.
    const eligible = this._rangedTargetEligible, eligibleDistSq = this._rangedTargetEligibleDistSq
    eligible.length = 0; eligibleDistSq.length = 0
    const considerNpc = (candidate: NPC): void => {
      if (
        candidate === this
        || candidate.dead
        || !combatAllegiancesHostile(this, candidate)
        || this.combatTargetAllowed?.(candidate) === false
        || candidate === this._cachedTargetNpc
      ) return

      const distSq = this.combatPosition.distanceToSquared(candidate.combatPosition)
      if (distSq < minRangeSq || distSq > maxRangeSq || distSq >= bestDistSq) return
      eligible.push(candidate)
      eligibleDistSq.push(distSq)
    }

    if (hostileNpcGrid) {
      hostileNpcGrid.getNearbyInto(
        this.combatPosition,
        range,
        this._rangedTargetCandidates,
      )
      for (const candidate of this._rangedTargetCandidates) considerNpc(candidate)
    } else {
      for (const candidate of allNPCs) considerNpc(candidate)
    }
    const order = this._rangedTargetEligibleOrder
    order.length = eligible.length
    for (let i = 0; i < order.length; i++) order[i] = i
    order.sort((a, b) => eligibleDistSq[a] - eligibleDistSq[b] || a - b)
    try {
      for (const i of order) {
        if (this._findRangedTrajectoryBlocker(eligible[i].combatPosition, obstacles) !== null) continue
        bestIsPlayer = false
        bestNpc = eligible[i]
        bestDistSq = eligibleDistSq[i]
        break
      }
    } finally {
      eligible.length = 0
    }

    if (!bestIsPlayer && bestNpc === null) return false

    this._cachedTargetIsPlayer = bestIsPlayer
    this._cachedTargetNpc = bestNpc
    this._rangedVisibleTargetHoldFrames = NPC_RANGED_VISIBLE_TARGET_HOLD_FRAMES
    this._clearObstacleDetour()
    this._clearNavigationPath()
    this._clearSiegeFallback()
    return true
  }

  /**
   * A blocked pursuit never breaks a structure while a hostile it can walk
   * straight to stands beside it: the unreachable target is deferred and the
   * nearest such hostile becomes the target instead.
   */
  private _trySwitchToAdjacentReachableTarget(
    player: Player,
    allNPCs: NPC[],
    hostileNpcGrid: SpatialGrid<NPC> | null,
    obstacles: ObstacleData[],
    blockedTarget: NPC | Player | null,
  ): boolean {
    if (this.missionCombatTarget !== undefined) return false
    if (this._adjacentRetargetFrames > 0) { this._adjacentRetargetFrames--; return false }
    this._adjacentRetargetFrames = NPC_ADJACENT_RETARGET_INTERVAL_FRAMES
    const origin = this.combatPosition
    const radius = this._movementObstacleRadius(), height = this._movementObstacleHeight()
    const walkable = (position: THREE.Vector3): boolean => Math.abs(position.y - origin.y) <= NPC_ADJACENT_RETARGET_MAX_RISE
      && findBlockingObstacleAlongPath(origin, position, radius, height, 0, obstacles) === null
    let bestIsPlayer = false
    let bestNpc: NPC | null = null
    let bestDistSq = NPC_ADJACENT_RETARGET_RANGE * NPC_ADJACENT_RETARGET_RANGE

    if (this.targetsPlayer && blockedTarget !== player && player.targetable && !player.dead
      && this.combatTargetAllowed?.(player) !== false && this._pursuitTargetAllowed(player)) {
      const position = this._getPlayerPosition(player, this._tmpTargetPosition)
      const distSq = origin.distanceToSquared(position)
      if (distSq <= bestDistSq && walkable(position)) { bestIsPlayer = true; bestDistSq = distSq }
    }
    const candidates = hostileNpcGrid
      ? hostileNpcGrid.getNearbyInto(origin, NPC_ADJACENT_RETARGET_RANGE, this._adjacentRetargetCandidates)
      : allNPCs
    for (const candidate of candidates) {
      if (candidate === this || candidate === blockedTarget || candidate.dead || !combatAllegiancesHostile(this, candidate)
        || this.combatTargetAllowed?.(candidate) === false || !this._pursuitTargetAllowed(candidate)) continue
      const distSq = origin.distanceToSquared(candidate.combatPosition)
      if (distSq >= bestDistSq || !walkable(candidate.combatPosition)) continue
      bestIsPlayer = false
      bestNpc = candidate
      bestDistSq = distSq
    }
    this._adjacentRetargetCandidates.length = 0
    if (!bestIsPlayer && bestNpc === null) return false

    if (blockedTarget) this._deferUnreachableTarget(blockedTarget)
    this._cachedTargetIsPlayer = bestIsPlayer
    this._cachedTargetNpc = bestNpc
    this._adjacentRetargetFrames = 0
    this._clearObstacleDetour()
    this._clearNavigationPath()
    this._clearSiegeFallback()
    return true
  }

  private _getPlayerPosition(player: Player, out: THREE.Vector3): THREE.Vector3 {
    if (player.isMounted && player.currentMount && !player.currentMount.isFlyingMount) {
      return out.copy(player.currentMount.group.position)
    }
    return out.copy(player.group.position)
  }

  private _isCachedTargetValid(player: Player): boolean {
    if (this.mount?.isFlyingMount) {
      const position = this._cachedTargetIsPlayer ? this._getPlayerPosition(player, this._tmpTargetPosition) : this._cachedTargetNpc?.combatPosition
      if (position && !this._isEagleTargetInBounds(position)) return false
    }
    if (this.cavalryPassthroughTimer > 0 && isEligibleMeleeCavalry(
      this.isMounted,
      this.mount,
      this.hasActiveRangedWeapon,
      this.tacticalOrder,
      this.hasSiegeObstacle,
      this.holdsRampartPosition,
    )) {
      const currentYaw = this.mount ? this.mount.group.rotation.y : this.group.rotation.y
      const targetPos = this._cachedTargetIsPlayer
        ? this._getPlayerPosition(player, this._tmpTargetPosition)
        : this._cachedTargetNpc?.combatPosition
      if (targetPos && !isTargetInForwardCone(this.combatPosition, currentYaw, targetPos)) {
        return false
      }
    }
    if (this._cachedTargetIsPlayer) {
      return this.targetsPlayer && player.targetable && !player.dead && this.combatTargetAllowed?.(player) !== false && this._pursuitTargetAllowed(player)
    }
    if (this._cachedTargetNpc !== null) {
      return !this._cachedTargetNpc.dead && combatAllegiancesHostile(this, this._cachedTargetNpc)
        && this.combatTargetAllowed?.(this._cachedTargetNpc) !== false && this._pursuitTargetAllowed(this._cachedTargetNpc)
    }
    return false
  }

  private _shouldRetainLayeredTarget(previousPosition: THREE.Vector3, nextPosition: THREE.Vector3): boolean {
    const world = this._activeNavigationWorld
    if (!world) return false
    const directRange = this.hasActiveRangedWeapon ? Math.max(12, this.maxRangedAttackDistance) : 12
    const directEngageRangeSq = directRange * directRange
    if (world.townNav) {
      return shouldRetainLayeredPursuitTarget({
        selfPosition: this.combatPosition,
        nextPosition,
        selfOnRamp: Boolean(world.townNav.rampAt(this.combatPosition)),
        selfElevated: world.townNav.isElevated(this.combatPosition),
        previousElevated: world.townNav.isElevated(previousPosition),
        nextElevated: world.townNav.isElevated(nextPosition),
        directEngageRangeSq,
      })
    }
    if (world.outpostNav) {
      const selfLayer = world.outpostNav.getNavLayer(this.combatPosition)
      return shouldRetainLayeredPursuitTarget({
        selfPosition: this.combatPosition,
        nextPosition,
        selfOnRamp: isStairLayer(selfLayer),
        selfElevated: isRampartLayer(selfLayer),
        previousElevated: isRampartLayer(world.outpostNav.getNavLayer(previousPosition)),
        nextElevated: isRampartLayer(world.outpostNav.getNavLayer(nextPosition)),
        directEngageRangeSq,
      })
    }
    return false
  }

  private _acquireTarget(
    player: Player,
    allNPCs: NPC[],
    hostileNpcGrid: SpatialGrid<NPC> | null,
    chaseTargetCoordinator: ChaseTargetCoordinator | null,
  ): void {
    const previousIsPlayer = this._cachedTargetIsPlayer
    const previousNpc = this._cachedTargetNpc
    const target = this._findTarget(
      player,
      allNPCs,
      hostileNpcGrid,
      chaseTargetCoordinator,
    )
    const previous = previousIsPlayer ? player : previousNpc
    if (previous && this._isCachedTargetValid(player) && (this.tacticalOrder === 'attack' || this.tacticalOrder === 'charge')
      && !this.mount?.isFlyingMount && !this.holdsRampartPosition && !this.encounterOrigin && this.playerHitFocus <= 0) {
      const previousRank = this.combatTargetPriority?.(previous) ?? 0
      const next = target?.isPlayer ? player : target?.npc
      const nextRank = next ? this.combatTargetPriority?.(next) ?? 0 : Infinity
      const close = this.combatPosition.distanceToSquared(previous.combatPosition) <= 12 * 12
      if (nextRank >= previousRank && (close || !target
        || this.combatPosition.distanceToSquared(target.position) >= this.combatPosition.distanceToSquared(previous.combatPosition) * .5
        || this._shouldRetainLayeredTarget(previous.combatPosition, target.position))) return
    }
    if (target === null) {
      this._cachedTargetIsPlayer = false
      this._cachedTargetNpc = null
    } else {
      this._cachedTargetIsPlayer = target.isPlayer
      this._cachedTargetNpc = target.npc ?? null
    }

    if (
      previousIsPlayer !== this._cachedTargetIsPlayer
      || previousNpc !== this._cachedTargetNpc
    ) {
      this._clearObstacleDetour()
      this._clearNavigationPath()
      this._clearSiegeFallback()
    }
  }

  private _getCachedTargetDistance(player: Player): number | null {
    if (this._cachedTargetIsPlayer && player.targetable && !player.dead) {
      return this.combatPosition.distanceTo(this._getPlayerPosition(player, this._tmpTargetPosition))
    }
    if (this._cachedTargetNpc !== null && !this._cachedTargetNpc.dead) {
      return this.combatPosition.distanceTo(this._cachedTargetNpc.combatPosition)
    }
    return null
  }

  private _scheduleTargetReacquire(player: Player, staggered: boolean): void {
    this.targetReacquire.schedule(this._getCachedTargetDistance(player), staggered, this._initialStaggerPhase)
  }

  private _getTarget(
    _dt: number,
    player: Player,
    allNPCs: NPC[],
    hostileNpcGrid: SpatialGrid<NPC> | null = null,
    chaseTargetCoordinator: ChaseTargetCoordinator | null = null,
  ): { position: THREE.Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC } | null {
    if (this.missionCombatTarget !== undefined) return this._findTarget(player, allNPCs)
    if (!this._targetAcquisitionInitialized) {
      this._targetAcquisitionInitialized = true
      this._acquireTarget(player, allNPCs, hostileNpcGrid, chaseTargetCoordinator)
      this._scheduleTargetReacquire(player, true)
    } else {
      const hadTarget = this._cachedTargetIsPlayer || this._cachedTargetNpc !== null
      const targetValid = this._isCachedTargetValid(player)

      if (hadTarget && !targetValid) {
        // Invalid targets are never delayed by the AI LOD cadence.
        this._rangedVisibleTargetHoldFrames = 0
        this._chaseRangedScanFrames = 0
        this._acquireTarget(player, allNPCs, hostileNpcGrid, chaseTargetCoordinator)
        this._scheduleTargetReacquire(player, true)
      } else if (targetValid && this._rangedVisibleTargetHoldFrames > 0) {
        // A visible alternate target should not immediately snap back to the
        // nearer but wall-blocked target on the next reacquisition frame.
        this._rangedVisibleTargetHoldFrames -= 1
      } else {
        if (this.targetReacquire.tick(this._getCachedTargetDistance(player))) {
          const prevNpc = this._cachedTargetNpc
          const prevPlayer = this._cachedTargetIsPlayer
          this._acquireTarget(player, allNPCs, hostileNpcGrid, chaseTargetCoordinator)
          if (this._cachedTargetNpc !== prevNpc || this._cachedTargetIsPlayer !== prevPlayer) {
            this._chaseRangedScanFrames = 0
          }
          this._scheduleTargetReacquire(player, false)
        }
      }
    }

    if (this._cachedTargetIsPlayer) {
      this._getPlayerPosition(player, this._tmpTargetPosition)
      this._liveTargetInfo.position = this._tmpTargetPosition
      this._liveTargetInfo.isDead = player.dead
      this._liveTargetInfo.isPlayer = true
      this._liveTargetInfo.npc = undefined
      return this._liveTargetInfo
    }
    if (this._cachedTargetNpc !== null) {
      this._liveTargetInfo.position = this._cachedTargetNpc.combatPosition
      this._liveTargetInfo.isDead = this._cachedTargetNpc.dead
      this._liveTargetInfo.isPlayer = false
      this._liveTargetInfo.npc = this._cachedTargetNpc
      return this._liveTargetInfo
    }
    return null
  }

  /** Eagle sensors keep the scene's hostile grid/mission policy, with a bounded 3D search. */
  /** A charging rider still carrying on past the enemy he struck. */
  get ridesThrough(): boolean { return this.cavalryPassthroughTimer > 0 }
  /** How far a flying rider looks for prey. */
  get eagleSearchRange(): number {
    return this.hasActiveRangedWeapon ? Math.max(DETECTION_RADIUS, this.maxRangedAttackDistance) : DETECTION_RADIUS
  }
  private _isEagleTargetInBounds(position: THREE.Vector3): boolean {
    const range = this.eagleSearchRange
    return Number.isFinite(position.x + position.y + position.z)
      && Math.abs(position.x) <= this.playableWorldBound && Math.abs(position.z) <= this.playableWorldBound
      && this.combatPosition.distanceToSquared(position) <= range * range
  }

  private _findEagleTarget(player: Player, allNPCs: NPC[], grid: SpatialGrid<NPC> | null):
    { position: THREE.Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC } | null {
    const range = this.eagleSearchRange
    let nearest: NPC | null = null
    let distanceSq = range * range + 1e-6
    let playerTarget = false
    let airborneTarget = false
    const playerPosition = this._getPlayerPosition(player, this._tmpTargetPosition)
    if (this.targetsPlayer && player.targetable && !player.dead && this._isEagleTargetInBounds(playerPosition)) {
      playerTarget = true
      airborneTarget = player.currentMount?.isAirborne === true
      distanceSq = this.combatPosition.distanceToSquared(playerPosition)
      if (this.playerHitFocus > 0) return { position: playerPosition, isDead: false, isPlayer: true }
    }
    // Nearest cells first: most of the crowd is then turned away on distance alone.
    const consider = (candidate: NPC): void => {
      if (candidate === this || candidate.dead) return
      const airborne = candidate.mount?.isAirborne === true
      if (airborneTarget && !airborne) return
      const candidateDistanceSq = this.combatPosition.distanceToSquared(candidate.combatPosition)
      if (airborne === airborneTarget && candidateDistanceSq >= distanceSq) return
      if (!combatAllegiancesHostile(this, candidate) || !this._isEagleTargetInBounds(candidate.combatPosition)) return
      nearest = candidate; distanceSq = candidateDistanceSq; playerTarget = false; airborneTarget = airborne
    }
    const found = this._precomputedTargetNpc
    const answered = grid !== null && this._precomputedTargetReady
      && (found === null || combatAllegiancesHostile(this, found) && this._isEagleTargetInBounds(found.combatPosition))
    if (answered) { if (found) consider(found) }
    else if (grid) grid.visitNearbyRings(this.combatPosition, range, consider)
    else allNPCs.forEach(consider)
    const npc = nearest as NPC | null
    return playerTarget ? { position: playerPosition, isDead: false, isPlayer: true }
      : npc ? { position: npc.combatPosition, isDead: false, isPlayer: false, npc } : null
  }

  private _findTarget(
    player: Player,
    allNPCs: NPC[],
    hostileNpcGrid: SpatialGrid<NPC> | null = null,
    chaseTargetCoordinator: ChaseTargetCoordinator | null = null,
  ): { position: THREE.Vector3, isDead: boolean, isPlayer: boolean, npc?: NPC } | null {
    if (this.missionCombatTarget !== undefined) {
      const target = this.missionCombatTarget
      if (!target || target.dead || this.combatTargetAllowed?.(target) === false) return null
      if (this.mount?.isFlyingMount && !this._isEagleTargetInBounds(target.combatPosition)) return null
      if (target === player) return this.targetsPlayer && player.targetable
        ? { position: this._getPlayerPosition(player, this._tmpTargetPosition), isDead: false, isPlayer: true } : null
      if (target instanceof NPC && combatAllegiancesHostile(this, target)) return { position: target.combatPosition, isDead: false, isPlayer: false, npc: target }
      return null
    }
    if (this.mount?.isFlyingMount) return this._findEagleTarget(player, allNPCs, hostileNpcGrid)
    if (this.isTownRampartGarrisonActive) {
      const range = this.alertRange
      let nearest: { position: THREE.Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC } | null = null
      let distance = range * range
      if (this.targetsPlayer && player.targetable && !player.dead && this.combatTargetAllowed?.(player) !== false) {
        const position = this._getPlayerPosition(player, this._tmpTargetPosition), d = this.combatPosition.distanceToSquared(position)
        if (d <= distance) { distance = d; nearest = { position, isDead: false, isPlayer: true } }
      }
      if (this._precomputedTargetReady && hostileNpcGrid) {
        const pre = this._precomputedTargetNpc
        if (pre === null) return nearest
        if (pre !== this && !pre.dead && combatAllegiancesHostile(this, pre) && this.combatTargetAllowed?.(pre) !== false) {
          const d = this.combatPosition.distanceToSquared(pre.combatPosition)
          if (d <= distance) { distance = d; nearest = { position: pre.combatPosition, isDead: false, isPlayer: false, npc: pre } }
          return nearest
        }
      }
      const candidates = hostileNpcGrid?.getNearbyInto(this.combatPosition, range, this.eagleRangedCandidates) ?? allNPCs
      for (const npc of candidates) {
        if (npc === this || npc.dead || !combatAllegiancesHostile(this, npc) || this.combatTargetAllowed?.(npc) === false) continue
        const d = this.combatPosition.distanceToSquared(npc.combatPosition)
        if (d <= distance) { distance = d; nearest = { position: npc.combatPosition, isDead: false, isPlayer: false, npc } }
      }
      return nearest
    }
    const preferGroundTargets = !this.hasActiveRangedWeapon
    const eligibleCavalry = isEligibleMeleeCavalry(
      this.isMounted,
      this.mount,
      this.hasActiveRangedWeapon,
      this.tacticalOrder,
      this.hasSiegeObstacle,
      this.holdsRampartPosition,
    )
    if (eligibleCavalry) {
      const chargeTarget = findCavalryChargeTarget(
        this,
        player,
        hostileNpcGrid,
        chaseTargetCoordinator,
        NPC._cavalryCandidates,
        this.cavalryPassthroughTimer > 0,
        combatAllegiancesHostile,
        allNPCs,
        target => this._pursuitTargetAllowed(target),
        this._precomputedTargetReady ? this._precomputedTargetNpc : null,
      )
      // What the worker found was whom to charge, not who stands nearest.
      this._precomputedTargetReady = false
      if (chargeTarget !== null) return chargeTarget
      if (this.cavalryPassthroughTimer > 0) return null
    }
    const findNearest = (groundOnly: boolean, priority?: number) => {
      let closestTarget: { position: THREE.Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC } | null = null
      let closestDistSq = Infinity

      // Player is absent from the NPC grid, but follows the same target priority.
      if (this.targetsPlayer && player.targetable && !player.dead && this.combatTargetAllowed?.(player) !== false
        && (!groundOnly || !player.currentMount?.isFlyingMount) && this._pursuitTargetAllowed(player) && (!this.combatTargetPriority || this.combatTargetPriority(player) === priority)) {
        const playerPos = this._getPlayerPosition(player, this._tmpTargetPosition)
        if (this.playerHitFocus > 0) return { position: playerPos, isDead: false, isPlayer: true }
        closestDistSq = this.combatPosition.distanceToSquared(playerPos)
        closestTarget = { position: playerPos, isDead: false, isPlayer: true }
      }

      if (hostileNpcGrid) {
        const npc = chaseTargetCoordinator && !this.combatTargetAllowed && !this.combatTargetPriority && this.pursuitBlockedTargets.size === 0
          ? chaseTargetCoordinator.findGroupTarget(this, hostileNpcGrid, groundOnly)
          : hostileNpcGrid.findNearest(this.combatPosition, candidate => !candidate.dead
            && combatAllegiancesHostile(this, candidate) && this.combatTargetAllowed?.(candidate) !== false && (!groundOnly || !isElevatedSiegeOrFlyingTarget(candidate))
            && this._pursuitTargetAllowed(candidate) && (!this.combatTargetPriority || this.combatTargetPriority(candidate) === priority))
        if (npc && combatAllegiancesHostile(this, npc)) {
          const dSq = this.combatPosition.distanceToSquared(npc.combatPosition)
          if (dSq < closestDistSq) closestTarget = { position: npc.combatPosition, isDead: false, isPlayer: false, npc }
        }
      } else {
        for (const npc of allNPCs) {
          if (npc === this || npc.dead || !combatAllegiancesHostile(this, npc) || this.combatTargetAllowed?.(npc) === false
            || groundOnly && isElevatedSiegeOrFlyingTarget(npc) || !this._pursuitTargetAllowed(npc)
            || this.combatTargetPriority && this.combatTargetPriority(npc) !== priority) continue
          const dSq = this.combatPosition.distanceToSquared(npc.combatPosition)
          if (dSq < closestDistSq) {
            closestDistSq = dSq
            closestTarget = { position: npc.combatPosition, isDead: false, isPlayer: false, npc }
          }
        }
      }
      return closestTarget
    }
    // Ground melee troops engage people on foot or ground mounts before eagle riders.
    if (this.combatTargetPriority) {
      let bestPriority = 3
      let bestAirRank = 2
      let bestDistSq = Infinity
      let bestOrder = Infinity
      let bestTarget: { position: THREE.Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC } | null = null

      if (this.targetsPlayer && player.targetable && !player.dead && this.combatTargetAllowed?.(player) !== false && this._pursuitTargetAllowed(player)) {
        const prio = this.combatTargetPriority(player)
        if (prio === 0 || prio === 1 || prio === 2) {
          const airRank = preferGroundTargets && player.currentMount?.isFlyingMount ? 1 : 0
          const playerPos = this._getPlayerPosition(player, this._tmpTargetPosition)
          if (this.playerHitFocus > 0 && prio === 0 && airRank === 0) return { position: playerPos, isDead: false, isPlayer: true }
          bestPriority = prio
          bestAirRank = airRank
          bestDistSq = this.playerHitFocus > 0 ? -1 : this.combatPosition.distanceToSquared(playerPos)
          bestTarget = { position: playerPos, isDead: false, isPlayer: true }
        }
      }

      const considerCandidate = (candidate: NPC, order: number): void => {
        if (candidate === this || candidate.dead || !combatAllegiancesHostile(this, candidate)
          || this.combatTargetAllowed?.(candidate) === false) return
        const prio = this.combatTargetPriority!(candidate)
        if (prio === null || prio > bestPriority
          || !this.pursuitBlockedTargets.allows(candidate, this.combatPosition, this._activeNavigationWorld)) return
        const airRank = preferGroundTargets && isElevatedSiegeOrFlyingTarget(candidate) ? 1 : 0
        if (prio === bestPriority && airRank > bestAirRank) return
        const dSq = this.combatPosition.distanceToSquared(candidate.combatPosition)
        if (prio < bestPriority || airRank < bestAirRank || dSq < bestDistSq || dSq === bestDistSq && order < bestOrder) {
          bestPriority = prio
          bestAirRank = airRank
          bestDistSq = dSq
          bestOrder = order
          bestTarget = { position: candidate.combatPosition, isDead: false, isPlayer: false, npc: candidate }
        }
      }

      if (hostileNpcGrid) {
        if (this._precomputedTargetReady && this.pursuitBlockedTargets.size === 0) {
          const pre = this._precomputedTargetNpc
          if (pre === null) return bestTarget
          if (pre !== this && !pre.dead && combatAllegiancesHostile(this, pre) && this.combatTargetAllowed?.(pre) !== false) {
            considerCandidate(pre, 0)
            return bestTarget
          }
        }
        const reach = this.combatTargetPriorityReach?.()
        if (reach) {
          // Nearest first: no farther target can outrank a top-priority one already in hand.
          hostileNpcGrid.visitNearbyRings(this.combatPosition, reach.topPriorityRange + PRIORITY_SEARCH_MARGIN, considerCandidate,
            () => bestPriority === 0 && bestAirRank === 0 ? Math.sqrt(Math.max(0, bestDistSq)) + PRIORITY_SEARCH_MARGIN : Infinity)
          if (bestPriority === 0 || !reach.ranksBeyond) return bestTarget
        }
        hostileNpcGrid.forEach(considerCandidate)
      } else {
        for (let i = 0; i < allNPCs.length; i++) considerCandidate(allNPCs[i], i)
      }
      return bestTarget
    }
    if (this._precomputedTargetReady && hostileNpcGrid && this.pursuitBlockedTargets.size === 0) {
      const pre = this._precomputedTargetNpc
      const preValid = pre === null
        || (pre !== this && !pre.dead && combatAllegiancesHostile(this, pre) && this.combatTargetAllowed?.(pre) !== false)
      if (preValid) {
        let bestTarget: { position: THREE.Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC } | null = null
        let bestAirRank = 2
        let bestDistSq = Infinity
        if (this.targetsPlayer && player.targetable && !player.dead && this.combatTargetAllowed?.(player) !== false) {
          const playerPos = this._getPlayerPosition(player, this._tmpTargetPosition)
          const airRank = preferGroundTargets && player.currentMount?.isFlyingMount ? 1 : 0
          if (this.playerHitFocus > 0 && airRank === 0) return { position: playerPos, isDead: false, isPlayer: true }
          bestAirRank = airRank
          bestDistSq = this.playerHitFocus > 0 ? -1 : this.combatPosition.distanceToSquared(playerPos)
          bestTarget = { position: playerPos, isDead: false, isPlayer: true }
        }
        if (pre !== null) {
          const airRank = preferGroundTargets && isElevatedSiegeOrFlyingTarget(pre) ? 1 : 0
          const dSq = this.combatPosition.distanceToSquared(pre.combatPosition)
          if (airRank < bestAirRank || (airRank === bestAirRank && dSq < bestDistSq)) {
            bestTarget = { position: pre.combatPosition, isDead: false, isPlayer: false, npc: pre }
          }
        }
        return bestTarget
      }
    }
    return (preferGroundTargets ? findNearest(true) : null) ?? findNearest(false)
  }


  private setOffFrustumVisualSleep(sleep: boolean): void {
    this.mount?.setRiderVisualAwake?.(!sleep)
    if (sleep === this.offFrustumVisualSleep) return
    this.offFrustumVisualSleep = sleep
    this.animator.setVisualSleep?.(sleep)
    this.farCrowdDrawn = false
    if (this.characterVisualGroup) this.characterVisualGroup.visible = !sleep
  }

  /** A finished corpse nobody can see is not walked for drawing; its fall always plays out first. */
  private _sleepUnseenCorpse(cameraDistance: number, inFrustum: boolean): void {
    const wasAsleep = this.offFrustumVisualSleep
    this.setOffFrustumVisualSleep(!inFrustum && cameraDistance > OFF_FRUSTUM_VISUAL_SLEEP_DISTANCE && this.deathPresentationComplete)
    // The frozen root no longer recurses, so a corpse that went unseen before it was ever drawn is placed here.
    if (wasAsleep && !this.offFrustumVisualSleep) this.characterVisualGroup.updateWorldMatrix(true, true)
  }

  get farCrowdVisual(): THREE.Object3D { return this.characterVisualGroup }

  /** Only a living soldier on foot who is in view may be drawn from a shared pose. */
  get farCrowdAnimation(): FarCrowdAnimation | null {
    const animation = this.rig.animation
    if (animation?.sharedPose === undefined || this.offFrustumVisualSleep) return null
    animation.crowdLook ??= () => this.farCrowdLook()
    return animation as FarCrowdAnimation
  }

  setFarCrowdDrawn(shared: boolean): void {
    if (shared === this.farCrowdDrawn) return
    this.farCrowdDrawn = shared
    this.characterVisualGroup.visible = !shared && !this.offFrustumVisualSleep
  }

  private farCrowdLook(): string | null {
    if (this.dead || this.mount || this.pendingFall.active || this.offFrustumVisualSleep || this.currentLod !== 2) return null
    let look = farBodyLook(this.bodyMesh)
    if (look === null) return null
    for (const { root, batchedMeshes } of this.equipmentVisualLOD.lod2BatchEntries) {
      if (!root.visible || root.parent?.visible === false) continue
      for (const mesh of batchedMeshes) if (mesh.visible && mesh.parent?.visible !== false) look += `+${mesh.geometry.id}:${(mesh.material as THREE.Material).id}`
    }
    return look
  }

  private _precomputedTargetReady = false
  private _precomputedTargetNpc: NPC | null = null
  private _precomputedSightTarget: NPC | null = null
  private _precomputedSightState = 0
  private _precomputedVisibleRangedReady = false
  private _precomputedVisibleRangedNpc: NPC | null = null
  private _precomputedSepReady = false
  private _precomputedSepX = 0
  private _precomputedSepZ = 0

  get hasMissionCombatTargetOverride(): boolean { return this.missionCombatTarget !== undefined }
  get cachedTargetNpc(): NPC | null { return this._cachedTargetNpc }

  setPrecomputedHostileTarget(
    ready: boolean,
    npc: NPC | null,
    sightTarget: NPC | null = null,
    sightState: number = 0,
    visibleRangedReady: boolean = false,
    visibleRangedNpc: NPC | null = null,
    sepReady: boolean = false,
    sepX: number = 0,
    sepZ: number = 0,
  ): void {
    this._precomputedTargetReady = ready
    this._precomputedTargetNpc = ready ? npc : null
    this._precomputedSightTarget = sightState !== 0 ? sightTarget : null
    this._precomputedSightState = sightState
    this._precomputedVisibleRangedReady = visibleRangedReady
    this._precomputedVisibleRangedNpc = visibleRangedReady ? visibleRangedNpc : null
    this._precomputedSepReady = sepReady
    this._precomputedSepX = sepReady ? sepX : 0
    this._precomputedSepZ = sepReady ? sepZ : 0
  }

  private _isTargetTrajectoryClear(
    target: NPC | Player | null,
    targetPosition: THREE.Vector3,
    obstacles: ObstacleData[],
  ): boolean {
    if (target !== null && target === this._precomputedSightTarget && this._precomputedSightState !== 0) {
      return this._precomputedSightState === 1
    }
    return this._findRangedTrajectoryBlocker(targetPosition, obstacles) === null
  }

  get suppressesMissionTargetAcquisition(): boolean { return this.missionCombatTarget === null }
  get outerSiegeTierSafeFrames(): number { return this._outerSiegeTierSafeFrames }

  get canArmOuterSiegeTier(): boolean {
    if (this.dead
      || this.isFalling
      || this.pendingFall.active
      || this.mount?.isFlyingMount
      || this.siegeTransport
      || this.siegeEvacuation
      || this.animator.busy
      || (this.missionCombatTarget && typeof this.missionCombatTarget === 'object')) return false
    const chaseEligible = this.state === AIState.CHASE
      && !this.layeredCombatMovement
      && (!this.hasSiegeObstacle || (this.assignedSiegeObstacle !== null
        && this._distanceToObstacleXZ(this.assignedSiegeObstacle) > (this.hasActiveRangedWeapon ? this.maxRangedAttackDistance + 8 : 22)))
    const escortMarchEligible = (this.tacticalOrder === 'formation' || this.tacticalOrder === 'defend' && this.formationTarget?.arrivalOrder === 'defend')
      && Boolean(this.formationTarget && !this.formationTarget.reached)
    const stationaryDefendEligible = this.state === AIState.IDLE
      && this.tacticalOrder === 'defend'
      && (!this.formationTarget || this.formationTarget.reached)
    // A battle-formation seat is steered by its block, and a garrison archer on alert waits for a target in range.
    const seatEligible = Boolean(this.battleFormation && !this.battleFormation.contact)
      && this.tacticalOrder === 'formation' && (this.state === AIState.IDLE || this.state === AIState.CHASE)
    const alertGarrisonEligible = this.state === AIState.ALERT && this.tacticalOrder === 'defend' && this.hasActiveRangedWeapon
    return chaseEligible || escortMarchEligible || stationaryDefendEligible || seatEligible || alertGarrisonEligible
  }

  armOuterSiegeTier(frames: number): void {
    this._outerSiegeTierSafeFrames = frames
  }

  /**
   * Seconds to simulate this frame: null while an off-camera or far soldier saves
   * up its next step, then the whole saved time at once. A body in frame but behind a wall (not `visible`) keeps its pace and only sleeps its visual. Returns `dt` (plus anything saved) as soon as the actor must run every frame.
   */
  takeOffscreenSiegeStep(dt: number, cameraDistance: number, inFrustum: boolean, visible = inFrustum): number | null {
    const defer = !inFrustum && cameraDistance > OFFSCREEN_SIEGE_STEP_DISTANCE
      && this._outerSiegeTierSafeFrames > 0 && !this.mount && this.onGround && this.currentHp > 0 && this.canArmOuterSiegeTier
    this._sightReuseScale = cameraDistance > FAR_THOUGHT_DISTANCE ? FAR_SIGHT_REUSE_SCALE : 1
    const interval = defer ? OFFSCREEN_SIEGE_STEP_INTERVAL
      : this._farThoughtInterval(cameraDistance, inFrustum, this._savedStepSeconds + dt, visible)
    const step = this._offscreenSiegeCadence.advance(dt, interval)
    if (step === null) {
      this._savedStepSeconds += dt
      // Scan waits are counted in frames; a skipped frame still counts.
      if (this.rampartScanFrames > 1) this.rampartScanFrames -= 1
      if (this._rangedVisibleTargetHoldFrames > 1) this._rangedVisibleTargetHoldFrames -= 1
      if (this._chaseRangedScanFrames > 1) this._chaseRangedScanFrames -= 1
      this.setOffFrustumVisualSleep(!visible)
      // His last stride already ran down whoever stood in it.
      if (this.mount) this.mount.skipImpactThisFrame = true
    } else this._savedStepSeconds = 0
    return step
  }

  private get _rangedCooldown(): number {
    return getRangedCooldown(this.rangedCombatKind ?? 'bow') / (getHeroCombatModifiers(this.combatProfileId)?.attackSpeedMultiplier ?? 1)
  }

  /**
   * Seconds a far soldier may go between two thoughts; 0 keeps him on every frame. Releases, stairs and
   * anything falling are never stepped, nor is a visible body that is moving or swinging, or a rider about to strike.
   */
  private _farThoughtInterval(cameraDistance: number, inFrustum: boolean, savedSeconds: number, visible: boolean): number {
    if (cameraDistance <= FAR_THOUGHT_DISTANCE || inFrustum && this._lastControlledSpeed !== 0
      || (this.mount ? !this._riderHasRoom : !this.onGround) || this.dead || this.currentHp <= 0 || this.isFalling || this.pendingFall.active
      || this.siegeTransport || this.siegeEvacuation || this.layeredCombatMovement
      || this.missionCombatTarget && typeof this.missionCombatTarget === 'object'
      || this._cachedTargetNpc?.dead || this._battleTargetNpc?.dead) return 0
    if (this.animator.busy) return visible ? 0 : this._unseenSwingInterval(savedSeconds)
    if (this.state !== AIState.ATTACK) return farThoughtInterval(Infinity, savedSeconds)
    if (!this.hasActiveRangedWeapon) return farThoughtInterval(this.attackTimer, savedSeconds)
    return this.rangedCombatKind === 'bow'
      ? farThoughtInterval(this._rangedCooldown - BOW_RELEASE_WINDUP - this.attackTimer, savedSeconds) : 0
  }

  /** The blow itself is always simulated frame by frame, and the swing ends on the frame it would have. */
  private _unseenSwingInterval(savedSeconds: number): number {
    if (this.state !== AIState.ATTACK) return 0
    const quiet = this.animator.quietSwingSeconds
    return farThoughtInterval(this.animator.swingHasLanded ? quiet : quiet - LONGEST_FRAME, savedSeconds)
  }

  /** A rider chasing an enemy he is still well short of. */
  private get _riderHasRoom(): boolean {
    const target = this._cachedTargetNpc, mount = this.mount
    return this.state === AIState.CHASE && target !== null && mount !== null && !mount.dead && !mount.isFlyingMount && mount.onGround
      && !this.mountedOrbitActive && this.combatPosition.distanceToSquared(target.combatPosition) > FAR_RIDER_CLEARANCE ** 2
  }

  /** In view and moving far off: carried along between thoughts even with enemies about. */
  private _isFarChaser(cameraDistance: number): boolean {
    return cameraDistance > FAR_THOUGHT_DISTANCE && this.state === AIState.CHASE && (this.mount ? this._riderHasRoom : this.onGround)
      && !this._cachedTargetNpc?.dead
  }

  canTierOuterSiegeStep(cameraDistance: number, inFrustum: boolean): boolean {
    return (this._outerSiegeTierSafeFrames > 0 || this._isFarChaser(cameraDistance))
      && ((!inFrustum && cameraDistance > 48) || cameraDistance > 64)
      && this.currentHp > 0
      && this.canArmOuterSiegeTier
  }

  stepTieredOuterSiege(dt: number, obstacles: ObstacleData[], cameraDistance: number, inFrustum = false): void {
    this._outerSiegeTierSafeFrames = Math.max(0, this._outerSiegeTierSafeFrames - 1)
    if (this.mount) this.mount.setInFrustum?.(inFrustum)
    this.setOffFrustumVisualSleep(!inFrustum && cameraDistance > OFF_FRUSTUM_VISUAL_SLEEP_DISTANCE)
    blockerQuerySerial++
    if (Number.isFinite(dt) && dt > 0) this._sightClock += dt
    this.playerHitFocus = Math.max(0, this.playerHitFocus - dt)
    if (this.cavalryPassthroughTimer > 0) this.cavalryPassthroughTimer = Math.max(0, this.cavalryPassthroughTimer - dt)
    if (this.state === AIState.ALERT) this.alertTimer -= dt
    if (!this.hasActiveRangedWeapon) this.attackTimer = Math.max(0, this.attackTimer - dt)
    if (this._rangedVisibleTargetHoldFrames > 0) this._rangedVisibleTargetHoldFrames -= 1
    if (this._chaseRangedScanFrames > 0) this._chaseRangedScanFrames -= 1
    const previousPosition = this._tmpPreviousPosition.copy(this.group.position)
    this.visualMovementSpeed = 0
    if (this.mount) this.mount.beginControlledFrame()
    if (this._lastControlledSpeed > 0) {
      const dir = this._tmpMoveDir.set(this._lastControlledDirX, 0, this._lastControlledDirZ)
      const stepDist = this._lastControlledSpeed * dt
      const endpoint = this._tmpFaceDir.copy(this.combatPosition).addScaledVector(dir, stepDist + 0.25)
      if (!findBlockingObstacleAlongPath(this.combatPosition, endpoint, this._movementObstacleRadius(), this._movementObstacleHeight(), 0, obstacles)) {
        this.visualMovementSpeed = this._lastControlledSpeed
        if (this.mount) this.mount.addControlledMovement(dir, this._lastControlledSpeed, dt)
        else this.group.position.addScaledVector(dir, stepDist)
      }
    }
    this._updateMovementStamina(dt)
    this._syncBattleShield()
    this.animator.setLocomotion(this.visualMovementSpeed, this.isMounted, this.isSprinting)
    this.animator.update(dt, cameraDistance, inFrustum)
    if (this.isMounted && this.mount) {
      this.mount.finishControlledFrame(dt, obstacles)
      this._syncToMount()
    } else {
      this._updateFootPhysics(previousPosition, dt, obstacles)
    }
  }

  private get _seatIsStill(): boolean {
    const velocity = this.battleFormation?.velocity
    return Boolean(velocity && velocity.x ** 2 + velocity.z ** 2 <= BATTLE_SEAT_MARCHING_SQ)
  }

  canSkipHeldStationaryFrame(cameraDistance: number, inFrustum: boolean): boolean {
    return this._outerSiegeTierSafeFrames > 0
      && ((!inFrustum && cameraDistance > 42) || cameraDistance > 64)
      && !this.dead
      && this.currentHp > 0
      && !this.isFalling
      && !this.pendingFall.active
      && !this.mount?.isFlyingMount
      && !this.siegeTransport
      && !this.siegeEvacuation
      && !this.animator.busy
      && this.state === AIState.IDLE
      && (this.tacticalOrder === 'defend' || this.tacticalOrder === 'formation' && this._seatIsStill)
      && (!this.formationTarget || this.formationTarget.reached)
      && !(this.missionCombatTarget && typeof this.missionCombatTarget === 'object')
      && this._lastControlledSpeed === 0
      && this.onGround
      && (!this.mount || (!this.mount.dead && this.mount.onGround && this.mount.movementSpeed === 0))
  }

  stepHeldStationaryFrame(dt: number, cameraDistance: number, inFrustum = false): void {
    this.setOffFrustumVisualSleep(!inFrustum && cameraDistance > OFF_FRUSTUM_VISUAL_SLEEP_DISTANCE)
    blockerQuerySerial++
    if (Number.isFinite(dt) && dt > 0) this._sightClock += dt
    this.playerHitFocus = Math.max(0, this.playerHitFocus - dt)
    if (this.cavalryPassthroughTimer > 0) this.cavalryPassthroughTimer = Math.max(0, this.cavalryPassthroughTimer - dt)
    this._updateMovementStamina(dt)
    if (this.mount) {
      this.mount.setCameraDistance(cameraDistance)
      this.mount.setInFrustum?.(inFrustum)
    }
    this._syncBattleShield()
    this.animator.update(dt, cameraDistance, inFrustum)
  }

  /** The shield pose a battle-formation seat, or a charge out of an opened wedge, holds. */
  private _battleShieldPose(): BattleShieldPose | null {
    if (!this.shield.active) return null
    return this.battleFormation?.shieldPose ?? (this.wedgeChargeActive ? 'front' : null)
  }

  /**
   * A battle-formation seat holds its shield (front or overhead) on every update path: the tiered
   * siege steps skip the full update, which otherwise leaves a standing testudo's shields lowered.
   */
  private _syncBattleShield(): void {
    const pose = this._battleShieldPose()
    if (pose === null && !this.shield.shieldRaised) return
    this.shield.shieldRaised = this.shield.active && !this.guardBroken && (this.tacticalOrder === 'defend' || this.reactiveGuard.raised || pose !== null)
    this.animator.setShieldRaised(this.shield.shieldRaised, pose)
  }

  update(
    dt: number,
    player: Player,
    allNPCs: NPC[],
    nearbyNPCs: NPC[],
    obstacles: ObstacleData[],
    _playerHpBar: Pick<HpBar, 'setFill'>,
    onHitEntity: (damage: number, isPlayer: boolean, targetNpc?: NPC, targetMount?: Mount) => void,
    onFireArrow: (origin: THREE.Vector3, direction: THREE.Vector3, visualKind: 'arrow' | 'pilum', flightBudget?: ProjectileFlightBudget) => ProjectileLaunchResult,
    skipBoidsAndObstacles: boolean = false,
    cameraDistance: number = 0,
    _collector: NpcSubphaseCollector | null = null,
    hostileNpcGrid: SpatialGrid<NPC> | null = null,
    navigationWorld: NavigationWorld | null = null,
    chaseTargetCoordinator: ChaseTargetCoordinator | null = null,
    inFrustum: boolean = true,
  ): void {
    const rt = import.meta.env.DEV ? actorRuntimeProbe : null
    this._activeNavigationWorld = navigationWorld
    if (this.mount) this.mount.setInFrustum?.(inFrustum)
    const shouldSleepVisual = !inFrustum
      && cameraDistance > OFF_FRUSTUM_VISUAL_SLEEP_DISTANCE
      && this.hp > 0
      && (!this.mount || !this.animator.busy)
      && !this.mount?.isFlyingMount
    // A corpse follows its own rule in _updateExclusiveMode.
    if (!this.dead) this.setOffFrustumVisualSleep?.(shouldSleepVisual)
    blockerQuerySerial++
    if (Number.isFinite(dt) && dt > 0) this._sightClock += dt
    if (this.cavalryPassthroughTimer > 0) {
      this.cavalryPassthroughTimer = Math.max(0, this.cavalryPassthroughTimer - dt)
    }
    this._endSpentCharge()
    this._refreshElevatedFirePost(dt, navigationWorld)
    const wasOrbiting = this.mountedOrbitActive
    this.mountedOrbitActive = false
    // Crossing back out toward full weapon range should not oscillate the
    // orbit steering mode; CHASE/disengagement resets the 90% entry latch.
    if (this.state !== AIState.ATTACK || this.tacticalOrder === 'defend') this.mountedBowCircling = false
    this.rig.animation?.setEquipmentState?.({ mountedBowAim: undefined })
    if (!wasOrbiting) {
      this.mountedBowAim.yaw = this.mountedBowAim.pitch = 0
    }
    if (this.campaignEntranceId && navigationWorld?.townNav?.siegeActive) {
      if (navigationWorld.townNav.hasClearedSiegeGate(this.combatPosition, this.campaignEntranceId, this.isMounted)) {
        this.campaignBreachCompleted = true
        this.campaignEntranceId = null
        this.assignSiegeObstacle(null)
      } else if (navigationWorld.townNav.isElevated(this.combatPosition)) this.campaignBreachCompleted = true
    }
    if (this.campaignEntranceId && navigationWorld?.outpostNav
      && isRampartLayer(navigationWorld.outpostNav.getNavLayer(this.combatPosition))) this.campaignBreachCompleted = true
    if (rt) markRuntime(rt, _collector)
    const exclusiveFrame = this._updateExclusiveMode(dt, player, allNPCs, nearbyNPCs, obstacles, onHitEntity, onFireArrow, cameraDistance, _collector, hostileNpcGrid, navigationWorld, inFrustum)
    if (rt) chargeRuntime(rt, 'exclusiveMs', _collector)
    if (exclusiveFrame) return

    this.playerHitFocus = Math.max(0, this.playerHitFocus - dt)

    if (this.encounterOrigin && this.encounterAggro === 'provoked' && player.dead) this._beginEncounterReturn()
    if (
      this.encounterOrigin
      && this.encounterAggro === 'alerted'
      && this.combatPosition.distanceToSquared(this.encounterOrigin) > this.encounterLeash * this.encounterLeash
    ) this._beginEncounterReturn()
    if (
      this.encounterOrigin
      && this.encounterAggro === 'returning'
      && this.combatPosition.distanceToSquared(this.encounterOrigin) <= 9
    ) {
      this.encounterAggro = 'idle'
      this.playerHitFocus = 0
      this.formationTarget = null
      this.tacticalOrder = 'attack'
      this.state = AIState.IDLE
      this._clearNavigationPath()
      this._clearObstacleDetour()
    }

    const previousPosition = this._tmpPreviousPosition.copy(this.group.position)
    this.visualMovementSpeed = 0
    this._lastControlledSpeed = 0
    this.isSprinting = false
    if (this.tacticalOrder !== 'charge' || this.state !== AIState.CHASE) {
      this.chargeSprintLatched = false
    }
    let animationAdvanced = false
    const previousMountSpeed = this.mount ? this.mount.movementSpeed : 0
    if (this.mount) this.mount.beginControlledFrame()
    let recoveringBow = this.animator.currentAction === 'bowRelease' && this.bowArrowReleased
    const recoveringPilum = this.animator.currentAction === 'pilumThrow'
    if (rt) markRuntime(rt, _collector)
    this.rebuildShield()
    const battleShieldPose = this._battleShieldPose()
    this.guardBrokenTimer = Math.max(0, this.guardBrokenTimer - dt)
    this.bashPushElapsed += dt
    this.animator.setShieldPush(shieldBashPushAt(this.bashPushElapsed))
    this.shield.shieldRaised = this.shield.active && !this.guardBroken && (this.tacticalOrder === 'defend' || this.reactiveGuard.raised || battleShieldPose !== null)
    this.shieldCollider.refreshVisibility()
    this.animator.setEquipment(this.isUsingLance, this.shield.active, this.mount?.type as MountedPoseKind | undefined, true)
    this.animator.setShieldRaised(this.shield.shieldRaised, battleShieldPose)
    this.rig.animation?.setEquipmentState?.({ mounted: this.isMounted })
    // A drawn bow owns the arms while ranged is active (the lance is hidden). Lance-ready
    // would cancel that bowAim each frame and restart its fade; the melee switch cancels it.
    if (!this.animator.busy && this.isUsingLance && !this.hasActiveRangedWeapon) this.animator.poseLanceReady(this.isMounted)
    if (rt) chargeRuntime(rt, 'equipmentMs', _collector)

    if (this.tacticalOrder === 'follow') {
      const contact = nearbyNPCs.some(other => other !== this && !other.dead && combatAllegiancesHostile(this, other) && other.combatPosition.distanceToSquared(this.combatPosition) <= 64
        && (!this.equipmentRequiredForCombat || this.meleeWeaponId || this.hasActiveRangedWeapon && other.combatPosition.distanceToSquared(this.combatPosition) >= RANGED_ATTACK_MIN ** 2))
      if (this.equipmentRequiredForCombat && !this.meleeWeaponId && !contact) this.followCombatActive = false
      if (contact) {
        this.followCombatActive = true
        this._targetAcquisitionInitialized = false
      } else if (this.followCombatActive) {
        const targetGone = this._cachedTargetNpc?.dead ?? !this._cachedTargetIsPlayer
        const targetFar = this._cachedTargetNpc ? this._cachedTargetNpc.combatPosition.distanceToSquared(this.combatPosition) > 36 * 36 : false
        if (targetGone || targetFar) {
          this.followCombatActive = false
          this.state = AIState.IDLE
        }
      }
    }
    const playerBodyBaseOffset = !player.isMounted ? player.bodyBaseOffset ?? 0 : 0
    if (rt) markRuntime(rt, _collector)
    const missionOrder = this.missionMovement ? this.tacticalOrder : null
    let defensiveTargetOrder: TacticalOrder | null = null
    const missionTarget = this.missionMovement ? this._findTarget(player, allNPCs, hostileNpcGrid) : null
    const missionTargetMount = missionTarget?.isPlayer ? player.currentMount : missionTarget?.npc?.mount
    // Marching archers cannot get within the ground-contact radius of a flying
    // target. Use their existing 3D weapon range for that target only, preserving
    // the 20m interruption policy for ground combat and the march destination.
    const missionRangedRange = this.missionAerialDefense && missionTargetMount?.isFlyingMount && missionTargetMount.isAirborne
      ? this.maxRangedAttackDistance : Math.min(20, this.maxRangedAttackDistance)
    const missionContact = missionTarget && !missionTarget.isDead
      && (this.hasActiveRangedWeapon ? this.combatPosition.distanceToSquared(missionTarget.position) <= missionRangedRange ** 2 : this._isTargetInDefendRange(missionTarget.position, missionTarget.isPlayer ? playerBodyBaseOffset : 0))
      && this._missionSight.isClear(this._sightClock, missionTarget.isPlayer ? player : missionTarget.npc ?? null,
        this.combatPosition, missionTarget.position, obstacles,
        () => this._findRangedTrajectoryBlocker(missionTarget.position, obstacles) === null, this._sightReuseScale)
    if (missionContact) {
      this.tacticalOrder = 'defend'
      if (this.state !== AIState.ATTACK) this.state = AIState.ATTACK
    }
    // A battle formation marches and holds its seats, fighting only what comes into reach.
    const battleContact = !missionContact && this.battleFormation
      ? this._battleFormationContact(player, allNPCs, hostileNpcGrid, playerBodyBaseOffset) : null
    const battleOrder = battleContact ? this.tacticalOrder : null
    if (battleContact) {
      this.tacticalOrder = 'defend'
      if (this.state !== AIState.ATTACK) this.state = AIState.ATTACK
    }
    if (!missionContact && !battleContact && ((this.tacticalOrder === 'formation'  || this.tacticalOrder === 'defend' && this.formationTarget?.arrivalOrder === 'defend' || this.tacticalOrder === 'follow' && !this.followCombatActive) && this.formationTarget)) {
      if (rt) chargeRuntime(rt, 'targetMs', _collector)
      if (rt) markRuntime(rt, _collector)
      this._updateFormationMovement(dt, nearbyNPCs, obstacles, skipBoidsAndObstacles, navigationWorld)
      if (rt) chargeRuntime(rt, 'formationMs', _collector)
    } else {
      if (import.meta.env.DEV && _collector) { var _tTargetAI = performance.now() }
      let targetInfo = missionContact ? missionTarget : battleContact ?? this._getTarget(
        dt,
        player,
        allNPCs,
        hostileNpcGrid,
        chaseTargetCoordinator,
      )
      if (this.isTownRampartGarrisonActive && targetInfo && this.combatPosition.distanceToSquared(targetInfo.position) > this.alertRange ** 2) targetInfo = null
      if (this.equipmentRequiredForCombat && !this.meleeWeaponId
        && (!this.hasActiveRangedWeapon || targetInfo && this.combatPosition.distanceToSquared(targetInfo.position) < RANGED_ATTACK_MIN ** 2)) targetInfo = null
      this.priorityCombatTarget = targetInfo?.isPlayer ? player : targetInfo?.npc ?? null
      if (this.hasSiegeObstacle && (!this.equipmentRequiredForCombat || this.meleeWeaponId || this.hasActiveRangedWeapon)) {
        targetInfo = { position: this.assignedSiegeObstacle!.box.getCenter(this._tmpTargetPosition), isDead: false, isPlayer: false }
        this._siegeTargetObstacle = this.assignedSiegeObstacle
      }
      // Weapon transitions are actions, not side effects of a range query.
      if (this._usesReversibleRangedSwitch()) {
        this._selectRangedMeleeMode(targetInfo, player, nearbyNPCs, obstacles)
        recoveringBow = this.animator.currentAction === 'bowRelease' && this.bowArrowReleased
      }
      // A threat below a rampart is close in 3D but cannot make melee contact.
      if (targetInfo && this.hasActiveRangedWeapon && !this._usesReversibleRangedSwitch()
        && (this.tacticalOrder === 'defend' || this.holdsRampartFirePosition)
        && this.combatPosition.distanceToSquared(targetInfo.position) < RANGED_ATTACK_MIN ** 2
        && (!this.equipmentRequiredForCombat || this.meleeWeaponId)
        && (!this.holdsRampartFirePosition || this._isRampartMeleeThreat(targetInfo.position, targetInfo.isPlayer ? playerBodyBaseOffset : 0))) {
        this._switchToMelee()
      }

      // Elevated defenders retain their position. Expensive alternate acquisition is
      // bounded, while a cached moving tower's aim point is refreshed every frame.
      if (this.holdsRampartFirePosition && this.hasActiveRangedWeapon) {
        const rampartTargetObj = targetInfo ? (targetInfo.isPlayer ? player : targetInfo.npc ?? null) : null
        const shootable = targetInfo && !targetInfo.isDead
          && this._isTargetInDefendRange(targetInfo.position, targetInfo.isPlayer ? playerBodyBaseOffset : 0)
          && this._rampartSight.isClear(this._sightClock, rampartTargetObj,
            this.combatPosition, targetInfo.position, obstacles,
            () => this._isTargetTrajectoryClear(rampartTargetObj, targetInfo!.position, obstacles), this._sightReuseScale)
        if (shootable) {
          this.rampartThreat = null
          this._rangedVisibleTargetHoldFrames = NPC_RANGED_VISIBLE_TARGET_HOLD_FRAMES
        }
        else {
          if (--this.rampartScanFrames <= 0) {
            if (!this._rampartScanStaggered) {
              this._rampartScanStaggered = true
              this.rampartScanFrames = 1 + Math.floor(this._initialStaggerPhase * NPC_RANGED_VISIBLE_TARGET_HOLD_FRAMES)
            } else {
              this.rampartScanFrames = NPC_RANGED_VISIBLE_TARGET_HOLD_FRAMES
            }
            if (this._trySwitchToVisibleRangedTarget(player, allNPCs, hostileNpcGrid, obstacles)) {
              this.rampartThreat = null
              targetInfo = this._getTarget(dt, player, allNPCs, hostileNpcGrid, chaseTargetCoordinator)
            } else {
              if (this.rampartThreat?.damageable?.destroyed) this.rampartThreat = null
              if (!this.rampartThreat) {
                // The nearest hittable enemy carrier (ties keep source order), traced nearest-first
                // so the first acceptable one ends the scan instead of tracing every closer record.
                const ramps = this._rampScanCandidates, distances = this._rampScanDistances, order = this._rampScanOrder
                ramps.length = 0; distances.length = 0
                const siegeRamps = getCachedSiegeRampObstacles(obstacles)
                for (let ri = 0; ri < siegeRamps.length; ri++) {
                  const obstacle = siegeRamps[ri]
                  const damageable = obstacle.damageable
                  if (!damageable || damageable.destroyed || damageable.ownerFaction === this.characterFaction) continue
                  const distance = this._rangedObstacleDistance(this._getObstacleAttackPoint(obstacle, this._tmpSiegeTarget)) ** 2
                  if (distance > DETECTION_RADIUS ** 2) continue
                  ramps.push(obstacle); distances.push(distance)
                }
                order.length = ramps.length
                for (let i = 0; i < order.length; i++) order[i] = i
                order.sort((a, b) => distances[a] - distances[b] || a - b)
                for (const i of order) {
                  const point = this._getObstacleAttackPoint(ramps[i], this._tmpSiegeTarget)
                  const blocker = this._findRangedTrajectoryBlocker(point, obstacles)
                  if (blocker && blocker.damageable !== ramps[i].damageable) continue
                  this.rampartThreat = ramps[i]
                  break
                }
                ramps.length = 0
              }
              targetInfo = null
            }
          } else targetInfo = null
          if (this.rampartThreat?.damageable?.destroyed) this.rampartThreat = null
          if (this.rampartThreat) {
            const threat = this.rampartThreat
            const point = this._getObstacleAttackPoint(threat, this._tmpSiegeTarget)
            // A slowly moving carrier keeps its hit/blocked answer for a few frames.
            if (this._rampartThreatSight.isClear(this._sightClock, threat, this.combatPosition, point, obstacles, () => {
              const blocker = this._findRangedTrajectoryBlocker(point, obstacles)
              return !blocker || blocker.damageable === threat.damageable
            })) {
              targetInfo = { position: point, isDead: false, isPlayer: false }
            }
          }
        }
        if (!targetInfo && !recoveringBow) {
          const idleState = this.isTownRampartGarrisonActive ? AIState.IDLE : AIState.ALERT
          if (this.animator.busy || this.state !== idleState) {
            this.animator.cancel()
            this.state = idleState
          }
        }
      }
      if (targetInfo && this.holdsRampartPosition && !this.hasActiveRangedWeapon
        && !this._isRampartMeleeThreat(targetInfo.position, targetInfo.isPlayer ? playerBodyBaseOffset : 0)) targetInfo = null
      const meleeTarget = targetInfo?.isPlayer ? player : targetInfo?.npc ?? null
      // Read the target's weapon: guard against a drawn bow or a swing in reach. Takes effect next frame.
      const canGuard = this.shield.active && !this.isMounted && !this.animator.busy && !this.hasActiveRangedWeapon
      this.reactiveGuard.update(dt, canGuard && targetInfo ? guardThreatFrom({
        distance: this.combatPosition.distanceTo(targetInfo.position),
        ranged: targetInfo.isPlayer ? player.isAiming : Boolean(targetInfo.npc?.hasActiveRangedWeapon),
        aiming: targetInfo.isPlayer ? player.isAiming : Boolean(targetInfo.npc?.rangedAttacking),
        swinging: targetInfo.isPlayer ? player.swinging : Boolean(targetInfo.npc?.meleeSwinging),
      }) : 'none', guardChance(this.tier), canGuard)
      if (meleeTarget && this.combatTargetAllowed?.(meleeTarget) === 'defend') {
        defensiveTargetOrder = this.tacticalOrder
        this.tacticalOrder = 'defend'
        this.shield.shieldRaised = this.shield.active && !this.guardBroken
      }
      this._selectMerchantMeleeWeapon(meleeTarget)
      if (
        meleeTarget !== this.meleeApproachTarget
        || this.isMounted !== this.meleeApproachMounted
        || Boolean(meleeTarget?.isMounted) !== this.meleeApproachTargetMounted
      ) {
        this.meleeApproachLimit = Infinity
        this.meleeApproachTarget = meleeTarget
        this.meleeApproachMounted = this.isMounted
        this.meleeApproachTargetMounted = Boolean(meleeTarget?.isMounted)
      }
      // Correct aim height only; movement/range/target selection retain existing coordinates.
      this.rangedTargetHeightOffset = targetInfo?.isPlayer && !player.isMounted ? player.bodyBaseOffset ?? 0 : 0
      if (import.meta.env.DEV && _collector) { _collector.endPhase('targetAI', _tTargetAI!) }
      if (rt) chargeRuntime(rt, 'targetMs', _collector)
      if (rt) markRuntime(rt, _collector)
      const rtBranch: ActorRuntimeStateBranch | null = !rt ? null
        : recoveringBow || recoveringPilum ? 'stateRecoveryMs'
          : this.state === AIState.IDLE ? 'stateIdleMs'
            : this.state === AIState.ALERT ? 'stateAlertMs'
              : this.state === AIState.CHASE ? 'stateChaseMs'
                : this.state === AIState.ATTACK ? 'stateAttackMs' : null

      // Releasing the projectile does not end the imported release clip. Keep its
      // recovery, even if this was the last arrow or the target disappears.
      if (recoveringBow) {
        if (targetInfo && this.state === AIState.ATTACK && !this._siegeTargetObstacle) {
          this._updateMountedBowForwardCombat(targetInfo.position, dt, nearbyNPCs, obstacles, skipBoidsAndObstacles)
        }
      if (import.meta.env.DEV && _collector) { var _tAnimBowRec = performance.now() }
      const events = this.animator.update(dt, cameraDistance, inFrustum)
      if (import.meta.env.DEV && _collector) { _collector.endPhase('humanoidAnim', _tAnimBowRec!) }
      animationAdvanced = true
      if (!this.offFrustumVisualSleep) {
        if (targetInfo) this._updateBowVisual(0, targetInfo.position)
        else this.bowVisual?.update(0, undefined, false)
      }
      if (events.actionCompleted) {
        if (this.arrows === 0) this._switchToMelee()
        if (!this.mountedOrbitActive) this.state = AIState.CHASE
      }
    } else if (recoveringPilum) {
      const events = this.animator.update(dt, cameraDistance, inFrustum)
      animationAdvanced = true
      if (events.projectileRelease) {
        const origin = this._tmpRangedOrigin
        const direction = this._tmpRangedDirection
        const aimPoint = targetInfo
          ? this._getElevatedRangedAimPoint(targetInfo.position)
          : this.pendingPilumTarget
        this.settlePose()
        origin.copy(this.bowGripPivot.getWorldPosition(origin))
        direction.copy(aimPoint).sub(origin).normalize()
        const accepted = onFireArrow(origin, direction, 'pilum')
        this.bowPivot.visible = false
        this.arrows = projectileAmmoAfterLaunch(this.arrows, accepted)
        this.attackTimer = 0
      }
      if (events.actionCompleted) {
        if (this.arrows === 0) this._switchToMelee(false)
        this.state = AIState.CHASE
      }
    } else switch (this.state) {
      case AIState.IDLE:
        this._updateIdleState(dt, nearbyNPCs, obstacles, skipBoidsAndObstacles, navigationWorld, targetInfo)
        break
      case AIState.ALERT:
        this._updateAlertState(dt, targetInfo, playerBodyBaseOffset)
        break
      case AIState.CHASE:
        this._updateChaseState(dt, player, allNPCs, nearbyNPCs, obstacles, skipBoidsAndObstacles, _collector, hostileNpcGrid, navigationWorld, targetInfo, playerBodyBaseOffset, previousMountSpeed, wasOrbiting)
        break
      case AIState.ATTACK:
        animationAdvanced = this._updateAttackState(dt, player, nearbyNPCs, obstacles, onHitEntity, onFireArrow, skipBoidsAndObstacles, cameraDistance, _collector, hostileNpcGrid, navigationWorld, targetInfo, playerBodyBaseOffset, inFrustum)
        break
      }
      if (rt) {
        if (rtBranch) chargeRuntimeState(rt, rtBranch, _collector)
        else chargeRuntime(rt, 'stateMs', _collector)
      }
    }

    if (defensiveTargetOrder) this.tacticalOrder = defensiveTargetOrder
    if (missionOrder) this.tacticalOrder = missionOrder
    if (battleOrder) this.tacticalOrder = battleOrder
    // Range/LoS/target loss can leave ATTACK before its movement branch runs.
    // Carry the bounded heading into acquisition without retaining a bow pose.
    if (wasOrbiting && this.state === AIState.CHASE && this.mount && !this._siegeTargetObstacle
      && canUseMountedBowOrbit(this.tacticalOrder,
        !this.mount.isFlyingMount && this.hasActiveRangedWeapon && this.rangedCombatKind === 'bow',
        this.holdsRampartPosition || !!this.siegeBypassTarget)) this.mountedOrbitActive = true
    this._updateMovementStamina(dt)

    this.rig.animation?.setSwordHandShape?.(this.swordPivot.visible && (this.swordPivot.userData.swordAttachmentOwned === true || this.swordPivot.userData.equipmentAttachmentOwned === 'lance'))
    this._updateIdleLocomotion(animationAdvanced)
    // Patrol/chase previously selected walk/run after the only possible mixer
    // update, while those states did not update the animator at all. Advance
    // exactly once here for every non-combat frame (including death clips).
    if (!animationAdvanced) {
      if (import.meta.env.DEV && _collector) { var _tAnimIdle = performance.now() }
      this.animator.update(dt, cameraDistance, inFrustum)
      if (import.meta.env.DEV && _collector) { _collector.endPhase('humanoidAnim', _tAnimIdle!) }
    }

    if (rt) markRuntime(rt, _collector)
    if (this.isMounted && this.mount) {
      if (import.meta.env.DEV && _collector) { var _tMount = performance.now() }
      this.mount.finishControlledFrame(dt, obstacles, _collector)
      this._syncToMount(_collector)
      if (import.meta.env.DEV && _collector) { _collector.endPhase('mountUpdate', _tMount!) }
    } else {
      if (import.meta.env.DEV && _collector) { var _tFoot = performance.now() }
      this._updateFootPhysics(previousPosition, dt, obstacles)
      if (import.meta.env.DEV && _collector) { _collector.endPhase('footPhysics', _tFoot!) }
    }
    if (rt) chargeRuntime(rt, 'physicsMs', _collector)
  }

  /**
   * Frames owned by one exclusive mode end here: a falling rider, the dead, unarmed duels, siege
   * transport or evacuation, and eagle flight. Returns true when the frame was fully handled.
   */
  private _updateExclusiveMode(
    dt: number,
    player: Player,
    allNPCs: NPC[],
    nearbyNPCs: NPC[],
    obstacles: ObstacleData[],
    onHitEntity: (damage: number, isPlayer: boolean, targetNpc?: NPC, targetMount?: Mount) => void,
    onFireArrow: (origin: THREE.Vector3, direction: THREE.Vector3, visualKind: 'arrow' | 'pilum', flightBudget?: ProjectileFlightBudget) => ProjectileLaunchResult,
    cameraDistance: number,
    _collector: NpcSubphaseCollector | null,
    hostileNpcGrid: SpatialGrid<NPC> | null,
    navigationWorld: NavigationWorld | null,
    inFrustum: boolean = true,
  ): boolean {
    this.fallObstacles = obstacles
    if (this.dead) this.corpseSupport.check(this.group.position, obstacles, this.pendingFall)
    if (this.pendingFall.active) {
      this.setOffFrustumVisualSleep?.(false)
      this._updateRiderFall(dt, obstacles)
      this.animator.update(dt, cameraDistance, inFrustum)
      return true
    }
    if (this.state === AIState.DEAD) {
      this._sleepUnseenCorpse?.(cameraDistance, inFrustum)
      if (import.meta.env.DEV && _collector) { var _tDead = performance.now() }
      this.heldDrop.update(dt)
      this.deathFade.update(this.group, dt)
      if (this.rig.animation?.isDeathSettled?.() === false) this.animator.update(dt, cameraDistance, inFrustum)
      if (this.respawnEnabled) {
        this.respawnTimer -= dt
        if (this.respawnTimer <= 0) {
          this.respawn()
        }
      }
      if (import.meta.env.DEV && _collector) { _collector.endPhase('deadUpdate', _tDead!) }
      return true
    }

    if (this.battlefieldUnarmed) {
      const target = this._findTarget(player, allNPCs, hostileNpcGrid)
      this.updateUnarmedDuel(dt, target?.isPlayer ? player : target?.npc ?? null, obstacles, cameraDistance, onHitEntity, navigationWorld)
      return true
    }
    if (this.duelUnarmed && this.duelHostile) {
      // A co-op duel aims the opponent at the nearest living partner (setMissionCombatTarget); else the player.
      const partner = this.missionCombatTarget instanceof NPC && !this.missionCombatTarget.dead ? this.missionCombatTarget : null
      this.updateUnarmedDuel(dt, partner ?? player, obstacles, cameraDistance, onHitEntity, navigationWorld)
      return true
    }

    if (this.selectedMeleeWeaponId !== this.heldMeleeWeaponId || this.selectedShieldId !== this.heldShieldId) this._adoptLoadedEquipment()

    if (this.siegeTransport) {
      this.animator.setLocomotion(this.siegeTransportSpeed, false)
      this.velY = 0
      this.onGround = true
      this.animator.update(dt, cameraDistance, inFrustum)
      // Ancestors and root only, like every other actor this frame. The rig itself is
      // walked once by the scene's pre-render updateMatrixWorld; doing it here too was a
      // second full skeleton walk per crew member per frame.
      this.group.updateWorldMatrix(true, false)
      return true
    }
    if (this.siegeEvacuation) {
      const previous = this._tmpPreviousPosition.copy(this.position)
      const target = this.siegeEvacuation
      const direction = this._tmpMoveDir.copy(target).sub(this.position).setY(0)
      if (direction.length() < .45) this.siegeEvacuation = null
      else { this._faceDirection(direction.normalize()); this._moveByDirection(direction, 2, dt) }
      this._updateFootPhysics(previous, dt, obstacles)
      this.animator.update(dt, cameraDistance, inFrustum)
      return true
    }

    if (this.mount?.flight && !this.mount.dead) {
      this.setOffFrustumVisualSleep?.(false)
      this._updateEagleCombat(dt, player, allNPCs, nearbyNPCs, obstacles, onHitEntity, onFireArrow, cameraDistance, hostileNpcGrid)
      return true
    }
    return false
  }

  /** IDLE: patrol unless holding position, and become ALERT/CHASE once a hostile is within engagement range. */
  private _updateIdleState(
    dt: number,
    nearbyNPCs: NPC[],
    obstacles: ObstacleData[],
    skipBoidsAndObstacles: boolean,
    navigationWorld: NavigationWorld | null,
    targetInfo: NpcTargetInfo | null,
  ): void {
    // Personal Attack holds its actual position when no hostile is available;
    // constructor patrol waypoints belong to Town/field NPCs, not the Player's party.
    const personalAttack = this.tacticalOrder === 'attack' && (this.combatOwnership === 'player-personal'
      || this.battlefieldEngagementRangeSq !== null && !this.encounterOrigin)
    if (!personalAttack && !this.holdsRampartPosition && this.tacticalOrder !== 'defend' && this.tacticalOrder !== 'charge') {
      this._updatePatrol(dt, obstacles, skipBoidsAndObstacles, navigationWorld, nearbyNPCs)
    }

    if ((!this.encounterOrigin || this.encounterAggro === 'alerted' || this.encounterAggro === 'provoked') && targetInfo && !targetInfo.isDead) {
      if (this._isTargetWithinEngagementRange(targetInfo.position, false)) {
        if (this.encounterOrigin) {
          // Awareness was already announced by idle -> alerted/provoked.
          this.state = AIState.CHASE
        } else {
          this.state = AIState.ALERT
          this.alertTimer = 0.6
        }
      }
    }
  }

  /** ALERT: face the target for the alert beat, then chase it (defenders attack in range or keep holding). */
  private _updateAlertState(dt: number, targetInfo: NpcTargetInfo | null, playerBodyBaseOffset: number): void {
    this.alertTimer -= dt
    if (!this.hasActiveRangedWeapon) this.attackTimer = Math.max(0, this.attackTimer - dt)
    if (targetInfo) this._faceTarget(targetInfo.position)

    if (this.alertTimer <= 0) {
      if (this.tacticalOrder === 'defend' || this.holdsRampartPosition) {
        this.state = targetInfo && this._isTargetInDefendRange(targetInfo.position, targetInfo.isPlayer ? playerBodyBaseOffset : 0) ? AIState.ATTACK : AIState.ALERT
        if (this.hasActiveRangedWeapon) this.attackTimer = 0
      } else {
        this.state = AIState.CHASE
      }
    }
  }

  /** CHASE: approach the target (formation, charge, pathing, detours and mounted orbits) until it is in attack range. */
  private _updateChaseState(
    dt: number,
    player: Player,
    allNPCs: NPC[],
    nearbyNPCs: NPC[],
    obstacles: ObstacleData[],
    skipBoidsAndObstacles: boolean,
    _collector: NpcSubphaseCollector | null,
    hostileNpcGrid: SpatialGrid<NPC> | null,
    navigationWorld: NavigationWorld | null,
    targetInfo: NpcTargetInfo | null,
    playerBodyBaseOffset: number,
    previousMountSpeed: number,
    wasOrbiting: boolean,
  ): void {
    if (!this.hasActiveRangedWeapon) this.attackTimer = Math.max(0, this.attackTimer - dt)
    const eligibleCavalry = isEligibleMeleeCavalry(
      this.isMounted,
      this.mount,
      this.hasActiveRangedWeapon,
      this.tacticalOrder,
      this.hasSiegeObstacle,
      this.holdsRampartPosition,
    )
    const eligibleCharge = eligibleCavalry && !this.layeredCombatMovement
    if (targetInfo && !targetInfo.isDead && eligibleCharge && this.cavalryPassthroughTimer > 0) {
      const currentYaw = this.mount ? this.mount.group.rotation.y : this.group.rotation.y
      if (!isTargetInForwardCone(this.combatPosition, currentYaw, targetInfo.position)) {
        targetInfo = null
        this._cachedTargetNpc = null
        this._cachedTargetIsPlayer = false
      }
    }
    if (!targetInfo || targetInfo.isDead) {
      if (eligibleCharge && this.cavalryPassthroughTimer > 0) {
        const currentYaw = this.mount ? this.mount.group.rotation.y : this.group.rotation.y
        const speed = this.mount ? this.mount.baseSpeed : CHASE_SPEED
        const moveDir = this._tmpMoveDir.set(Math.sin(currentYaw), 0, Math.cos(currentYaw))
        const endpoint = this._tmpFaceDir.copy(this.combatPosition).addScaledVector(moveDir, speed * (dt + 0.15))
        if (!this._chargeLeavesWallWalk(endpoint)
          && !findBlockingObstacleAlongPath(this.combatPosition, endpoint, this._movementObstacleRadius(), this._movementObstacleHeight(), 0, obstacles)) {
          this._moveByDirection(
            moveDir,
            speed,
            dt,
            this.tacticalOrder === 'charge',
          )
          return
        }
        this.cavalryPassthroughTimer = 0
      }
      this._clearObstacleDetour()
      this._clearNavigationPath()
      this._clearSiegeFallback()
      this.state = AIState.IDLE
      return
    }

    if (this.tacticalOrder === 'defend' || this.holdsRampartPosition) {
      this._clearObstacleDetour()
      this._clearNavigationPath()
      this._clearSiegeFallback()
      this.animator.cancel()
      this.state = this._isTargetInDefendRange(targetInfo.position, targetInfo.isPlayer ? playerBodyBaseOffset : 0)
        ? AIState.ATTACK
        : AIState.ALERT
      return
    }

    const distSq = this.combatPosition.distanceToSquared(targetInfo.position)
    if (!this._isTargetWithinEngagementRange(targetInfo.position, true)) {
      this._clearObstacleDetour()
      this._clearNavigationPath()
      this._clearSiegeFallback()
      this.state = AIState.IDLE
      return
    }

    // Ranged fast path: if the current target is already shootable, attack
    // immediately and skip blocker/pathfinding work for this CHASE frame.
    let evaluatedChaseBlocker: ObstacleData | null | undefined
    if (this.hasActiveRangedWeapon) {
      const maxRange = this.maxRangedAttackDistance
      if (distSq <= maxRange * maxRange && distSq >= RANGED_ATTACK_MIN * RANGED_ATTACK_MIN) {
        const chaseTargetObj = targetInfo.isPlayer ? player : targetInfo.npc ?? null
        evaluatedChaseBlocker = this._chaseBlockerReuse.getOrCompute(
          this._sightClock, chaseTargetObj, this.combatPosition, targetInfo.position, obstacles,
          () => this._findRangedTrajectoryBlocker(targetInfo.position, obstacles),
        )
        if (evaluatedChaseBlocker === null) {
          this._clearObstacleDetour()
          this._clearNavigationPath()
          this._clearSiegeFallback()
          this.state = AIState.ATTACK
          this.attackTimer = 0
          return
        }
      }
    }

    const dist = Math.sqrt(distSq)
    const layeredNav = navigationWorld?.outpostNav ?? this._activeNavigationWorld?.outpostNav
    const npcLayer = layeredNav ? layeredNav.getNavLayer(this.combatPosition) : 'ground'
    const targetLayer = layeredNav ? layeredNav.getNavLayer(targetInfo.position) : 'ground'
    const isCrossLayer = layeredNav ? (npcLayer !== targetLayer) : false
    const rtNav = import.meta.env.DEV ? actorRuntimeProbe : null
    const rtNavStart = rtNav ? performance.now() : 0
    const rtNavCovered = rtNav ? _collector?.coveredMs ?? 0 : 0
    const chaseNavigation = this._resolveChaseNavigation({
      position: this.combatPosition, goal: targetInfo.position, world: navigationWorld, outpost: layeredNav ?? null,
      currentLayer: npcLayer, targetLayer, differentLayer: isCrossLayer,
      mounted: this.isMounted, outpostMounted: Boolean(this.isMounted || this.mount || (this as any).isAnimal || (this as any).species),
      flying: Boolean(this.mount?.isFlyingMount), radius: this._movementObstacleRadius(), height: this._movementObstacleHeight(),
      entranceId: this.combatTargetPriority && this.priorityCombatTarget
        && this.combatTargetPriority(this.priorityCombatTarget) === 1 && navigationWorld?.townNav?.isElevated(targetInfo.position)
          ? null : this.campaignEntranceId,
      sectorId: this.townSiegeGateId, actorId: this.combatantId,
      skipGroundNavigation: skipBoidsAndObstacles,
    }, obstacles)
    if (rtNav) chargeRuntimeSpan(rtNav, 'chaseNavMs', rtNavStart, rtNavCovered, _collector)
    const layeredStep = chaseNavigation.step
    let navigationRoute = chaseNavigation.route
    this.layeredCombatMovement = layeredStepSuppressesCharge(Boolean(layeredStep?.confirmedLayeredStep), this._sharesWallWalk(targetInfo.position))

    // A normal walkable route always wins over obstacle combat.
    if (navigationRoute !== 'unreachable') {
      this._clearSiegeFallback()
    }
    const pursuitGate = this._readyPursuitGate(layeredStep, obstacles)
    // Someone to fight right here beats breaking a structure toward a target that cannot be reached.
    if (navigationRoute === 'unreachable' && !pursuitGate && !this.hasSiegeObstacle && !this.hasActiveRangedWeapon
      && this._trySwitchToAdjacentReachableTarget(player, allNPCs, hostileNpcGrid, obstacles,
        targetInfo.isPlayer ? player : targetInfo.npc ?? null)) {
      this.state = AIState.CHASE
      return
    }
    let siegeObstacle = pursuitGate ?? (navigationRoute === 'unreachable'
      ? (this._getActiveSiegeObstacle(targetInfo.position, obstacles)
         ?? (layeredNav && isCrossLayer ? this._getActiveSiegeObstacle(this._tmpNavigationTarget, obstacles) : null))
      : null)
    if (pursuitGate) this._activateDirectObstacle(pursuitGate)

    // Ranged units only draw melee against a genuinely close human target.
    // A wall between them and that human remains a navigation/siege problem.
    if (!siegeObstacle && this.hasActiveRangedWeapon && !this._usesReversibleRangedSwitch() && dist < RANGED_ATTACK_MIN) {
      if (this.equipmentRequiredForCombat && !this.meleeWeaponId) { this.state = AIState.ALERT; return }
      this._switchToMelee()
    }

    // A* gets first refusal. Existing obstacle combat is only the
    // temporary fallback when the blocked grid has no walkable route.
    if (
      !skipBoidsAndObstacles
      && navigationRoute === 'unreachable'
      && !siegeObstacle
      && !this.hasActiveRangedWeapon
    ) {
      const directObstacle = this._findDirectDamageableBlocker(
        targetInfo.position,
        obstacles,
      ) ?? (layeredNav && isCrossLayer ? this._findDirectDamageableBlocker(this._tmpNavigationTarget, obstacles) : null)
      if (directObstacle && this._activateDirectObstacle(directObstacle)) {
        siegeObstacle = directObstacle
      }
    }

    if (navigationRoute === 'unreachable' && !siegeObstacle && !this.missionMovement
      && (this.tacticalOrder === 'attack' || this.tacticalOrder === 'charge')) {
      const target = targetInfo.isPlayer ? player : targetInfo.npc
      if (target) this._deferUnreachableTarget(target)
      // No direct/local detour through a sealed wall. The next sensor decision
      // can acquire another target, or wait for a live topology/position change.
      this.targetReacquire.expedite()
      return
    }
    const moveDir = this._tmpMoveDir
    const movementTarget = siegeObstacle
      ? this._getObstacleAttackPoint(siegeObstacle, this._tmpSiegeTarget)
      : navigationRoute === 'unreachable'
        ? targetInfo.position
        : this._tmpNavigationTarget

    if (siegeObstacle) {
      const obstacleDistance = this._distanceToObstacleXZ(siegeObstacle)
      if (this.hasActiveRangedWeapon) {
        if (obstacleDistance <= this.maxRangedAttackDistance) {
          this._clearObstacleDetour()
          this.state = AIState.ATTACK
          this.attackTimer = 0
          return
        }
      } else if (this._isObstacleInMeleeRange(siegeObstacle, 0.35)) {
        this._clearObstacleDetour()
        this.state = AIState.ATTACK
        this.attackTimer = 0
        this.attackHitProcessed = false
        return
      }

      moveDir.copy(movementTarget).sub(this.combatPosition)
    } else if (this.hasActiveRangedWeapon) {
      if (dist <= this.maxRangedAttackDistance && dist >= RANGED_ATTACK_MIN) {
        const rangedBlocker = evaluatedChaseBlocker !== undefined
          ? evaluatedChaseBlocker
          : this._chaseBlockerReuse.getOrCompute(
            this._sightClock, targetInfo.isPlayer ? player : targetInfo.npc ?? null, this.combatPosition, targetInfo.position, obstacles,
            () => this._findRangedTrajectoryBlocker(targetInfo.position, obstacles),
          )
        if (rangedBlocker === null) {
          // Enemy first: if the current human is actually shootable, never
          // spend an arrow on a wall/tree instead.
          this._clearObstacleDetour()
          this._clearSiegeFallback()
          this.state = AIState.ATTACK
          this.attackTimer = 0
          return
        }

        // Current human is blocked. Prefer another visible human before any
        // structure becomes a fallback target.
        let switchedToVisible = false
        if (--this._chaseRangedScanFrames <= 0) {
          // The worker has him in its snapshot but not yet this target: its answer is a frame away.
          if (this._precomputedSepReady && !this._precomputedVisibleRangedReady
            && this._chaseRangedScanWaits < NPC_RANGED_SCAN_MAX_WAITS) {
            this._chaseRangedScanWaits++
            this._chaseRangedScanFrames = 0
            return
          }
          this._chaseRangedScanWaits = 0
          if (!this._chaseRangedScanStaggered) {
            this._chaseRangedScanStaggered = true
            this._chaseRangedScanFrames = 1 + Math.floor(this._initialStaggerPhase * NPC_RANGED_VISIBLE_TARGET_HOLD_FRAMES)
          } else {
            this._chaseRangedScanFrames = NPC_RANGED_VISIBLE_TARGET_HOLD_FRAMES
          }
          switchedToVisible = this._trySwitchToVisibleRangedTarget(
            player,
            allNPCs,
            hostileNpcGrid,
            obstacles,
          )
        }
        if (switchedToVisible) {
          this.state = AIState.CHASE
          return
        }

        if (
          navigationRoute === 'unreachable'
          && this._isAttackableObstacle(rangedBlocker)
        ) {
          this._activateDirectObstacle(rangedBlocker)
          siegeObstacle = rangedBlocker
          const obstacleDistance = this._distanceToObstacleXZ(rangedBlocker)
          if (obstacleDistance <= this.maxRangedAttackDistance) {
            this.state = AIState.ATTACK
            this.attackTimer = 0
            return
          }
          moveDir.copy(
            this._getObstacleAttackPoint(rangedBlocker, this._tmpSiegeTarget),
          ).sub(this.combatPosition)
        } else {
          moveDir.copy(movementTarget).sub(this.combatPosition)
        }
      } else {
        moveDir.copy(movementTarget).sub(this.combatPosition)
      }
    } else {
      if (
        navigationRoute === 'direct'
        && this._isTargetInMeleeApproachRange(targetInfo.position, targetInfo.isPlayer ? playerBodyBaseOffset : 0)
      ) {
        const targetInFront = !eligibleCharge || isTargetInForwardCone(
          this.combatPosition,
          this.mount ? this.mount.group.rotation.y : this.group.rotation.y,
          targetInfo.position,
        )
        if (targetInFront) {
          this._clearObstacleDetour()
          this._clearSiegeFallback()
          this.state = AIState.ATTACK
          this.attackHitProcessed = false
          if (this.isMounted && this.isUsingLance) {
            this.pendingLanceChargeSpeed = previousMountSpeed
          }
          return
        }
      }
      moveDir.copy(movementTarget).sub(this.combatPosition)
    }

    moveDir.y = 0
    if (moveDir.lengthSq() > 0.0001) moveDir.normalize()

    // A* path following replaces corner detours whenever a global route exists.
    // Keep the old local detour only as a no-route fallback until breach A*
    // is introduced in the next PR.
    if (!skipBoidsAndObstacles) {
      if (
        !siegeObstacle
        && (navigationRoute === 'unreachable' || navigationRoute === 'pending')
      ) {
        if (import.meta.env.DEV && _collector) { var _tObs = performance.now() }
        this._applyPersistentObstacleDetour(moveDir, targetInfo.position, dt, obstacles)
        if (import.meta.env.DEV && _collector) { _collector.endPhase('obstacleAvoid', _tObs!) }
        const shouldPauseMovement =
          navigationRoute === 'pending'
          || this.followTarget !== null
          || this.tacticalOrder === 'follow'
          || Boolean(layeredNav && isCrossLayer)
        if (!this._detourActive && shouldPauseMovement) {
          moveDir.set(0, 0, 0)
        }
      } else if (navigationRoute !== 'unreachable') {
        this._clearObstacleDetour()
      }

      if (import.meta.env.DEV && _collector) { var _tSep = performance.now() }
      if (this._precomputedSepReady) {
        if (this._precomputedSepX !== 0 || this._precomputedSepZ !== 0) {
          this._tmpSep.set(this._precomputedSepX, 0, this._precomputedSepZ)
          const onTownRamp = Boolean(layeredStep?.confirmedLayeredStep && navigationWorld?.townNav?.rampAt(this.combatPosition))
          applyTownRampSeparation(moveDir, this._tmpSep, onTownRamp)
        }
      } else {
        this._tmpSep.set(0, 0, 0)
        let sepCount = 0
        const sepRadiusSq = NPC_SEPARATION_RADIUS * NPC_SEPARATION_RADIUS
        for (const other of nearbyNPCs) {
          if (other === this || other.dead) continue
          // The physical body solver keeps combatants apart. Boids must not
          // repel the chosen melee opponent before our weapon can reach them.
          if (!this.hasActiveRangedWeapon && other === targetInfo.npc) continue
          const dx = this.group.position.x - other.position.x
          const dy = this.group.position.y - other.position.y
          const dz = this.group.position.z - other.position.z
          const dSq = dx * dx + dy * dy + dz * dz
          if (dSq < sepRadiusSq) {
            const d = Math.sqrt(dSq)
            this._tmpPush.set(dx, 0, dz)
            this._tmpSep.add(this._tmpPush.normalize().multiplyScalar(1.5 / Math.max(0.1, d)))
            sepCount++
          }
        }
        if (sepCount > 0) {
          this._tmpSep.divideScalar(sepCount)
          const onTownRamp = Boolean(layeredStep?.confirmedLayeredStep && navigationWorld?.townNav?.rampAt(this.combatPosition))
          applyTownRampSeparation(moveDir, this._tmpSep, onTownRamp)
        }
      }
      if (import.meta.env.DEV && _collector) { _collector.endPhase('separation', _tSep!) }

      // Once a structure has become the explicit fallback target, do not
      // steer away from that same structure. Collision keeps the attacker at
      // its edge and the next frame transitions into melee/ranged attack.
      if (
        !siegeObstacle
        && (navigationRoute === 'unreachable' || navigationRoute === 'pending')
      ) {
        moveDir.copy(getObstacleAvoidanceDirection(
          this.combatPosition,
          moveDir,
          this._movementObstacleRadius(),
          this._movementObstacleHeight(),
          0,
          obstacles,
        ))
      }
    }

    if (import.meta.env.DEV && _collector) { var _tMvF = performance.now() }
    if (wasOrbiting && this.mount && !this.mount.isFlyingMount && this.hasActiveRangedWeapon
      && this.rangedCombatKind === 'bow' && !siegeObstacle && !this.siegeBypassTarget
      && !layeredStep && navigationRoute === 'direct') {
      // A moving/switched target may leave range. Acquire it through a
      // forward turn, preserving the orbit's heading across CHASE frames.
      this.mountedOrbitActive = true
      if (moveDir.lengthSq() > .0001) {
        moveDir.y = 0
        this.mount.group.rotation.y = steerOrbitForward(moveDir, this.mount.group.rotation.y, Math.atan2(moveDir.x, moveDir.z), this.mount.baseSpeed, dt)
        this.group.rotation.y = this.mount.group.rotation.y
        const endpoint = this._tmpFaceDir.copy(this.mount.group.position).addScaledVector(moveDir, this.mount.baseSpeed * (dt + .15))
        // Steer around a parapet/tree corner instead of halting in place.
        if (findBlockingObstacleAlongPath(this.mount.group.position, endpoint, NPC_MOUNTED_OBSTACLE_RADIUS, NPC_MOUNTED_OBSTACLE_HEIGHT, 0, obstacles)) {
          moveDir.copy(getObstacleAvoidanceDirection(this.mount.group.position, moveDir,
            NPC_MOUNTED_OBSTACLE_RADIUS, NPC_MOUNTED_OBSTACLE_HEIGHT, 0, obstacles))
        }
        // The forward turn alone never closed the distance: a horse archer
        // whose target left bow range stood in place instead of riding back in.
        this._moveByDirection(moveDir, this.mount.baseSpeed, dt, this.tacticalOrder === 'charge')
      }
    } else if (eligibleCavalry && !siegeObstacle && !this.siegeBypassTarget && !layeredStep?.confirmedLayeredStep) {
      const speed = this.mount ? this.mount.baseSpeed : CHASE_SPEED
      const maxDist = layeredStep?.tower
        ? Math.hypot(movementTarget.x - this.combatPosition.x, movementTarget.z - this.combatPosition.z)
        : Infinity

      if (moveDir.lengthSq() > 0.0001) {
        // Face the route directly: a bounded turn rate left a wide turning
        // circle that orbited close A* waypoints instead of reaching them.
        // A blocked look-ahead (e.g. a waypoint beside a bridge parapet) steers
        // around the obstacle instead of halting the rider in place forever.
        const endpoint = this._tmpFaceDir.copy(this.combatPosition).addScaledVector(moveDir, speed * (dt + 0.15))
        if (findBlockingObstacleAlongPath(this.combatPosition, endpoint, this._movementObstacleRadius(), this._movementObstacleHeight(), 0, obstacles)) {
          moveDir.copy(getObstacleAvoidanceDirection(this.combatPosition, moveDir,
            this._movementObstacleRadius(), this._movementObstacleHeight(), 0, obstacles))
        }
        if (moveDir.lengthSq() > 0.0001) {
          const newYaw = Math.atan2(moveDir.x, moveDir.z)
          this.group.rotation.y = newYaw
          if (this.mount) this.mount.group.rotation.y = newYaw
        }
      }

      this._moveByDirection(
        moveDir,
        speed,
        dt,
        this.tacticalOrder === 'charge',
        maxDist,
      )
    } else {
      if (this.isMounted && layeredStep?.confirmedLayeredStep && moveDir.lengthSq() > .0001) {
        // Face the next landing waypoint directly; the waypoint cap still applies.
        const yaw = Math.atan2(moveDir.x, moveDir.z)
        this.mount!.group.rotation.y = yaw; this.group.rotation.y = yaw
      } else if (this.mount && !this.mount.isFlyingMount && !siegeObstacle && navigationRoute === 'path'
        && moveDir.lengthSq() > .0001 && findBlockingObstacleAlongPath(this.mount.group.position,
          this._tmpFaceDir.copy(this.mount.group.position).addScaledVector(moveDir, this.mount.baseSpeed * (dt + .15)),
          NPC_MOUNTED_OBSTACLE_RADIUS, NPC_MOUNTED_OBSTACLE_HEIGHT, 0, obstacles)) {
        // A waypoint hugging a parapet corner pinned the mount's body against
        // it; slide around the corner along the clear avoidance bearing.
        moveDir.copy(getObstacleAvoidanceDirection(this.mount.group.position, moveDir,
          NPC_MOUNTED_OBSTACLE_RADIUS, NPC_MOUNTED_OBSTACLE_HEIGHT, 0, obstacles))
        if (moveDir.lengthSq() > .0001) this._faceDirection(moveDir)
      } else this._faceTarget(movementTarget)
      this._moveByDirection(
        moveDir,
        this.mount ? this.mount.baseSpeed : CHASE_SPEED,
        dt,
        this.tacticalOrder === 'charge' && !siegeObstacle,
        layeredStep?.confirmedLayeredStep
          ? Math.hypot(movementTarget.x - this.combatPosition.x, movementTarget.z - this.combatPosition.z) : Infinity,
      )
    }
    if (layeredNav && isStairLayer(npcLayer)) {
      const stair = layeredNav.getStair(layerSide(npcLayer)!)
      if (stair) {
        this.group.position.x = THREE.MathUtils.clamp(this.group.position.x, stair.ramp.startX - 0.55, stair.ramp.startX + 0.55)
      }
    }

    clampToPlayableWorld(this.group.position, this.playableWorldBound)
    if (import.meta.env.DEV && _collector) { _collector.endPhase('moveFace', _tMvF!) }
  }

  /** ATTACK: melee, ranged and obstacle attacks at the current target. Returns whether the animator already advanced this frame. */
  private _updateAttackState(
    dt: number,
    player: Player,
    nearbyNPCs: NPC[],
    obstacles: ObstacleData[],
    onHitEntity: (damage: number, isPlayer: boolean, targetNpc?: NPC, targetMount?: Mount) => void,
    onFireArrow: (origin: THREE.Vector3, direction: THREE.Vector3, visualKind: 'arrow' | 'pilum', flightBudget?: ProjectileFlightBudget) => ProjectileLaunchResult,
    skipBoidsAndObstacles: boolean,
    cameraDistance: number,
    _collector: NpcSubphaseCollector | null,
    hostileNpcGrid: SpatialGrid<NPC> | null,
    navigationWorld: NavigationWorld | null,
    targetInfo: NpcTargetInfo | null,
    playerBodyBaseOffset: number,
    inFrustum: boolean = true,
  ): boolean {
    let animationAdvanced = false
    const eligibleCharge = !this.layeredCombatMovement && isEligibleMeleeCavalry(
      this.isMounted,
      this.mount,
      this.hasActiveRangedWeapon,
      this.tacticalOrder,
      this.hasSiegeObstacle,
      this.holdsRampartPosition,
    )
    if (targetInfo && !targetInfo.isDead && eligibleCharge && this.cavalryPassthroughTimer > 0) {
      const currentYaw = this.mount ? this.mount.group.rotation.y : this.group.rotation.y
      if (!isTargetInForwardCone(this.combatPosition, currentYaw, targetInfo.position)) {
        targetInfo = null
        this._cachedTargetNpc = null
        this._cachedTargetIsPlayer = false
      }
    }

    if (!targetInfo || targetInfo.isDead) {
      this._clearSiegeFallback()
      this.state = AIState.CHASE
      this.pendingLanceChargeSpeed = 0
      if (eligibleCharge) {
        this.cavalryPassthroughTimer = Math.max(this.cavalryPassthroughTimer, CAVALRY_PASSTHROUGH_DURATION)
        this._cachedTargetNpc = null
        this._cachedTargetIsPlayer = false
        this.targetReacquire.expedite()
      }
      return animationAdvanced
    }

    let siegeObstacle: ObstacleData | null = this.holdsRampartFirePosition && this.hasActiveRangedWeapon ? this.rampartThreat : null
    const rtAtk = import.meta.env.DEV ? actorRuntimeProbe : null
    let rtAtkStart = rtAtk ? performance.now() : 0
    let rtAtkCovered = rtAtk ? _collector?.coveredMs ?? 0 : 0
    const rtPreStart = rtAtkStart, rtPreCovered = rtAtkCovered
    if (!siegeObstacle && this._siegeTargetObstacle) {
      const navigationRoute = this.hasSiegeObstacle ? 'unreachable' : !skipBoidsAndObstacles
        ? this._resolveNavigationMoveTarget(
          targetInfo.position,
          obstacles,
          navigationWorld,
        )
        : 'unreachable'
      if (navigationRoute === 'unreachable') {
        siegeObstacle = this._getActiveSiegeObstacle(targetInfo.position, obstacles)
      }
      if (rtAtk) chargeRuntimeSpan(rtAtk, 'attackSiegeNavMs', rtAtkStart, rtAtkCovered, _collector)
      if (navigationRoute !== 'unreachable') {
        // Another unit may have opened a route while this NPC was attacking.
        // Stop hitting the obstacle and return to chase/path following.
        this._clearSiegeFallback()
        this.animator.cancel()
        this.state = AIState.CHASE
        return animationAdvanced
      }
    }

    const attackTargetPosition = siegeObstacle
      ? this._getObstacleAttackPoint(siegeObstacle, this._tmpSiegeTarget)
      : targetInfo.position
    const dist = siegeObstacle
      ? this.hasActiveRangedWeapon ? this._rangedObstacleDistance(attackTargetPosition) : this._distanceToObstacleXZ(siegeObstacle)
      : this.combatPosition.distanceTo(targetInfo.position)

    if (
      !siegeObstacle
      && this.tacticalOrder === 'defend'
      && !this._isTargetInDefendRange(targetInfo.position, targetInfo.isPlayer ? playerBodyBaseOffset : 0)
    ) {
      this.animator.cancel()
      this.pendingLanceChargeSpeed = 0
      this.state = AIState.ALERT
      return animationAdvanced
    }

    // Human target got too close: ranged units draw melee as before.
    if (!siegeObstacle && this.hasActiveRangedWeapon && !this._usesReversibleRangedSwitch() && dist < RANGED_ATTACK_MIN) {
      if (this.equipmentRequiredForCombat && !this.meleeWeaponId) { this.animator.cancel(); this.state = AIState.ALERT; return animationAdvanced }
      this._switchToMelee()
      this.state = AIState.CHASE
      return animationAdvanced
    }

    if (this.hasActiveRangedWeapon && dist > this.maxRangedAttackDistance) {
      this.animator.cancel()
      this.state = this.tacticalOrder === 'defend' ? AIState.ALERT : AIState.CHASE
      return animationAdvanced
    }

    // A human that becomes blocked again is no longer a viable shot.
    if (rtAtk) { rtAtkStart = performance.now(); rtAtkCovered = _collector?.coveredMs ?? 0 }
    const attackTargetObj = targetInfo.isPlayer ? player : targetInfo.npc ?? null
    const rangedSightBlocked = !siegeObstacle
      && this.hasActiveRangedWeapon
      && !this._attackSight.isClear(
        this._sightClock,
        attackTargetObj,
        this.combatPosition,
        targetInfo.position,
        obstacles,
        () => this._isTargetTrajectoryClear(attackTargetObj, targetInfo.position, obstacles),
        this._sightReuseScale,
      )
    if (rtAtk) chargeRuntimeSpan(rtAtk, 'attackSightMs', rtAtkStart, rtAtkCovered, _collector)
    if (rangedSightBlocked) {
      this.animator.cancel()
      this.state = AIState.CHASE
      return animationAdvanced
    }

    if (rtAtk) chargeRuntimeSpan(rtAtk, 'attackPreMs', rtPreStart, rtPreCovered, _collector)
    if (import.meta.env.DEV && _collector) { var _tFaceAtk = performance.now() }
    // Keep attacking at full weapon range; start circling only inside 90%.
    // At 90–100% the mounted bow continues a forward approach while shooting.
    const mountedBowForward = !siegeObstacle && this._updateMountedBowForwardCombat(
      attackTargetPosition, dt, nearbyNPCs, obstacles, skipBoidsAndObstacles,
    )
    if (!mountedBowForward && !eligibleCharge) this._faceTarget(attackTargetPosition)
    const initialYaw = this.mount ? this.mount.group.rotation.y : this.group.rotation.y

    if (eligibleCharge && !siegeObstacle) {
      const inFront = this.cavalryPassthroughTimer <= 0
        && isTargetInForwardCone(this.combatPosition, initialYaw, attackTargetPosition)
      const targetDirX = attackTargetPosition.x - this.combatPosition.x
      const targetDirZ = attackTargetPosition.z - this.combatPosition.z
      const desiredYaw = (inFront && targetDirX * targetDirX + targetDirZ * targetDirZ > 0.001)
        ? Math.atan2(targetDirX, targetDirZ)
        : initialYaw
      this.group.rotation.y = desiredYaw
      if (this.mount) this.mount.group.rotation.y = desiredYaw
    }
    if (!siegeObstacle && !this.hasActiveRangedWeapon && this.isUsingLance) {
      // The authored spear is held beside the torso. Aim its actual forward
      // tip at the opponent rather than sending a parallel thrust past them.
      const currentYaw = this.group.rotation.y
      const inFront = !eligibleCharge || (this.cavalryPassthroughTimer <= 0
        && isTargetInForwardCone(this.combatPosition, currentYaw, attackTargetPosition))
      if (inFront) {
        const tip = this.getWeaponTipPosition()
        const dx = tip.x - this.group.position.x, dz = tip.z - this.group.position.z
        const localX = dx * Math.cos(currentYaw) - dz * Math.sin(currentYaw)
        const localZ = dx * Math.sin(currentYaw) + dz * Math.cos(currentYaw)
        if (localZ > 0.1) {
          this.group.rotation.y -= Math.atan2(localX, localZ)
          if (this.mount) this.mount.group.rotation.y = this.group.rotation.y
        }
      }
    }
    if (import.meta.env.DEV && _collector) { _collector.endPhase('moveFace', _tFaceAtk!) }

    // Forward Orbit only replaces ground bows. Keep the existing mounted
    // javelin movement; its combat and directional speed policies are unchanged.
    if (!siegeObstacle && this.isMounted && this.hasActiveRangedWeapon
      && this.rangedCombatKind !== 'bow' && this.tacticalOrder !== 'defend' && !this.holdsRampartPosition) {
      const moveDir = this._tmpMoveDir
      moveDir.copy(targetInfo.position).sub(this.group.position).cross(NPC._UP)
      moveDir.y = 0
      if (moveDir.lengthSq() > .001) {
        moveDir.normalize()
        if (!skipBoidsAndObstacles) {
          if (import.meta.env.DEV && _collector) { var _tObsOrbit = performance.now() }
          moveDir.copy(getObstacleAvoidanceDirection(this.combatPosition, moveDir,
            this._movementObstacleRadius(), this._movementObstacleHeight(), 0, obstacles))
          if (import.meta.env.DEV && _collector) { _collector.endPhase('obstacleAvoid', _tObsOrbit!) }
        }
        if (import.meta.env.DEV && _collector) { var _tOrbitMove = performance.now() }
        this._moveByDirection(moveDir, this.mount ? this.mount.baseSpeed : CHASE_SPEED, dt)
        if (import.meta.env.DEV && _collector) { _collector.endPhase('moveFace', _tOrbitMove!) }
      }
    }

    if (import.meta.env.DEV && _collector) { var _tCombat = performance.now() }
    if (this.hasActiveRangedWeapon) {
      const rangedKind = this.rangedCombatKind ?? 'bow'
      const cooldown = this._rangedCooldown
      const isBow = rangedKind === 'bow'
      const windup = isBow ? BOW_RELEASE_WINDUP : (this.rig.animation?.getDuration('pilumThrow') ?? 0.45)

      this.attackTimer += dt
      const progress = Math.min(1, this.attackTimer / cooldown)

      if (isBow) {
        const releasing = this.attackTimer >= cooldown - windup
        if (!this.animator.busy) {
          this.bowArrowReleased = false
          // Unless the release starts below, animator.update(dt) directly follows and evaluates the draw.
          this.animator.poseBow(progress, Math.min(1, this.attackTimer / 0.18), releasing ? undefined : { dt, cameraDistance, inFrustum })
        }
        if (releasing && this.animator.currentAction === 'bowAim') {
          // A moving rider can fire forward, to either side, or behind.
          // The ballistic target/LoS remains authoritative, not a shaft pose.
          this.animator.start('bowRelease', getHeroCombatModifiers(this.combatProfileId)?.attackSpeedMultiplier ?? 1)
        }
      } else {
        if (!this.animator.busy && this.attackTimer >= cooldown - windup) {
          this.pendingPilumTarget.copy(this._getElevatedRangedAimPoint(targetInfo.position))
          if (this.animator.start('pilumThrow', getHeroCombatModifiers(this.combatProfileId)?.attackSpeedMultiplier ?? 1)) this.bowPivot.visible = true
        }
      }

      if (import.meta.env.DEV && _collector) { _collector.endPhase('combatLogic', _tCombat!) }
      if (import.meta.env.DEV && _collector) { var _tAnimAtk = performance.now() }
      const rangedEvents = this.animator.update(dt, cameraDistance, inFrustum)
      if (import.meta.env.DEV && _collector) { _collector.endPhase('humanoidAnim', _tAnimAtk!) }
      if (rtAtk) { rtAtkStart = performance.now(); rtAtkCovered = _collector?.coveredMs ?? 0 }
      if (isBow && !this.offFrustumVisualSleep) this._updateBowVisual(progress, attackTargetPosition)
      animationAdvanced = true
      const shouldFire = rangedEvents.projectileRelease
      if (shouldFire) {
        const origin = this._tmpRangedOrigin
        const dir = this._tmpRangedDirection
        const aimPoint = this._getElevatedRangedAimPoint(attackTargetPosition)
        if (isBow && this.bowVisual) {
          if (this.offFrustumVisualSleep) this._updateBowVisual(progress, attackTargetPosition)
          this.bowVisual.writeLaunch(origin, dir, aimPoint)
        } else {
          origin.copy(this.bowGripPivot.getWorldPosition(origin))
          dir.copy(aimPoint).sub(origin).normalize()
        }
        // Do not suppress the projectile for a rider's relative yaw or
        // imperfect imported bow-pose contacts. The actual ballistic aim,
        // range and line-of-sight checks still own legitimate fire validity.
        const accepted = onFireArrow(origin, dir, isBow ? 'arrow' : 'pilum')
        if (accepted !== false) targetInfo?.npc?.warnIncomingProjectile(origin.distanceTo(aimPoint) / this.rangedProjectileSpeed)
        this.arrows = projectileAmmoAfterLaunch(this.arrows, accepted)
        this.bowVisual?.hideArrow()
        this.attackTimer = 0
        if (!isBow) this.bowPivot.visible = false
        if (isBow && !rangedEvents.actionCompleted) this.bowArrowReleased = true
      }
      if (!isBow && rangedEvents.actionCompleted) {
        if (this.arrows === 0) this._switchToMelee()
        this.state = AIState.CHASE
      }
      if (rtAtk) chargeRuntimeSpan(rtAtk, 'attackRangedPostMs', rtAtkStart, rtAtkCovered, _collector)
    } else {
      // A target can leave physical reach during recovery. Recheck before
      // starting the next swing rather than attacking at the old data range.
      if (!eligibleCharge && !siegeObstacle && !this.animator.busy && !this._isTargetInMeleeApproachRange(targetInfo.position, targetInfo.isPlayer ? playerBodyBaseOffset : 0)) {
        this.state = this.tacticalOrder === 'defend' ? AIState.ALERT : AIState.CHASE
        this.pendingLanceChargeSpeed = 0
        return animationAdvanced
      }
      const berserker = getBerserkerModifiers(
        this.characterFaction,
        this.isMounted,
        this.activeCombatKind,
        this.hasActiveShield,
      )
      if (!this.animator.busy && this.attackTimer <= 0) {
        const frontRowShield = !siegeObstacle && !eligibleCharge && this._isFormationFrontShield
        if (frontRowShield && this.formationBashNext && this._tryFormationShieldBash(player, targetInfo, onHitEntity)) {
          this.formationBashNext = false
        } else {
          // A front-row shield bearer alternates: the swing after a bash, a bash after the swing.
          this.formationBashNext = frontRowShield
          this.animator.start(this._meleeAction(), meleeActionTimeScale(this._meleeAction(), WEAPONS[this.meleeWeaponId ?? ''], heroMeleeAttackSpeed(this.combatProfileId)))
          this.attackHitProcessed = false
        }
      }

      if (eligibleCharge && !siegeObstacle) {
        const currentYaw = this.mount ? this.mount.group.rotation.y : this.group.rotation.y
        const chargeDir = this._tmpMoveDir.set(Math.sin(currentYaw), 0, Math.cos(currentYaw))
        const speed = this.mount ? this.mount.baseSpeed : CHASE_SPEED
        const endpoint = this._tmpFaceDir.copy(this.combatPosition).addScaledVector(chargeDir, speed * (dt + 0.15))
        if (!this._chargeLeavesWallWalk(endpoint) && !findBlockingObstacleAlongPath(this.combatPosition, endpoint, this._movementObstacleRadius(), this._movementObstacleHeight(), 0, obstacles)) {
          this._moveByDirection(
            chargeDir,
            speed,
            dt,
            this.tacticalOrder === 'charge',
          )
          if (this.isMounted) {
            this._syncToMount(_collector)
            this.group.updateWorldMatrix(false, false)
          }
        }
      }

      this.animator.setLocomotion(this.visualMovementSpeed, this.isMounted, this.isSprinting)
      if (import.meta.env.DEV && _collector) { _collector.endPhase('combatLogic', _tCombat!) }
      if (import.meta.env.DEV && _collector) { var _tAnimMelee = performance.now() }
      const attackSpeed = heroMeleeAttackSpeed(this.combatProfileId)
      // Only the steps that can still land this swing measure the blade.
      const swingDt = dt * berserker.meleeAttackRateMultiplier
      const sweeps = !this.attackHitProcessed && this.animator.mayHitWithin(swingDt)
      if (sweeps) this.weaponSweep.capture(this.getWeaponGripPosition(this.sweepGrip), this.getWeaponTipPosition())
      const meleeEvents = this.animator.update(swingDt, cameraDistance, inFrustum, sweeps)
      if (import.meta.env.DEV && _collector) { _collector.endPhase('humanoidAnim', _tAnimMelee!) }
      animationAdvanced = true

      if (rtAtk) { rtAtkStart = performance.now(); rtAtkCovered = _collector?.coveredMs ?? 0 }
      if (sweeps) this.weaponSweep.capture(this.getWeaponGripPosition(this.sweepGrip), this.getWeaponTipPosition())
      if ((meleeEvents.hitActiveStarted || this.animator.meleeHitActive) && !this.attackHitProcessed) {
        if (siegeObstacle) {
          if (this._isObstacleInMeleeRange(siegeObstacle, 0.4)) {
            this.attackHitProcessed = true
            const rtDmgStart = rtAtk ? performance.now() : 0
            const rtDmgCovered = rtAtk ? _collector?.coveredMs ?? 0 : 0
            const finalDamage = applyHeroMeleeDamage(
              Math.round(this.meleeDamage * berserker.meleeDamageMultiplier),
              this.combatProfileId,
            )
            const result = damageObstacle(siegeObstacle.damageable!, finalDamage, {
              source: createNpcCombatActorRef(this),
              method: 'siege',
              weaponId: this.meleeWeaponId ?? undefined,
              emit: this.combatEventSink,
            })
            if (rtAtk) chargeRuntimeSpan(rtAtk, 'attackObstacleDamageMs', rtDmgStart, rtDmgCovered, _collector)
            if (result.destroyed) {
              this._clearSiegeFallback()
              this.state = AIState.CHASE
              this.pendingLanceChargeSpeed = 0
            }
          }
        } else if (eligibleCharge) {
          const rawMounts = this.combatMountGrid?.getNearbyInto(this.combatPosition, this.meleeAttackRadius + 4, this.combatMountCandidates) ?? []
          NPC._cavalryHostileMounts.length = 0
          for (let i = 0; i < rawMounts.length; i++) {
            const m = rawMounts[i]
            if (isHostileCombatMount(this, m, player)) {
              NPC._cavalryHostileMounts.push(m)
            }
          }

          NPC._cavalrySweepTargets.length = 0
          if (targetInfo.isPlayer && player.targetable && !player.dead && this.combatTargetAllowed?.(player) !== false) {
            NPC._cavalrySweepTargets.push(player)
          } else if (targetInfo.npc && !targetInfo.npc.dead && this.combatTargetAllowed?.(targetInfo.npc) !== false) {
            NPC._cavalrySweepTargets.push(targetInfo.npc)
          }
          if (hostileNpcGrid) {
            hostileNpcGrid.getNearbyInto(this.combatPosition, this.meleeAttackRadius + 3, NPC._cavalryCandidates)
            for (let i = 0; i < NPC._cavalryCandidates.length; i++) {
              const candidate = NPC._cavalryCandidates[i]
              if (candidate.dead || candidate === this || !combatAllegiancesHostile(this, candidate)
                || candidate.mount?.isFlyingMount || this.combatTargetAllowed?.(candidate) === false) continue
              if (!NPC._cavalrySweepTargets.includes(candidate)) {
                NPC._cavalrySweepTargets.push(candidate)
              }
            }
          } else if (nearbyNPCs) {
            for (let i = 0; i < nearbyNPCs.length; i++) {
              const candidate = nearbyNPCs[i]
              if (candidate.dead || candidate === this || !combatAllegiancesHostile(this, candidate)
                || candidate.mount?.isFlyingMount || this.combatTargetAllowed?.(candidate) === false) continue
              if (!NPC._cavalrySweepTargets.includes(candidate)) {
                NPC._cavalrySweepTargets.push(candidate)
              }
            }
          }
          if (this.targetsPlayer && player.targetable && !player.dead
            && !player.currentMount?.isFlyingMount && this.combatTargetAllowed?.(player) !== false
            && !NPC._cavalrySweepTargets.includes(player)) {
            NPC._cavalrySweepTargets.push(player)
          }

          const contact = (NPC._cavalrySweepTargets.length > 0 || NPC._cavalryHostileMounts.length > 0)
            ? this.weaponSweep.traceFirst(NPC._cavalrySweepTargets, NPC._cavalryHostileMounts, this.mount)
            : undefined

          if (contact) {
            let hitIsPlayer = false
            let hitNpc: NPC | undefined = undefined
            let hitMount: Mount | undefined = undefined

            if (contact.kind === 'body' || contact.kind === 'shield') {
              if (contact.target === player) {
                hitIsPlayer = true
              } else if (contact.target instanceof NPC) {
                hitNpc = contact.target
              }
            } else if (contact.kind === 'mount') {
              hitMount = contact.mount
              if (contact.mount?.riderNpc) {
                hitNpc = contact.mount.riderNpc
              } else if (contact.mount?.riderPlayer) {
                hitIsPlayer = true
              }
            }

            if (hitIsPlayer || hitNpc || hitMount) {
              const targetIsMounted = hitIsPlayer
                ? Boolean(player?.isMounted)
                : hitNpc
                  ? Boolean(hitNpc.isMounted)
                  : Boolean(hitMount)

              const finalDamage = this._calcLanceDamage(this.meleeDamage, targetIsMounted || contact.kind === 'mount')
              this.attackHitProcessed = true
              onHitEntity(finalDamage, hitIsPlayer, hitNpc, hitMount)
              this.cavalryPassthroughTimer = CAVALRY_PASSTHROUGH_DURATION
              this.cavalryContactPoint.copy(this.combatPosition)
              this._cachedTargetNpc = null
              this._cachedTargetIsPlayer = false
              this.targetReacquire.expedite()
            }
          }
        } else if (this._isTargetInMeleeRange(targetInfo.position, 0.4, targetInfo.isPlayer ? playerBodyBaseOffset : 0)) {
          const physicalTarget = targetInfo.isPlayer ? player : targetInfo.npc
          const rawMounts = this.combatMountGrid?.getNearbyInto(this.combatPosition, this.meleeAttackRadius + 4, this.combatMountCandidates) ?? []
          NPC._cavalryHostileMounts.length = 0
          for (let i = 0; i < rawMounts.length; i++) {
            const m = rawMounts[i]
            if (isHostileCombatMount(this, m, player)) {
              NPC._cavalryHostileMounts.push(m)
            }
          }
          const contact = physicalTarget && this.weaponSweep.traceFirst([physicalTarget], NPC._cavalryHostileMounts, this.mount)
          if (contact) {
            let hitIsPlayer = false
            let hitNpc: NPC | undefined = undefined
            let hitMount: Mount | undefined = undefined

            if (contact.kind === 'body' || contact.kind === 'shield') {
              if (contact.target === player) hitIsPlayer = true
              else if (contact.target instanceof NPC) hitNpc = contact.target
            } else if (contact.kind === 'mount') {
              hitMount = contact.mount
              if (contact.mount?.riderNpc) hitNpc = contact.mount.riderNpc
              else if (contact.mount?.riderPlayer) hitIsPlayer = true
            }

            if (hitIsPlayer || hitNpc || hitMount) {
              const targetIsMounted = hitIsPlayer ? Boolean(player?.isMounted) : hitNpc ? Boolean(hitNpc.isMounted) : Boolean(hitMount)
              const finalDamage = this._calcLanceDamage(this.meleeDamage, targetIsMounted || contact.kind === 'mount')
              this.attackHitProcessed = true
              onHitEntity(finalDamage, hitIsPlayer, hitNpc, hitMount)
            }
          }
        }
      }

      if (rtAtk) chargeRuntimeSpan(rtAtk, 'attackMeleeHitMs', rtAtkStart, rtAtkCovered, _collector)
      if (meleeEvents.actionCompleted) {
        this.attackTimer = AI_ATTACK_GAP / (berserker.meleeAttackRateMultiplier * attackSpeed)
        this.pendingLanceChargeSpeed = 0
        if (eligibleCharge) {
          this.cavalryPassthroughTimer = Math.max(this.cavalryPassthroughTimer, CAVALRY_PASSTHROUGH_DURATION)
          this._cachedTargetNpc = null
          this._cachedTargetIsPlayer = false
          this.targetReacquire.expedite()
          this.state = AIState.CHASE
        } else if (!siegeObstacle && !this.attackHitProcessed) {
          // Weapon length is only an initial estimate: actual arcs, shields
          // and hand offsets can require a closer position. A complete miss
          // must make progress instead of repeating the same stationary swing.
          if (this._isTargetInMeleeRange(targetInfo.position, 0, targetInfo.isPlayer ? playerBodyBaseOffset : 0)) {
            this.meleeApproachLimit = Math.max(this._meleeBodySpacing(), Math.min(
              this._meleeApproachDistance(),
              Math.hypot(
                targetInfo.position.x - this.combatPosition.x,
                targetInfo.position.z - this.combatPosition.z,
              ),
            ) - MELEE_MISS_APPROACH_STEP)
          }
          this.state = this.tacticalOrder === 'defend' ? AIState.ALERT : AIState.CHASE
        }
      }

      if (!meleeEvents.actionCompleted && !this.animator.busy && this.attackTimer > 0) {
        this.attackTimer -= dt
        if (eligibleCharge) {
          this.state = AIState.CHASE
        } else {
          const stillInRange = siegeObstacle
            ? this._isObstacleInMeleeRange(siegeObstacle)
            : this._isTargetInMeleeApproachRange(targetInfo.position, targetInfo.isPlayer ? playerBodyBaseOffset : 0)
          if (this.attackTimer <= 0 && !stillInRange) {
            this.state = AIState.CHASE
            this.pendingLanceChargeSpeed = 0
          }
        }
      }
    }
    return animationAdvanced
  }

  /** Presentation after movement; never cancels an actual attack or its recovery. */
  private _updateIdleLocomotion(animationAdvanced: boolean): void {
    if (!this.animator.busy && !animationAdvanced) {
      if (this.animator.currentAction === 'bowAim') this.bowVisual?.update(0, undefined, false)
      if (!this.isUsingLance && (this.visualMovementSpeed <= 0.1 || this.animator.currentAction === 'bowAim')) this.animator.poseIdle()
    }
    this.animator.setLocomotion(this.visualMovementSpeed, this.isMounted, this.isSprinting)
  }

  private _updateRiderFall(dt: number, obstacles: ObstacleData[]): void {
    const height = this.pendingFall.update(this.group.position, dt, obstacles, this.playableWorldBound)
    this.velY = this.pendingFall.velocity.y
    this.onGround = !this.pendingFall.active
    if (height === null) return
    const context = this.fallContext
    this.fallContext = undefined
    if (this.dead) return
    const damage = riderFallDamage(this.maxHp, height)
    if (context) damageNpc(this, damage, { ...context, method: 'fall', contact: undefined, weaponId: undefined, attackSource: undefined })
    else this.takeFallDamage(damage)
  }

  private _addEagleNeighbor(other: Mount): void {
    const mount = this.mount!
    if (other.isAirborne && other.flight) this.eagleTraffic.push(other.flight.traffic(other.group.position))
    const position = mount.group.position, point = other.group.position
    const ownVelocity = mount.flight!.velocity, velocity = other.flight!.velocity
    const x = point.x - position.x, y = point.y - position.y, z = point.z - position.z
    const vx = velocity.x - ownVelocity.x, vy = velocity.y - ownVelocity.y, vz = velocity.z - ownVelocity.z
    const speedSq = vx * vx + vy * vy + vz * vz
    const time = speedSq > .01 ? THREE.MathUtils.clamp(-(x * vx + y * vy + z * vz) / speedSq, 0, 2) : 0
    const px = x + vx * time, py = y + vy * time, pz = z + vz * time
    if (Math.min(x * x + y * y + z * z, px * px + py * py + pz * pz) >= XONGKORO.aiSeparationRadius ** 2) return
    const index = this.eagleNeighbors.length
    const neighbor = this.eagleNeighborPoints[index] ?? (this.eagleNeighborPoints[index] = new THREE.Vector3())
    neighbor.set(position.x + px, position.y + py, position.z + pz)
    if (neighbor.distanceToSquared(position) < .01) {
      // Both members derive the same lateral axis and opposite signs. Exact
      // coincidence and head-on predicted crossings cannot choose one escape side.
      const lower = mount.group.id < other.group.id
      const yaw = lower ? mount.flight!.yaw : other.flight!.yaw
      neighbor.set(position.x + Math.cos(yaw) * (lower ? 1 : -1), position.y,
        position.z - Math.sin(yaw) * (lower ? 1 : -1))
    }
    this.eagleNeighbors.push(neighbor)
  }

  /** Physical neighbors are independent of hostility, target acquisition and ground boid throttles. */
  private _collectEagleNeighbors(nearby: NPC[], player?: Player, attackMount?: Mount | null): void {
    const mount = this.mount!
    this.eagleNeighbors.length = 0; this.eagleTraffic.length = 0
    const mounts = this.combatMountGrid?.getNearbyInto(mount.group.position,
      XONGKORO.aiSeparationRadius + XONGKORO.sprintSpeed * 2, this.eagleMountNeighbors)
    if (mounts) {
      for (const other of mounts) if (other !== mount && other !== attackMount && other.isFlyingMount && !other.dead && !other.disposed) this._addEagleNeighbor(other)
    } else {
      // Isolated/dev callers have no scene index; production uses the all-mount spatial grid.
      for (const other of nearby) if (other !== this && !other.dead && other.mount?.isFlyingMount && other.mount !== attackMount) this._addEagleNeighbor(other.mount)
    }
    const playerMount = player?.currentMount
    if (playerMount?.isFlyingMount && !playerMount.dead && playerMount !== mount && playerMount !== attackMount
      && (!mounts || !mounts.includes(playerMount))) this._addEagleNeighbor(playerMount)
  }

  private _updateEagleTravel(dt: number, nearby: NPC[], obstacles: ObstacleData[],
    followAnchor?: { position: THREE.Vector3; yaw: number }, player?: Player): void {
    const mount = this.mount!
    const flight = mount.flight!
    this._collectEagleNeighbors(nearby, player)
    const formation = this.formationTarget
    const follow = this.tacticalOrder === 'follow' && this.followTarget && !this.followTarget.dead
    const order = this.eagleFlightOrder
    const command = this.eagleCommand
    command.target = undefined; command.altitude = undefined; command.landingYaw = undefined
    if (order?.kind === 'return') {
      command.kind = 'return'; this.eagleGoal.copy(order.target); command.landingYaw = order.landingYaw
    } else if (order?.kind === 'patrol') {
      // Reuse the pilot's ordinary waypoint approach without follow sprint or a
      // formation assignment left over from boarding. The owner advances waypoints.
      command.kind = 'formation'; this.eagleGoal.copy(order.target)
    } else if (follow) {
      command.kind = 'follow'
      const leader = this.followTarget!
      const leaderMount = leader instanceof NPC ? leader.mount : leader.currentMount
      const anchor = followAnchor?.position ?? (leaderMount?.isFlyingMount ? leaderMount.group.position : leader.combatPosition)
      followSlotWorldPosition(anchor, followAnchor?.yaw ?? leader.group.rotation.y, this.followLocalOffset, this.eagleGoal)
      if (leaderMount?.isAirborne) command.altitude = leaderMount.group.position.y + this.followLocalOffset.y
    } else if (formation) {
      command.kind = this.tacticalOrder === 'defend' ? 'defend' : 'formation'
      this.eagleGoal.copy(formation.position)
      if (formation.position.y > getTerrainHeight(formation.position.x, formation.position.z) + 10) command.altitude = formation.position.y
    } else {
      if (!this.eagleAnchorSet) { this.eagleAnchor.copy(mount.group.position); this.eagleAnchorSet = true }
      this.eagleGoal.copy(this.eagleAnchor)
      command.kind = order?.kind === 'hold' ? 'hold' : this.tacticalOrder === 'defend' ? 'defend' : 'cruise'
    }
    if (order?.kind === 'hold') command.kind = 'hold'
    command.vertical = this.eagleVerticalFlight
    mount.beginControlledFrame()
    mount.setFlightIntent(this.eaglePilot.update(dt, flight, mount.group.position, command, this.eagleNeighbors, obstacles, this.playableWorldBound, undefined, this.eagleTraffic))
    mount.finishControlledFrame(dt, obstacles)
    this._syncToMount()
    if (formation && !order && Math.hypot(mount.group.position.x - formation.position.x, mount.group.position.z - formation.position.z) < XONGKORO.aiOrbitRadius + 5) {
      formation.reached = true
      if (formation.arrivalOrder) this.tacticalOrder = formation.arrivalOrder
    }
    this.visualMovementSpeed = mount.movementSpeed
  }

  private _updateEagleCombat(dt: number, player: Player, allNPCs: NPC[], nearby: NPC[], obstacles: ObstacleData[],
    onHitEntity: (damage: number, isPlayer: boolean, targetNpc?: NPC, targetMount?: Mount) => void,
    onFireArrow: (origin: THREE.Vector3, direction: THREE.Vector3, visualKind: 'arrow' | 'pilum', flightBudget?: ProjectileFlightBudget) => ProjectileLaunchResult,
    cameraDistance: number, grid: SpatialGrid<NPC> | null): void {
    const mount = this.mount!
    const flight = mount.flight!
    let target = this.eagleFlightOrder ? null : this._getTarget(dt, player, allNPCs, grid)
    const follow = this.tacticalOrder === 'follow' && this.followTarget && !this.followTarget.dead
    if (this.tacticalOrder === 'defend') {
      if (!this.eagleAnchorSet) { this.eagleAnchor.copy(this.formationTarget?.position ?? mount.group.position); this.eagleAnchorSet = true }
      if (target && this.eagleAnchor.distanceToSquared(target.position) > Math.max(80, this.maxRangedAttackDistance) ** 2) target = null
    }
    const orderedTravel = Boolean(this.eagleFlightOrder || this.tacticalOrder === 'formation' && this.formationTarget
      || follow && (!target || this.followTarget!.combatPosition.distanceToSquared(target.position) > 80 ** 2))
    const targetMount = target?.npc?.mount ?? (target?.isPlayer ? player.currentMount : null)
    const targetIdentity = target?.npc ?? (target?.isPlayer ? player : undefined)
    this.eagleTargetVelocity.set(0, 0, 0)
    if (target) {
      if (targetMount?.flight) this.eagleTargetVelocity.copy(targetMount.flight.velocity)
      else if (this.eagleLastTarget === targetIdentity && dt > 0) this.eagleTargetVelocity.copy(target.position).sub(this.eagleLastTargetPosition).divideScalar(dt).clampLength(0, 30)
      this.eagleLastTargetPosition.copy(target.position)
    }
    this.eagleLastTarget = targetIdentity
    if (this._usesReversibleRangedSwitch()) this._selectRangedMeleeMode(target, player, nearby, obstacles)
    this._collectEagleNeighbors(nearby, player, this.eaglePilot.canUseMelee || this.eaglePilot.maneuver === 'pass' ? targetMount : null)
    this.eagleTargets.length = 0
    const combatCandidates = grid?.getNearbyInto(mount.group.position,
      XONGKORO.aiSeparationRadius + mount.movementSpeed * dt, this.eagleNpcCandidates) ?? nearby
    for (const other of combatCandidates) if (other !== this && !other.dead && combatAllegiancesHostile(this, other)) this.eagleTargets.push(other)
    if (target?.npc && !this.eagleTargets.includes(target.npc)) this.eagleTargets.push(target.npc)
    if (this.targetsPlayer && player.targetable && !player.dead) this.eagleTargets.push(player)
    this.rebuildShield()
    this.shield.shieldRaised = false
    this.shieldCollider.refreshVisibility()
    this.animator.setEquipment(this.isUsingLance, this.shield.active, mount.type as MountedPoseKind, true)
    this.animator.setLocomotion(0, true, false)
    const ranged = this.hasActiveRangedWeapon && this.arrows > 0
    const kind = this.rangedCombatKind ?? 'bow'
    if (orderedTravel || !target) this._updateEagleTravel(dt, nearby, obstacles, undefined, player)
    else {
      this.eagleAnchorSet = this.tacticalOrder === 'defend' && this.eagleAnchorSet
      const command = this.eagleCommand
      this.eagleGoal.copy(targetMount?.isFlyingMount ? targetMount.group.position : target.position)
      command.kind = 'combat'; command.target = targetIdentity; command.targetAirborne = targetMount?.isAirborne === true
      command.targetVelocity = this.eagleTargetVelocity; command.rangedAvailable = ranged && this.maxRangedAttackDistance >= this.eaglePilot.cruiseAltitude; command.rangedDistance = this.maxRangedAttackDistance
      command.altitude = undefined; command.vertical = this.eagleVerticalFlight
      mount.beginControlledFrame()
      mount.setFlightIntent(this.eaglePilot.update(dt, flight, mount.group.position, command, this.eagleNeighbors, obstacles, this.playableWorldBound, undefined, this.eagleTraffic))
      const targetYaw = Math.atan2(this.eagleGoal.x - mount.group.position.x, this.eagleGoal.z - mount.group.position.z)
      const headingError = Math.abs(Math.atan2(Math.sin(targetYaw - flight.yaw), Math.cos(targetYaw - flight.yaw)))
      if ((!ranged || kind === 'bow') && this.eaglePilot.canUseMelee && headingError < .6 && mount.group.position.distanceTo(this.eagleGoal) < XONGKORO.aiAttackRange
        && mount.startEagleAttack()) this.eaglePilot.attacked()
      mount.finishControlledFrame(dt, obstacles)
      this._syncToMount()
    }
    mount.setCameraDistance(cameraDistance)
    this.state = target ? AIState.ATTACK : AIState.IDLE
    this.eagleShotCheckRemaining -= dt
    const eligible = Boolean(target && ranged && (this.eaglePilot.canUseRanged || kind === 'javelin' && this.eaglePilot.canUseMelee)
      && this.combatPosition.distanceToSquared(target.position) <= this.maxRangedAttackDistance ** 2)
    if (!eligible) this.eagleShotClear = false
    else if (this.eagleShotCheckRemaining <= 0) {
      this.eagleShotClear = this._prepareEagleRangedShot(target!, this.eagleTargetVelocity, obstacles)
      this.eagleShotCheckRemaining = .15
    }
    const canShoot = eligible && this.eagleShotClear
    const cooldown = getRangedCooldown(kind) / (getHeroCombatModifiers(this.combatProfileId)?.attackSpeedMultiplier ?? 1)
    if (ranged && kind === 'javelin') this.attackTimer = Math.min(cooldown, this.attackTimer + dt)
    if (canShoot && target) {
      if (kind === 'bow') this.attackTimer += dt
      if (!this.animator.busy) {
        if (kind === 'bow') {
          this.bowArrowReleased = false
          // Unless the release starts below, animator.update(dt) directly follows and evaluates the draw.
          const releasing = this.attackTimer >= cooldown - .04
          this.animator.poseBow(Math.min(1, this.attackTimer / cooldown), Math.min(1, this.attackTimer / .18), releasing ? undefined : { dt, cameraDistance })
        } else if (this.attackTimer >= cooldown - (this.rig.animation?.getDuration('pilumThrow') ?? .45)) {
          if (this.animator.start('pilumThrow')) this.bowPivot.visible = true
        }
      }
      if (kind === 'bow' && this.attackTimer >= cooldown - .04 && this.animator.currentAction === 'bowAim') this.animator.start('bowRelease')
    }
    const events = this.animator.update(dt, cameraDistance)
    this._syncToMount()
    if (target && canShoot) this.bowVisual?.update(Math.min(1, this.attackTimer / cooldown), this.eagleRangedAim, !this.bowArrowReleased)
    // Re-solve from the animated nock at release. A cached clear shot never
    // authorizes firing through a newly encountered wall or an unreachable target.
    if (events.projectileRelease && ranged && canShoot && target
      && this._prepareEagleRangedShot(target, this.eagleTargetVelocity, obstacles)) {
      const lifecycle = kind === 'bow'
        ? createProjectileFlightBudget(this.rangedProjectileSpeed, this.eagleBallisticIntercept.flightTime) : undefined
      const accepted = onFireArrow(this.eagleRangedOrigin, this.eagleBallisticIntercept.direction, kind === 'bow' ? 'arrow' : 'pilum', lifecycle)
      this.arrows = projectileAmmoAfterLaunch(this.arrows, accepted)
      this.attackTimer = 0
      this.bowArrowReleased = true
      if (kind === 'javelin') this.eaglePilot.attacked()
      this.bowVisual?.hideArrow()
      if (kind === 'javelin') this.bowPivot.visible = false
    }
    if (events.actionCompleted && this.arrows === 0) this._switchToMelee()
    const mounts = this.combatMountGrid?.getNearbyInto(mount.group.position, 12 + mount.movementSpeed * dt, this.combatMountCandidates) ?? []
    // Physical avoidance includes allies; an NPC attack only damages legal enemies.
    for (let i = mounts.length - 1; i >= 0; i--) {
      const other = mounts[i]
      if (other.riderNpc ? !combatAllegiancesHostile(this, other.riderNpc)
        : other.riderPlayer ? !this.targetsPlayer || !other.riderPlayer.targetable : other !== targetMount) mounts.splice(i, 1)
    }
    for (const contact of mount.traceEagleAttack(this.eagleTargets, mounts, obstacles)) {
      Object.assign(this.weaponSweep.contact, contact)
      const talonDamage = Math.round(XONGKORO.attackDamage * this.personalMountedImpactMultiplier())
      if (contact.target === player) onHitEntity(talonDamage, true)
      else if (contact.target instanceof NPC) onHitEntity(talonDamage, false, contact.target)
      else if (contact.mount) damageMount(contact.mount, talonDamage,
        { source: createNpcCombatActorRef(this), method: 'melee', attackSource: 'xongkoro', contact, emit: this.combatEventSink })
    }
  }

  /** Shared by combat and peaceful travel, including a rider walking home after losing its Horse. */
  private _updateFootPhysics(previousPosition: THREE.Vector3, dt: number, obstacles: ObstacleData[]): void {
    this.group.rotation.x = 0
    clampToPlayableWorld(this.group.position, this.playableWorldBound)
    const terrainY = getTerrainHeight(this.group.position.x, this.group.position.z)
    this.velY += -22 * dt
    this.group.position.y += this.velY * dt
    if (this.group.position.y <= terrainY) {
      this.group.position.y = terrainY
      this.velY = 0
      this.onGround = true
    } else this.onGround = false
    const collision = resolveObstacleCollision(this.group.position, previousPosition, this.velY, this.onGround, .5, 2.3, 0, obstacles,
      { walkSurfaces: true, worldBound: this.playableWorldBound })
    this.velY = collision.velocityY
    this.onGround = collision.onGround
  }

  private _beginEncounterReturn(): void {
    if (!this.encounterOrigin || this.dead) return
    this.encounterAggro = 'returning'
    this._cachedTargetIsPlayer = false
    this._cachedTargetNpc = null
    this._targetAcquisitionInitialized = false
    this.assignFormationTarget(-2, this.encounterOrigin, this.encounterOrigin.clone().sub(this.combatPosition).setY(0).normalize())
    this.encounterAggro = 'returning'
  }

  private _updatePatrol(dt: number, obstacles: ObstacleData[], skipBoidsAndObstacles: boolean, navigationWorld: NavigationWorld | null, nearby: NPC[]): void {
    const target = this.waypoints[this.currentWaypointIdx]
    const dist = this.group.position.distanceTo(target)

    if (dist < 0.5) {
      this._friendlyBypass.clear()
      this.currentWaypointIdx = (this.currentWaypointIdx + 1) % this.waypoints.length
    } else {
      const dir = this._tmpPatrolDir.copy(target).sub(this.group.position)
      dir.y = 0
      dir.normalize()
      if (!skipBoidsAndObstacles) {
        const route = this._resolveNavigationMoveTarget(target, obstacles, navigationWorld)
        if (route === 'path') dir.copy(this._tmpNavigationTarget).sub(this.combatPosition).setY(0).normalize()
        else dir.copy(getObstacleAvoidanceDirection(
            this.combatPosition,
            dir,
            this._movementObstacleRadius(),
            this._movementObstacleHeight(),
            0,
            obstacles,
          ))
      }
      if (!skipBoidsAndObstacles) this._steerFriendlyGroundBypass(dt, target, dir, nearby, obstacles)
      this._faceDirection(dir)
      this._moveByDirection(dir, this.mount ? this.mount.baseSpeed * 0.5 : PATROL_SPEED, dt)
    }
  }

  private _updateFormationMovement(
    dt: number,
    nearbyNPCs: NPC[],
    obstacles: ObstacleData[],
    skipBoidsAndObstacles: boolean,
    navigationWorld: NavigationWorld | null,
    followAnchor?: { position: THREE.Vector3; yaw: number },
  ): void {
    const target = this.formationTarget
    if (!target) return

    const layeredNav = navigationWorld?.outpostNav ?? this._activeNavigationWorld?.outpostNav

    if (this.tacticalOrder === 'follow') {
      const leader = this.followTarget
      if (!leader || leader.dead) {
        this.state = AIState.IDLE
        return
      }
      const leaderPosition = followAnchor?.position ?? leader.combatPosition
      const leaderYaw = followAnchor?.yaw ?? leader.group.rotation.y
      if (this.followSmoothedLeaderPosition.distanceToSquared(leaderPosition) > 1600) {
        this.followSmoothedLeaderPosition.copy(leaderPosition)
        this.followSmoothedLeaderYaw = leaderYaw
      } else {
        const blend = 1 - Math.exp(-dt / .35)
        this.followSmoothedLeaderPosition.lerp(leaderPosition, blend)
        const yawDelta = Math.atan2(Math.sin(leaderYaw - this.followSmoothedLeaderYaw), Math.cos(leaderYaw - this.followSmoothedLeaderYaw))
        this.followSmoothedLeaderYaw += yawDelta * blend
      }
      followSlotWorldPosition(this.followSmoothedLeaderPosition, this.followSmoothedLeaderYaw, this.followLocalOffset, target.position)
      target.facing.set(Math.sin(this.followSmoothedLeaderYaw), 0, Math.cos(this.followSmoothedLeaderYaw))
      target.reached = false

      if (layeredNav) {
        const leaderLayer = layeredNav.getNavLayer(this.followSmoothedLeaderPosition)
        const isDisallowedFromRamparts = Boolean(this.mount?.isFlyingMount || (this.isMounted || this.mount) && !layeredNav.hasMountedAccess || (this as any).isAnimal || (this as any).species)
        if (isRampartLayer(leaderLayer)) {
          if (!isDisallowedFromRamparts) {
            const side = layerSide(leaderLayer)
            const deck = side !== null ? layeredNav.getDeck(side) : layeredNav.layout.bridge
            const stair = side !== null ? layeredNav.getStair(side) : undefined
            if (deck) {
              if (leaderLayer === 'rampart_gate') {
                clampFollowSlotToBridge(target.position, this.followSmoothedLeaderPosition, this.followSlotIndex, layeredNav.layout)
              } else {
                clampFollowSlotToDeck(target.position, target.position, this.followSmoothedLeaderPosition, this.followSlotIndex, deck, this.followSmoothedLeaderYaw, stair)
              }
            }
          } else {
            target.position.y = getTerrainHeight(target.position.x, target.position.z)
          }
        } else if (isStairLayer(leaderLayer)) {
          if (!isDisallowedFromRamparts) {
            const side = layerSide(leaderLayer)!
            const stair = layeredNav.getStair(side)
            const deck = layeredNav.getDeck(side)
            if (stair) {
              clampFollowSlotToStair(target.position, this.followSmoothedLeaderPosition, this.followSlotIndex, stair, deck, this.followSmoothedLeaderYaw)
            }
          } else {
            target.position.y = getTerrainHeight(target.position.x, target.position.z)
          }
        }
      }
    }

    if (this.tacticalOrder === 'follow' && this.isMounted && layeredNav?.hasMountedAccess
      && isRampartLayer(layeredNav.getNavLayer(this.followSmoothedLeaderPosition))) {
      layeredNav.clampMountedFollow(target.position, this.followSmoothedLeaderPosition, this.followSlotIndex, this.followTarget ?? this.followSmoothedLeaderPosition)
    }
    if (this.tacticalOrder === 'follow' && !this.mount?.isFlyingMount) navigationWorld?.townNav?.clampFollow(target.position, this.followSmoothedLeaderPosition, this.followSlotIndex, this.isMounted)
    const moveDir = this._tmpMoveDir.copy(target.position).sub(this.combatPosition)
    moveDir.y = 0
    const distance = moveDir.length()
    const arrivalDistance = this.tacticalOrder === 'follow'
      ? FOLLOW_THRESHOLDS.holdDistance
      : this.mount
        ? target.reached ? 2.4 : 1.2
        : target.reached ? 1 : FORMATION_ARRIVAL_DISTANCE

    const npcLayer = layeredNav ? layeredNav.getNavLayer(this.combatPosition) : 'ground'
    const targetLayer = layeredNav ? layeredNav.getNavLayer(target.position) : 'ground'
    const isDifferentLayer = (layeredNav ? (npcLayer !== targetLayer) : false)
      || Boolean(navigationWorld?.townNav && navigationWorld.townNav.isElevated(this.combatPosition) !== navigationWorld.townNav.isElevated(target.position))
      || navigationWorld?.townNav?.watchtower?.sameLevel(this.combatPosition, target.position) === false

    // A soldier in a marching battle formation never "arrives": he keeps pace with his seat.
    const seatVelocity = this.battleFormation?.velocity
    const marching = Boolean(seatVelocity && seatVelocity.x ** 2 + seatVelocity.z ** 2 > BATTLE_SEAT_MARCHING_SQ)
    if (distance <= arrivalDistance && !isDifferentLayer && !marching) {
      this._friendlyBypass.clear()
      target.reached = true
      if (target.arrivalOrder === 'defend') {
        this.formationTarget = null
        this._restoreVikingDefensiveStance()
      }
      if (this.tacticalOrder === 'follow' && this.followNavigationActive) {
        this.followNavigationActive = false
        this._clearNavigationPath()
      }
      this._faceDirection(target.facing)
      this.state = AIState.IDLE
      return
    }
    moveDir.normalize()

    let navigationRoute: NavigationRouteKind = 'direct'
    let navigationGoal = target.position
    /** Speed the velocity-matching step asks for (direct route of a marching seat only). */
    let marchSpeed = 0

    const layeredStep = this._layeredNavigationRoute.resolve({
      position: this.combatPosition, goal: target.position, world: navigationWorld, outpost: layeredNav ?? null,
      currentLayer: npcLayer, targetLayer, differentLayer: isDifferentLayer,
      mounted: this.isMounted, outpostMounted: Boolean(this.isMounted || this.mount || (this as any).isAnimal || (this as any).species),
      flying: Boolean(this.mount?.isFlyingMount), radius: this._movementObstacleRadius(), height: this._movementObstacleHeight(),
      entranceId: this.campaignEntranceId, sectorId: this.townSiegeGateId, actorId: this.combatantId,
      skipGroundNavigation: skipBoidsAndObstacles,
    }, obstacles, this._tmpNavigationTarget)
    const isConfirmedLayeredStep = layeredStep?.confirmedLayeredStep ?? false
    if (layeredStep) {
      navigationRoute = layeredStep.route
      navigationGoal = this._tmpNavigationTarget
    } else if (!skipBoidsAndObstacles && this.tacticalOrder === 'follow') {
      this.followNavigationCheckRemaining -= dt
      if (this.followNavigationCheckRemaining <= 0) {
        this.followNavigationCheckRemaining = .65 + this._initialStaggerPhase * .35
        const blocked = distance > FOLLOW_THRESHOLDS.runDistance && findBlockingObstacleAlongPath(
          this.combatPosition,
          target.position,
          this._movementObstacleRadius(),
          this._movementObstacleHeight(),
          0,
          obstacles,
        ) !== null
        if (blocked) {
          if (!this.followNavigationActive) {
            this.followNavigationActive = true
            this.followNavigationGoal.copy(target.position)
            this.followGoalSyncRemaining = 2
            this._clearNavigationPath()
          }
        } else if (this.followNavigationActive) {
          this.followNavigationActive = false
          this._clearNavigationPath()
        }
      }
      if (this.followNavigationActive && navigationWorld) {
        this.followGoalSyncRemaining -= dt
        if (this.followGoalSyncRemaining <= 0) {
          this.followGoalSyncRemaining = 2
          if (this.followNavigationGoal.distanceToSquared(target.position) >= 16) {
            this.followNavigationGoal.copy(target.position)
          }
        }
        navigationGoal = this.followNavigationGoal
        if (this.combatPosition.distanceToSquared(navigationGoal) <= 9) {
          this.followNavigationActive = false
          this._clearNavigationPath()
        } else {
          navigationRoute = this._navigationPath.resolveMoveTarget(
            this.combatPosition,
            navigationGoal,
            navigationWorld,
            true,
            this._tmpNavigationTarget,
          )
        }
      }
    } else if (!skipBoidsAndObstacles && this.battleFormation?.kind !== 'wedge') {
      navigationRoute = this._resolveNavigationMoveTarget(target.position, obstacles, navigationWorld)
    }
    if (isConfirmedLayeredStep) {
      moveDir.copy(this._tmpNavigationTarget).sub(this.combatPosition).setY(0).normalize()
      this._clearObstacleDetour()
    } else if (navigationRoute === 'path') {
      moveDir.copy(this._tmpNavigationTarget).sub(this.combatPosition).setY(0).normalize()
      this._clearObstacleDetour()
    } else if (navigationRoute === 'direct') {
      if (marching && seatVelocity) {
        // Match the seat's motion and close the remaining gap gently (formation slot steering).
        moveDir.set(seatVelocity.x + (target.position.x - this.combatPosition.x) * BATTLE_SEAT_GAIN, 0,
          seatVelocity.z + (target.position.z - this.combatPosition.z) * BATTLE_SEAT_GAIN)
        marchSpeed = moveDir.length()
      } else {
        moveDir.copy(navigationGoal).sub(this.combatPosition).setY(0).normalize()
      }
      this._clearObstacleDetour()
    } else if (navigationRoute === 'pending') {
      moveDir.set(0, 0, 0)
      this._clearObstacleDetour()
    } else if (navigationRoute === 'unreachable') {
      if (isDifferentLayer) {
        moveDir.set(0, 0, 0)
        this._clearObstacleDetour()
      } else {
        this._applyPersistentObstacleDetour(moveDir, navigationGoal, dt, obstacles)
        if (!this._detourActive) {
          moveDir.set(0, 0, 0)
        }
      }
    } else {
      this._clearObstacleDetour()
    }

    // Battle-formation mates own fixed seats a pace apart: they neither steer around nor repel
    // each other (the body solver still keeps them from overlapping), so ranks fill without jams.
    const formationSeat = this.battleFormation?.commandId
    let bypassing = false
    if (!skipBoidsAndObstacles && !isConfirmedLayeredStep && !isDifferentLayer && moveDir.lengthSq() > .0001
      && formationSeat === undefined) {
      bypassing = this._steerFriendlyGroundBypass(dt, target.position, moveDir, nearbyNPCs, obstacles)
    } else this._friendlyBypass.clear()

    if (!skipBoidsAndObstacles && moveDir.lengthSq() > 0.0001) {
      this._tmpSep.set(0, 0, 0)
      let sepCount = 0
      const sepRadiusSq = NPC_SEPARATION_RADIUS * NPC_SEPARATION_RADIUS
      for (const other of nearbyNPCs) {
        if (other === this || other.dead) continue
        if (formationSeat !== undefined && other.battleFormation?.commandId === formationSeat) continue
        const dx = this.combatPosition.x - other.combatPosition.x
        const dy = this.combatPosition.y - other.combatPosition.y
        const dz = this.combatPosition.z - other.combatPosition.z
        const dSq = dx * dx + dy * dy + dz * dz
        if (dSq < sepRadiusSq) {
          const separationDistance = Math.sqrt(dSq)
          this._tmpPush.set(this.group.position.x - other.position.x, 0, this.group.position.z - other.position.z)
          this._tmpSep.add(this._tmpPush.normalize().multiplyScalar(1.5 / Math.max(0.1, separationDistance)))
          sepCount++
        }
      }
      if (sepCount > 0) {
        this._tmpSep.divideScalar(sepCount)
        const onTownRamp = Boolean(isConfirmedLayeredStep && navigationWorld?.townNav?.rampAt(this.combatPosition))
        applyTownRampSeparation(moveDir, this._tmpSep, onTownRamp)
      }
      // A soldier already in its firing slot must not become a permanent
      // one-dimensional roadblock for another formation member on the deck.
      if (!this.mount && layeredNav && isRampartLayer(npcLayer) && Math.abs(target.position.x - this.combatPosition.x) > 1.6) {
        const travelSign = Math.sign(target.position.x - this.combatPosition.x)
        const blocker = nearbyNPCs.find(other => other !== this && !other.dead && !other.mount
          && Math.abs(other.combatPosition.y - this.combatPosition.y) < .6
          && (other.combatPosition.x - this.combatPosition.x) * travelSign > 0
          && (other.combatPosition.x - this.combatPosition.x) * travelSign < 2
          && Math.abs(other.combatPosition.z - this.combatPosition.z) < 1.2)
        const side = layerSide(npcLayer)
        const deck = side === null ? layeredNav.layout.bridge : layeredNav.getDeck(side)
        if (blocker && deck) {
          const midZ = (deck.slab.min.z + deck.slab.max.z) / 2
          const passingZ = blocker.combatPosition.z >= midZ ? deck.slab.min.z + .55 : deck.slab.max.z - .55
          moveDir.set(travelSign * .35, 0, passingZ - this.combatPosition.z).normalize()
        }
      }
      if (!bypassing && navigationRoute !== 'path' && !isConfirmedLayeredStep && !(layeredNav && (isStairLayer(npcLayer) || isRampartLayer(npcLayer)))) {
        moveDir.copy(getObstacleAvoidanceDirection(
          this.group.position,
          moveDir,
          this.mount ? 1 : 0.5,
          this.mount ? 2.6 : 2.3,
          0,
          obstacles,
        ))
      }
    }

    // Face the travel direction while moving so directional movement does not
    // classify a distant slot behind the final formation facing as backward.
    // A marching battle formation keeps its soldiers square to the front and turns them smoothly.
    if (marching) this._turnToward(distance < 2 && !this.mount ? target.facing : moveDir, dt)
    else this._faceDirection(moveDir)
    const followCatchUp = this.tacticalOrder === 'follow' && distance > FOLLOW_THRESHOLDS.runDistance
    const followSprint = this.tacticalOrder === 'follow' && distance > FOLLOW_THRESHOLDS.regroupDistance
    const limitSpeed = this.mount
      ? Math.min(this.mount.baseSpeed, target.speedLimit ?? Infinity)
      : target.speedLimit ?? FORMATION_MOVE_SPEED
    const baseSpeed = marchSpeed > 0 ? Math.min(limitSpeed, marchSpeed) : limitSpeed
    this._moveByDirection(moveDir, followCatchUp ? baseSpeed * 1.15 : baseSpeed, dt,
      followSprint || this.missionMovement, marching ? Infinity : layeredStep?.tower
        ? Math.hypot(this._tmpNavigationTarget.x - this.combatPosition.x, this._tmpNavigationTarget.z - this.combatPosition.z) : distance)
    if (layeredNav && isStairLayer(npcLayer)) {
      const stair = layeredNav.getStair(layerSide(npcLayer)!)
      if (stair) {
        this.group.position.x = THREE.MathUtils.clamp(this.group.position.x, stair.ramp.startX - 0.55, stair.ramp.startX + 0.55)
      }
    }
    clampToPlayableWorld(this.mount ? this.mount.group.position : this.group.position, this.playableWorldBound)
  }

  private _steerFriendlyGroundBypass(dt: number, goal: THREE.Vector3, direction: THREE.Vector3, nearby: NPC[], obstacles: ObstacleData[]): boolean {
    const p = this.combatPosition
    if (this.mount?.isFlyingMount || Math.abs(p.y - getTerrainHeight(p.x, p.z)) > .6
      || this._activeNavigationWorld?.townNav?.rampAt(p)
      || this._activeNavigationWorld?.outpostNav && this._activeNavigationWorld.outpostNav.getNavLayer(p) !== 'ground') {
      this._friendlyBypass.clear(); return false
    }
    this.fallObstacles = obstacles
    return this._friendlyBypass.steer(dt, this, goal, direction, nearby, this._bypassSegmentClear)
  }

  /** Shoot while closing from max range, then start a forward circle at 90%. */
  private _updateMountedBowForwardCombat(target: THREE.Vector3, dt: number, nearby: NPC[], obstacles: ObstacleData[], skipAvoidance: boolean): boolean {
    const mount = this.mount
    if (!mount || !canUseMountedBowOrbit(this.tacticalOrder,
      !mount.isFlyingMount && this.hasActiveRangedWeapon && this.rangedCombatKind === 'bow',
      this.holdsRampartPosition || !!this.siegeBypassTarget)) return false
    this.mountedOrbitActive = true
    const phase = this._initialStaggerPhase
    const side = phase < .5 ? -1 : 1
    // This PR does not define speed. The existing _moveByDirection policy
    // continues to own mounted forward/side/backward rates and modifiers.
    const speed = mount.baseSpeed
    const radius = orbitRadius(this.maxRangedAttackDistance, speed, (phase * 2) % 1)
    const direction = this._tmpMoveDir.set(0, 0, 0)
    if (isWithinMountedBowOrbitRange(this.combatPosition.distanceToSquared(target), this.maxRangedAttackDistance)) {
      this.mountedBowCircling = true
    }
    if (this.mountedBowCircling) {
      writeOrbitDirection(direction, mount.group.position, target, side, radius)
    } else {
      direction.copy(target).sub(mount.group.position).setY(0)
      if (direction.lengthSq() > .0001) direction.normalize()
    }
    const boundaryMargin = Math.max(3, speed * .6)
    if (Math.abs(mount.group.position.x) > this.playableWorldBound - boundaryMargin && direction.x * mount.group.position.x > 0) direction.x = -direction.x
    if (Math.abs(mount.group.position.z) > this.playableWorldBound - boundaryMargin && direction.z * mount.group.position.z > 0) direction.z = -direction.z
    if (!skipAvoidance) {
      // Neighbours change the steering goal only; no extra lateral translation.
      for (const other of nearby) {
        if (other === this || other.dead) continue
        const dx = mount.group.position.x - other.combatPosition.x
        const dz = mount.group.position.z - other.combatPosition.z
        const d2 = dx * dx + dz * dz
        if (d2 > .01 && d2 < 16) {
          direction.x += dx / d2 * .35
          direction.z += dz / d2 * .35
        }
      }
      direction.normalize()
      const lookAhead = this._tmpNavigationTarget.copy(mount.group.position).addScaledVector(direction, Math.max(3, speed * .6))
      if (findBlockingObstacleAlongPath(mount.group.position, lookAhead, NPC_MOUNTED_OBSTACLE_RADIUS, NPC_MOUNTED_OBSTACLE_HEIGHT, 0, obstacles)) {
        direction.copy(getObstacleAvoidanceDirection(mount.group.position, direction,
          NPC_MOUNTED_OBSTACLE_RADIUS, NPC_MOUNTED_OBSTACLE_HEIGHT, 0, obstacles))
      }
    }
    const desiredYaw = Math.atan2(direction.x, direction.z)
    mount.group.rotation.y = steerOrbitForward(direction, mount.group.rotation.y, desiredYaw, Math.max(speed, mount.movementSpeed), dt,
      this.mountedBowCircling ? radius : Infinity)
    this.group.rotation.y = mount.group.rotation.y
    const endpoint = this._tmpNavigationTarget.copy(mount.group.position).addScaledVector(direction, speed * (Math.max(0, dt) + .15))
    // Check the bounded heading too: an avoidance goal is not instantly reachable.
    // Stop and keep turning when blocked, retaining the ordinary collision owner.
    if (Math.abs(endpoint.x) < this.playableWorldBound - 1 && Math.abs(endpoint.z) < this.playableWorldBound - 1
      && !findBlockingObstacleAlongPath(mount.group.position, endpoint, NPC_MOUNTED_OBSTACLE_RADIUS, NPC_MOUNTED_OBSTACLE_HEIGHT, 0, obstacles)) {
      this._moveByDirection(direction, speed, dt)
    }
    // Aim needs the current saddle location; the full mount sync still occurs
    // once at the end of NPC.update after collision resolution.
    mount.getRiderPelvisSeatWorld(this.group.position)
    this.group.rotation.x = mount.ridePitch
    const aim = this._getElevatedRangedAimPoint(target)
    const origin = this._tmpRangedOrigin // populated from the actual nock by the ballistic aim helper
    const yaw = angleDifference(Math.atan2(aim.x - origin.x, aim.z - origin.z), mount.group.rotation.y)
    const pitch = Math.atan2(aim.y - origin.y, Math.hypot(aim.x - origin.x, aim.z - origin.z))
    const aimStep = 3 * Math.min(.1, Math.max(0, dt))
    // Full target-relative yaw, including rearward targets. Only the rider's
    // upper body aims; mount movement and directional speed policy are unchanged.
    this.mountedBowAim.yaw += THREE.MathUtils.clamp(angleDifference(yaw, this.mountedBowAim.yaw), -aimStep, aimStep)
    this.mountedBowAim.pitch += THREE.MathUtils.clamp(THREE.MathUtils.clamp(pitch, -MOUNTED_BOW_MAX_PITCH, MOUNTED_BOW_MAX_PITCH) - this.mountedBowAim.pitch, -aimStep, aimStep)
    this.rig.animation?.setEquipmentState?.({ mountedBowAim: this.mountedBowAim })
    return true
  }

  private _moveByDirection(direction: THREE.Vector3, baseSpeed: number, dt: number, allowSprint = false, maxDistance = Infinity): void {
    if (this.siegeBypassTarget) {
      direction.copy(this.siegeBypassTarget).sub(this.combatPosition).setY(0)
      if (direction.lengthSq() < .16) return
      this._faceDirection(direction.normalize())
    }
    if (direction.lengthSq() <= 0.0001) return
    direction.normalize()

    const facingYaw = this.mount ? this.mount.group.rotation.y : this.group.rotation.y
    const facing = this._tmpFacing.set(Math.sin(facingYaw), 0, Math.cos(facingYaw))
    const policy = getDirectionalMovementFromVector(facing, direction)
    const multiplier = getEffectiveSpeedMultiplier(policy, Boolean(this.mount))
    const berserker = getBerserkerModifiers(this.characterFaction, this.isMounted, this.activeCombatKind, this.hasActiveShield)
    if (allowSprint && policy.canSprint) {
      if (!this.chargeSprintLatched && this.stamina >= STAMINA_SPRINT_MIN) {
        this.chargeSprintLatched = true
      }
      if (this.stamina <= 0) this.chargeSprintLatched = false
    } else {
      this.chargeSprintLatched = false
    }
    this.isSprinting = this.chargeSprintLatched && this.stamina > 0
    const sprintMultiplier = this.isSprinting ? SPRINT_MULTIPLIER * (this.wedgeChargeActive ? WEDGE_CHARGE_SPRINT_MULTIPLIER : 1) : 1
    const desiredSpeed = baseSpeed * multiplier * berserker.moveSpeedMultiplier * sprintMultiplier * (getHeroCombatModifiers(this.combatProfileId)?.moveSpeedMultiplier ?? 1)
      * activeWeather().moveSpeedMultiplier
    // A fast return must stop at its slot rather than stepping over it and
    // reversing forever; normal chase retains its existing unrestricted step.
    const effectiveSpeed = dt > 0 ? Math.min(desiredSpeed, maxDistance / dt) : desiredSpeed

    this.visualMovementSpeed = Math.max(this.visualMovementSpeed, effectiveSpeed)
    this._lastControlledDirX = direction.x
    this._lastControlledDirZ = direction.z
    this._lastControlledSpeed = effectiveSpeed
    if (this.mount) {
      this.mount.addControlledMovement(direction, effectiveSpeed, dt)
    } else {
      this.group.position.addScaledVector(direction, effectiveSpeed * dt)
    }
  }

  private _updateMovementStamina(dt: number): void {
    this.stamina = this.isSprinting
      ? Math.max(0, this.stamina - STAMINA_DRAIN * (this.wedgeChargeActive ? WEDGE_CHARGE_STAMINA_MULTIPLIER : 1) * dt)
      : Math.min(MAX_STAMINA, this.stamina + STAMINA_REGEN * dt)
  }

  private _syncToMount(collector: NpcSubphaseCollector | null = null): void {
    if (!this.mount) return
    if (import.meta.env.DEV && collector) { var _tRiderEquipment = performance.now() }
    if (!this.rig.equipmentGripFrames) applyCharacterMountedPose(this.rig, true, this.mount.type as MountedPoseKind)
    this.rig.animation?.setEquipmentState?.({ mounted: true, mountKind: this.mount.type as MountedPoseKind })
    this._alignExternalVisualToMount(true)
    if (import.meta.env.DEV && collector) { collector.endPhase('mountRiderEquipment', _tRiderEquipment!) }

    if (import.meta.env.DEV && collector) { var _tSaddle = performance.now() }
    if (this.mount.isFlyingMount) this.mount.getRiderStandingSeatWorld(this.group.position)
    else this.mount.getRiderPelvisSeatWorld(this.group.position)
    if (import.meta.env.DEV && collector) { collector.endPhase('mountSaddleTransform', _tSaddle!) }

    if (import.meta.env.DEV && collector) { var _tRiderTransform = performance.now() }
    if (this.mount.isFlyingMount) {
      this.group.quaternion.copy(this.mount.group.quaternion)
      this.characterVisualGroup.position.set(0, 0, 0)
      if (this.mount.eagleVisual) fitStandingRider(this.characterVisualGroup, this.rig, this.mount.eagleVisual.standingSocket)
    }
    else {
      this.group.rotation.x = this.mount.ridePitch
      this.group.rotation.y = this.mount.group.rotation.y
    }
    if (import.meta.env.DEV && collector) { collector.endPhase('mountRiderTransform', _tRiderTransform!) }
  }

  /** Re-syncs rider position/orientation after mount collision separation. */
  syncMountedPositionAfterCollision(): void {
    if (!this.isMounted || !this.mount || this.dead || this.mount.dead || this.mount.isFlyingMount) return
    this.mount.getRiderPelvisSeatWorld(this.group.position)
    this.group.rotation.x = this.mount.ridePitch
    this.group.rotation.y = this.mount.group.rotation.y
  }

  /** Run after the mount animation, before render; keeps the contact on this frame's seat. */
  /** `publish = false` only when the renderer refreshes the scene immediately afterwards. */
  fitMountedSeat(publish = true): void {
    if (this.offFrustumVisualSleep || !this.mount || this.dead || this.mount.isVisualSleeping) return
    this.mount.corgiVisual?.fitRider(this.characterVisualGroup)
    this.mount.catVisual?.fitRider(this.characterVisualGroup, publish)
    this.mount.snowLeopardVisual?.fitRider(this.characterVisualGroup, publish)
  }

  private _alignExternalVisualToMount(mounted: boolean): void {
    if (!mounted || this.mount?.isFlyingMount) this.characterVisualGroup.position.set(0, 0, 0)
    if (this.externalPelvisHeight <= 0) return
    this.characterVisualGroup.position.y = mounted && !this.mount?.isFlyingMount ? -this.externalPelvisHeight : 0
  }

  private _faceTarget(targetPos: THREE.Vector3): void {
    const dir = this._tmpFaceDir.copy(targetPos).sub(this.group.position)
    dir.y = 0
    if (dir.lengthSq() > 0.001) {
      this._faceDirection(dir)
    }
  }

  /** Turn toward `direction` at a bounded rate (riders turn slower than men on foot). */
  private _turnToward(direction: THREE.Vector3, dt: number): void {
    if (direction.x * direction.x + direction.z * direction.z < 1e-6) return
    const current = this.mount ? this.mount.group.rotation.y : this.group.rotation.y
    const desired = Math.atan2(direction.x, direction.z)
    const delta = Math.atan2(Math.sin(desired - current), Math.cos(desired - current))
    const step = (this.mount ? BATTLE_RIDER_TURN_RATE : BATTLE_FOOT_TURN_RATE) * dt
    const yaw = current + Math.max(-step, Math.min(step, delta))
    this.group.rotation.y = yaw
    if (this.mount) this.mount.group.rotation.y = yaw
  }

  private _faceDirection(direction: THREE.Vector3): void {
    const targetAngle = Math.atan2(direction.x, direction.z)
    this.group.rotation.y = targetAngle
    if (this.mount) this.mount.group.rotation.y = targetAngle
  }

  /** Returns damage after applying lance charge, anti-cavalry, and berserker multipliers. */
  private _calcLanceDamage(baseDamage: number, targetIsMounted: boolean): number {
    const chargeSpeed = Math.max(this.mount?.movementSpeed ?? 0, this.pendingLanceChargeSpeed)
    this.pendingLanceChargeSpeed = 0
    const { damage, skipImpact } = calculateNpcMeleeDamage({
      baseDamage, combatKind: this.meleeCombatKind, isMounted: this.isMounted, chargeSpeed,
      faction: this.characterFaction, hasShield: this.hasActiveShield, targetIsMounted, combatProfileId: this.combatProfileId,
    })
    if (this.mount && skipImpact) this.mount.skipImpactThisFrame = true
    return damage
  }

  private _hasOutpostMeleeConnection(targetPos: THREE.Vector3, targetBodyBaseOffset = 0): boolean {
    const nav = this._activeNavigationWorld?.outpostNav
    if (!nav) return true
    return hasOutpostMeleeConnection(nav, this.combatPosition, targetPos, targetBodyBaseOffset,
      this._movementObstacleHeight(), this.fallObstacles, this._meleeTargetSupportPosition)
  }

  /** Rider and target share one continuous wall walk: no ramp, stair or tower level between them. */
  private _sharesWallWalk(targetPos: THREE.Vector3): boolean {
    const world = this._activeNavigationWorld
    const town = world?.townNav
    if (town) {
      return town.isElevated(this.combatPosition) && town.isElevated(targetPos)
        && !town.rampAt(this.combatPosition) && !town.rampAt(targetPos)
        && town.watchtower?.sameLevel(this.combatPosition, targetPos) !== false
    }
    const outpost = world?.outpostNav
    if (!outpost) return false
    const layer = outpost.getNavLayer(this.combatPosition)
    return isRampartLayer(layer) && outpost.getNavLayer(targetPos) === layer
  }

  /** A straight ride-through on a wall walk must not carry the rider off it
   * (e.g. through a ramp opening in the inner rail); the next frame re-steers. */
  private _chargeLeavesWallWalk(endpoint: THREE.Vector3): boolean {
    const world = this._activeNavigationWorld
    const town = world?.townNav
    if (town) return town.isElevated(this.combatPosition) && !town.isElevated(endpoint)
    const outpost = world?.outpostNav
    return Boolean(outpost && isRampartLayer(outpost.getNavLayer(this.combatPosition)) && !isRampartLayer(outpost.getNavLayer(endpoint)))
  }

  private _isRampartMeleeThreat(targetPos: THREE.Vector3, targetBodyBaseOffset = 0): boolean {
    const town = this._activeNavigationWorld?.townNav
    if (town?.watchtower && town.watchtower.surfaceAt(this.combatPosition) >= 0)
      return town.watchtower.sameLevel(this.combatPosition, targetPos)
    if (town) return town.isElevated(this.combatPosition) && town.isElevated(targetPos)
    const nav = this._activeNavigationWorld?.outpostNav
    if (nav) {
      // Weapon readiness and physical hits share the same local contact lane.
      return isRampartLayer(nav.getNavLayer(this.combatPosition))
        && this._hasOutpostMeleeConnection(targetPos, targetBodyBaseOffset)
    }
    // Without topology, retain the conservative physical-contact fallback.
    return this._isTargetInMeleeApproachRange(targetPos, targetBodyBaseOffset)
  }

  private _isTargetInDefendRange(targetPos: THREE.Vector3, targetBodyBaseOffset = 0): boolean {
    if (this.hasActiveRangedWeapon) {
      const isTower = this.holdsRampartFirePosition && this.rampartThreat && targetPos === this._tmpSiegeTarget
      const distance = isTower
        ? this._rangedObstacleDistance(targetPos) : this.combatPosition.distanceTo(targetPos)
      return distance <= this.maxRangedAttackDistance
        && (isTower || distance >= RANGED_ATTACK_MIN)
    }
    if (this.equipmentRequiredForCombat && !this.meleeWeaponId) return false
    return this._isTargetInMeleeApproachRange(targetPos, targetBodyBaseOffset)
  }

  private _meleeBodySpacing(): number {
    const ownRadius = this.isMounted ? 1 : 0.5
    const targetRadius = this.meleeApproachTarget?.isMounted ? 1 : 0.5
    // Shared battles use the largest body radii; leave room to enter ATTACK
    // without requiring either combatant to move inside the other's collider.
    return ownRadius + targetRadius + 0.05
  }

  private _meleeApproachDistance(): number {
    // Database range remains the broad phase for damage. Use the same world
    // endpoints as WeaponSweep to choose a conservative physical stopping point;
    // leave 0.1m inside the target's 0.3m torso rather than stopping at its edge.
    const grip = this.getWeaponGripPosition(this.sweepGrip)
    const weaponLength = grip.distanceTo(this.getWeaponTipPosition())
    const handReach = Math.hypot(grip.x - this.group.position.x, grip.z - this.group.position.z)
    const bodySpacing = this._meleeBodySpacing()
    return Math.min(
      Math.max(this.meleeAttackRadius, bodySpacing),
      Math.max(bodySpacing, weaponLength + handReach + MELEE_CONTACT_MARGIN),
      this.meleeApproachLimit,
    )
  }

  private _isTargetInMeleeApproachRange(targetPos: THREE.Vector3, targetBodyBaseOffset = 0): boolean {
    return this._isTargetInMeleeRange(targetPos, Math.max(0, this._meleeBodySpacing() - this.meleeAttackRadius), targetBodyBaseOffset)
      && this._isWithinMeleeApproach(Math.hypot(targetPos.x - this.combatPosition.x, targetPos.z - this.combatPosition.z))
  }

  /** `distance <= _meleeApproachDistance()`, measuring the weapon only when its reach decides the answer. */
  private _isWithinMeleeApproach(distance: number): boolean {
    const bodySpacing = this._meleeBodySpacing()
    if (distance <= Math.min(bodySpacing, this.meleeApproachLimit)) return true
    if (distance > Math.min(Math.max(this.meleeAttackRadius, bodySpacing), this.meleeApproachLimit)) return false
    return distance <= this._meleeApproachDistance()
  }

  private _isTargetInMeleeRange(targetPos: THREE.Vector3, extraReach = 0, targetBodyBaseOffset = 0): boolean {
    if (this._activeNavigationWorld?.townNav?.watchtower?.sameLevel(this.combatPosition, targetPos) === false) return false
    if (Math.abs(targetPos.y - this.combatPosition.y) > this.meleeAttackRadius + extraReach) return false
    if (this.equipmentRequiredForCombat && !this.meleeWeaponId) return false
    if (this.isUsingLance) {
      const facingYaw = this.mount ? this.mount.group.rotation.y : this.group.rotation.y
      const forward = this._tmpFacing.set(Math.sin(facingYaw), 0, Math.cos(facingYaw))
      const toTarget = this._tmpToTarget.copy(targetPos).sub(this.combatPosition)
      toTarget.y = 0
      const forwardDist = toTarget.dot(forward)
      const lateralDist = Math.sqrt(Math.max(0, toTarget.lengthSq() - forwardDist * forwardDist))
      if (!(forwardDist > 0 && forwardDist <= this.meleeAttackRadius + extraReach && lateralDist <= 1.4)) return false
    } else if (this.combatPosition.distanceTo(targetPos) > this.meleeAttackRadius + extraReach) return false
    return !this._activeNavigationWorld?.outpostNav || this._hasOutpostMeleeConnection(targetPos, targetBodyBaseOffset)
  }

  private _switchToMelee(cancelAnimation = true): void {
    // Finish every committed release/swing. Switching never spends or replenishes ammo.
    if (this.animator.busy || !this.meleeWeaponId && this.arrows > 0) return
    const rt = import.meta.env.DEV ? actorRuntimeProbe : null
    const started = rt ? performance.now() : 0
    this.rangedActive = false
    this.pendingLanceChargeSpeed = 0
    this.swordPivot.visible = this.meleeWeaponId !== null && (this.townCategory !== 'civilian' || this.townArmed)
    this.bowPivot.visible = false
    if (cancelAnimation) this.animator.cancel()
    this._refreshActiveShield()
    // No collector reaches this path, so wall time is the uncovered time.
    if (rt) chargeRuntimeSpan(rt, 'switchMeleeMs', started, 0, null)
  }

  private _isRangedMeleeThreat(position: THREE.Vector3, targetBodyBaseOffset = 0): boolean {
    if (!withinRangedMeleeThreatReach(this.combatPosition, position, this.meleeAttackRadius,
      !this.mount?.flight || this.eaglePilot.canUseMelee)) return false
    if (this.holdsRampartFirePosition) return this._isRampartMeleeThreat(position, targetBodyBaseOffset)
    const town = this._activeNavigationWorld?.townNav
    if (town && town.isElevated(this.combatPosition) !== town.isElevated(position)) return false
    return !this._activeNavigationWorld?.outpostNav || this._hasOutpostMeleeConnection(position, targetBodyBaseOffset)
  }

  private _usesReversibleRangedSwitch(): boolean {
    return Boolean(this.rangedWeaponId && this.meleeWeaponId)
  }

  /** Reuses the selected target, neighborhood and combat state machine; no extra acquisition pass. */
  private _selectRangedMeleeMode(
    target: { position: THREE.Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC } | null,
    player: Player, nearby: readonly NPC[], obstacles: ObstacleData[],
  ): void {
    // Committed releases and swings finish before any equipment decision or threat scan.
    if (!needsWeaponModeDecision(Boolean(this.rangedWeaponId), Boolean(this.meleeWeaponId),
      this.animator.busy, this.arrows, this.rangedActive)) return
    // Siege targets remain valid for ranged/obstacle attacks; only hostile actors threaten melee contact.
    // Player proximity is checked independently below, including when an obstacle is the selected target.
    let threatSq = target && !target.isDead && target.npc && !target.npc.dead
      && combatAllegiancesHostile(this, target.npc) && this._isRangedMeleeThreat(target.position)
      ? this.combatPosition.distanceToSquared(target.position) : Infinity
    // The same rule as player targeting: a Player without a combat owner is not a Town foe,
    // so a commander standing among his archers never makes them draw their swords.
    if (!player.dead && this.targetsPlayer
      && this._isRangedMeleeThreat(player.combatPosition, !player.isMounted ? player.bodyBaseOffset ?? 0 : 0)) {
      threatSq = Math.min(threatSq, this.combatPosition.distanceToSquared(player.combatPosition))
    }
    for (const other of nearby) {
      if (other !== this && !other.dead && combatAllegiancesHostile(this, other)
        && this._isRangedMeleeThreat(other.combatPosition)) {
        threatSq = Math.min(threatSq, this.combatPosition.distanceToSquared(other.combatPosition))
      }
    }
    let ranged = !this.battleFormation?.meleeOnly && chooseReversibleWeaponMode(this.arrows, this.rangedActive, threatSq,
      target && !target.isDead ? this.combatPosition.distanceToSquared(target.position) : null,
      this.maxRangedAttackDistance) === 'ranged'
    if (ranged && !this.rangedActive && target) {
      const blocker = this._findRangedTrajectoryBlocker(target.position, obstacles)
      // Hitting the assigned siege target is a valid shot, matching obstacle attack fallback.
      // Do not grant this exception to human targets or any other obstruction.
      ranged = blocker === null || (!target.isPlayer && !target.npc
        && blocker === this.assignedSiegeObstacle && this._isAttackableObstacle(blocker))
    }
    if (Boolean(ranged) === this.rangedActive) return
    this._cancelEquipmentCombatState()
    if (ranged) {
      this.rangedActive = true
      this._restoreCombatReadyRangedVisual()
    } else this._switchToMelee(false)
    this.state = AIState.CHASE
  }

  respawn(destination?: { x: number; y?: number; z: number; yaw?: number }): void {
    this.setOffFrustumVisualSleep?.(false)
    this.corpseSupport.reset()
    this.shield.reset()
    this.weaponSweep.reset()
    this.meleeApproachLimit = Infinity
    this.meleeApproachTarget = null
    this.deathFade.reset(this.group)
    this.heldDrop.restore()
    // A death turn or lean only ever rotated the visual group; stand it back on the gameplay heading.
    this.characterVisualGroup.rotation.set(0, 0, 0)
    this.formationTarget = null
    this._clearObstacleDetour()
    this._clearSiegeFallback()
    this.pendingLanceChargeSpeed = 0
    this.state = AIState.IDLE
    this.currentHp = this.maxHp
    this.careerRangedAmmo = undefined
    if (this.rangedWeaponId) {
      this.arrows = 1
      this.rangedActive = Boolean(this.rangedWeaponId)
      this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
      this.bowPivot.visible = this.hasActiveRangedWeapon
    } else {
      this.arrows = 0
      this.rangedActive = false
      this.swordPivot.visible = this.meleeWeaponId !== null
      this.bowPivot.visible = false
    }

    const x = destination?.x ?? this.spawnX, z = destination?.z ?? this.spawnZ
    const terrainY = destination?.y ?? getTerrainHeight(x, z)
    this.group.position.set(x, terrainY, z)
    this.velY = 0
    this.onGround = true
    this.group.rotation.set(0, destination?.yaw ?? 0, 0)
    this._alignExternalVisualToMount(false)
    this.animator.cancel()
    this._refreshActiveShield()
    this._cachedTargetIsPlayer = false
    this._cachedTargetNpc = null
    this._rangedVisibleTargetHoldFrames = 0
    this._targetAcquisitionInitialized = false
    for (const cb of this.onRespawnCallbacks) cb(this)
  }

  /** Explicit squad refit revives casualties without changing allegiance or command ownership. */
  refitCombat(): void {
    const point = this.combatPosition.clone(), yaw = this.group.rotation.y
    this.restoreCombatLoadout()
    this.pendingFall.clear()
    this.respawn({ x: point.x, z: point.z, yaw })
    this._cancelEquipmentCombatState()
    this.shieldId = this.loadout?.shieldId ?? this.shieldId
    this.rebuildShield()
    this.restoreCombatAmmo(this.rangedWeaponId ? 30 : 0)
    this.stamina = MAX_STAMINA
    this.isSprinting = false
    this.chargeSprintLatched = false
  }

  restoreForTown(destination?: { x: number; y?: number; z: number; yaw?: number }): void {
    this.restoreOrdinaryTier()
    this.pendingFall.clear()
    this.corpseSupport.reset()
    this.restoreCombatLoadout()
    this.respawn(destination)
    this._cancelEquipmentCombatState()
    this.townArmed = false
    if (this.loadout) {
      this._setActiveMeleeWeapon(this.loadout.meleeWeaponId ?? null)
      this.shieldId = this.loadout.shieldId ?? null
      this.rebuildShield()
    }
    this.arrows = this.rangedWeaponId ? 30 : 0
    this.rangedActive = Boolean(this.rangedWeaponId)
    this.swordPivot.visible = !this.hasActiveRangedWeapon && this.meleeWeaponId !== null
    this.bowPivot.visible = this.hasActiveRangedWeapon
    this.stamina = MAX_STAMINA
    this.isSprinting = false
    this.chargeSprintLatched = false
    this.setTacticalOrder('attack')
    this.setTownPeaceful()
    this.rig.animation?.update(0)
  }
}
