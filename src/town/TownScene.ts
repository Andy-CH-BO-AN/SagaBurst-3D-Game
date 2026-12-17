import * as THREE from 'three'
import { playStinger } from '../audio/UiSounds'
import { defaultDuelArenaForFaction, type DuelArenaId } from '../arena/DuelArenaCatalog'
import { updateEagleWingbeatAudio } from '../audio/EagleWingbeatAudio'
import { commanderCommandVoice, playAppliedPunchHit, SoundManager, type AudioCommand, type CareerMissionVoiceCue, type HorseGallopCandidate } from '../audio/SoundManager'
import { ArmyCommandController } from '../battle/ArmyCommandController'
import { ArmyCommandSelectionMarker } from '../battle/ArmyCommandSelectionMarker'
import { matchesArmyCommandTarget, type ArmyCommandTarget } from '../battle/CommandTarget'
import { officialFollowLocalOffset } from '../battle/FollowOrder'
import { FormationController, type FormationCommandAssignment } from '../battle/FormationController'
import { HERO_COMBAT_PROFILE_BY_ASSET, type HeroCombatProfileId } from '../battle/HeroCombatProfile'
import type { TacticalOrder } from '../battle/TacticalOrder'
import { UNIT_PRESETS, type UnitPresetId } from '../battle/UnitPresetCatalog'
import { AerialViewPolicy, usesAerialView } from '../camera/AerialViewPolicy'
import { SpectatorCameraController } from '../camera/SpectatorCameraController'
import { ThirdPersonCamera } from '../camera/ThirdPersonCamera'
import { ActiveMissionClock } from '../career/ActiveMissionClock'
import { CareerSkillSaveScheduler } from '../career/CareerSkillSaveScheduler'
import { BanditMissionController, selectMissionCavalryActorIds, veteranPlayerSpawn, veteranPlayerYaw } from '../career/BanditMissionController'
import { acceptCaptainEagle, acceptCaptainFrontline, createCaptainEagleLaunch, createCaptainFrontlineLaunch, type CareerCombatLaunch } from '../career/CaptainBattleLaunch'
import { CAPTAIN_CAVALRY_COMMAND_ID, CAPTAIN_EAGLE_BATTLE_ID, CAPTAIN_FRONTLINE_COMMAND_ID, CAPTAIN_PATROL_COMMAND_ID, createCaptainPatrolCommandMission, getCaptainMissionAvailability, getCaptainMissionDefinition } from '../career/CaptainMissionCatalog'
import { CaptainPatrolCommandController } from '../career/CaptainPatrolCommandController'
import { captureCareerAerialState, restoreCareerAerialState } from '../career/CareerAerialState'
import { acceptArenaStoryTrial, arenaTrialBlocker, createArenaTrialMission, type ArenaTrialTier } from '../career/CareerArenaTrials'
import { createCareerBridgeBattleLaunch, createCareerFelineBattleLaunch } from '../career/CareerBridgeBattle'
import { restoreCommandActor, snapshotCommandActor } from '../career/CareerCommandActorCheckpoint'
import { officialCommandAcceptsActor, officialCommandIsPlayerControlled } from '../career/CareerCommandAuthority'
import { careerCommandHudRoster } from '../career/CareerCommandHudRoster'
import { CareerCommandHudTypes } from '../career/CareerCommandHudTypes'
import { resolveCareerDuelClass } from '../career/CareerDuelClasses'
import { CareerDuelController, duelLoadout, restoreCareerDuelCommander, type CareerDuelOpponentRequest } from '../career/CareerDuelController'
import { careerDuelMissionLabel } from '../career/CareerDuelSelection'
import { duelFightBannerVisible, isCareerDuelUnlocked, isUnarmedDuelUnlocked, type CareerDuelTier } from '../career/CareerDuelState'
import { applyCareerClass, CAREER_CLASS_FIRST_MERIT, CAREER_CLASSES_BY_FACTION, careerClassOffer, type CareerClassId } from '../career/CareerElitePromotion'
import { createCareerFieldBattleLaunch, isMigratedCareerFieldMission } from '../career/CareerFieldBattle'
import { careerTownSceneRoster, isCareerEnemyTerritoryFieldMission, resolveCareerTownSceneContext } from '../career/CareerFieldSceneContext'
import { HERO_CLASS_NAMES } from '../career/CareerHeroClasses'
import { availableCareerItem, careerItemTotal, MAX_PLAYER_OWNED_XONGKORO } from '../career/CareerInventory'
import { availableRecruitMissions, getCareerMissionTemplate } from '../career/CareerMissionCatalog'
import { meritLine, missionVerdict, playerPerformanceLine, UNARMED_FOUL_LINE } from '../career/MissionResultCopy'
import { fieldMissionHud, missionPhaseLabel, personalSquadStateLabel, townCommandStateLabel } from '../career/CareerMissionPresentation'
import { type CareerMissionOutcome, type CareerMissionResult } from '../career/CareerMissionState'
import { CAREER_MOUNT_INTERACTION_DISTANCE, CareerMountController, careerMountType } from '../career/CareerMountController'
import { stageOfficialCommandOrder } from '../career/CareerOfficialCommandOrder'
import { createCareerOutpostLaunch } from '../career/CareerOutpostLaunch'
import { acceptCareerOutpost, acceptCareerOutpostRelief, resolveCareerReliefMount, type CareerOutpostStageId } from '../career/CareerOutpostMission'
import { canRecruitPersonalSquad, PERSONAL_RECRUIT_DIALOGUE, personalMemberRefund, personalSquadGreeting, recruitPersonalSquadMembers, sellPersonalSquadMembers, upgradePersonalSquadSkills, type PersonalSkillUpgradeRequest } from '../career/CareerPersonalSquad'
import { formatPersonalSkillXp, normalizePersonalSkills, upgradeablePersonalSkills } from '../career/PersonalSquadSkills'
import { appendPersonalSkillRows, personalSkillUpgradeTotals } from './TownPersonalSkills'
import type { PersonalSquadMission } from '../career/CareerPersonalSquadMission'
import { snapshotPersonalMission } from '../career/CareerPersonalSquadMission'
import { CAREER_CLASS_HERO, preserveHpRatio, resolveCareerCharacterTier, resolveCareerHeroAsset, resolveCareerOrdinaryTier, resolveCareerPlayerMaxHp, T4_CLASS_HERO } from '../career/CareerPlayerProfile'
import { CAREER_RANK_LABELS, CAREER_RANK_THRESHOLDS, CAREER_RANKS, clearCareerMission, cloneCareerProfile, MAX_BULK_PURCHASE_QUANTITY, promoteCareer, type CareerMountId, type CareerProfile } from '../career/CareerProfile'
import { CAREER_STORAGE_KEY, CareerProfileStore } from '../career/CareerProfileStore'
import { gameStorage } from '../save/GameStorage'
import { TOWN_ENTRY_KEY } from './CareerTownEntry'
import { canAppointCareerRank, type CareerAppointingRole } from '../career/CareerPromotionAuthority'
import { CareerRaceController } from '../career/CareerRaceController'
import { sceneCareerActorFactory } from '../career/CareerActorFactory'
import { townDeploymentReady } from './TownDeploymentReady'
import { MobileSiegeRamp } from '../campaign/MobileSiegeRamp'
import { raceReturnAction } from '../career/CareerRaceReturn'
import { RACE_LINES } from '../career/CareerRaceRoute'
import { RACE_STORY_RACE_ID, raceDefinitionForSchedule, raceReasonLabel, type RaceId } from '../career/CareerRaceState'
import { resolvePersonalRecruitment, type PersonalRecruitmentChoice } from '../career/CareerRecruitmentCatalog'
import { areOrdinaryTownServicesPeaceful, canStartOrdinaryTownHostility, startCommanderRetirement } from '../career/CareerRetirement'
import { isTownCommandRevokedByRetirement } from '../career/CareerRetirementCommand'
import { XONGKORO_PRODUCT } from '../career/CareerShopCatalog'
import { careerStoryPurchaseLine } from '../career/CareerStoryEvents'
import { applyT4Class, isT4ClassId, T4_CLASS_FIRST_MERIT, T4_CLASSES_BY_FACTION, t4ClassOffer, type T4ClassId } from '../career/CareerT4Promotion'
import { formatTownDialogue, promotionDetails, selectTownDialogue, TownAmbientDialogue, type DialogueContext, type DialogueRole } from '../career/CareerTownDialogue'
import { resolveTownActorEquipment, townEquipmentSquads, type TownEquipmentContext } from '../career/CareerTownEquipment'
import { townDefaultActorLoadout } from '../career/CareerTownEquipmentState'
import { sellTownNativeProducts, townNativeSaleGate, townNativeSaleStock, type TownNativeSaleContext, type TownNativeSaleRequest } from '../career/CareerTownNativeResale'
import { canStartCareerTutorial } from '../career/CareerTutorial'
import { createCareerVeteranOutpostLaunch } from '../career/CareerVeteranOutpost'
import { acceptCaptainCavalryCommand, acceptCavalrySweep, CAVALRY_SWEEP_BANDITS, SWEEP_YAW, sweepPlayerSpawn } from '../career/CavalrySweep'
import { commanderFourGateGroundResidents, commanderFourGateHeroAssetIds, commanderFourGateMissionSquads, fourGateFootLoadout, fourGateHallCivilianLoadout, fourGateReserveOfficerShield, fourGateReserveTrooperLoadout, FOUR_GATE_RESERVE_SQUAD } from '../career/CommanderFourGateDefenseRoster'
import { acceptTieredFourGateDefenseMission, getFourGateSquadOptionAvailability, type FourGateDefenseSquadId, type TieredFourGateDefenseId } from '../career/FourGateSiegeAssignment'
import { fourGateScenePopulation } from './FourGateScenePopulation'
import { CommanderFourGateDefenseController } from '../career/CommanderFourGateDefenseController'
import { TOWN_PERSONAL_CRITICAL_MIN_SECONDS, townPersonalCheckpointDue } from './TownPersonalCheckpointCadence'
import { acceptCommanderMission as acceptCommanderCareerMission, COMMANDER_BRIDGEHEAD_ID, COMMANDER_FELINE_CAVALRY_ID, COMMANDER_IRON_LEGION_ID, COMMANDER_LAST_STAND_ID, getCommanderMissionAvailability, getCommanderMissionDefinition, isCommanderTownMission } from '../career/CommanderMissionCatalog'
import { createCareerCommanderOutpostLaunch } from '../career/CommanderOutpost'
import { CommanderTownMissionController } from '../career/CommanderTownMissionController'
import { officialCommandHudLabel } from '../career/CommanderTownSquadLabels'
import { EaglePadReservations, PLAYER_EAGLE_PAD_OWNER } from '../career/EaglePadReservations'
import { acceptHeavyFieldMission, createCareerHeavyBattleLaunch, getHeavyFieldMissionAvailability, getHeavyFieldMissionDefinition } from '../career/HeavyFieldMission'
import { MissionGuide } from '../career/MissionGuide'
import { personalTownDeployment, personalTownEagleDeployment } from '../career/PersonalSquadDeployment'
import { SquadRefitSafety } from '../career/SquadRefit'
import { TemporaryBattlefieldMounts } from '../career/TemporaryBattlefieldMounts'
import { townDefenseForceCountsForProfile } from '../career/TownDefenseRoster'
import { siegeMuster } from '../career/TownSiegeGeometry'
import { acceptVeteranMission, createVeteranRoster, getVeteranMissionAvailability, getVeteranMissionDefinition, veteranTownCavalryReserveSlots } from '../career/VeteranMission'
import { createNpcCombatActorRef, createPlayerCombatActorRef, emitStructureDamage, type CombatActorRef, type CombatDamageMethod, type CombatEvent } from '../combat/CombatAttribution'
import { getAntiCavalryMultiplier } from '../combat/CombatBalance'
import { damageMount, damageNpc, damageObstacle, damagePlayer } from '../combat/DamageRouter'
import { resolveShieldBash, SHIELD_BASH_DAMAGE, type ShieldBashOutcome } from '../combat/ShieldBash'
import { playShieldBashFeedback } from '../combat/ShieldBashFeedback'
import { applyMountImpactDamage, applyMountImpactKnockback, checkMountImpact } from '../combat/MountImpact'
import { mountStats } from '../combat/MountStats'
import { calculatePlayerMeleeDamage } from '../combat/PlayerMeleeDamage'
import { ProjectileAdmission } from '../combat/ProjectileAdmission'
import { playerEagleProjectileBudget, type ProjectileFlightBudget } from '../combat/ProjectileBallistics'
import { ProjectileContactQuery, ProjectileTargetIndex, type ProjectileContact } from '../combat/ProjectileContactQuery'
import { ShotScreenFlag, TargetMetaFlag } from '../combat/worker/ProjectileBroadPhaseKernel'
import { isSyncProjectileWorkerEnabled, PROJECTILE_WORKER_MIN_SHOTS, ProjectileWorkerPool } from '../combat/worker/ProjectileWorkerPool'
import { SHIELD_CONFIG, type CombatContact } from '../combat/ShieldBlocking'
import { traceFistStrike, unarmedDamage } from '../combat/UnarmedCombat'
import { XONGKORO } from '../movement/XongkoroConfig'
import { NavigationWorld } from '../navigation/NavigationWorld'
import { DEFAULT_PLAYER_MAX_HP, Player, PLAYER_ARROW_CAPACITY } from '../player/Player'
import { PLAYER_FOOT_OFFSET, standingPlayerY } from '../player/PlayerFootBody'
import { CombatFeelDirector, PLAYER_ACTOR_ID } from '../camera/CombatFeel'
import { CombatFeedbackDirector } from '../combat/CombatFeedbackDirector'
import { isPlayerHostileNpc } from '../world/HostileNpcGrid'
import { MUSIC_ENEMY_RADIUS, footingSurface, type FootstepSurface } from '../combat/CombatFeedback'
import type { PlayerFooting } from '../combat/CombatFeedbackDirector'
import { PlayerInput } from '../player/PlayerInput'
import { WeaponWheel } from '../player/WeaponWheel'
import { bindWindowResize, configureSceneRenderer, GAMEPLAY_SCENE_MAX_PIXEL_RATIO } from '../rendering/SceneRenderer'
import { installShadowCasterCulling, setLod1ShadowProxyEnabled } from '../rendering/ShadowCasterCulling'
import { ARMORS } from '../rpg/ArmorDatabase'
import { canAwardPlayerSkillProgression, resolveActivePlayerSkillProgressionAward, resolveCombatSkill, type SkillProgressionAward } from '../rpg/CombatSkillProgression'
import { EQUIPMENT_CATEGORIES, equipmentSections, type EquipmentCategory } from '../rpg/EquipmentCatalog'
import { compareEquipment, equipmentDetails, equipmentTraits } from '../rpg/EquipmentComparison'
import { compareMounts, mountComparisonText, mountDetails, mountTraits } from '../rpg/MountComparison'
import { SkillManager, syncPlayerSkillCombatLevels } from '../rpg/SkillManager'
import { defaultRangerMeleeWeaponId, T4_RANGER_BOW_RANGED_ID, WEAPONS } from '../rpg/WeaponDatabase'
import { ArmyCommandUI } from '../ui/ArmyCommandUI'
import { CareerDuelHUD } from '../ui/CareerDuelHUD'
import { appendCareerPromotionCards, appendT4PromotionCards, careerClassConfirmation } from '../ui/CareerPromotionUI'
import { CareerRaceHUD } from '../ui/CareerRaceHUD'
import { registerTownCombatDisplayName } from '../ui/CombatTargetDisplayName'
import { CombatTargetHud } from '../ui/CombatTargetHud'
import { CompassUI } from '../ui/CompassUI'
import { FourGateDefenseHUD } from '../ui/FourGateDefenseHUD'
import type { FourGateHudSource } from '../career/FourGateDefenseHudModel'
import { DamageNumbers } from '../ui/DamageNumbers'
import { EquipmentUI } from '../ui/EquipmentUI'
import { HpBar } from '../ui/HpBar'
import { MountVitalHud } from '../ui/VitalHud'
import { QuiverUI } from '../ui/QuiverUI'
import { StaminaBar } from '../ui/StaminaBar'
import { personalUnitDisplayName } from '../ui/UnitDisplayName'
import { WeaponWheelUI } from '../ui/WeaponWheelUI'
import { registerTextureRenderer } from '../world/RuntimeGltfLoader'
import { ArrowProjectile, createProjectileWarmupGroup } from '../world/ArrowProjectile'
import { Lod2EquipmentBatcher, type Lod2SyncTiming } from '../world/Lod2EquipmentBatcher'
import { ProjectileInstanceBatch } from '../world/ProjectileInstanceBatch'
import { BlackCatVisual, FELINE_MOUNT_VARIANTS } from '../world/BlackCatVisual'
import { CorgiVisual } from '../world/CorgiVisual'
import { resolveStructureAttackerFaction, type DamageableObstacle } from '../world/DamageableObstacle'
import { eagleLandingFootprint } from '../world/EagleLanding'
import { isEagleLandingClearOfMounts } from '../world/EagleLandingOccupants'
import { EagleLandingQueue } from '../world/EagleLandingQueue'
import { HERO_ASSETS, type HeroAssetId } from '../world/HeroAssetCatalog'
import { preloadHighTierEquipment, prepareByzantineEquipment } from '../world/HighTierEquipment'
import { HorseAssetRegistry, horseVariantForStableKey } from '../world/HorseAssetRegistry'
import { CIVILIAN_HUMANOID_ASSETS, HumanoidAssetRegistry } from '../world/HumanoidAssetRegistry'
import { preloadMakiRangerBow } from '../world/MakiRangerEquipment'
import { felineVariantFromMountId, Mount, MountType } from '../world/Mount'
import { LiveActorIndex } from '../world/LiveActorRegistry'
import { AIType, Faction, NPC } from '../world/NPC'
import { gameplayNpcSpawns, trackNpcSpawn, type NpcSpawnBatch } from '../world/NpcSpawnScheduler'
import { obstacleTopologyRevision } from '../world/ObstacleTopology'
import { OcclusionHorizon } from '../world/OcclusionHorizon'
import { preloadPaladinEquipment } from '../world/PaladinEquipment'
import { SnowLeopardVisual } from '../world/SnowLeopardVisual'
import { SpatialGrid } from '../world/SpatialGrid'
import { getScenePlayableWorldBound, getTerrainHeight, resolveEntityCollision, setScenePlayableWorldBound, type ObstacleData } from '../world/Terrain'
import { XongkoroVisual } from '../world/XongkoroVisual'
import { preloadArchitectureStatues } from './architecture/TownArchitecture'
import { CivilianCommandSquadController } from './CivilianCommandSquadController'
import { EnemyEaglePatrolController } from './EnemyEaglePatrolController'
import { placePersonalMissionAtHR } from './PersonalSquadHomeReturn'
import { consumeCareerMissionReturnFlag, findMountParkingPoint, markCareerMissionReturnToSergeant, peekCareerMissionReturnFlag, planSergeantReturn, resolveNearestLegalPoint, resolveTownEntryFallbackPoint, sergeantReturnFromResidents, SergeantReturnIntent, settleCareerMissionReturn, type SergeantReturnPlan, type SergeantReturnPoint } from './SergeantReturn'
import { TOWN_NAVIGATION_BOUNDS, TOWN_PLAYABLE_WORLD_BOUND, townRetirementRallyTarget } from './TownBounds'
import { createTownCareerEquipmentUI } from './TownCareerEquipmentUI'
import { TownCavalryPatrolController } from './TownCavalryPatrolController'
import { selectTownCavalryReserve } from './TownCavalryReserve'
import { assignTownCivilianHomes, CIVILIAN_MOUNT_CLEARANCE, civilianBodyClear, civilianMountsClear, TownCivilianLife } from './TownCivilianLife'
import { townMeleeBuildingContact } from './TownCombat'
import { placeTownCenterServiceResidents, resolveTownCommanderPosition, shouldSpawnTownCommander, townCommanderHeroAsset, townCommanderSpec } from './TownCommander'
import { TOWN_COMMAND_RETURN_ID, TownCommandSquadController } from './TownCommandSquadController'
import { TownEagleGarrisonController } from './TownEagleGarrisonController'
import { TownEquipment } from './TownEquipment'
import { applyTownEquipmentRuntime, findTownNativeMount, registerTownNativeMount } from './TownEquipmentRuntime'
import { townDefenseThreatResponse, townExternalThreatAlertRange, townStationSpec } from './TownGarrison'
import { townConquestRoster } from './TownHRLayout'
import { TOWN_GATES, TOWN_LAYOUT_VERSION } from './TownLayout'
import { townMerchantLoadout } from './TownMerchantEquipment'
import { TownMissionBoard, type MissionBoardHost, type MissionBoardRequest } from './TownMissionBoard'
import { TownMissionCombat, type TownCombatResident as Resident } from './TownMissionCombat'
import { restoreMissionReturnResident, TownMissionSettlement } from './TownMissionSettlement'
import { restoreTownCasualties, TownResultSettlement } from './TownResultSettlement'
import { openDeploymentVisit } from './TownDeploymentVisit'
import { routeTownCombatEvent } from './TownCombatEventRouter'
import { applyTownSkillXp } from './TownSkillProgression'
import { isAutonomousTownGuard, isCommanderFourGateHallTrooper } from './TownNativeGuardIdentity'
import { TownOutskirtsWarfareController } from './TownOutskirtsWarfareController'
import { personalMemberLoadout, TownPersonalSquadController } from './TownPersonalSquadController'
import { preloadPersonalSquadMember } from '../career/PersonalSquadRuntime'
import { commitTownProfile, type TownProfileChange } from './TownProfileCommit'
import { TownProjectileObstacles } from './TownProjectileObstacles'
import { appendPersonalRecruitmentConfigurator } from './TownRecruitmentPanel'
import { createTierSeal } from '../ui/TierSeal'
import { warmTownRenderResources } from './TownRenderWarmup'
import { TownRetirementFinaleController } from './TownRetirementFinaleController'
import { TownRetirementMobilizationController } from './TownRetirementMobilizationController'
import { appendCommanderRetirementOption } from './TownRetirementUI'
import { deferTownResult, isCivilian, isTownProductOwned, productStatus, purchaseTownEquipment, purchaseTownMount, sellTownProduct, sellTownProducts, stableHorsePositions, TOWN_RESALE_PERCENT, TOWN_RULES, townActorHeroProfile, townCaptainProfile, TownEvent, townHoldingText, townMilitaryEquipment, townName, townOfficerPreload, townPlayerEntryPoint, townProductUnit, townResalePrice, townRoster, townSaleStatus, townShopProducts, townSitePoint, updateRangerMount, withTownCommandSquadRoster, type TownActorSpec, type TownResult } from './TownRules'
import { appendTownSaleDropdown } from './TownSaleUI'
import { updateTownEquipmentVisibleStatus } from './TownSquadEquipmentUI'
import { TownStoryController } from './TownStoryController'
import { TownCareerHUD, renderTownHint, type TownCareerHudBanner, type TownCareerHudSquad } from './TownCareerHUD'
import { TownTutorialController } from './TownTutorialController'
import { installTownStyles } from './TownUI'
import { townWartimeHostile } from './TownWartime'
import { TownWorld } from './TownWorld'
import { coopSession, type CoopSession } from '../coop/CoopLink'
import { announceCoopScene, coopGuestCareerStorage, coopGuestCharacterAssets, coopGuestOwnSquad, coopGuestPlayerSource, exitRelayedGuestToPage, isCoopGuestLaunch, leaveCoopGuestRoom, showCoopGuestEnd, type CoopPlayerSource } from '../coop/CoopLaunch'
import { setCoopBadgeHidden } from '../coop/CoopLobbyUI'
import { commitCoopRaceAward, parseCoopRaceAward } from '../coop/CoopRaceAward'
import { formatCoopTownResultNotice, parseCoopTownResult } from '../coop/CoopTownResult'
import type { CombatDamageContext } from '../combat/CombatAttribution'
import { CoopGuestMission, CoopHostMission, separateLocalPlayerFromPeers, type CoopGamePort } from '../coop/CoopMission'
import { coopSiegePlacement } from '../coop/CoopSiegeMirror'
import { CommandRelayGuest, CommandRelayHost, RelayedFormationController, type RelayFinaleHud, type RelayMissionBanner, type RelayMissionResult, type RelayPlayerState } from './TownCommandRelay'
import { getActiveWorkerSession, isWorkerBattleActive, shouldLaunchWorkerBattle, WORKER_RETIREMENT_BETRAYAL_NOTICE_KEY } from '../worker/WorkerBattleState'
import type { TownSiegeRampId } from '../campaign/MobileSiegeRampPolicy'
import { measureGpuRender } from '../debug/HeroBenchmarkRenderMetrics'
import { countSkinnedMeshes, RenderSubmitProbe } from '../debug/RenderSubmitProbe'
import { setDevCareerSaveTelemetrySink, TownDevProfiler } from '../debug/TownDevProfiler'
import { setAllegianceRimTownAllied } from '../rendering/AllegianceRimLight'
import { appendCombatPresentationToggles } from '../ui/CombatPresentationToggles'
import { retainCorpsesWhile } from '../world/DeathFade'

let sound: SoundManager
/** Room around a body's position that must be covered before it counts as hidden: a mounted man with his weapon up. */
const HIDDEN_BODY_RADIUS = 2.5
const HIDDEN_BODY_HEIGHT = 4.2
const COOP_GUEST_SERVICE_IDS = ['merchant', 'hr-officer', 'captain', 'commander', 'ranger', 'cat', 'eagle-trainer'] as const
interface Shot { arrow: ArrowProjectile; readonly training: boolean; readonly player: boolean; readonly source?: NPC; readonly sourceRef?: CombatActorRef; age: number; maxLifetimeSeconds?: number }
const NAMES: Record<string, string> = { captain: '騎兵隊長', commander: '指揮官', deployment: '士官長', merchant: '武器店主', ranger: '遊俠 Shadow Warden', cat: '黑貓店主', civilian: '平民 Civilian', 'hr-officer': '人力資源官 HR Officer', 'eagle-trainer': '巨鷹馴養師' }

/** The stable horse index in a co-op borrowed-mount key (`stable:<index>`), or -1. */
function stableIndex(key: string | null | undefined): number {
  const index = key?.startsWith('stable:') ? Number(key.slice('stable:'.length)) : -1
  return Number.isInteger(index) && index >= 0 ? index : -1
}

/** Events already shown by hit feel and feedback; each emitted event is a fresh object owned by one scene. */
const presentedCombatEvents = new WeakSet<CombatEvent>()

/** Resolve Town scene context, preserving the opposing enemy town when building a Worker guest mirror from a stripped peace save. */
function resolveWorkerAwareTownSceneContext(profile: Pick<CareerProfile, 'faction' | 'activeMission'>) {
  const base = resolveCareerTownSceneContext(profile)
  if (!isWorkerBattleActive()) return base
  const worldFaction = getActiveWorkerSession()?.townWorldFaction
  if (!worldFaction || worldFaction === base.worldFaction) return base
  return {
    ...base,
    worldFaction,
    residentFaction: worldFaction,
  }
}

export class TownScene {
  private eagleGarrison?: TownEagleGarrisonController
  private readonly eagleLandingQueue = new EagleLandingQueue()
  /**
   * HR private eagles queue among themselves, apart from the Town air force. Both queues
   * only serialize pads that share airspace; the live column check covers every eagle.
   */
  private readonly privateEagleLandingQueue = new EagleLandingQueue()
  private garrisonRestored = false
  private readonly aerialView = new AerialViewPolicy()
  private readonly weaponWheel = new WeaponWheel()
  private readonly weaponWheelUI = new WeaponWheelUI()
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, .1, 400)
  readonly renderer: THREE.WebGLRenderer
  readonly event: TownEvent
  private readonly residentRoster: ReturnType<typeof careerTownSceneRoster>
  readonly world: TownWorld
  player!: Player
  readonly residents: Resident[] = []
  readonly mounts: Mount[] = []
  readonly stableHorses: Mount[] = []
  private readonly serviceMarkers = new Map<string, THREE.Sprite>()
  cat!: Mount
  readonly inventory: TownEquipment
  private readonly input = new PlayerInput()
  private orbit!: ThirdPersonCamera
  private compass?: CompassUI
  private spectator: SpectatorCameraController | null = null
  private readonly combatMountGrid = new SpatialGrid<Mount>(8)
  private readonly combatMountSeen = new Set<Mount>()
  private readonly combatMounts: Mount[] = []
  private readonly meleeMountCandidates: Mount[] = []
  private readonly temporaryMounts = new TemporaryBattlefieldMounts()
  private nearbyTemporaryMount: Mount | null = null
  private readonly grid = new SpatialGrid<NPC>(4)
  private readonly neighbors: NPC[] = []
  private nextTrainingSound = 0
  private readonly previousControls = document.getElementById('controls-hint')!.textContent
  private npcObstacleRevision = -1
  private npcObstacles: ObstacleData[] = []
  private readonly navigation = new NavigationWorld(TOWN_NAVIGATION_BOUNDS)
  private readonly combatTargetHud = new CombatTargetHud()
  private mountVital?: MountVitalHud
  private readonly hp = new HpBar()
  /** LAN co-op: the host bridge, or this page's mirror of the host's Town. */
  private coopHost?: CoopHostMission
  private coopGuest?: CoopGuestMission
  private readonly coopGuestNpcs: NPC[] = []
  private readonly lod2EquipmentBatcher = new Lod2EquipmentBatcher(this.scene)
  private readonly lod2BatchActors: NPC[] = []
  /** Co-op guest: the guest's own character profile (in memory); the host's profile still builds the Town. */
  private coopPlayerSource: CoopPlayerSource | null
  private get playerProfile(): CareerProfile { return this.coopPlayerSource?.read() ?? this.profile }
  private commitPlayerProfile(next: CareerProfile): boolean { return this.coopPlayerSource ? this.coopPlayerSource.commit(next) : this.commit(next) }
  private readonly coopGuestMounts: Mount[] = []
  /** Guest: a local stable/field horse it rode; shown and synced as its own mount. */
  private coopBorrowedMount: Mount | null = null
  /** Host: the stable horses guests took; they leave this scene while each guest's proxy shows its horse. */
  private readonly coopLentHorses = new Set<Mount>()
  /** Guest: stable horses another guest has taken; this page cannot take them too. */
  private readonly coopTakenHorses = new Set<Mount>()
  private coopRaceStatusTimer = 0
  /** Guest: the host's Town is hostile; every service is closed. */
  private coopHostHostile = false
  /** Guest with its own Career save: services commit there, character-only (never the host's world). */
  private coopOwnSave = false
  /** The guest's own career is this tab's co-op character, not a Career save: kept for this co-op only. */
  private coopSessionCareer = false
  /** Guest: its own arrows in the host's Town; hits are forwarded like its melee. */
  private readonly coopGuestArrows: ArrowProjectile[] = []
  /** Purely visual co-op arrows (host/partner shots on guest, guest shots on host). */
  private readonly coopVisualArrows: ArrowProjectile[] = []
  /** Host-authoritative Town services currently available to connected guests. */
  private coopHostServices = new Set<string>()
  /**
   * Guest: the host is in a scene without co-op (Career tutorial). The Town is at peace and the guest's
   * services run on its own save; service residents the host never mirrored stand in from this page.
   */
  private coopHostAway = false
  /** Guest while the host is away: this page's own service residents put back on screen, standing idle. */
  private readonly coopAwayStandIns = new Map<string, NPC | Mount>()
  private coopGuestRaceText = ''
  private readonly coopUnsubscribe: Array<() => void> = []
  private readonly stamina = new StaminaBar()
  private readonly quiver = new QuiverUI()
  private readonly equipment = new EquipmentUI()
  private readonly skills = new SkillManager()
  private readonly listeners = new AbortController()
  private readonly careerHud = new TownCareerHUD()
  private readonly hud = this.careerHud.element
  private readonly duelHud = new CareerDuelHUD()
  private readonly duelGuide = new MissionGuide('career-duel-guide')
  private readonly captainPatrolGuide = new MissionGuide('career-captain-patrol-guide')
  private readonly retirementGuide = new MissionGuide('career-retirement-guide')
  private retirementDepartureApplied = false
  private retirementMobilization?: TownRetirementMobilizationController
  private retirementFinale?: TownRetirementFinaleController
  private readonly hint = document.createElement('div')
  private readonly pointerPrompt = document.createElement('div')
  private panel: HTMLDivElement | null = null
  private target: string | null = null
  private shots: Shot[] = []
  private readonly projectileAdmission = new ProjectileAdmission(100, 60)
  get projectileDiagnostics() { return { activeShots: this.shots.length, ...this.projectileAdmission.snapshot() } }
  private readonly shotContacts = new ProjectileContactQuery()
  private readonly projectileObstacles = new TownProjectileObstacles()
  private raf = 0
  private last = performance.now()
  private elapsed = 0
  private disposed = false
  private readonly devProfiler = import.meta.env.DEV ? new TownDevProfiler() : null
  private readonly renderProbe = import.meta.env.DEV ? new RenderSubmitProbe() : null
  private promotionAttempt: object | null = null
  private promotionPreviewCleanup?: () => void
  private restoringAerialState = true
  private result: TownResult | null = null
  chargeSpeakerId: string | null = null
  private readonly damageNumbers = new DamageNumbers()
  /** Presentation only: hit-stop and shake for the player's own exchanges. */
  private combatFeel?: CombatFeelDirector
  /** Presentation only: impact particles, tiered numbers, hit marker, hurt flash, combat audio and music. */
  private combatFeedback?: CombatFeedbackDirector
  private readonly feedbackNpcs = new LiveActorIndex(NPC.live, npc => npc.combatantId)
  private readonly feedbackMounts = new LiveActorIndex(Mount.live, mount => mount.group.uuid)
  private readonly feedbackObjects = new Map<string, THREE.Object3D | null>()
  private feedbackHostiles = 0
  /** Open ground the player walks on: snow in a Viking town, packed earth and grass otherwise. */
  private feedbackGround: FootstepSurface = 'grass'
  private readonly feedbackFooting: PlayerFooting = { position: new THREE.Vector3(), onFoot: false, surface: 'grass' }
  private feedbackHostileTimer = 0
  private readonly ambient = new TownAmbientDialogue()
  private civilianLife = new TownCivilianLife()
  private readonly ambientLabel = document.createElement('div')
  private ambientUntil = 0
  private ambientActor: NPC | null = null
  private readonly previousTip = new THREE.Vector3()
  private hasPreviousTip = false
  private notice = ''
  private store = new CareerProfileStore()
  private tutorial?: TownTutorialController
  private story?: TownStoryController
  private readonly careerSkillSave = this.createCareerSkillSaveScheduler()
  private mission!: BanditMissionController
  private duel!: CareerDuelController
  private defense!: CommanderTownMissionController | CommanderFourGateDefenseController
  private careerMounts!: CareerMountController
  private missionSettlement!: TownMissionSettlement
  private readonly townResult = this.createTownResultSettlement()
  private createTownResultSettlement(): TownResultSettlement {
    return new TownResultSettlement({
      read: () => this.profile, commit: profile => this.commit(profile),
      announce: outcome => { if (this.coopHost) coopSession().send({ t: 'townResult', outcome }) },
      dispose: () => this.dispose(), restart: (profile, reason) => this.onRestart(profile, reason),
    })
  }
  private patrol!: TownCavalryPatrolController
  private squadRefitSafety = new SquadRefitSafety()
  private townCommand?: TownCommandSquadController
  private civilianCommand?: CivilianCommandSquadController
  private race?: CareerRaceController
  private readonly raceGuide = new MissionGuide('career-race-guide')
  private readonly raceHud = new CareerRaceHUD()
  private fourGateHud?: FourGateDefenseHUD
  private fourGateHudElapsed = Infinity
  private commandRosterElapsed = Infinity
  /** Set only when this scene simulates in a worker for another page, or draws for one (see startCommandRelay). */
  private commandRelay?: CommandRelayHost
  private relayedArmy?: CommandRelayGuest
  private commandRosterMissionId?: string
  private raceClockDt = 0
  private readonly preparationClock = new ActiveMissionClock()
  private readonly devSkipPreparation = import.meta.env.DEV && new URLSearchParams(location.search).has('skipprep')
  private captainPatrol?: CaptainPatrolCommandController
  private readonly commandActors: NPC[] = []
  private readonly commandActorsSeen = new Set<NPC>()
  private missionCombat!: TownMissionCombat
  private privateEaglePads?: EaglePadReservations
  private personalSquad?: TownPersonalSquadController
  private personalCommands?: ArmyCommandController
  private commandSelectionMarker?: ArmyCommandSelectionMarker
  private personalSaveElapsed = 0
  private personalCriticalState = ''
  private readonly siegeHitTargets = new Set<DamageableObstacle>()
  private readonly siegeHitRadius = new WeakMap<DamageableObstacle, number>()
  private readonly siegeRaycaster = new THREE.Raycaster()
  private readonly siegeRayHits: THREE.Intersection[] = []
  private readonly siegeRayDir = new THREE.Vector3()
  private readonly commandActorsScratch: NPC[] = []
  private activeShot: Shot | null = null
  private shotRuntimeActorsFlag = false
  private shotExternalDefenders: readonly NPC[] = []
  private readonly acceptsShotTarget = (target: Player | NPC | Mount): boolean => {
    const s = this.activeShot!
    const runtimeActors = this.shotRuntimeActorsFlag
    if (target === this.player) return !target.dead && (!runtimeActors || (!s.player && (!s.source || s.source.hostileToPlayer)))
    if (target instanceof NPC && this.isCoopPartner(target)) return !target.dead && (!runtimeActors || Boolean(s.source && townWartimeHostile(s.source, target)))
    if (target instanceof Mount && (target.disposed || target.riderNpc === s.source || target.riderPlayer === this.player && s.player)) return false
    if (target.dead) return false
    if (runtimeActors && target instanceof NPC && !s.player && !s.source) return false
    return !runtimeActors || !(target instanceof Mount
      ? !this.canHitTownMount(target, s.source)
      : target instanceof NPC && (s.player
        ? this.isProtectedTownAlly(target)
        : !s.source || !townWartimeHostile(s.source, target)))
  }
  private readonly cameraFrustum = new THREE.Frustum()
  private readonly projScreenMatrix = new THREE.Matrix4()
  private readonly frustumSphere = new THREE.Sphere()
  /** Bodies behind town walls and buildings are neither drawn nor posed, like bodies behind the camera. */
  private readonly horizon = new OcclusionHorizon()
  private horizonRevision = -1
  private readonly defenseTargetRosters = new WeakMap<NonNullable<CareerProfile['activeMission']>, ReadonlySet<string>>()
  private personalCommandUI?: ArmyCommandUI
  private personalFormation?: FormationController
  private enemyEaglePatrol?: EnemyEaglePatrolController
  private outskirts?: TownOutskirtsWarfareController
  private missionResultOpen = false
  private pauseMenuOpen = false
  /** The Sergeant's mission board and the tab/1v1 selections it keeps between openings. */
  private readonly missionBoard = new TownMissionBoard(this.missionBoardHost())
  private careerCommandCue: AudioCommand | null = null
  private ambientDefeatShown = false
  private townRefitOnReturn = false
  private residentReturnPending = false
  private get fourGateCombatHeld(): boolean {
    return this.profile.activeMission?.kind === 'commander-four-gate-defense'
      && (!(this.defense instanceof CommanderFourGateDefenseController) || !this.defense.combatEnabled)
  }
  private get sceneContext() { return resolveWorkerAwareTownSceneContext(this.profile) }
  private pointerWasLocked = false
  private careerSaveFailures = 0
  private spawnErrorShown = false
  /** A saved race whose racer could not be deployed while loading; the first frame offers its no-result cancel. */
  private raceDeployFailedOnLoad = false
  private residentSpawnBatch?: NpcSpawnBatch
  private commanderReturnPending = false
  private get deploymentReady(): boolean {
    return townDeploymentReady({ mission: this.mission, defense: this.defense, personalSquad: this.personalSquad, activeMission: this.profile.activeMission })
  }
  private get deploymentFailed(): boolean {
    return [...(this.mission?.spawnBatches ?? []), ...(this.defense?.spawnBatches ?? []), ...(this.outskirts?.batches ?? []), ...(this.enemyEaglePatrol?.batches ?? [])]
      .some(batch => batch.status === 'failed') || Boolean(this.personalSquad?.error)
  }

  static async create(container: HTMLElement, profile: CareerProfile, onCampaign: (config?: CareerCombatLaunch) => void, onRestart: (p: CareerProfile, reason?: 'death-return') => void, onHome: () => void, progress: (text: string) => void = () => {}, onTutorialLaunch?: (stage: 'recruit' | 'captain', replay?: boolean) => boolean): Promise<TownScene> {
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    registerTextureRenderer(renderer)
    try {
      progress('載入人物、坐騎與動畫…')
      const playerHero = resolveCareerHeroAsset(profile)
      // Co-op guest: its own character (from its own save) walks in the host's Town.
      const coopCharacter = coopGuestCharacterAssets()
      // Its own squad joins Town missions too, mirrored from the host: load those bodies, gear and mounts here as well.
      const coopSquad = coopCharacter ? coopGuestOwnSquad() : []
      const coopPreload = coopCharacter ? [...(coopCharacter.hero ? [HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[coopCharacter.hero].descriptor)] : []),
        prepareByzantineEquipment(coopCharacter.equipmentIds),
        ...coopSquad.map(member => preloadPersonalSquadMember(member, member.characterFaction)),
        ...(coopSquad.some(member => member.equipment.mount === 'armored-horse') ? [HorseAssetRegistry.preloadArmored(renderer)] : [])] : []
      const sceneContext = resolveWorkerAwareTownSceneContext(profile)
      // Veteran VI includes the opposing native population and may borrow home
      // residents. Resolve their actual civilian styles before queued spawning.
      const civilianFactions = new Set(careerTownSceneRoster(profile, undefined, sceneContext).filter(entry => isCivilian(entry.spec.role)).map(entry =>
        sceneContext.missionOnlyResidents && !entry.borrowed ? sceneContext.worldFaction : sceneContext.residentFaction))
      const commanderHero = shouldSpawnTownCommander(profile) ? townCommanderHeroAsset(sceneContext.residentFaction) : null
      const formerCommanderHero = profile.activeMission?.kind === 'commander-decapitation'
        || (isWorkerBattleActive() && getActiveWorkerSession()?.townMissionKind === 'commander-decapitation')
        ? townCommanderHeroAsset(profile.faction) : null
      // Every hero body the siege troops may wear (crews, heavy cavalry, garrison, hall) is resident before they queue.
      const siegeHeroes = profile.activeMission?.kind === 'commander-four-gate-defense'
        ? commanderFourGateHeroAssetIds(profile.activeMission.id).map(id => HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[id].descriptor)) : []
      const personalHeroes = new Set((profile.personalSquad?.members ?? []).flatMap(member => {
        const hero = personalMemberLoadout(member, profile.faction).hero
        return hero ? [hero.visualAssetId] : []
      }))
      // Town residents, missions, the stable and saved riders can field any feline; constructing one is synchronous.
      const felineVariants = FELINE_MOUNT_VARIANTS
      // Deployment and Patrol officers are elite heroes: their bodies and Byzantine gear must exist before any resident spawns.
      const officers = [...new Set([sceneContext.residentFaction, sceneContext.worldFaction])].map(townOfficerPreload)
      await Promise.all([...siegeHeroes, ...officers.flatMap(officer => officer.heroAssets.map(id => HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[id].descriptor))), prepareByzantineEquipment([...officers.flatMap(officer => officer.equipmentIds), profile.equipment?.melee, profile.equipment?.shield, ...(profile.personalSquad?.members ?? []).flatMap(member => { const { loadout } = personalMemberLoadout(member, profile.faction); return [loadout.meleeWeaponId, loadout.shieldId] })]), preloadPaladinEquipment(), preloadHighTierEquipment(), HumanoidAssetRegistry.preload(), ...[...civilianFactions].map(faction => HumanoidAssetRegistry.preloadAsset(CIVILIAN_HUMANOID_ASSETS[faction])), HorseAssetRegistry.preload(renderer), ...(sceneContext.worldFaction === 'roman' ? [HorseAssetRegistry.preloadArmored(renderer)] : []), BlackCatVisual.preloadVariants(felineVariants), CorgiVisual.preload(), SnowLeopardVisual.preload(), XongkoroVisual.preload(), preloadArchitectureStatues(), HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[townCaptainProfile(sceneContext.residentFaction).visualAssetId].descriptor), HumanoidAssetRegistry.preloadAsset(HERO_ASSETS['maki-archer-t4'].descriptor), preloadMakiRangerBow(), HumanoidAssetRegistry.preloadAsset(HERO_ASSETS['viking-hero-t4'].descriptor), HumanoidAssetRegistry.preloadAsset(HERO_ASSETS['roman-hero-t4'].descriptor), ...(commanderHero && commanderHero !== playerHero ? [HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[commanderHero].descriptor)] : []), ...(formerCommanderHero && formerCommanderHero !== playerHero && formerCommanderHero !== commanderHero ? [HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[formerCommanderHero].descriptor)] : []), ...(playerHero ? [HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[playerHero].descriptor)] : []), ...[...personalHeroes].filter(id => id !== playerHero && id !== commanderHero && id !== formerCommanderHero).map(id => HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[id].descriptor))])
      await Promise.all(coopPreload)
      progress('建立村莊與營地…')
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const town = new TownScene(container, renderer, profile, onCampaign, onRestart, onHome, onTutorialLaunch)
      try { await town.initialize(progress); return town } catch (error) { town.dispose(); throw error }
    } catch (error) { renderer.dispose(); throw error }
  }
  private constructor(container: HTMLElement, renderer: THREE.WebGLRenderer, public profile: CareerProfile, private readonly onCampaign: (config?: CareerCombatLaunch) => void, private readonly onRestart: (p: CareerProfile, reason?: 'death-return') => void, private readonly onHome: () => void, private readonly onTutorialLaunch?: (stage: 'recruit' | 'captain', replay?: boolean) => boolean) {

    installTownStyles()
    sound ??= new SoundManager()
    sound.cancelCareerAudio()
    this.renderer = renderer; configureSceneRenderer(renderer, { maxPixelRatio: GAMEPLAY_SCENE_MAX_PIXEL_RATIO }); container.appendChild(renderer.domElement)
    // LOD1 humanoids draw their LOD2 mesh (same skeleton and pose, proven in Lod1ShadowProxy) into the shadow map.
    installShadowCasterCulling(renderer, visit => {
      for (const r of this.residents ?? []) visit(r.npc.group, r.npc.currentLod, r.npc.characterVisualGroup)
      for (const npc of this.mission?.fieldNpcs ?? []) visit(npc.group, npc.currentLod, npc.characterVisualGroup)
      for (const npc of this.mission?.ambientBandits ?? []) visit(npc.group, npc.currentLod, npc.characterVisualGroup)
      for (const npc of this.defense?.fieldNpcs ?? []) visit(npc.group, npc.currentLod, npc.characterVisualGroup)
      for (const npc of this.defense?.waitingEnemies ?? []) visit(npc.group, npc.currentLod, npc.characterVisualGroup)
      for (const npc of this.duel?.fieldNpcs ?? []) visit(npc.group, npc.currentLod, npc.characterVisualGroup)
      for (const npc of this.race?.actors ?? []) visit(npc.group, npc.currentLod, npc.characterVisualGroup)
      for (const npc of this.outskirts?.actors ?? []) visit(npc.group, npc.currentLod, npc.characterVisualGroup)
      for (const npc of this.enemyEaglePatrol?.actors ?? []) visit(npc.group, npc.currentLod, npc.characterVisualGroup)
      for (const npc of this.personalSquad?.actors ?? []) visit(npc.group, npc.currentLod, npc.characterVisualGroup)
      for (const npc of this.coopGuestNpcs) visit(npc.group, npc.currentLod, npc.characterVisualGroup)
      for (const mount of this.combatMounts) visit(mount.group, mount.currentLod)
      for (const mount of this.mounts) visit(mount.group, mount.currentLod)
      for (const mount of this.coopGuestMounts) visit(mount.group, mount.currentLod)
    })
    const context = this.sceneContext
    this.world = new TownWorld(context.worldFaction, this.scene, context.worldOwnerAllegiance,
      { fourGateSiege: profile.activeMission?.kind === 'commander-four-gate-defense' })
    this.navigation.setTownRamparts(this.world.fortifications.rampartLayout)
    this.navigation.townNav!.setSiegeGates(this.world.gates)
    this.navigation.townNav!.setWatchtower(this.world.commandWatchtower)
    const population = townConquestRoster(this.world.hr, withTownCommandSquadRoster(context.residentFaction, townRoster()), this.world.eagleTraining, this.world.eagleGarrison)
    placeTownCenterServiceResidents(population, role => this.world.serviceStation(role))
    if (shouldSpawnTownCommander(profile)) {
      this.navigation.sync(this.world.obstacles)
      population.push(townCommanderSpec(resolveTownCommanderPosition(this.world.serviceStation('commander'), this.navigation, population)))
    }
    this.navigation.sync(this.world.obstacles)
    const siege = profile.activeMission?.kind === 'commander-four-gate-defense' ? profile.activeMission : undefined
    if (!siege) assignTownCivilianHomes(population, this.world.airspaceObstacles, this.navigation)
    const residents = siege ? fourGateScenePopulation(siege.id, population, this.world) : population
    this.residentRoster = careerTownSceneRoster(profile, residents, context)
    const residentIds = new Set(this.residentRoster.map(entry => entry.spec.id))
    this.event = new TownEvent(context.missionOnlyResidents ? this.residentRoster.map(entry => entry.spec)
      : population.filter(spec => spec.role === 'cat' || residentIds.has(spec.id)))
    this.coopPlayerSource = isCoopGuestLaunch() ? coopGuestPlayerSource(profile) : null
    this.inventory = new TownEquipment(() => this.playerProfile, p => this.commitPlayerProfile(p))
    this.skills.setSkillState(this.playerProfile.skills ?? {})
    this.scene.userData.syncLod2EquipmentBatcher = (camera: THREE.Camera) => {
      this.lod2EquipmentBatcher.syncActors(camera, this.collectLiveSceneNpcs())
    }
  }

  private collectLiveSceneNpcs(): NPC[] {
    return NPC.live.collect(this.isLiveSceneNpc, this.lod2BatchActors)
  }
  private readonly isLiveSceneNpc = (npc: NPC): boolean => {
    if (!npc.group.visible || npc.group.parent === null) return false
    const visual = (npc as unknown as { characterVisualGroup?: { visible: boolean } }).characterVisualGroup
    return !(visual && !visual.visible && !npc.farCrowdDrawn) && this.isInScene(npc.group)
  }
  private isInScene(object: THREE.Object3D): boolean {
    for (let node: THREE.Object3D | null = object; node; node = node.parent) if (node === this.scene) return true
    return false
  }
  private async initialize(progress: (text: string) => void): Promise<void> {
    const { profile, renderer } = this
    const context = this.sceneContext
    const roster = this.residentRoster
    const yieldFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const catSpot = townSitePoint('stable', -3, 8)
    this.cat = new Mount(this.scene, MountType.BLACK_CAT, catSpot.x, catSpot.z); this.cat.group.rotation.y = catSpot.yaw; this.cat.reservedForTown = true; this.cat.catVisual?.setEquipmentVisible(true); this.mounts.push(this.cat)
    registerTownNativeMount(this.cat, `${context.worldFaction}/ranger/mount`)
    this.cat.group.visible = !context.missionOnlyResidents
    if (!context.missionOnlyResidents) {
      this.event.register('cat', this.cat)
      this.serviceMarkers.set('cat', this.world.addServiceMarker(this.cat.group, 2.15))
    }
    for (const stall of context.missionOnlyResidents ? [] : stableHorsePositions(context.worldFaction)) {
      const horse = new Mount(this.scene, stall.type, stall.x, stall.z, this.world.civicFloorY('stable'), stall.variant)
      horse.group.rotation.y = stall.yaw
      this.stableHorses.push(horse); this.mounts.push(horse)
    }
    await this.initializeResidents(roster, context, progress)
    this.patrol = new TownCavalryPatrolController(this.residents)
    const patrolBorrower = this.profile.activeMission
    const patrolOwned = new Set(patrolBorrower?.kind === 'commander-four-gate-defense'
      ? this.residents.filter(r => r.spec.duty === 'patrol').map(r => r.spec.id)
      : [...(patrolBorrower?.officialSquad?.actorIds ?? []), ...(patrolBorrower?.borrowedActorIds ?? []),
        ...(this.profile.townCommandSquad?.commandedActorIds ?? []), ...(this.profile.townCommandSquad?.refittingActorIds ?? []),
        ...Object.keys(this.profile.townCommandSquad?.nativeReturnStates ?? {})])
    this.patrol.restoreCheckpoint(this.profile.townPatrols?.[context.worldFaction], patrolOwned)
    this.eagleGarrison = new TownEagleGarrisonController(this.residents, this.eagleLandingQueue)
    this.eagleGarrison.setRecoveryAllowed(this.profile.activeMission?.kind !== 'commander-four-gate-defense')
    this.world.finalizeTrainingTargets()
    progress('預熱動畫、材質與陰影…')
    this.camera.position.set(0, 24, 42); this.camera.lookAt(0, 0, 0)
    for (const distance of [100, 35, 0]) {
      for (let i = 0; i < this.residents.length; i++) {
        this.residents[i].npc.updateTownPeace(.2, distance, Boolean(this.residents[i].target), true)
        if (i % 8 === 0) await yieldFrame()
      }
      for (const mount of this.mounts) { mount.setCameraDistance(distance); mount.horseVisual?.update(.016, distance) }
      this.scene.updateMatrixWorld(true)
      await renderer.compileAsync(this.scene, this.camera)
      renderer.render(this.scene, this.camera); await yieldFrame()
    }
    for (const resident of this.residents) { resident.npc.setTownPeaceful(); resident.npc.updateTownPeace(.2, resident.npc.group.position.distanceTo(this.camera.position), false, false) }
    progress('村莊準備完成，生成玩家…')
    const body = this.playerProfile
    this.player = new Player(this.scene, body.faction, resolveCareerHeroAsset(body), resolveCareerOrdinaryTier(body))
    this.bindBlockingProgression()
    this.player.setMaxHp(resolveCareerPlayerMaxHp(body, DEFAULT_PLAYER_MAX_HP), true)
    const missionReturn = this.settleCareerMissionReturnPlan()
    const missionReturnPlan = missionReturn?.status === 'placed' ? missionReturn : null
    // A blocked mission return never starts play on the ordinary entry: hold at the nearest verified point and keep retrying.
    const heldAt = missionReturn?.status === 'blocked' ? resolveNearestLegalPoint(townPlayerEntryPoint(), this.sergeantReturnOptions(false)) : null
    if (missionReturn?.status === 'blocked' && !heldAt) throw new Error('城裡暫時找不到落腳處，請稍後再試。')
    const townEntry = missionReturnPlan?.point ?? heldAt ?? townPlayerEntryPoint()
    const entryGround = missionReturnPlan?.point.y ?? heldAt?.y ?? getTerrainHeight(townEntry.x, townEntry.z)
    this.player.standOn(townEntry.x, entryGround, townEntry.z)
    this.player.group.rotation.y = townEntry.yaw
    this.player.faceDirection(Math.sin(townEntry.yaw), Math.cos(townEntry.yaw))
    this.orbit = new ThirdPersonCamera(this.camera, this.player)
    this.combatFeel = new CombatFeelDirector({
      addTrauma: amount => { if (!this.spectator) this.orbit.addTrauma(amount) },
      holdActor: (actorId, seconds) => this.holdActorForImpact(actorId, seconds),
      nudgeTarget: () => {},
    })
    // Town dead, peaceful or on a mission, stay on the field until a refit/restore revives them
    // (NPC.respawn / Mount.restoreForTown show the living actor again and clear the corpse).
    this.releaseCorpseRetention ??= retainCorpsesWhile(() => !this.disposed)
    this.combatFeedback ??= new CombatFeedbackDirector(this.scene, {
      locate: (id, out) => this.locateForFeedback(id, out),
      isMounted: id => id === PLAYER_ACTOR_ID ? this.player.isMounted : this.feedbackNpc(id)?.isMounted ?? false,
      lodOf: id => id.startsWith('mount:') ? this.mounts.find(mount => `mount:${mount.group.uuid}` === id)?.currentLod : this.feedbackNpc(id)?.currentLod,
      damageNumbers: this.damageNumbers,
      soundscape: () => sound?.combatSoundscape ?? null,
      reactiveBody: id => this.feedbackNpc(id),
      parryablePlayer: () => this.player,
    })
    // DEV-only QA handle (browser verification of buildings, entrances and damage); stripped from production.
    if (import.meta.env.DEV) {
      const scene = this
      Object.assign(window, { __townScene: { world: this.world, player: this.player, orbit: this.orbit, camera: this.camera, input: this.input, residents: this.residents, stableHorses: this.stableHorses,
        get personalSquad() { return scene.personalSquad }, get profile() { return scene.profile }, openRecruitmentPanel: () => scene.openRecruitmentPanel(),
        measureGpuRender: () => measureGpuRender(scene.renderer),
        /** Frozen/paired A/B of the LOD1 shadow proxy policy; production keeps it on. */
        setLod1ShadowProxy: (enabled: boolean) => setLod1ShadowProxyEnabled(scene.renderer, enabled),
        resetProfiler: () => {
          scene.devProfiler?.enableAndReset()
          scene.renderProbe?.attach(scene.renderer)
          scene.renderProbe?.beginFrame()
          setDevCareerSaveTelemetrySink(scene.devProfiler ? record => scene.devProfiler!.recordSave(record) : null)
        },
        readProfiler: () => scene.devProfiler?.readSummary() ?? null,
        readProfilerLeafSums: () => scene.devProfiler?.readLeafSums() ?? [],
        countSkinnedMeshes: () => countSkinnedMeshes(scene.scene),
        /** Real command/save/return paths for scripted browser QA. */
        get scene() { return scene } } })
    }
    this.navigation.sync(this.world.obstacles)
    this.outskirts = new TownOutskirtsWarfareController(this.scene, context.worldFaction,
      () => this.profile, this.world.obstacles, this.navigation, undefined, undefined,
      undefined, undefined,
      false,
      this.profile.activeMission?.kind === 'commander-four-gate-defense')
    this.outskirts.synchronizeRank()
    this.restoreOutskirtsCheckpoint()
    this.initializeEnemyEaglePatrol(context.worldFaction)
    this.townCommand = new TownCommandSquadController(this.residents, () => this.player, () => this.profile, p => this.commit(p),
      { sceneKey: context.worldFaction === this.profile.faction ? 'town-home' : `town-enemy:${context.worldFaction}`,
        canRefit: actors => !this.restoringAerialState && !this.commanderReturnPending
          && (this.residentSpawnBatch?.ready ?? true) && this.deploymentReady && !this.defense?.active
          && !this.profile.activeMission && !this.profile.activeOutpostMission && this.world.faction === this.profile.faction
          && this.canRefitSquad(actors, true),
        refitEngaged: resident => this.townRefitEngaged(resident.npc),
        canRefitNative: resident => resident.spec.eagle ? this.eagleGarrison?.canServiceRefit(resident.npc) ?? false
          : this.patrol!.canServiceRefit(resident.spec.id),
        beginNativeRefit: resident => {
          if (resident.spec.eagle) this.eagleGarrison!.requestServiceRefit(resident.npc)
          else this.patrol!.requestServiceRefit(resident.spec.id)
        },
        nativeRefitPending: resident => resident.spec.eagle ? this.eagleGarrison!.serviceRefitPending(resident.npc)
          : ['RETURN_TO_BARRACKS', 'REFIT'].includes(this.patrol!.returnStateFor(resident.spec.id) ?? ''),
        canClaimNative: resident => resident.spec.duty !== 'patrol' || this.patrol!.canClaimTownCommand(resident.spec.id),
        claimNative: resident => resident.spec.duty !== 'patrol' || this.patrol!.claimTownCommand(resident.spec.id),
        nativeReturnOnRelease: resident => resident.spec.duty === 'patrol' ? 'RETURN_TO_BARRACKS' : undefined,
        releaseNative: resident => { if (resident.spec.duty === 'patrol') this.patrol!.beginMissionReturn(resident.spec.id, true) },
        nativeReturnState: actorId => this.patrol!.returnStateFor(actorId) ?? undefined,
        restoreNativeReturn: (actorId, state) => this.patrol!.restoreMissionReturn(actorId, state, true),
      })
    if (profile.activeMission?.kind !== 'commander-four-gate-defense') this.townCommand.restore()
    this.captainPatrol = new CaptainPatrolCommandController(this.residents, this.patrol, () => this.player, () => this.profile, p => this.commit(p),
      { personalActors: () => this.personalSquad?.actors ?? [],
        resumeFormation: (npc, reference) => this.personalFormation?.joinCommand(npc, reference) ?? false,
        autoSave: false })
    this.initializePersonalSquad()
    this.personalCommandUI = new ArmyCommandUI(profile.faction, this.hud)
    this.personalFormation = new FormationController(this.scene, this.camera, this.commandActors, this.world.terrainMesh,
      this.world.obstacles, this.navigation, TOWN_NAVIGATION_BOUNDS)
    this.personalFormation.setBattleFormationLeader(() => this.player)
    this.personalCommands = new ArmyCommandController(this.commandActors, profile.faction, this.input, this.personalCommandUI,
      this.personalFormation, (order, target, formation) => this.onPlayerCommandIssued(order, target ?? 'all', formation),
      'attack', () => this.commandsEnabled(), this.inventory, 'squad', true, {
        enabled: () => this.personalCommandsEnabled(),
        issue: order => this.issuePartyOrder(order, 'squad:personal'),
      }, { enabled: () => this.commandsEnabled(), accepts: npc => this.isAuthorizedCommandActor(npc),
        beforeIssue: (order, target, participants, assignments) => this.preparePlayerCommand(order, target, participants, assignments),
        issue: (order, target) => this.issuePartyOrder(order, target) },
      () => this.commandHudRoster())
    // Service NPCs carry a persistent "?" sprite; lift the command marker above its top edge.
    this.commandSelectionMarker = new ArmyCommandSelectionMarker(this.scene, this.personalCommands, npc => {
      for (const sprite of this.serviceMarkers.values()) {
        if (sprite.parent === npc.group && sprite.visible) return sprite.position.y + sprite.scale.y / 2
      }
      return 0
    })
    const townGuidancePeaceful = (): boolean => !this.disposed && !this.player.dead && !this.event.hostile
      && canStartCareerTutorial(this.profile) && this.world.faction === this.profile.faction
    const townGuidanceBlocked = (): boolean => Boolean(this.panel || this.equipment.visible || this.result || this.missionResultOpen || this.spectator || this.spawnErrorShown)
    this.tutorial = new TownTutorialController({
      profile: () => this.profile, commit: next => this.commit(next),
      peaceful: townGuidancePeaceful,
      storyGuiding: () => Boolean(this.story?.guiding),
      blocked: () => Boolean(this.panel || this.equipment.visible || this.result || this.spectator || this.spawnErrorShown),
      playerPosition: () => this.player.combatPosition,
      playerHorse: () => this.player.currentMount?.type === MountType.HORSE,
      cameraYaw: () => this.orbit.cameraYaw,
      npcPosition: id => { const npc = this.residents.find(resident => resident.spec.id === id)?.npc; return npc && !npc.dead ? npc.combatPosition : null },
      tower: this.world.commandWatchtower, roster: () => this.commandHudRoster(),
      launch: (stage, replay) => {
        if (!canStartCareerTutorial(this.profile) || !this.careerSkillSave.flush()
          || !this.onTutorialLaunch?.(stage, replay)) return false
        // The route owner just saved a session against the latest profile. Disposal must retain it.
        const latest = this.store.loadChecked().profile
        if (latest && latest.tutorial?.careerId === this.profile.tutorial?.careerId) this.profile = latest
        this.dispose(); return true
      }, duel: () => this.acceptTutorialDuel(),
      closePanel: () => this.closePanel(),
      openRecruitmentPanel: () => this.openRecruitmentPanel(),
      openServices: id => { this.tutorialBypass = true; try { this.talk(id) } finally { this.tutorialBypass = false } },
      openPanel: (title, text) => this.openPanel(title, text),
    })
    this.story = new TownStoryController({
      profile: () => this.profile, commit: next => this.commit(next),
      peaceful: townGuidancePeaceful, blocked: townGuidanceBlocked,
      playerPosition: () => this.player.combatPosition, cameraYaw: () => this.orbit.cameraYaw,
      npcPosition: id => { const npc = this.residents.find(resident => resident.spec.id === id)?.npc; return npc && !npc.dead ? npc.combatPosition : null },
      serviceAvailable: id => this.serviceAvailable(id),
      raceHorseReady: () => Boolean(this.race?.canEnterStoryRace(this.profile)),
      tutorialOccupied: () => Boolean(this.tutorial?.occupiesGuidance()),
      acceptRace: () => this.acceptStoryRace(), acceptSpar: () => this.acceptStoryTrial(),
      closePanel: () => this.closePanel(),
      openServices: id => { this.tutorialBypass = true; try { this.talk(id) } finally { this.tutorialBypass = false } },
    })
    this.personalCommands.onAccepted = event => this.tutorial?.commandAccepted(event)
    this.personalCommandUI.setEnabled(this.commandsEnabled())
    // Enemy-territory field missions may reserve a Patrol officer instead of the
    // service Captain, or use only temporary officers. Recruit-party captain access
    // is unused there, but constructing the field controller must still succeed.
    const missionCaptain = (this.residents.find(resident => resident.spec.id === 'captain')
      ?? this.residents.find(resident => resident.npc.faction === Faction.TOWN)
      ?? this.residents[0]).npc
    this.mission = new BanditMissionController(this.scene, this.world, this.navigation, missionCaptain, this.residents, () => this.player, () => this.profile, p => this.commit(p), undefined, undefined, false)
    this.mission.personalActors = () => this.personalSquad?.actors ?? []
    this.mission.onBorrowMountedActor = actorId => { this.patrol.relinquish(actorId) }
    this.mission.onMarchStarted = () => this.playMissionVoice('follow')
    this.mission.onSweepCharge = () => sound.playCommanderCommand(this.profile.faction, 'charge')

    this.duel = new CareerDuelController(this.scene, this.world, this.navigation, this.residents, this.cat, () => this.player, () => this.profile, p => this.commit(p),
      undefined, request => this.createDuelOpponent(request), undefined, false)
    this.duel.resolvePlayerHomeMount = () => this.careerMounts?.activeMount ?? null
    this.duel.onMarchStarted = () => this.playMissionVoice('follow')
    this.duel.onReturnStarted = () => this.playMissionVoice('return')
    const missionActors = sceneCareerActorFactory(this.scene)
    this.defense = this.profile.activeMission?.kind === 'commander-four-gate-defense'
      ? new CommanderFourGateDefenseController(missionActors, this.residents, () => this.player, () => this.profile,
        p => this.commit(p), this.navigation, { world: this.world, createRamp: (...ramp) => new MobileSiegeRamp(this.scene, ...ramp),
          patrol: this.patrol, outskirts: this.outskirts,
          blockers: () => this.siegeMovementBlockers(),
          registerHit: ramp => {
            this.siegeHitTargets.add(ramp.damageable)
            // Conservative authored vehicle radius; cheap broad phase before precise part/wheel triangles.
            this.siegeHitRadius.set(ramp.damageable, Math.hypot(ramp.surface.length + ramp.surface.landing,
              ramp.surface.topY - ramp.surface.startY) + ramp.bridgeSurface.length + 8)
          },
          unregisterHit: ramp => { this.siegeHitTargets.delete(ramp.damageable) },
          formationNavigation: () => this.navigation, townCenterFloorY: this.world.civicFloorY('town-center'),
          prebuildAttackers: !isCoopGuestLaunch() }, undefined, false)
      : new CommanderTownMissionController(missionActors, this.residents, () => this.player, () => this.profile,
        p => this.commit(p), this.navigation, undefined, { obstacles: this.world.obstacles,
          otherThreats: () => [...this.mission.ambientBandits, ...(this.outskirts?.actors ?? []), ...(this.enemyEaglePatrol?.actors ?? [])]
            .filter(npc => !npc.dead && (npc.faction === Faction.ENEMY || npc.faction === Faction.BANDIT))
            .map(npc => ({ x: npc.combatPosition.x, z: npc.combatPosition.z, range: npc.maxRangedAttackDistance })) }, false)
    this.defense.personalActors = () => this.personalSquad?.actors ?? []
    this.releaseDefensePresentation = this.defense.events.subscribe(event => this.presentCombatEvent(event))
    this.civilianCommand = new CivilianCommandSquadController(this.residents, () => this.player, () => this.profile, p => this.commit(p, 'civilian-command'), {
      sceneKey: `town:${context.worldFaction}`, townFaction: context.worldFaction,
      refitSceneKey: context.worldFaction === this.profile.faction ? 'town-home' : `town-enemy:${context.worldFaction}`,
      canRefit: (actors, orders) => this.canRefitCivilians(actors, orders),
      hasMountedCivilianClearance: point => civilianBodyClear(point, this.world.airspaceObstacles),
      hasFootCivilianClearance: point => civilianBodyClear(point, this.world.airspaceObstacles, { radius: .42, height: 1.8 }),
      canPlaceMountedCivilian: (point, actorId) => this.canPlaceMountedCivilian(point, actorId),
      onClaim: npc => this.defense.claimCivilianCommand(npc),
      onRelease: npc => this.defense.returnCivilianCommand(npc),
    })
    this.defense.civilianCommandOwns = npc => Boolean(this.civilianCommand?.ownsPlayerCommand(npc) || this.civilianCommand?.ownsPeacefulTravel(npc))
    this.initializeCareerMounts()
    this.race = new CareerRaceController(missionActors, this.navigation, this.world.obstacles, this.residents,
      () => this.player, this.hp, this.careerMounts, () => this.profile, p => this.commit(p, this.player.dead && this.profile.activeRace && !p.activeRace ? 'grounded-return' : 'ordinary'))
    this.race.parkedBlockers = except => [...this.townReturnBlockers(except)]
    this.race.returnGroundHeight = (x, z) => this.sergeantReturnGroundHeight(x, z)
    this.race.spawnBlockers = rider => [
      ...(this.residents ?? []).filter(r => !r.npc.dead && r.npc !== rider).map(r => ({ x: r.npc.combatPosition.x, z: r.npc.combatPosition.z, radius: r.npc.mount ? 1.5 : .7 })),
      ...this.townParkedMountBlockers(null),
      ...(this.player && !this.player.dead ? [{ x: this.player.combatPosition.x, z: this.player.combatPosition.z, radius: this.player.currentMount ? 1.5 : .75 }] : []),
    ]
    this.missionCombat = new TownMissionCombat(
      { field: this.mission, duel: this.duel, defense: this.defense },
      {
        player: () => this.player,
        residents: this.residents, mounts: this.mounts, cameraPosition: this.camera.position, obstacles: this.world.obstacles,
        navigation: this.navigation, hp: this.hp, careerMounts: this.careerMounts, airspaceObstacles: this.world.airspaceObstacles,
        outskirts: () => this.outskirts,
        airPatrol: () => this.enemyEaglePatrol,
        personalSquad: () => this.personalSquad,
        patrol: () => this.patrol,
        raceActors: () => this.race?.actors ?? [],
        coopGuestSquads: () => this.coopHost?.guestSquadActors ?? [],
        raceMounts: () => this.race?.allMounts ?? [],
        onActorMoved: npc => this.race?.observeActorMovement(npc),
        commandActors: () => {
          const out = this.commandActorsScratch
          out.length = 0
          if (this.captainPatrol?.fieldNpcs) out.push(...this.captainPatrol.fieldNpcs)
          if (this.townCommand?.combatActors) out.push(...this.townCommand.combatActors)
          if (this.civilianCommand?.combatActors) out.push(...this.civilianCommand.combatActors)
          const authority = this.profile.activeMission?.officialSquad
          if (authority && !this.profile.activeMission?.result) {
            for (const npc of this.commandActors) {
              if (officialCommandIsPlayerControlled(authority, npc.combatantId) && this.isAuthorizedCommandActor(npc)) out.push(npc)
            }
          }
          return out
        },
        preparePeaceResidents: (excluded, dt) => {
          this.patrol.beginFrame(excluded, dt); this.townCommand?.beginFrame()
          if (this.retirementMobilization?.active) {
            this.grid.clear()
            for (const { npc } of this.residents) if (!npc.dead) this.grid.insert(npc)
          }
        },
        ownsPeacefulTravel: npc => this.retirementMobilization?.owns(npc) || this.civilianCommand?.ownsPeacefulTravel(npc) || this.townCommand?.ownsPeacefulTravel(npc) || this.patrol.returnStateFor(npc.combatantId) !== null && !this.patrol.combatEnabled(npc) && !this.captainPatrol?.owns(npc),
        peaceResident: (resident, dt) => this.updatePeace(resident, dt),
        updateEagleDuty: (npc, dt, combat) => this.updateEagleDuty(npc, dt, combat),
        updateCommandCue: () => this.updateCareerCommandCue(),
        clearCombatShots: () => this.clearMissionCombatShots(),
        hitNpc: (target, damage, method, source) => this.hitFieldNpc(target, damage, method, source),
        damagePlayer: (source, damage, method) => this.damagePlayerFromNpc(source, damage, method),
        coopPartners: () => this.coopPartners,
        singlePlayerRelay: () => Boolean(this.commandRelay),
        isInFrustum: (position, radius = 6) => this.isPointInFrustum(position, radius),
        isHidden: position => this.horizon.hides(position, HIDDEN_BODY_RADIUS, HIDDEN_BODY_HEIGHT),
        gateBreachedMask: () => {
          let mask = 0
          for (let i = 0; i < TOWN_GATES.length; i++) {
            if (this.world.gates.get(TOWN_GATES[i].id)?.state !== 'closed') mask |= (1 << i)
          }
          return mask
        },
        fireNpc: (origin, direction, kind, source, lifecycle) => this.fire(origin, direction, source.rangedProjectileSpeed, source.rangedDamage, false, false, kind, source, lifecycle),
        ...(import.meta.env.DEV && this.devProfiler ? { devProfiler: this.devProfiler } : {}),
      },
    )
    const town = this
    this.missionSettlement = new TownMissionSettlement(
      { read: () => this.profile, commit: (p, options) => this.commit(p, options) },
      { field: this.mission, duel: this.duel, defense: this.defense, patrol: this.captainPatrol },
      {
        residents: this.residents, cat: this.cat,
        releaseExternalThreat: npc => this.missionCombat.releaseExternalThreat(npc),
        beginPatrolMissionReturn: actorId => { this.patrol.beginMissionReturn(actorId) },
        beginEagleMissionReturn: actorId => { this.eagleGarrison?.beginRefit(actorId) },
        applyResidentReturn: () => {
          for (const resident of this.residents) if (resident.spec.role === 'civilian') this.civilianLife?.suspend(resident.spec.id)
          this.civilianCommand?.applySavedState(this.profile.civilianCommandSquad)
          this.residentReturnPending = false
        },
        preservesResident: npc => Boolean(this.townCommand?.owns(npc) || this.civilianCommand?.owns(npc)),
        world: this.world, navigation: this.navigation, inventory: this.inventory,
        get player() { return town.player },
        get orbit() { return town.orbit },
        resolveSergeantReturnPoint: () => this.resolveSergeantReturnPoint(),
        deferSergeantReturn: () => this.deferSergeantReturn(),
        clearCombatShots: () => this.clearMissionCombatShots(),
        restPlayer: options => this.restPlayerInTown(options),
        returnPersonalSquad: rebuild => this.personalSquad?.endMission(rebuild),
        restorePersonalSquad: saved => this.restorePersonalSquad(saved),
        restart: p => { this.missionResultOpen = false; if (this.commandRelay) return; const reason = this.player.dead ? 'death-return' : undefined; this.dispose(); this.onRestart(p, reason) },
      },
    )
    this.player.onPlayerDeath = () => this.enterMissionObserver()
    await this.restoreActiveCareerMission()
    this.race.restore()
    // A technical race deployment failure never blocks entering Town: the saved race stays intact and
    // the first frame offers its no-result cancel, the same one Esc offers after a live failure.
    try { await this.race.waitForDeployment() }
    catch (error) { console.error('Race deployment failed while loading Town', error); this.raceDeployFailedOnLoad = true }
    // Blocked: keep the saved race state and the one-shot flag untouched; the retry places everything legally.
    if (missionReturn?.status === 'blocked') this.deferSergeantReturn()
    else this.race.restorePlayer({ preservePlacement: Boolean(missionReturnPlan), dismount: missionReturnPlan?.dismount, mountPark: missionReturnPlan?.mountPark })
    if (missionReturnPlan) {
      this.player.syncMountTransform()
      this.orbit.setYaw(missionReturnPlan.point.yaw + Math.PI)
    }
    if (this.player.dead && this.profile.activeRace) this.enterMissionObserver()
    await this.waitForInitialMissionDeployment(progress)
    progress('預熱城外 Bandit…')
    const banditWarmupStarted = performance.now()
    for (const distance of [100, 35, 0]) {
      for (const bandit of this.mission.ambientBandits) bandit.updateTownPeace(.2, distance, false, false)
      this.scene.updateMatrixWorld(true)
      await renderer.compileAsync(this.scene, this.camera)
      await yieldFrame()
    }
    if (import.meta.env.DEV) console.info(`[CareerTownWarmup] ambient Bandit ${Math.round(performance.now() - banditWarmupStarted)}ms`)
    // Loading must not advance a restored fall or consume saved survival resources.
    if (this.profile.careerRetirement?.phase !== 'final-stand')
      this.player.update(.2, this.input, this.orbit.cameraYaw, this.orbit.getAimPoint(new THREE.Vector3()), this.player.currentMount?.isFlyingMount ? this.world.airspaceObstacles : this.world.obstacles, this.stamina, this.quiver, sound, this.inventory, this.skills.getRangedMultiplier(), this.deploymentReady && !this.fourGateCombatHeld)
    if (this.profile.careerRetirement?.phase === 'final-stand') {
      this.restoreRetirementPlayer()
      restoreCareerAerialState(this.player, this.careerMounts.activeMount, this.profile.playerAerialState, this.personalSquad?.sceneKey ?? 'town-home')
    }
    if (!this.spectator) this.orbit.update(this.input, 0.016, this.world?.obstacles ?? [])
    progress('預熱近、中、遠景與訓練投射物…')
    const projectiles = createProjectileWarmupGroup()
    this.scene.add(projectiles)
    try {
      await warmTownRenderResources(renderer, this.scene, this.camera, yieldFrame)
    } finally {
      // Projectile resources are shared with training and combat; do not dispose them.
      projectiles.removeFromParent()
    }
    renderer.render(this.scene, this.camera); await yieldFrame()
    this.input.clear()
    if (!context.missionOnlyResidents) this.event.complete()
    this.restoreEagleGarrison()
    if (this.profile.activeMission?.kind !== 'commander-four-gate-defense' || this.profile.activeMission.result) this.restoreTownCasualties()
    if (profile.activeMission?.kind !== 'commander-four-gate-defense') this.civilianCommand.restore()
    this.townCommand.resumeRefits()
    if (this.world.faction === this.profile.faction && !this.sceneContext.missionOnlyResidents) {
      this.retirementMobilization = new TownRetirementMobilizationController({
        residents: this.residents, read: () => this.profile,
        save: next => {
          next.skills = this.skills.skillState
          next.personalSquadRuntime = this.personalSquad?.checkpoint() ?? next.personalSquadRuntime
          next.playerAerialState = captureCareerAerialState(this.player, this.personalSquad?.sceneKey ?? 'town-home')
          if (!this.store.save(next)) { this.careerSaveFailures++; this.notice = '退役動員沒存好，還沒整補。'; return false }
          this.profile = next
          this.careerSkillSave.clearDirty()
          this.applyRetirementDeparture()
          return true
        },
        revoke: () => {
          this.personalCommands?.close()
          this.townCommand?.applySavedState(this.profile.townCommandSquad)
          this.civilianCommand?.applySavedState(this.profile.civilianCommandSquad)
          this.synchronizeCommandActors()
          this.notice = '城鎮指揮權已解除。你現在只能指揮私人部隊。\n私人隊長：廣場上的部隊全副武裝。長官……那不是歡送隊形。'
        },
        patrol: this.patrol, eagles: this.eagleGarrison!, navigation: this.navigation, obstacles: this.world.obstacles,
        nearby: npc => this.grid.getNearbyInto(npc.combatPosition, 10, this.neighbors),
      })
      if (!this.retirementMobilization.reconcile()) this.notice = '退役動員尚未完成，請稍後重試。'
      this.retirementFinale = new TownRetirementFinaleController({
        read: () => this.profile, publish: next => { this.profile = next },
        capture: next => this.captureRetirementResources(next),
        privateFightersAlive: () => (this.personalSquad?.defeatBlockingCombatants ?? 0) > 0,
        privateSquad: () => this.personalSquad?.hudMission,
        save: next => {
          if (!this.store.save(next)) { this.careerSaveFailures++; return false }
          this.careerSkillSave.cancel(); this.careerSkillSave.clearDirty()
          return true
        },
        residents: this.residents, mobilization: this.retirementMobilization, eagles: this.eagleGarrison!,
        betray: restored => {
          this.inventory.prepareForCombat()
          this.clearMissionCombatShots()
          this.target = null
          if (restored) {
            this.notice = '最後的退休命令 · 撐過最後一戰'
          } else if (!this.commandRelay && !this.coopGuest && typeof window !== 'undefined' && typeof Worker !== 'undefined' && !coopSession().role
            && shouldLaunchWorkerBattle({
              profile: this.profile,
              townEntry: true,
              search: window.location?.search ?? '',
              hasCoopLink: sessionStorage.getItem('sagaburst_coop_link') !== null,
              hasGuestLaunch: sessionStorage.getItem('sagaburst_coop_guest_launch') !== null,
              hasWindowCoop: Boolean((window as unknown as { sagaburstCoop?: unknown }).sagaburstCoop),
              supportsWorker: true,
            })) {
            try {
              sessionStorage.setItem(TOWN_ENTRY_KEY, '1')
              sessionStorage.setItem(WORKER_RETIREMENT_BETRAYAL_NOTICE_KEY, '1')
            } catch { /* ignore */ }
            this.dispose()
            window.location.reload()
          } else if (!this.commandRelay) {
            sound.playCommanderCommand(this.profile.faction, 'charge')
            this.openPanel('最後的退休命令', '城鎮隊長：奉城鎮議會命令！\n退役指揮官私帶武裝離城，意圖叛亂！\n全軍進攻，不留活口！\n\n私人隊長：他們早就決定了。\n這不是退休。這是清算。')
          }
        },
        complete: next => {
          if (this.commandRelay) {
            const raw = gameStorage().getItem(CAREER_STORAGE_KEY)
            if (raw) this.commandRelay.publishSave(raw, 'retirementComplete')
            return
          }
          this.dispose(); this.onRestart(next)
        },
        failed: message => { this.notice = message },
      })
      if (!this.retirementFinale.reconcile()) this.notice = '最後一戰的紀錄還沒讀回來，請重新載入。'
    }
    if (this.defense instanceof CommanderFourGateDefenseController && !this.profile.activeMission?.result) {
      this.defense.preparePlayerDeployment()
      this.defense.completeInitialDeployment()
    }
    this.hint.id = 'town-hint'
    this.pointerPrompt.id = 'town-pointer-prompt'; this.pointerPrompt.textContent = '點擊畫面進入遊戲'
    this.ambientLabel.className = 'town-ambient'; this.ambientLabel.hidden = true
    document.body.append(this.hud, this.hint, this.pointerPrompt, this.ambientLabel)
    this.syncFourGateHud(this.profile.activeMission?.kind === 'commander-four-gate-defense' && !this.coopGuest)
    this.compass = new CompassUI(this.camera, this.fourGateHud?.element ?? this.raceHud.element)
    if (!this.spectator) document.getElementById('controls-hint')!.textContent = 'E 交談 · Tab 背包 · 滾輪 換武器 · Shift 奔跑 · Esc 選單'
    const opts = { capture: true, signal: this.listeners.signal }
    document.addEventListener('visibilitychange', () => this.preparationClock.reset(), opts)
    window.addEventListener('blur', () => this.preparationClock.reset(), opts)
    window.addEventListener('focus', () => this.preparationClock.reset(), opts)
    window.addEventListener('keydown', e => this.key(e), opts)
    window.addEventListener('pagehide', () => {
      if (this.hasActiveCareerMission()) return
      this.careerSkillSave.flush()
      this.persistPersonalSquad(0, true)
      this.captainPatrol?.persist(true)
      this.race?.snapshot(); this.race?.persist()
      if (this.defense?.active && !this.defense.active.result) this.defense.persistRuntimeProgress(true, this.careerMounts.checkpoint())
      if (!this.defense?.active && !this.captainPatrol?.active && this.profile.activeMission
        && (this.profile.activeMission.kind === 'veteran-field' || this.profile.activeMission.officialSquad)
        && (!this.profile.activeMission.result || this.profile.activeMission.phase === 'RETURNING')) this.mission.persistRuntimeProgress(true)
    }, { signal: this.listeners.signal })
    for (const type of ['mousedown', 'mouseup', 'wheel'] as const) window.addEventListener(type, e => { if (this.panel || this.equipment.visible) { e.stopImmediatePropagation(); this.input.clear() } }, { ...opts, passive: false })
    renderer.domElement.addEventListener('click', () => { if (!this.panel && !this.equipment.visible) { if (!location.search.includes('nolock')) this.input.requestPointerLock(renderer.domElement); sound.unlockAudio() } }, { signal: this.listeners.signal })
    document.addEventListener('pointerlockchange', () => this.updatePointerPrompt(), { signal: this.listeners.signal })
    bindWindowResize(this.camera, renderer, this.listeners.signal)
    this.player.onFireArrow = e => this.fire(e.origin, e.direction, e.speed, e.damage, true, false, e.visualKind)
    if (profile.townEvent?.state === 'hostile') { this.inventory.restoreForHostile(); this.activateHostility(false); this.notice = '未結束的小鎮事件已恢復：全鎮仍在追擊。' }
    this.hp.setFill(this.player.hpRatio)
    this.updatePointerPrompt()
    if (!this.spectator) this.orbit.update(this.input, 0.016, this.world?.obstacles ?? [])
    if (this.profile.activeMission?.result && this.profile.activeMission.phase !== 'RETURNING') this.openMissionResult(this.profile.activeMission.result, true)
  }
  private residentCombatTargetAllowed(spec: TownActorSpec, npc: NPC, target: NPC | Player): boolean | 'defend' {
    const active = this.defense?.active
    const siege = active?.kind === 'commander-four-gate-defense'
    if (this.retirementFinale?.active || this.event.hostile || this.duel?.isMissionActor(npc) || this.race?.owns(npc)
      || npc.combatOwnership && (!siege || npc.combatOwnership !== 'mission-official')
      || active?.officialSquad && officialCommandIsPlayerControlled(active.officialSquad, npc.combatantId)) return true
    if (siege) {
      if (target === this.player) return true
      let roster = this.defenseTargetRosters.get(active!)
      if (!roster) {
        roster = new Set([...active!.targetActorIds, ...active!.friendlyActorIds, ...(active!.civilianActorIds ?? [])])
        this.defenseTargetRosters.set(active!, roster)
      }
      if (target instanceof NPC && roster.has(target.combatantId)) return true
    }
    if (target instanceof NPC && this.missionCombat?.allowsFieldMissionCombatTarget(npc, target)) return true
    const response = townDefenseThreatResponse(spec, npc, target.combatPosition, townExternalThreatAlertRange(false, npc), this.navigation.townNav?.watchtower)
    return response === 'pursue' ? true : response === 'defend' ? 'defend' : false
  }

  private async initializeResidents(roster: ReturnType<typeof careerTownSceneRoster>,
    context: ReturnType<typeof resolveCareerTownSceneContext>, progress: (text: string) => void, additionalPopulation = false): Promise<void> {
    const created: Resident[] = []
    const fourGate = this.profile.activeMission?.kind === 'commander-four-gate-defense' ? this.profile.activeMission : undefined
    const reserve = new Set(fourGate ? commanderFourGateMissionSquads(fourGate.id).find(squad => squad.squadId === FOUR_GATE_RESERVE_SQUAD)?.actorIds : undefined)
    const ground = fourGate ? commanderFourGateGroundResidents() : new Map()
    const equipmentActorIds = new Set(townEquipmentSquads(this.profile).filter(squad => squad.id !== 'personal').flatMap(squad => squad.actorIds))
    const residentBatch = gameplayNpcSpawns.batch(() => {
      for (const resident of created) {
        resident.npc.dispose()
        if (resident.homeMount && resident.homeMount !== this.cat) {
          resident.homeMount.dispose()
          const index = this.mounts.indexOf(resident.homeMount); if (index >= 0) this.mounts.splice(index, 1)
        }
        if (additionalPopulation) this.event.unregisterAdditionalResident(resident.spec.id)
        else { this.event.allActors.delete(resident.spec.id); this.event.actors.delete(resident.spec.id) }
        this.serviceMarkers.delete(resident.spec.id)
        const index = this.residents.indexOf(resident); if (index >= 0) this.residents.splice(index, 1)
      }
    })
    this.residentSpawnBatch = residentBatch
    for (const { spec: sourceSpec, characterFaction, allegiance, borrowed } of roster) {
      let spec = sourceSpec
      residentBatch.enqueue(spec.id, () => {
        if (additionalPopulation && (this.disposed || !shouldSpawnTownCommander(this.profile))) throw new Error('Commander return cancelled by scene transition')
        const civilian = isCivilian(spec.role), ranger = (spec.role === 'ranger' || spec.role === 'eagle-trainer'), cavalry = spec.mounted
        const residentArmyFaction = context.missionOnlyResidents && !borrowed ? context.worldFaction : context.residentFaction
        const military = !civilian && !ranger ? townMilitaryEquipment(residentArmyFaction, spec) : null
        const foot = ground.get(spec.id)
        const infantryEquipment = foot ? fourGateFootLoadout(residentArmyFaction, foot.role, foot.tier) : undefined
        const reserveRider = reserve.has(spec.id), recruit = reserveRider && spec.unitKind === 'lancer'
        const hallCivilian = Boolean(fourGate && spec.role === 'civilian')
        const hallMerchant = Boolean(fourGate && spec.role === 'merchant')
        const wallDefender = fourGate && !reserveRider && !foot && spec.duty !== 'eagle_garrison'
        const lancerPreset = `${residentArmyFaction}_lancer` as const
        const preset = infantryEquipment?.presetId ?? (recruit ? lancerPreset : military?.presetId)
        const hero = townActorHeroProfile(residentArmyFaction, spec)
        const borrowedIdentity = borrowed ? this.profile.activeMission?.borrowedActorIdentities?.[spec.id] : undefined
        const heroAsset = spec.role === 'commander' ? townCommanderHeroAsset(residentArmyFaction) : hero?.visualAssetId
        const combatProfile = heroAsset ? HERO_COMBAT_PROFILE_BY_ASSET[heroAsset] : undefined
        const careerEquipment = !foot && residentArmyFaction === this.profile.faction && equipmentActorIds.has(spec.id)
          && this.profile.townEquipment?.[residentArmyFaction]
          ? resolveTownActorEquipment(this.profile, residentArmyFaction, spec.id) : undefined
        const nativeLoadout = careerEquipment?.loadout ?? (spec.role === 'merchant' ? townMerchantLoadout() : civilian || spec.role === 'commander' ? townDefaultActorLoadout(residentArmyFaction, spec) : ranger ? { meleeWeaponId: defaultRangerMeleeWeaponId(residentArmyFaction), rangedWeaponId: T4_RANGER_BOW_RANGED_ID, shieldId: null, mountId: null, reversibleRangedSwitch: true } : military!.loadout)
        let loadout = infantryEquipment?.loadout ?? (wallDefender ? { ...nativeLoadout, mountId: null } : nativeLoadout)
        if (hallCivilian) loadout = fourGateHallCivilianLoadout(residentArmyFaction)
        else if (hallMerchant) loadout = townMerchantLoadout()
        else if (reserveRider) {
          if (recruit) loadout = fourGateReserveTrooperLoadout(residentArmyFaction, fourGate?.id)
          else {
            const nativeMount = loadout.mountId ?? (spec.role === 'ranger' ? 'black-cat' : hero?.mountOverride)
            loadout = { ...loadout, mountId: nativeMount && nativeMount !== 'xongkoro' ? nativeMount : 'horse' }
            const officerShield = fourGateReserveOfficerShield(combatProfile)
            if (officerShield) loadout = { ...loadout, shieldId: officerShield }
          }
        }
        const missionTier = foot?.tier ?? (recruit ? 3 : undefined)
        spec = townStationSpec(spec, Boolean(loadout.mountId), Boolean(loadout.rangedWeaponId))
        const npc = trackNpcSpawn(new NPC(this.scene, spec.x, spec.z, allegiance, borrowedIdentity?.characterFaction ?? characterFaction, loadout.rangedWeaponId ? AIType.RANGED : AIType.MELEE, spec.role === 'commander' ? `${residentArmyFaction === 'roman' ? '羅馬' : '維京'}指揮官` : NAMES[spec.role] ?? spec.id, civilian ? TOWN_RULES.garrisonTier : ranger || hero ? 4 : missionTier ?? careerEquipment?.tier ?? military!.level, cavalry, loadout, preset, undefined, spec.id, undefined, borrowedIdentity?.visualAssetId ?? (ranger ? 'maki-archer-t4' : heroAsset), borrowedIdentity?.combatProfileId ?? (ranger ? 'ranger' : combatProfile), borrowedIdentity?.specialCombatProfile ?? hero?.specialCombatProfile ?? (ranger ? 'maki-ranger' : undefined), civilian ? 'civilian' : undefined, residentArmyFaction, spec.role === 'merchant' ? 'merchant' : undefined, undefined, borrowedIdentity?.characterTier ?? (civilian ? TOWN_RULES.garrisonTier : spec.role === 'commander' ? 5 : hero ? hero.characterTier : ranger ? 4 : missionTier ?? military!.level), borrowedIdentity?.heroArchetype))
        npc.enableBattlefieldEngagement()
        if (!spec.eagle && spec.duty !== 'patrol') npc.combatTargetAllowed = target => this.residentCombatTargetAllowed(spec, npc, target)
        if (spec.role === 'commander' && this.profile.townCommanderRecovery?.faction === residentArmyFaction) restoreCareerDuelCommander(npc, this.profile.townCommanderRecovery, undefined, spec)
        const duelRecovery = this.profile.townDuelResidentRecovery
        if (duelRecovery?.faction === residentArmyFaction && duelRecovery.actorId === spec.id) restoreCareerDuelCommander(npc, duelRecovery, undefined, spec)
        npc.setTownPeaceful(); npc.group.rotation.y = spec.yaw ?? Math.PI
        if (spec.y !== undefined) npc.group.position.y = spec.y
        if (spec.garrison?.kind === 'rampart' || spec.duty === 'watchtower_guard') npc.activateTownRampartGarrison()
        if (spec.duty === 'watchtower_guard' && this.profile.activeMission?.kind !== 'commander-four-gate-defense') {
          const saved = this.profile.activeMission?.actorHealth?.[spec.id]
          if (saved) npc.restoreCombatHealth(saved.hp)
        }
        if (additionalPopulation && this.event.hostile) npc.beginTownHostility()
        let homeMount: Mount | undefined
        if (spec.role === 'ranger' && !careerEquipment) homeMount = this.cat
        if (spec.eagle) {
          const { home, mountId } = spec.eagle
          const eagle = trackNpcSpawn(new Mount(this.scene, MountType.XONGKORO, home.x, home.z))
          eagle.group.name = mountId; eagle.group.rotation.y = home.yaw; eagle.reservedForTown = true
          homeMount = eagle
        }
        const equippedMount = fourGate && !spec.eagle || careerEquipment || spec.role === 'commander' || spec.role === 'deployment' ? loadout.mountId : cavalry ? hero?.mountOverride ?? 'horse' : null
        if (!spec.eagle && equippedMount) {
          const nativeRef = civilian && reserveRider ? null : careerEquipment?.refs.mount ?? (equipmentActorIds.has(spec.id)
            ? resolveTownActorEquipment(this.profile, residentArmyFaction, spec.id).refs.mount : null)
          const reused = reserveRider && spec.role === 'ranger' && !careerEquipment ? this.cat : findTownNativeMount(this.mounts, nativeRef)
          const mount = reused ?? trackNpcSpawn(new Mount(this.scene, careerMountType(equippedMount as CareerMountId), spec.x, spec.z, spec.y, horseVariantForStableKey(`town:${residentArmyFaction}:${spec.id}`)))
          if (nativeRef?.source === 'native') registerTownNativeMount(mount, nativeRef.nativeId!)
          mount.reservedForTown = true; mount.group.rotation.y = spec.yaw ?? Math.PI
          if (reserveRider || spec.role !== 'ranger' || mount !== this.cat) {
            // The shared native Cat starts at the stable; transferred holders need their own spawn baseline before binding.
            // Saved command/mission positions are restored after resident initialization.
            if (reused) mount.group.position.set(spec.x, spec.y ?? getTerrainHeight(spec.x, spec.z), spec.z)
            npc.mountVehicle(mount)
          }
          homeMount = mount
        }
        if (!context.missionOnlyResidents && NAMES[spec.role] && spec.role !== 'civilian') { npc.group.rotation.y = spec.yaw ?? 0; this.serviceMarkers.set(spec.id, this.world.addServiceMarker(npc.group, ranger ? 1.9 : hero ? 2 : 2.2)) }
        const target = undefined
        if (additionalPopulation) this.event.registerAdditionalResident(spec.id, npc)
        else this.event.register(spec.id, npc)
        if (homeMount && homeMount !== this.cat && !this.mounts.includes(homeMount)) this.mounts.push(homeMount)
        registerTownCombatDisplayName(npc, spec, residentArmyFaction)
        const resident = { spec, npc, homeMount, target, cycle: -1, walkTime: 0 }
        this.residents.push(resident); created.push(resident)
      })
    }
    residentBatch.seal()
    await gameplayNpcSpawns.wait(residentBatch, (done, total) => progress(`建立駐軍與居民 ${done} / ${total}…`))
  }

  private coopPort(guest: boolean): CoopGamePort {
    const town = this, scene = this.scene
    const inScene = (group: THREE.Object3D): boolean => {
      for (let node: THREE.Object3D | null = group; node; node = node.parent) if (node === scene) return true
      return false
    }
    const hostNpcs: NPC[] = [], hostMounts: Mount[] = []
    return {
      scene, camera: this.camera, hpBar: this.hp,
      bodyInView: (position, radius) => this.isBodyInView(position, radius),
      get player() { return town.player },
      // The host reads every live actor in its Town; the guest only holds its mirrors.
      get npcs() { return guest ? town.coopGuestNpcs : NPC.live.collect(npc => inScene(npc.group), hostNpcs) },
      get mounts() { return guest ? town.coopGuestMounts : Mount.live.collect(mount => !mount.disposed && inScene(mount.group), hostMounts) },
      get hostBodyHidden() { return Boolean(town.commandRelay) },
      arrows: this.coopVisualArrows, projectiles: true, selfUpdatesPuppets: true,
      // Guests bring their own squads into the host's Town missions (four-gate defense, field missions), not into peace.
      // Worker relay already spawns the single player's own HR squad from the host save.
      get guestSquad() { return !town.commandRelay && town.coopMissionTakesGuestSquads() },
      guestSquadSpotClear: (x, z) => civilianBodyClear({ x, z }, town.world.obstacles, { radius: 1.1, height: 2.6 }),
      // Host: the four-gate defense, once the host's own claim is saved, by the host's saved result.
      // Worker relay syncs the authoritative CareerProfile directly; suppress separate co-op guest merit writes.
      ...(guest ? {} : { missionSettlement: () => {
        if (town.commandRelay) return null
        const active = town.profile.activeMission
        if (active?.kind !== 'commander-four-gate-defense' || !active.result || !town.profile.claimedBattleIds.includes(active.id)) return null
        return { missionId: active.id, kind: active.kind, victory: active.result.outcome === 'victory' }
      } }),
      // The guest's hits follow the host's own Town rules: hitting a resident starts the shared hostility.
      applyGuestHit: (target, damage, context, attacker) => this.coopGuestHitsTown(target, damage, context, attacker),
      // The same rules as a per-actor answer, so the guest's swing passes through allies the host would refuse.
      guestMayHit: () => this.coopGuestMayHitRule(),
      // Four-gate vehicles and the Town gates: the host applies the guest's hit by its own siege rules.
      siegeRamps: () => this.defense instanceof CommanderFourGateDefenseController ? this.defense.fourGateSiege?.ramps.values() ?? [] : [],
      siegeGates: () => this.world.gates,
      // Only for the Worker's own page: a real guest would receive the whole army's description twice.
      reserves: () => this.commandRelay && this.defense instanceof CommanderFourGateDefenseController ? this.defense.reserveAttackers : undefined,
      applyGuestStructureHit: (target, damage, context, attacker) => {
        if (!attacker.dead) this.damageSiegeStructure(target, damage, target.root.position.clone(), attacker, context.source, context.method)
      },
      siegeMirror: {
        obstacles: this.world.obstacles,
        createRamp: (assignment, placement, faction, shared) => new MobileSiegeRamp(this.scene, assignment, placement, faction, shared, () => {}),
        configureDocks: ramps => {
          const passages = this.world.siegeDockPassages
          if (passages && !passages.isConfigured && ramps.length) passages.configure(ramps.map(ramp => coopSiegePlacement(ramp).passage!))
        },
        setDockOpen: (ramp, open) => {
          const passages = this.world.siegeDockPassages
          if (passages?.isConfigured) passages.setOpen(ramp.assignment.id as TownSiegeRampId, open)
        },
        addAirspace: obstacles => this.world.siegeAirspace?.add(obstacles),
        removeAirspace: obstacles => this.world.siegeAirspace?.remove(obstacles),
      },
      combatEmit: event => this.emitCombatEvent(event),
      get ownMount() { return town.coopBorrowedMount ?? town.careerMounts?.activeMount ?? null },
      borrowedMountKey: () => {
        const index = town.coopBorrowedMount ? town.stableHorses.indexOf(town.coopBorrowedMount) : -1
        return index >= 0 ? `stable:${index}` : null
      },
      equippedWeapons: () => ({ melee: this.inventory.equippedMelee?.id ?? null, ranged: this.inventory.selectedRanged?.id ?? null, shield: this.inventory.equippedShield?.id ?? null }),
      weaponsDrawn: () => ({ melee: this.inventory.meleeEnabled, shield: this.inventory.shieldEnabled }),
      registerNpc: () => {}, unregisterNpc: () => {}, registerMount: () => {}, unregisterMount: () => {}, markVisualArrow: () => {},
    }
  }

  private attachCoopHost(): void {
    const host = this.coopHost = new CoopHostMission(this.coopPort(false))
    // Every guest races beside the host; only the fastest of the players and the Commander is rewarded.
    if (this.race) this.race.coopRacers = () => coopSession().peers.flatMap(seat => {
      const proxy = host.proxyOf(seat)
      if (!proxy || proxy.dead) return []
      const body = proxy.mount ?? proxy
      return [{ seat, position: { x: body.group.position.x, y: body.group.position.y, z: body.group.position.z, yaw: body.group.rotation.y },
        airborne: Boolean(proxy.mount?.isAirborne), baseSpeed: proxy.mount?.baseSpeed ?? 10 }]
    })
    if (this.race) this.race.onCoopGuestWin = (session, seat, guestSeconds) => coopSession().send({ t: 'raceAward', award: {
      sessionId: session.id, raceId: session.raceId, scheduleVersion: session.scheduleVersion, guestSeconds,
      ...(session.opponent.finishSeconds !== undefined ? { opponentSeconds: session.opponent.finishSeconds } : {}) } }, seat)
    announceCoopScene('town')
  }

  /** Host: the guest's own race HUD (phase, its checkpoint, result). */
  private sendCoopRaceStatus(dt: number): void {
    if (!this.coopHost) return
    this.coopRaceStatusTimer += dt
    if (this.coopRaceStatusTimer < .4) return
    this.coopRaceStatusTimer = 0
    // Which stable horse each guest took, so no other guest takes the same one.
    const lent: Record<string, number> = {}
    for (const seat of coopSession().peers) {
      const index = stableIndex(this.coopHost.borrowedMountOf(seat))
      if (index >= 0 && lent[index] === undefined) lent[index] = seat
    }
    coopSession().send({ t: 'townState', hostile: this.event.hostile, lent,
      services: COOP_GUEST_SERVICE_IDS.filter(id => this.serviceAvailable(id)) })
    const session = this.race?.session
    if (!session) return
    for (const seat of coopSession().peers) {
      const progress = this.race?.coopProgress(seat)
      coopSession().send({ t: 'raceStatus', phase: session.phase, countdown: session.countdownSeconds, elapsed: session.elapsedSeconds,
        checkpoint: progress?.checkpoint ?? 0, guestSeconds: progress?.finishSeconds, dnf: progress?.dnf, result: session.result, reason: session.reason,
        winner: this.race?.coopWinnerSeat ?? null }, seat)
    }
  }

  private showCoopRaceStatus(message: Record<string, unknown>): void {
    const phase = String(message.phase ?? '')
    const checkpoint = Number(message.checkpoint) || 0
    const next = RACE_LINES[checkpoint]?.label
    this.coopGuestRaceText = phase === 'guiding' ? '主機報名了賽馬 · 騎上坐騎前往北門起跑線'
      : phase === 'countdown' ? `賽馬即將開始 · ${Math.ceil(Number(message.countdown) || 0)}`
      : phase === 'racing' || phase === 'finishing'
        ? typeof message.dnf === 'string' ? `賽馬：${raceReasonLabel(message.dnf) || message.dnf}` : next ? `賽馬 · 下一站：${next}` : '已完賽，等待其他騎手'
      : phase === 'result' ? `賽馬結束 · ${typeof message.winner === 'number'
        ? message.winner === coopSession().seat ? '你最先完賽！' : `隊友 ${message.winner} 最先完賽`
        : message.result === 'win' ? '主機獲勝' : '指揮官獲勝或無人完賽'}`
      : ''
  }

  /** LAN co-op guest: show the host's Town instead of this page's own simulation. */
  startCoopGuest(): void {
    this.cancelPendingSpawns()
    const own = new Set([this.careerMounts?.activeMount, this.player.currentMount].filter((mount): mount is Mount => Boolean(mount)))
    // Local actors stay referenced by their controllers but leave the scene; the host's mirrors replace them.
    for (const npc of NPC.live.collect(() => true)) npc.group.removeFromParent()
    for (const mount of Mount.live.collect(mount => !own.has(mount))) mount.group.removeFromParent()
    // Services, equipment and mounts now use the guest's own save; the host's copy only built the world.
    // Without a Career save, this tab's co-op character (quick start) is the guest's own career for these services.
    const ownStorage = coopGuestCareerStorage() ?? localStorage
    const ownStore = new CareerProfileStore(ownStorage), ownProfile = ownStore.loadChecked().profile
    if (ownProfile) { this.store = ownStore; this.profile = ownProfile; this.coopPlayerSource = null; this.coopOwnSave = true }
    this.coopSessionCareer = Boolean(ownProfile) && ownStorage !== localStorage
    // Stand beside the host instead of inside it (skipped for single-player worker relay).
    if (!isWorkerBattleActive()) {
      if (this.player.currentMount) { this.player.currentMount.group.position.x += 2.5; this.player.syncMountTransform() }
      else this.player.group.position.x += 2.5
    }
    this.coopGuest = new CoopGuestMission(this.coopPort(true), reason => showCoopGuestEnd(reason))
    // The host takes the squad only while it runs a Town mission; this guest commands it there like on a battlefield.
    this.coopGuest.deploySquad(coopGuestOwnSquad())
    this.bindCoopGuestCommands(this.coopGuest)
    // The host simulates the siege; this page's own vehicles give way to the host's mirror.
    if (this.defense instanceof CommanderFourGateDefenseController) this.defense.releaseForCoopGuest()
    this.player.onFireArrow = event => {
      const arrow = ArrowProjectile.acquire(this.scene, event.origin, event.direction, event.speed, event.damage, Faction.PLAYER, true, event.visualKind,
        { source: createPlayerCombatActorRef(this.player), weaponId: this.inventory.equippedRanged.id })
      this.coopGuestArrows.push(arrow)
      this.coopGuest?.onProjectile(event.origin, event.direction, event.speed, event.visualKind)
    }
    const link = coopSession()
    this.coopUnsubscribe.push(
      link.on('townResult', message => {
        const outcome = parseCoopTownResult(message.outcome)
        if (!outcome) return
        // Option A: never overwrite or force-defect the guest's own single-player save on host Town hostility.
        this.coopGuestRaceText = formatCoopTownResultNotice(outcome)
      }),
      link.on('raceStatus', message => this.showCoopRaceStatus(message)),
      // The guest bridge already wrote the award into this player's save; services keep building on it.
      link.on('missionMerit', () => this.reloadCoopGuestProfile()),

      link.on('hostAway', () => this.enterCoopHostAway()),
      link.on('townState', message => {
        this.coopHostHostile = message.hostile === true
        this.coopHostServices = new Set(Array.isArray(message.services)
          ? message.services.filter((id): id is string => typeof id === 'string') : [])
        if (this.coopHostHostile && this.panel && !this.result) this.closePanel()
        // Horses other guests took stay theirs; the one this page rides is its own.
        this.coopTakenHorses.clear()
        const lent = message.lent && typeof message.lent === 'object' ? message.lent as Record<string, unknown> : {}
        for (const [index, seat] of Object.entries(lent)) {
          const horse = this.stableHorses[Number(index)]
          if (horse && seat !== coopSession().seat && horse !== this.coopBorrowedMount) this.coopTakenHorses.add(horse)
        }
      }),
      link.on('raceAward', message => {
        const award = parseCoopRaceAward(message.award)
        if (!award) return
        // The one write to the guest's own save in co-op: this race's win.
        const result = commitCoopRaceAward(award, coopGuestCareerStorage() ?? localStorage)
        this.reloadCoopGuestProfile()
        this.coopGuestRaceText = 'merit' in result ? `你贏得賽馬！軍功 +${result.merit}（已存入你自己的生涯存檔）` : result.error
      }),
    )
    this.careerHud.clear()
    this.start()
  }

  /** Guest: settles once the host's army and siege, as of joining, stand on this page (at once when not a guest). */
  waitForCoopMirror(): Promise<void> { return this.coopGuest?.mirrored ?? Promise.resolve() }

  /**
   * Guest: the command menu drives only this guest's own squad mirrors; each order is forwarded to the host,
   * which applies it to the real members (as on a battlefield, `Game._bindCoopGuestCommands`).
   */
  private bindCoopGuestCommands(guest: CoopGuestMission): void {
    const faction = this.player.characterFaction
    this.personalCommands?.close()
    this.commandSelectionMarker?.dispose()
    const formation = new FormationController(this.scene, this.camera, guest.ownSquad, this.world.terrainMesh,
      this.world.obstacles, this.navigation, TOWN_NAVIGATION_BOUNDS)
    formation.setBattleFormationLeader(() => this.player)
    this.personalFormation = formation
    this.personalCommandUI ??= new ArmyCommandUI(faction, this.hud)
    const enabled = (): boolean => !this.player.dead && !this.panel && !this.equipment.visible
    this.personalCommands = new ArmyCommandController(guest.ownSquad, faction, this.input, this.personalCommandUI, formation,
      (order, _target, issued) => {
        const voice = commanderCommandVoice(order, issued)
        if (voice) sound?.playCommanderCommand(faction, voice)
      },
      'follow', enabled, this.inventory, 'squad', true, {
        enabled,
        issue: order => {
          const accepted = order === 'follow' && guest.requestFollow()
          if (accepted) sound?.playCareerMissionVoice(faction, 'follow')
          return accepted
        },
      })
    this.commandSelectionMarker = new ArmyCommandSelectionMarker(this.scene, this.personalCommands)
    try {
      if (sessionStorage.getItem(WORKER_RETIREMENT_BETRAYAL_NOTICE_KEY) === '1') {
        sessionStorage.removeItem(WORKER_RETIREMENT_BETRAYAL_NOTICE_KEY)
        sound?.playCommanderCommand(this.profile.faction, 'charge')
        this.openPanel('最後的退休命令', '城鎮隊長：奉城鎮議會命令！\n退役指揮官私帶武裝離城，意圖叛亂！\n全軍進攻，不留活口！\n\n私人隊長：他們早就決定了。\n這不是退休。這是清算。')
      }
    } catch { /* ignore */ }
  }

  /**
   * One player, two copies of this scene: a worker's simulates (co-op host) and the page's draws (guest).
   * The page's menu then commands the whole army there, and the simulation's player stands where the page's does.
   */
  startCommandRelay(): void {
    const link = coopSession()
    if (this.coopHost) {
      this.commandRelay = new CommandRelayHost({
        commands: () => this.personalCommands, formation: () => this.personalFormation,
        roster: () => this.commandHudRoster(), enabled: () => this.commandsEnabled(),
        standbyOrders: () => this.personalSquad?.appearedFieldOrders ?? false,
        targetLabel: target => this.personalCommandUI?.resolveSquadLabel(target),
        hud: () => this.fourGateHudSource(),
        missionBanner: () => this.relayedMissionBanner(),
        finaleHud: () => this.relayedFinaleHud(),
        startBattle: () => { if (this.defense instanceof CommanderFourGateDefenseController) this.defense.skipPreparation() },
        hasActiveMission: () => this.hasActiveCareerMission(),
        initialPlayerState: () => this.relayedInitialPlayerState(),
        settledResult: () => this.relayedMissionResult(),
        saveManual: player => this.saveRelayedMissionManually(player),
        saveExitHome: player => this.saveRelayedExitHome(player),
        returnToTown: () => this.returnRelayedToTown(),
      }, link)
      // Enemies face the page player's own stand-in; this one only leads followers.
      this.player.spectatorOnly = true
    } else if (this.coopGuest) this.bindRelayedCommands(link)
  }

  private bindRelayedCommands(link: CoopSession): void {
    setCoopBadgeHidden(true)
    const faction = this.player.characterFaction
    this.personalCommands?.close()
    this.commandSelectionMarker?.dispose()
    const ui = this.personalCommandUI ??= new ArmyCommandUI(faction, this.hud)
    const army = this.relayedArmy = new CommandRelayGuest(link, () => this.coopGuestNpcs,
      () => ui.setOfficialSquadLabel(army.targetLabel),
      kind => ui.showFeedback(kind === 'place' ? '無法在此處列陣' : '命令沒有送達部隊'),
      {
        onRestorePlayer: player => this.applyRelayedPlayerRestore(player),
        onPersistSave: (raw, returnToSergeant) => this.persistRelayedSave(raw, returnToSergeant),
        onManualSaveResult: ok => this.showRelayedManualSaveResult(ok),
        onExitHomeResult: ok => this.showRelayedExitHomeResult(ok),
        onMissionResult: payload => this.openRelayedMissionResult(payload),
        onReturnedToTown: () => this.completeRelayedReturnToTown(),
        onRetirementCompleted: () => this.completeRelayedReturnToTown(),
        onSaveRetryNeeded: (purpose, retry) => this.openRelayedSaveRetry(purpose, retry),
      })
    const formation = new RelayedFormationController(this.scene, this.camera, army.actors, this.world.terrainMesh,
      this.world.obstacles, this.navigation, TOWN_NAVIGATION_BOUNDS)
    formation.relay = army
    this.personalFormation = formation
    this.personalCommands = new ArmyCommandController(army.actors, faction, this.input, ui, formation,
      (order, _target, issued) => {
        const voice = commanderCommandVoice(order, issued)
        if (voice) sound?.playCommanderCommand(faction, voice)
      }, 'attack', null, this.inventory, 'squad', true, undefined, {
        enabled: () => army.enabled && !this.player.dead && !this.panel && !this.equipment.visible,
        accepts: npc => army.accepts(npc),
        beforeIssue: (order, target) => { if (order !== 'formation') army.issue(target, order); return true },
        issue: (order, target) => {
          if (order === 'follow' || order === 'dismiss') this.playMissionVoice(order)
          army.issue(target, order as Exclude<typeof order, 'formation'>)
          return true
        },
      }, () => army.roster)
    this.commandSelectionMarker = new ArmyCommandSelectionMarker(this.scene, this.personalCommands)
    try {
      if (sessionStorage.getItem(WORKER_RETIREMENT_BETRAYAL_NOTICE_KEY) === '1') {
        sessionStorage.removeItem(WORKER_RETIREMENT_BETRAYAL_NOTICE_KEY)
        sound?.playCommanderCommand(this.profile.faction, 'charge')
        this.openPanel('最後的退休命令', '城鎮隊長：奉城鎮議會命令！\n退役指揮官私帶武裝離城，意圖叛亂！\n全軍進攻，不留活口！\n\n私人隊長：他們早就決定了。\n這不是退休。這是清算。')
      }
    } catch { /* ignore */ }
  }

  /** Relay host: the single player's live stand-in body in this simulation. */
  private relayedPlayerProxy(): NPC | null {
    const seat = this.commandRelay ? coopSession().peers[0] : undefined
    return seat === undefined ? null : this.coopHost?.proxyOf(seat) ?? null
  }

  private relayedProxyInitialized = false

  private killRelayedHostPlayer(): void {
    if (this.player.dead) return
    const wasSpectator = this.player.spectatorOnly
    this.player.spectatorOnly = false
    this.player.dismountFromMount()
    this.player.takeDamage(this.player.maxHp * 100, this.hp)
    this.player.spectatorOnly = wasSpectator
  }

  /** Relay host: this scene's own player stands where the page's does, so Follow and formations trail it. */
  private leadFromRelayedPlayer(): void {
    const body = this.relayedPlayerProxy()
    if (!body) return
    if (!this.relayedProxyInitialized) {
      this.relayedProxyInitialized = true
      if (this.player.dead || this.player.hp < this.player.maxHp) {
        body.restoreCoopHealth(this.player.hp, this.player.maxHp, this.player.dead)
      }
    }
    const yaw = body.group.rotation.y
    this.player.group.position.copy(body.combatPosition)
    this.player.group.position.y += PLAYER_FOOT_OFFSET
    this.player.faceDirection(Math.sin(yaw), Math.cos(yaw))
    if (body.dead && !this.player.dead) {
      this.killRelayedHostPlayer()
    } else if (!body.dead && !this.player.dead) {
      this.player.setHp(Math.min(this.player.maxHp, Math.max(1, body.hp)))
    }
  }

  private relayedMissionBanner(): RelayMissionBanner | undefined {
    const active = this.profile.activeMission
    if (!active || active.result) return undefined
    if (active.kind === 'commander-sky-raid') {
      return {
        title: `空襲敵城 · 擊倒守軍 ${active.deadTargetActorIds?.length ?? 0}/100`,
        detail: `遊俠 ${this.defense.defenders.filter(npc => !npc.dead).length}/50 · 巨鷹 ${this.defense.enemyMounts.filter(mount => !mount.dead).length}/50`,
      }
    }
    if (active.kind === 'commander-decapitation') {
      return {
        title: `斬首行動 · ${this.defense.remainingEnemies ? '找到敵方指揮官，擊倒他' : '敵方指揮官倒下了！'}`,
        detail: `行動隊 ${this.defense.defenders.filter(npc => !npc.dead).length}/30 人`,
      }
    }
    return undefined
  }

  private relayedFinaleHud(): RelayFinaleHud | undefined {
    if (!this.retirementFinale?.active) return undefined
    const seconds = Math.ceil(this.retirementFinale.remainingSeconds)
    const stats = this.retirementFinale.stats
    const clock = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
    return {
      clock,
      playerKills: stats.player.kills,
      squadKills: stats.personal.kills,
      aliveSquad: this.personalSquad?.aliveCombatants ?? 0,
      frozen: this.retirementFinale.frozen,
      ...(this.retirementFinale.frozen && this.notice ? { notice: this.notice } : {}),
    }
  }

  private relayedInitialPlayerState(): RelayPlayerState | undefined {
    const active = this.profile.activeMission
    const finale = this.profile.careerRetirement?.phase === 'final-stand'
    if (!active && !finale) return undefined
    const saved = active?.fourGateDefense?.player
    if (saved) return { ...structuredClone(saved), ...(active.mountState ? { mountState: structuredClone(active.mountState) } : {}) }
    const pos = this.player.position
    const mount = this.player.currentMount ?? this.careerMounts.activeMount
    const mountState = this.careerMounts.checkpoint() ?? active?.mountState ?? this.profile.retirementRuntime?.mountState
    return {
      hp: this.player.dead ? 0 : this.player.hp,
      stamina: this.player.staminaValue,
      dead: this.player.dead,
      position: { x: pos.x, y: pos.y, z: pos.z, yaw: this.player.facingYaw },
      ammo: this.player.arrowCount,
      shieldImpact: this.player.shield.shieldImpactRemaining,
      shieldDurability: { ...this.player.shield.captureDurability() },
      ...(this.player.isFalling ? { fall: this.player.fallSnapshot } : {}),
      ...(mountState ? { mountState: structuredClone(mountState) } : {}),
      ...(mount && !mount.disposed ? { mountHp: mount.dead ? 0 : mount.currentHp, mount: { armorImpactRemaining: mount.armorImpactRemaining, hp: mount.dead ? 0 : mount.currentHp, mounted: this.player.currentMount === mount,
        position: { x: mount.group.position.x, y: mount.group.position.y, z: mount.group.position.z, yaw: mount.group.rotation.y },
        ...(mount.flight ? { flight: mount.flight.snapshot() } : {}) } } : {}),
    }
  }

  private relayedMissionResult(): RelayMissionResult | undefined {
    const active = this.profile.activeMission
    if (!active?.result || active.phase === 'RETURNING') return undefined
    return {
      missionId: active.id,
      faction: this.profile.faction,
      missionKind: active.kind,
      result: structuredClone(active.result),
      ...(active.duelTutorialCareerId ? { duelTutorialCareerId: active.duelTutorialCareerId } : {}),
      ...(active.duelFailureReason ? { duelFailureReason: active.duelFailureReason } : {}),
      ...(active.personalSquad?.contribution.skillXp ? { personalSkillXp: structuredClone(active.personalSquad.contribution.skillXp) } : {}),
    }
  }

  private applyRelayedPlayerSnapshot(saved: RelayPlayerState): void {
    const p = saved.position
    this.player.position.set(p.x, p.y ?? getTerrainHeight(p.x, p.z) + .9, p.z)
    this.player.faceDirection(Math.sin(p.yaw), Math.cos(p.yaw))
    if (saved.dead) {
      this.killRelayedHostPlayer()
    } else if (!this.player.dead) {
      this.player.setHp(saved.hp)
    }
    this.player.setStamina(saved.stamina)
    this.player.setArrowCount(saved.ammo)
    if (saved.shieldDurability) this.player.shield.restoreDurability(saved.shieldDurability)
    else this.player.shield.shieldImpactRemaining = Math.min(this.player.shield.shieldImpactMax, saved.shieldImpact)
    if (saved.fall) this.player.restorePendingFall(saved.fall)
    let mount = this.player.currentMount ?? this.careerMounts.activeMount
    if (saved.mount) {
      const mountId = saved.mountState?.activeMountId ?? this.careerMounts.activeMountId ?? this.profile.selectedMountId
      if (mountId) mount = this.careerMounts.restoreRelayedMount(mountId, saved.mount, saved.mountState) ?? mount
    }
    if (mount && !mount.disposed && saved.mount) {
      mount.restoreArmor(saved.mount.armorImpactRemaining)
      const mp = saved.mount.position
      if (saved.mount.hp <= 0) {
        if (!mount.dead) mount.takeDamage(mount.maxHp + 1)
        if (this.player.currentMount === mount) this.player.dismountFromMount()
      } else {
        if (saved.mount.mounted && !saved.dead && this.player.currentMount !== mount) {
          if (mount.flight) mount.flight.restore({ phase: 'grounded', yaw: mp.yaw, pitch: 0, bank: 0, speed: 0, velocity: { x: 0, y: 0, z: 0 } })
          this.player.mountVehicle(mount)
        } else if (!saved.mount.mounted && this.player.currentMount === mount) {
          this.player.dismountFromMount({ preserveWorldPosition: true })
        }
        mount.currentHp = Math.min(mount.maxHp, saved.mount.hp)
        mount.group.position.set(mp.x, mp.y ?? getTerrainHeight(mp.x, mp.z), mp.z)
        mount.group.rotation.y = mp.yaw
        if (saved.mount.flight && mount.flight) {
          mount.flight.restore(saved.mount.flight)
          mount.group.rotation.set(-saved.mount.flight.pitch, saved.mount.flight.yaw, saved.mount.flight.bank, 'YXZ')
        }
      }
    } else if (!saved.mount && this.player.currentMount) {
      this.player.dismountFromMount({ preserveWorldPosition: true })
    }
  }

  private saveRelayedExitHome(player: RelayPlayerState): { ok: boolean; raw?: string } {
    if (this.disposed || this.retirementFinale?.frozen || this.result || this.missionResultOpen) return { ok: false }
    this.applyRelayedPlayerSnapshot(player)
    const failures = this.careerSaveFailures
    const skillsSaved = this.careerSkillSave.flush()
    this.persistPersonalSquad(0, true)
    const saved = this.commit(this.profile)
    const ok = skillsSaved && saved && this.careerSaveFailures === failures
    const raw = ok ? gameStorage().getItem(CAREER_STORAGE_KEY) ?? undefined : undefined
    return ok && raw ? { ok: true, raw } : { ok: false }
  }

  private saveRelayedMissionManually(player: RelayPlayerState): { ok: boolean; raw?: string } {
    if (this.disposed || this.retirementFinale?.frozen || this.result || this.missionResultOpen || !this.hasActiveCareerMission()) return { ok: false }
    this.applyRelayedPlayerSnapshot(player)
    const failures = this.careerSaveFailures
    const skillsSaved = this.careerSkillSave.flush()
    this.persistPersonalSquad(0, true)
    const mountState = player.mountState ?? this.careerMounts.checkpoint()
    if (this.captainPatrol?.active) this.captainPatrol.persist(true)
    else if (this.duel?.active) this.duel.persistRuntimeProgress(true)
    else if (this.defense?.active) this.defense.persistRuntimeProgress(true, mountState)
    else if (this.profile.activeMission) this.mission.persistRuntimeProgress(true)
    if (this.profile.activeMission?.fourGateDefense?.player) {
      const savedPlayer = this.profile.activeMission.fourGateDefense.player
      if (player.mount) { savedPlayer.mount = structuredClone(player.mount); savedPlayer.mountHp = player.mountHp ?? player.mount.hp }
      else { delete savedPlayer.mount; delete savedPlayer.mountHp }
      if (player.fall) savedPlayer.fall = structuredClone(player.fall)
      else delete savedPlayer.fall
    }
    this.race?.snapshot()
    const raceSaved = this.race?.persist() ?? true
    const saved = this.commit(this.profile)
    const ok = raceSaved && skillsSaved && saved && this.careerSaveFailures === failures
    const raw = ok ? gameStorage().getItem(CAREER_STORAGE_KEY) ?? undefined : undefined
    return ok && raw ? { ok: true, raw } : { ok: false }
  }

  private returnRelayedToTown(): { ok: boolean; raw?: string; returnToSergeant?: boolean } {
    if (this.disposed) return { ok: false }
    if (!this.captainPatrol?.active) this.cancelPendingSpawns()
    const returned = this.missionSettlement.returnToTown('direct')
    if (returned.status !== 'restarted' && returned.status !== 'returned') return { ok: false }
    const raw = gameStorage().getItem(CAREER_STORAGE_KEY) ?? undefined
    if (!raw) return { ok: false }
    return { ok: true, raw, returnToSergeant: peekCareerMissionReturnFlag() }
  }

  private captureRelayedPlayerSnapshot(): RelayPlayerState {
    const pos = this.player.position
    const mount = this.player.currentMount
    return {
      hp: this.player.dead ? 0 : this.player.hp,
      stamina: this.player.staminaValue,
      dead: this.player.dead,
      position: { x: pos.x, y: pos.y, z: pos.z, yaw: this.player.facingYaw },
      ammo: this.player.arrowCount,
      shieldImpact: this.player.shield.shieldImpactRemaining,
      shieldDurability: { ...this.player.shield.captureDurability() },
      ...(this.player.isFalling ? { fall: this.player.fallSnapshot } : {}),
      mountState: this.careerMounts.checkpoint(),
      ...(mount ? { mountHp: mount.dead ? 0 : mount.currentHp, mount: { armorImpactRemaining: mount.armorImpactRemaining, hp: mount.dead ? 0 : mount.currentHp, mounted: true,
        position: { x: mount.group.position.x, y: mount.group.position.y, z: mount.group.position.z, yaw: mount.group.rotation.y },
        ...(mount.flight ? { flight: mount.flight.snapshot() } : {}) } } : {}),
    }
  }

  private applyRelayedPlayerRestore(saved: RelayPlayerState): void {
    if (this.disposed) return
    if (saved.dead) {
      if (!this.player.dead) {
        this.player.dismountFromMount()
        this.player.takeDamage(this.player.maxHp * 100, this.hp)
      }
    } else {
      this.player.setHp(saved.hp)
    }
    this.player.setStamina(saved.stamina)
    this.player.setArrowCount(saved.ammo)
    if (saved.shieldDurability) this.player.shield.restoreDurability(saved.shieldDurability)
    else this.player.shield.shieldImpactRemaining = Math.min(this.player.shield.shieldImpactMax, saved.shieldImpact)
    let mount = this.player.currentMount ?? this.careerMounts.activeMount
    if (saved.mount) {
      const mountId = saved.mountState?.activeMountId ?? this.careerMounts.activeMountId ?? this.profile.selectedMountId
      if (mountId) mount = this.careerMounts.restoreRelayedMount(mountId, saved.mount, saved.mountState) ?? mount
    }
    if (mount && saved.mount) {
      mount.restoreArmor(saved.mount.armorImpactRemaining)
      const mp = saved.mount.position
      if (saved.mount.hp <= 0) { if (!mount.dead) mount.takeDamage(mount.maxHp + 1); this.player.dismountFromMount() }
      else {
        if (saved.mount.mounted && !saved.dead && this.player.currentMount !== mount) {
          if (mount.flight) mount.flight.restore({ phase: 'grounded', yaw: mp.yaw, pitch: 0, bank: 0, speed: 0, velocity: { x: 0, y: 0, z: 0 } })
          this.player.mountVehicle(mount)
        } else if (!saved.mount.mounted && this.player.currentMount === mount) {
          this.player.dismountFromMount({ preserveWorldPosition: true })
        }
        mount.currentHp = Math.min(mount.maxHp, saved.mount.hp)
        mount.group.position.set(mp.x, mp.y ?? getTerrainHeight(mp.x, mp.z), mp.z)
        mount.group.rotation.y = mp.yaw
        if (saved.mount.flight && mount.flight) {
          mount.flight.restore(saved.mount.flight)
          mount.group.rotation.set(-saved.mount.flight.pitch, saved.mount.flight.yaw, saved.mount.flight.bank, 'YXZ')
        }
      }
    } else if (!saved.mount && this.player.currentMount) {
      this.player.dismountFromMount({ preserveWorldPosition: true })
    }
    const p = saved.position
    this.player.position.set(p.x, p.y ?? getTerrainHeight(p.x, p.z) + .9, p.z)
    this.player.faceDirection(Math.sin(p.yaw), Math.cos(p.yaw))
    if (saved.fall) this.player.restorePendingFall(saved.fall)
    if (this.player.currentMount) this.player.syncMountTransform()
    this.hp.setFill(this.player.hpRatio)
    this.stamina.setFill(this.player.staminaValue / 100)
    this.quiver.setArrowCount(this.player.arrowCount)
  }

  private persistRelayedSave(raw: string, returnToSergeant: boolean): boolean {
    try {
      localStorage.setItem(CAREER_STORAGE_KEY, raw)
      if (returnToSergeant) markCareerMissionReturnToSergeant()
      this.reloadCoopGuestProfile()
      return true
    } catch (error) {
      console.warn('[relay] failed to persist worker save', error)
      return false
    }
  }

  private showRelayedManualSaveResult(ok: boolean): void {
    if (this.disposed || this.result || this.missionResultOpen) return
    this.panel?.remove(); this.panel = null; this.pauseMenuOpen = false
    this.openPauseMenu(ok ? '存好了。' : '存檔失敗。檢查一下瀏覽器空間，再按 S 試一次。')
  }

  private showRelayedExitHomeResult(ok: boolean): void {
    if (this.disposed || this.result || this.missionResultOpen) return
    if (ok) {
      this.dispose()
      exitRelayedGuestToPage('home', TOWN_ENTRY_KEY)
      return
    }
    this.panel?.remove(); this.panel = null; this.pauseMenuOpen = false
    this.openPauseMenu('進度沒存好，還沒回主選單。檢查一下瀏覽器空間，再按「上一頁」試一次。')
  }

  private openRelayedSaveRetry(purpose: 'settlement' | 'return' | 'retirementComplete', retry: () => void): void {
    if (this.disposed) return
    this.missionResultOpen = true
    const panel = purpose === 'settlement'
      ? this.openPanel('戰果還沒存好', '戰果還沒存好，軍功也還沒發。成績都還在，再試一次就好。')
      : purpose === 'retirementComplete'
        ? this.openPanel('結局還沒存好', '最後一戰已經結束，結局存好後就會進入結算畫面。請再試一次。')
        : this.openPanel('還沒存好', '戰果都還在。再試一次，軍功不會重複發。')
    this.button(panel, '再存一次', () => retry())
  }

  private openRelayedMissionResult(payload: RelayMissionResult): void {
    if (this.disposed) return
    this.missionResultOpen = true
    const result = payload.result
    const complete = result.outcome === 'victory'
    const merit = result.merit
    const verdict = missionVerdict(payload.faction, payload.missionKind, complete, Boolean(result.defense))
    const defenseText = result.defense ? `\n居民：平安 ${result.defense.civilianSurvived} 人・遇害 ${result.defense.civilianDeaths} 人` : ''
    const combined = result.meritStats ? `\n全隊戰果：擊倒 ${result.meritStats.kills} 人｜造成 ${Math.round(result.meritStats.damageDealt)} 傷害${result.meritStats.structureDamage > 0 ? `｜破壞工事 ${Math.round(result.meritStats.structureDamage)}` : ''}${result.meritStats.gateBreaches > 0 ? `｜攻破城門 ${result.meritStats.gateBreaches} 次` : ''}` : ''
    const illegalText = payload.duelFailureReason === 'illegal_attack' ? `\n\n${UNARMED_FOUL_LINE}` : ''
    const squadSkills = formatPersonalSkillXp(payload.personalSkillXp)
    const skillText = squadSkills ? `\n私兵技能經驗：${squadSkills}（回人資中心付軍功升級）` : ''
    const dealtDamage = (result.meritStats ?? result.stats).damageDealt > 0
    if (payload.duelTutorialCareerId) {
      const panel = this.openPanel(complete ? '新兵切磋 · 勝利' : '新兵切磋 · 結束',
        `${verdict}\n\n軍功 +${merit.total}\n\n想再切磋，隨時找士官長安排 1v1。現在先回去找士官長，接你的第一個正式任務。`)
      this.button(panel, `返回 ${townName(payload.faction)}`, () => this.relayedArmy?.requestReturnToTown())
      return
    }
    const objectiveMerit = result.objective ? result.objective.merit : 0
    const objectiveText = result.objective
      ? `\n\n${result.objective.achieved ? '✔' : '✘'} ${result.objective.summary}${objectiveMerit ? `（+${objectiveMerit} 軍功）` : ''}`
      : ''
    const meritSection = result.objective
      ? `\n\n軍功 +${merit.total}\n（守城 ${merit.total - objectiveMerit}・目標 ${objectiveMerit}）`
      : `\n\n${meritLine(merit, dealtDamage)}`
    playStinger(complete ? 'victory' : 'defeat')
    const panel = this.openPanel(
      result.defense || result.objective ? `守城戰 · ${complete ? '勝利' : '失利'}` : complete ? '任務成功' : '任務失敗',
      `${verdict}\n\n你的表現\n${playerPerformanceLine(result.stats)}${combined}${skillText}${defenseText}${objectiveText}${meritSection}${illegalText}`)
    this.button(panel, payload.missionKind === 'captain-patrol-command' ? '直接返回城鎮' : `返回 ${townName(payload.faction)}`, () => this.relayedArmy?.requestReturnToTown())
  }

  private completeRelayedReturnToTown(): void {
    this.missionResultOpen = false
    this.dispose()
    exitRelayedGuestToPage('town', TOWN_ENTRY_KEY)
  }

  /** Guest: the host went into the tutorial; services stay open on the guest's own save until it returns. */
  private enterCoopHostAway(): void {
    if (!this.coopGuest || this.coopHostAway) return
    this.coopHostAway = true
    this.coopHostHostile = false
    for (const id of COOP_GUEST_SERVICE_IDS) {
      if (this.coopServiceMirror(id)) continue
      const local = id === 'cat' ? this.cat : this.residents.find(resident => resident.spec.id === id && !resident.npc.dead)?.npc
      if (!local || local.dead) continue
      if (!local.group.parent) this.scene.add(local.group)
      this.coopAwayStandIns.set(id, local)
    }
  }

  /** Guest while the host is away: stand-in service residents only idle in place. */
  private updateCoopAwayStandIns(dt: number): void {
    const camera = this.camera.position
    for (const body of this.coopAwayStandIns.values()) {
      const p = body.group.position, yaw = body.group.rotation.y
      if (body instanceof NPC) body.updateCoopPuppet(dt, p.distanceTo(camera), { x: p.x, y: p.y, z: p.z, yaw, speed: 0, action: 'idle',
        ranged: false, shieldRaised: false, sprinting: false, draw: 0, hp: body.hp, dead: false })
      else body.updateCoopPuppet(dt, p.x, p.y, p.z, yaw, 0, 0, false, false)
    }
  }

  /** Guest: the "?" over each service follows the resident this page shows for it (mirror or stand-in). */
  private syncCoopServiceMarkers(): void {
    for (const [id, marker] of this.serviceMarkers) {
      const body = this.coopServiceBody(id)?.group
      if (body && marker.parent !== body) body.add(marker)
      marker.visible = Boolean(body?.parent && body.visible) && this.serviceAvailable(id)
    }
  }

  /** Guest: the host's mirrored resident (or cat) offering this service. */
  private coopServiceMirror(id: string): NPC | Mount | null {
    return (id === 'cat' ? this.coopGuestMounts.find(mount => mount.type === MountType.BLACK_CAT && !mount.dead)
      : this.coopGuestNpcs.find(npc => npc.combatantId === id && !npc.dead)) ?? null
  }

  /** Guest: whoever this page shows offering the service; the stand-in only while the host is away. */
  private coopServiceBody(id: string): NPC | Mount | null {
    return this.coopServiceMirror(id) ?? (this.coopHostAway ? this.coopAwayStandIns.get(id) ?? null : null)
  }

  /** Guest frame: own walking/riding and the host's mirrored Town; no services, combat or mission rules. */
  private updateCoopGuestTown(dt: number): void {
    // The guest's own clock: mount impact cooldowns read it (the host's ready frame never runs here).
    this.elapsed += dt
    // Q / backquote: orders for this guest's own squad, once the host's Town mission brought it in.
    if (!this.panel && !this.equipment.visible && !this.player.dead && this.personalCommands?.update()) this.player.clearTownAction()
    if (!this.panel && !this.equipment.visible) {
      if (this.spectator) this.spectator.update(this.input, dt)
      else this.orbit.update(this.input, dt, this.world.obstacles)
      if (!this.player.dead) this.player.update(dt, this.input, this.orbit.cameraYaw, this.orbit.getAimPoint(new THREE.Vector3()),
        this.player.currentMount?.isFlyingMount ? this.world.airspaceObstacles : this.world.obstacles, this.stamina,
        this.quiver, sound, this.inventory, this.skills.getRangedMultiplier(), true)
      this.player.group.updateWorldMatrix(true, true)
      this.interaction()
    }
    this.keepCoopBorrowedMount()
    this.careerMounts.update(dt)
    this.updateCameraFrustum()
    this.relayedArmy?.syncCamera(this.camera, dt)
    this.coopGuest!.updateWorld(dt)
    this.personalCommands?.postUpdate()
    this.updateCoopAwayStandIns(dt)
    this.syncCoopServiceMarkers()
    this.updateCoopGuestCombat(dt)
    this.updateCoopVisualArrows(dt)
    if (this.coopGuestRaceText) renderTownHint(this.hint, this.coopGuestRaceText)
  }

  /**
   * Guest: a stable or field horse this page built left the scene with the other local actors, so
   * riding it would move an invisible body. The ridden horse rejoins the scene and stays the guest's
   * own (the host shows it from the guest's state) until another one is taken.
   */
  private keepCoopBorrowedMount(): void {
    const ridden = this.player.currentMount
    if (!ridden || ridden === this.careerMounts?.activeMount || ridden === this.coopBorrowedMount) return
    this.coopBorrowedMount?.group.removeFromParent()
    this.coopBorrowedMount = null
    if (ridden.group.parent || this.coopGuestMounts.includes(ridden)) return
    this.scene.add(ridden.group)
    this.coopBorrowedMount = ridden
  }

  /**
   * Host: the stable horse the guest rides (or left parked) is shown once, as the guest's proxy
   * mount. This scene's own copy leaves the scene, so nobody here sees, rides or bumps into it,
   * and the guest's mirror of it is withdrawn; it returns when the guest gives it back.
   */
  private syncCoopLentHorse(): void {
    const lent = new Set<Mount>()
    for (const key of this.coopHost?.guestBorrowedMounts ?? []) {
      const horse = this.stableHorses[stableIndex(key)]
      if (horse && !horse.dead && !horse.riderNpc && !horse.riderPlayer) lent.add(horse)
    }
    for (const horse of this.coopLentHorses) {
      if (lent.has(horse)) continue
      this.coopLentHorses.delete(horse)
      if (!horse.disposed && !horse.group.parent) this.scene.add(horse.group)
    }
    for (const horse of lent) {
      if (this.coopLentHorses.has(horse)) continue
      this.coopLentHorses.add(horse)
      horse.group.removeFromParent()
    }
  }

  /** Co-op host: menus never freeze the Town while the partner is in it; only this player's control pauses. */
  private get coopWorldKeepsRunning(): boolean {
    return Boolean(this.coopHost?.guestProxies.length && !this.result && !this.missionResultOpen
      && !this.spawnErrorShown && !this.deploymentFailed && !this.profile.activeRace
      && (!this.retirementFinale?.active || Boolean(this.commandRelay)))
  }

  /** Host: a Town mission is running, so guests' own squads fight in it. */
  private coopMissionTakesGuestSquads(): boolean {
    const active = this.profile.activeMission
    return Boolean(this.defense?.active || active && !active.result)
  }

  /** Host: the guests' living proxies, targets and fighters in a hostile Town. */
  private get coopPartners(): NPC[] {
    return this.coopHost?.guestProxies.filter(proxy => !proxy.dead) ?? []
  }

  private isCoopPartner(npc: NPC): boolean { return !npc.dead && this.coopHost?.seatOf(npc) != null }

  /** Host: the shared Town is lost only when every player is down. */
  private get coopTeamDown(): boolean { return this.player.dead && !this.coopPartners.length }

  /**
   * Host: the guest's hit, by the host's own Town routing. Field enemies (bandits, siege attackers,
   * roaming armies and their mounts) take it as the partner's hit; residents and Town animals start
   * the shared hostility exactly like the host's own hit.
   */
  private coopGuestHitsTown(target: NPC | Mount, amount: number, context: CombatDamageContext, partner: NPC): void {
    if (this.duel?.active || this.profile.activeRace || this.result) return
    if (partner.dead || target.dead || amount <= 0) return
    if (this.retirementFinale?.active) {
      if (!this.commandRelay || this.retirementFinale.frozen) return
      const finaleTarget = target instanceof NPC
        ? this.retirementFinale.owns(target)
        : this.residents.some(resident => resident.homeMount === target && this.retirementFinale!.owns(resident.npc))
      if (!finaleTarget) return
      const result = target instanceof NPC
        ? damageNpc(target, amount, { ...context, hostileToTarget: true })
        : damageMount(target, amount, { ...context, hostileToTarget: true })
      if (context.method === 'mount-impact' && target instanceof NPC && result.hitSuccess && !result.isMountHit && partner.mount)
        applyMountImpactKnockback(partner.mount, target, { obstacles: this.world.obstacles, worldBound: getScenePlayableWorldBound(this.scene) })
      if (result.appliedDamage > 0) this.damageNumbers.spawn(result.appliedDamage, (target instanceof NPC ? target.combatPosition : target.group.position).clone())
      return
    }
    if (target instanceof NPC && this.isCoopGuestFieldTarget(target)) {
      this.hitFieldNpc(target, amount, context.method, partner, context.contact, context.source)
      // Like the host's own hit: the struck camp turns on the players.
      if (target.faction === Faction.BANDIT && !this.isRetirementEvacuating(target)) this.mission.provokeGroupFor(target)
      return
    }
    const enemyTownOperation = this.defense?.active?.kind === 'commander-sky-raid'
      || this.defense?.active?.kind === 'commander-decapitation'
    const townOwned = target instanceof NPC
      ? this.residents.some(resident => resident.npc === target)
      : target === this.cat || this.stableHorses.includes(target) || this.residents.some(resident => resident.homeMount === target)
    const enemyTownMount = target instanceof Mount && enemyTownOperation
      && this.residents.some(resident => resident.homeMount === target)
    if (!townOwned || enemyTownMount) {
      if (target instanceof Mount) this.hitBattlefieldMount(target, amount, context.method, partner, context.contact, context.source)
      return
    }
    if (this.defense?.active || this.isProtectedTownAlly(target) || !this.prepareDamage()) return
    const result = target instanceof NPC ? damageNpc(target, amount, context) : damageMount(target, amount, context)
    // A guest's charge throws the resident back from the guest's own mount, as the host's charge does from its own.
    if (context.method === 'mount-impact' && target instanceof NPC && result.hitSuccess && !result.isMountHit && partner.mount)
      applyMountImpactKnockback(partner.mount, target, { obstacles: this.world.obstacles, worldBound: getScenePlayableWorldBound(this.scene) })
    if (result.appliedDamage > 0) this.damageNumbers.spawn(result.appliedDamage, (target instanceof NPC ? target.combatPosition : target.group.position).clone())
    this.activateHostility(); this.persistCasualties()
  }

  /**
   * Host: which actors coopGuestHitsTown would take a guest's hit on, built once per snapshot. Field
   * enemies always; residents only where the host's own hit would start the hostility. Allies the host
   * refuses (four-gate defenders, protected residents, squads) are sent to the guest as spared.
   */
  private coopGuestMayHitRule(): (npc: NPC) => boolean {
    if (this.duel?.active || this.profile.activeRace || this.result) return () => false
    if (this.retirementFinale?.active) {
      if (!this.commandRelay || this.retirementFinale.frozen) return () => false
      return npc => this.retirementFinale!.owns(npc)
    }
    const residents = !this.defense?.active && canStartOrdinaryTownHostility(this.profile)
      ? new Set((this.residents ?? []).map(resident => resident.npc)) : null
    return npc => this.isCoopGuestFieldTarget(npc) || Boolean(residents?.has(npc) && !this.isProtectedTownAlly(npc))
  }

  /** Host: field enemies (bandits, siege attackers, roaming armies) take a guest's hit as the partner's own. */
  private isCoopGuestFieldTarget(npc: NPC): boolean {
    return Boolean(this.outskirts?.owns(npc) || this.enemyEaglePatrol?.owns(npc) || npc.faction === Faction.BANDIT || npc.faction === Faction.ENEMY)
  }

  /** Host: a hostile resident's hit on a guest's proxy (melee, arrow or mount). */
  private damageCoopPartner(source: NPC, amount: number, method: CombatDamageMethod, contact: CombatContact | undefined, partner: NPC): void {
    contact ??= source.unarmedContact
    if (partner.dead || !source.hostileToPlayer || amount <= 0) return
    damageNpc(partner, amount, {
      contact: contact ?? (method === 'melee' ? source.weaponSweep?.contact : undefined), hostileToTarget: true,
      source: createNpcCombatActorRef(source), method, emit: event => this.emitCombatEvent(event, source.currentLod, false),
      weaponId: (method === 'projectile' ? source.rangedWeaponId : (contact?.attackSource === 'unarmed' ? 'unarmed' : source.meleeWeaponId)) ?? undefined,
    })
  }

  /** The player's shield bash landed: shove the nearest hostiles in front through the usual Town routing. */
  private resolvePlayerShieldBash(): void {
    const targets = this.runtimeCombatActors().filter(target => !target.dead && !this.isProtectedTownAlly(target))
    resolveShieldBash(this.player.combatPosition, this.player.facingYaw, targets, {
      hit: target => {
        const before = target.hp
        const contact = { kind: 'body' as const, time: 0, target }
        if (this.race?.actors.includes(target) || this.duel?.isMissionTarget(target) || this.outskirts?.owns(target)
          || this.enemyEaglePatrol?.owns(target) || target.faction === Faction.BANDIT || target.faction === Faction.ENEMY) this.hitFieldNpc(target, SHIELD_BASH_DAMAGE, 'melee', undefined, contact)
        else this.hitResident(target, SHIELD_BASH_DAMAGE, 'melee', contact)
        return target.hp < before
      },
      feedback: (target, outcome) => this.shieldBashFeedback(target, outcome),
    })
  }

  private shieldBashFeedback(target: NPC, outcome: ShieldBashOutcome): void {
    playShieldBashFeedback(sound, this.damageNumbers, target.combatPosition, outcome)
  }

  /** Guest: its own melee, fists and arrows against the host's mirrored Town; the host judges every hit. */
  private updateCoopGuestCombat(dt: number): void {
    const player = this.player
    // Only what the host would take a hit on: the swing passes through allies the host spares (four-gate defenders).
    const guest = this.coopGuest
    const targets = this.coopGuestNpcs.filter(npc => !npc.dead && npc.faction !== Faction.PLAYER && npc.group.visible && npc.group.parent && (!guest || guest.canHit(npc)))
    const sparedMounts = new Set<Mount>()
    if (guest) for (const npc of this.coopGuestNpcs) if (npc.mount && !guest.canHit(npc)) sparedMounts.add(npc.mount)
    const mounts = this.coopGuestMounts.filter(mount => !mount.dead && mount.group.visible && mount !== player.currentMount && !sparedMounts.has(mount))
    for (let i = this.coopGuestArrows.length - 1; i >= 0; i--) {
      const arrow = this.coopGuestArrows[i]
      arrow.update(dt, player, targets, this.world.obstacles, () => {}, () => damagePlayer(player, 0, this.hp, null), undefined, false, mounts, [], undefined, undefined, this.world.faction)
      if (!arrow.isAlive) this.coopGuestArrows.splice(i, 1)
    }
    const shieldBashLanded = player.consumeShieldBashImpact()
    if (player.dead) { player.consumeFistStrikes(); return }
    const source = createPlayerCombatActorRef(player)
    // A charge tramples like the host's own: the hit goes to the host, which applies it under the Town's rules.
    const playerMount = player.currentMount
    if (playerMount && !playerMount.dead) for (const target of targets) {
      if (!checkMountImpact(playerMount, target.combatPosition, .5)) continue
      applyMountImpactDamage(playerMount, target, target.combatPosition, this.elapsed, amount => {
        const result = damageNpc(target, Math.round(amount * this.skills.getMountedImpactMultiplier()),
          { source, method: 'mount-impact', contact: { kind: 'body', time: 0, target } })
        if (!result.hitSuccess || result.appliedDamage <= 0) return
        this.damageNumbers.spawn(result.appliedDamage, target.combatPosition.clone().add(new THREE.Vector3(0, 1, 0)))
        sound?.playHorseImpact(target.currentLod, true, target.combatPosition)
      })
    }
    // The host owns these soldiers' guard; the guest's shove only sends its damage.
    if (shieldBashLanded) resolveShieldBash(player.combatPosition, player.facingYaw, targets, {
      canBreakGuard: false,
      hit: target => damageNpc(target, SHIELD_BASH_DAMAGE, { source, method: 'melee', contact: { kind: 'body', time: 0, target } }).hitSuccess,
      feedback: (target, outcome) => this.shieldBashFeedback(target, outcome),
    })
    const weapon = this.inventory.activeMelee
    if (!weapon) {
      for (const strike of player.consumeFistStrikes()) {
        const contact = traceFistStrike(strike, player.position, [...targets, ...mounts], this.world.obstacles)
        if (!contact) continue
        const amount = unarmedDamage(this.skills.getMultiplier('unarmed'), player.heroAssetId)
        const context = { source, method: 'melee' as const, weaponId: 'unarmed', contact }
        if (contact.kind === 'mount' && contact.mount) damageMount(contact.mount, amount, context)
        else if (contact.target instanceof NPC) damageNpc(contact.target, amount, context)
      }
      return
    }
    if (!player.isHitFrame(this.inventory.equippedMelee)) return
    const damage = calculatePlayerMeleeDamage({
      baseDamage: weapon.damageMax, combatKind: weapon.combatKind, isLance: weapon.isLance === true,
      isMounted: player.isMounted, mountSpeed: player.currentMount?.movementSpeed ?? 0,
      oneHandedMultiplier: this.skills.getMultiplier(resolveCombatSkill('melee', weapon, Boolean(this.inventory.shieldEnabled && this.inventory.equippedShield))!),
      faction: player.characterFaction, hasShield: this.inventory.shieldEnabled, heroAssetId: player.heroAssetId ?? undefined,
    })
    const contact = player.weaponSweep.traceFirst(targets, mounts, player.currentMount)
    if (!contact) {
      // Siege vehicles and gates: the host judges the hit by its own siege rules.
      const structure = this.coopGuestStructureContact(player.getWeaponGripPosition(new THREE.Vector3()), player.getSwordTipPosition())
      if (!structure) return
      player.markHitProcessed()
      const result = damageObstacle(structure.target, damage.damage, { source, method: 'melee', weaponId: weapon.id })
      if (result.appliedDamage > 0) { this.damageNumbers.spawn(result.appliedDamage, structure.point); sound?.playSwordHit(0, true, structure.point) }
      return
    }
    player.markHitProcessed()
    const target = contact.target as NPC | Mount
    const amount = Math.round(damage.damage * getAntiCavalryMultiplier(weapon.combatKind, player.isMounted, contact.kind === 'mount' || target.isMounted))
    const context = { source, method: 'melee' as const, weaponId: weapon.id, contact }
    const result = contact.kind === 'mount' && contact.mount ? damageMount(contact.mount, amount, context) : target instanceof NPC ? damageNpc(target, amount, context) : null
    if (result?.hitSuccess && result.appliedDamage > 0) {
      const struck = target instanceof NPC ? target.combatPosition : target.group.position
      this.damageNumbers.spawn(result.appliedDamage, struck.clone().add(new THREE.Vector3(0, 1, 0)))
      sound?.playSwordHit(0, true, struck)
    }
  }

  /** Guest: the first mirrored siege vehicle or gate box the blade crosses. */
  private coopGuestStructureContact(from: THREE.Vector3, to: THREE.Vector3): { target: DamageableObstacle; point: THREE.Vector3 } | null {
    const structures = new Set(this.coopGuest?.structures().values() ?? [])
    if (!structures.size) return null
    const direction = to.clone().sub(from), length = direction.length()
    if (length < 1e-6) return null
    const ray = new THREE.Ray(from, direction.multiplyScalar(1 / length)), box = new THREE.Box3(), point = new THREE.Vector3()
    for (const obstacle of this.world.obstacles) {
      const target = obstacle.damageable
      if (!target || target.destroyed || !structures.has(target) || !target.isDamageableBy(this.world.faction)) continue
      if (ray.intersectBox(box.copy(obstacle.box).expandByScalar(.45), point) && point.distanceTo(from) <= length) return { target, point: point.clone() }
    }
    return null
  }

  private openCoopGuestMenu(): void {
    if (this.disposed || this.panel || this.equipment.visible) return
    const panel = this.openPanel('合作模式', '你在主機的城鎮裡。接任務、指揮部隊由主機負責；城裡沒在打仗時，商店、馬廄、人資中心和晉升都能自己用。')
    const resume = panel.querySelector('button')
    if (resume) resume.textContent = '繼續'
    this.button(panel, '離開房間', () => { void leaveCoopGuestRoom() })
  }

  private siegeOpeningPending = false
  /** Called after the entry removes its loading overlay. */
  start(): void {
    if (!this.coopGuest && coopSession().isHost) this.attachCoopHost()
    this.last = performance.now()
    this.raf = requestAnimationFrame(t => {
      if (this.disposed) return
      this.frame(t)
      this.scheduleSiegeOpening()
    })
  }
  private scheduleSiegeOpening(): void {
    if (!this.deploymentReady || !this.siegeOpeningPending || this.profile.activeMission?.result) return
    this.siegeOpeningPending = false
    requestAnimationFrame(() => { if (!this.disposed) void (this.defense.assault ? this.playAssaultAlert() : this.playTownDefenseAlert()) })
  }
  private async playAssaultAlert(): Promise<void> {
    const missionId = this.profile.activeMission?.id
    const played = await sound.playTownAlarm(true)
    if (played && !this.disposed && this.profile.activeMission?.id === missionId && !this.profile.activeMission?.result) sound.playCommanderCommand(this.profile.faction, 'attack')
  }
  private createCareerSkillSaveScheduler(): CareerSkillSaveScheduler {
    return new CareerSkillSaveScheduler({
      save: () => this.saveCareerSkills(),
      blocked: () => Boolean(this.retirementFinale?.frozen),
      onSaveFailed: () => { this.notice = '技能進度保存失敗，請稍後重試。' },
    })
  }

  /**
   * Town is the only writer of this profile while the scene lives (every other save publishes `this.profile`
   * first), so cloning the in-memory profile cannot drop newer stored state. Unlike the battle scene it
   * therefore does not re-read the store; the publish happens only after the write succeeded.
   */
  private saveCareerSkills(): boolean {
    if (this.relayedArmy) return true
    const next = cloneCareerProfile(this.profile)
    next.skills = this.skills.skillState
    if (next.careerRetirement?.phase === 'final-stand' && !this.retirementFinale?.frozen) this.captureRetirementResources(next)
    if (!this.store.save(next)) return false
    this.profile = next
    this.synchronizeEaglePatrolPolicy()
    this.outskirts?.synchronizeRank()
    return true
  }

  private restoreOutskirtsCheckpoint(): void {
    this.outskirts?.restoreCheckpoint(this.profile.activeMission?.patrolOutskirts ?? this.profile.townOutskirts?.[this.world.faction])
  }

  /** Acceptance still uses the existing stage-save-live-effects transaction. */
  startCommanderRetirement(acceptedAt: number = Date.now()): boolean {
    if (this.world.faction !== this.profile.faction || this.sceneContext.missionOnlyResidents) return false
    const staged = startCommanderRetirement(this.profile, acceptedAt)
    if (!staged.started) return false
    // Capture casualties, pending identities and original mount ownership before acceptance.
    staged.profile.personalSquadRuntime = this.personalSquad?.checkpoint() ?? staged.profile.personalSquadRuntime
    return this.commit(staged.profile)
  }

  /** Persisted phase is the source of truth on both acceptance and scene restore. */
  private applyRetirementDeparture(): void {
    if (!this.profile.careerRetirement) return
    if (this.world.faction !== this.profile.faction || this.sceneContext.missionOnlyResidents) return
    this.outskirts?.applyRetirementPolicy()
    this.enemyEaglePatrol?.applyRetirementPolicy()
    this.mission?.applyRetirementPolicy()
    if (this.profile.careerRetirement?.phase !== 'departing' || this.retirementDepartureApplied || !this.personalSquad) return
    for (const shot of this.shots ?? []) if (shot.source && this.isRetirementEvacuating(shot.source)) shot.arrow.destroy()
    this.personalSquad.follow()
    this.retirementDepartureApplied = true
    this.notice = '長官，敵方巡邏隊正在撤退。\n連土匪都走了……他們不是怕我們。他們是在替某件事讓路。'
  }

  /** Resources are saved independently of the irreversible retirement phase. */
  private captureRetirementResources(next: CareerProfile): void {
    const position = (group: THREE.Group) => ({ x: group.position.x, y: group.position.y, z: group.position.z, yaw: group.rotation.y })
    const mount = this.careerMounts.activeMount
    next.skills = this.skills.skillState
    next.personalSquadRuntime = this.personalSquad?.checkpoint() ?? next.personalSquadRuntime
    next.playerAerialState = captureCareerAerialState(this.player, this.personalSquad?.sceneKey ?? 'town-home')
    next.retirementRuntime = {
      player: { position: position(this.player.group), hp: this.player.dead ? 0 : this.player.hp,
        stamina: this.player.staminaValue, arrows: this.player.arrowCount,
        shieldImpact: this.player.shield.shieldImpactRemaining, shieldDurability: this.player.shield.captureDurability(),
        mounted: Boolean(mount && this.player.currentMount === mount) },
      mountState: this.careerMounts.checkpoint(),
      ...(mount ? { mount: { armorImpactRemaining: mount.armorImpactRemaining, position: position(mount.group), hp: mount.dead ? 0 : mount.currentHp,
        ...(mount.flight ? { flight: mount.flight.snapshot() } : {}) } } : {}),
    }
    this.retirementMobilization?.capture(next)
    this.retirementFinale?.captureStats(next)
  }

  private restoreRetirementPlayer(): void {
    const saved = this.profile.retirementRuntime
    if (this.profile.careerRetirement?.phase !== 'final-stand' || !saved) return
    const point = saved.player.position
    this.player.group.position.set(point.x, point.y, point.z)
    this.player.faceDirection(Math.sin(point.yaw), Math.cos(point.yaw))
    this.careerMounts.restoreActiveMount()
    const mount = this.careerMounts.activeMount
    if (mount && saved.mount) {
      mount.restoreArmor(saved.mount.armorImpactRemaining)
      const p = saved.mount.position
      mount.group.position.set(p.x, p.y, p.z); mount.group.rotation.y = p.yaw
      mount.currentHp = Math.min(mount.maxHp, saved.mount.hp)
      if (!saved.player.mounted && this.player.currentMount === mount) this.player.dismountFromMount()
      if (saved.mount.flight && mount.flight) {
        mount.flight.restore(saved.mount.flight)
        mount.group.rotation.set(-saved.mount.flight.pitch, saved.mount.flight.yaw, saved.mount.flight.bank, 'YXZ')
      }
      if (saved.player.mounted) this.player.syncMountTransform()
    }
    this.player.setHp(saved.player.hp)
    this.player.setStamina(saved.player.stamina)
    this.player.setArrowCount(saved.player.arrows)
    if (saved.player.shieldDurability) this.player.shield.restoreDurability(saved.player.shieldDurability)
    else this.player.shield.shieldImpactRemaining = Math.min(this.player.shield.shieldImpactMax, saved.player.shieldImpact)
    if (saved.player.hp <= 0 && !this.player.dead) this.player.takeDamage(this.player.maxHp * 100, this.hp)
  }

  testRetirementFallen(): boolean {
    if (!import.meta.env.DEV || new URLSearchParams(location.search).get('careerQa') !== 'retirement'
      || !this.retirementFinale?.active || this.retirementFinale.frozen || this.player.dead) return false
    this.closePanel()
    this.player.takeDamage(this.player.maxHp * 100, this.hp)
    this.retirementFinale.afterCombat(this.player.combatPosition, this.player.dead)
    return this.player.dead
  }

  testRetirementEscaped(): boolean {
    if (!import.meta.env.DEV || new URLSearchParams(location.search).get('careerQa') !== 'retirement'
      || !this.retirementFinale?.active || this.retirementFinale.frozen || this.player.dead) return false
    if (!this.retirementFinale.fastForwardForQa()) return false
    this.closePanel()
    return true
  }

  private commit(profile: CareerProfile, change: TownProfileChange = 'ordinary'): boolean {
    if (this.coopGuest) return this.commitCoopGuestProfile(profile)
    const latest = this.store.loadChecked()
    if (latest.error || !latest.profile || latest.profile.tutorial?.careerId !== this.profile.tutorial?.careerId
      || profile.tutorial?.careerId !== this.profile.tutorial?.careerId) {
      this.notice = '存檔在別處更新過了，這次操作沒存到。請重新載入。'; return false
    }
    const ownership = (value: CareerProfile) => JSON.stringify([
      value.activeMission?.id, value.activeOutpostMission?.id, value.activeRace?.id,
      value.careerRetirement?.acceptedAt, value.careerRetirement?.phase,
      value.townEvent?.id, value.townEvent?.state,
    ])
    if (ownership(latest.profile) !== ownership(this.profile)) {
      this.notice = '存檔在別處更新過了，請重新載入。'; return false
    }
    // Reject a concurrent tutorial commit as a whole: merging only its receipt into an old
    // balance would retain the receipt while erasing the associated merit award.
    if (JSON.stringify(latest.profile.tutorial) !== JSON.stringify(this.profile.tutorial)) {
      this.notice = '教學紀錄已更新，請重新載入後再操作。'; return false
    }
    const scene = this
    return commitTownProfile({
      applyRetirementDeparture: () => scene.applyRetirementDeparture(),
      get captainPatrol() { return scene.captainPatrol },
      captureRetirementResources: (next) => scene.captureRetirementResources(next),
      get careerMounts() { return scene.careerMounts },
      get careerSaveFailures() { return scene.careerSaveFailures },
      set careerSaveFailures(value) { scene.careerSaveFailures = value },
      get careerSkillsDirty() { return scene.careerSkillSave.dirty },
      set careerSkillsDirty(value) { if (value) scene.careerSkillSave.markDirty(); else scene.careerSkillSave.clearDirty() },
      get civilianCommand() { return scene.civilianCommand },
      clearCareerSkillSaveTimer: () => scene.careerSkillSave.cancel(),
      get defense() { return scene.defense },
      get deploymentPage() { return scene.missionBoard.page },
      set deploymentPage(value) { scene.missionBoard.page = value },
      get eagleGarrison() { return scene.eagleGarrison },
      get enemyEaglePatrol() { return scene.enemyEaglePatrol },
      get garrisonRestored() { return scene.garrisonRestored },
      get mission() { return scene.mission },
      get notice() { return scene.notice },
      set notice(value) { scene.notice = value },
      get outskirts() { return scene.outskirts },
      get patrol() { return scene.patrol },
      get personalCommands() { return scene.personalCommands },
      get personalSquad() { return scene.personalSquad },
      get player() { return scene.player },
      get orbit() { return scene.orbit },
      resolveSergeantReturnPoint: () => scene.resolveSergeantReturnPoint(),
      deferSergeantReturn: () => scene.deferSergeantReturn(),
      get profile() { return scene.profile },
      set profile(value) { scene.profile = value },
      get race() { return scene.race },
      get residentReturnPending() { return scene.residentReturnPending },
      set residentReturnPending(value) { scene.residentReturnPending = value },
      get residents() { return scene.residents },
      get restoringAerialState() { return scene.restoringAerialState },
      get retirementMobilization() { return scene.retirementMobilization },
      get sceneContext() { return scene.sceneContext },
      get skills() { return scene.skills },
      get store() { return scene.store },
      synchronizeCommandActors: () => scene.synchronizeCommandActors(),
      synchronizeEaglePatrolPolicy: () => scene.synchronizeEaglePatrolPolicy(),
      get townCommand() { return scene.townCommand },
      get townRefitOnReturn() { return scene.townRefitOnReturn },
      set townRefitOnReturn(value) { scene.townRefitOnReturn = value },
      unavailableTownCavalryActorIds: (includeReturning) => scene.unavailableTownCavalryActorIds(includeReturning),
      get world() { return scene.world },
      cancelCareerAudio: () => sound?.cancelCareerAudio(),
    }, profile, change)
  }

  private persistPersonalSquad(dt: number, force = false): void {
    if (this.retirementFinale?.frozen) return
    if (!force && !this.profile.careerRetirement && this.personalSaveElapsed + dt < TOWN_PERSONAL_CRITICAL_MIN_SECONDS) {
      const hasCheckpointSource = Boolean(
        this.civilianCommand?.hasCheckpoint
        || this.personalSquad?.hasCheckpoint
        || this.townCommand?.hasCheckpoint
        || this.profile.personalSquadRuntime
        || this.profile.playerAerialState
        || this.eagleGarrison?.hasActiveCheckpoint
        || this.outskirts?.hasCheckpoint
        || this.enemyEaglePatrol?.hasCheckpoint
        || this.patrol?.hasCheckpoint
        || this.player.dead
        || this.player.isFalling
        || this.player.currentMount?.isFlyingMount,
      )
      if (hasCheckpointSource) this.personalSaveElapsed += dt
      return
    }
    const saved = this.personalSquad?.checkpoint()
    const aerial = captureCareerAerialState(this.player, this.personalSquad?.sceneKey ?? 'town-home')
    const garrison = this.eagleGarrison?.snapshot(`town:${this.world.faction}`)
    const garrisonActive = Boolean(garrison?.pairs.some(pair => pair.duty !== 'standby' || pair.hp === 0 || pair.mount.hp === 0))
    const townCommand = this.townCommand?.hasCheckpoint ? this.townCommand : undefined
    if (!this.civilianCommand?.hasCheckpoint && !saved && !townCommand && !this.profile.personalSquadRuntime && !aerial && !this.profile.playerAerialState && !garrisonActive && !this.outskirts?.hasCheckpoint && !this.enemyEaglePatrol?.hasCheckpoint && !this.patrol?.hasCheckpoint && !this.profile.careerRetirement?.mobilization) return
    this.personalSaveElapsed += dt
    const critical = JSON.stringify([this.profile.careerRetirement?.phase === 'final-stand' ? this.player.dead : undefined, this.retirementMobilization?.criticalSignature, this.patrol?.criticalSignature, this.civilianCommand?.criticalSignature, this.enemyEaglePatrol?.criticalSignature, this.outskirts?.criticalSignature, townCommand?.criticalSignature, garrison?.pairs.map(pair => [pair.riderId, pair.duty, pair.hp === 0, pair.mount.hp === 0]), aerial?.dead, Boolean(aerial?.fall), Boolean(aerial?.mount), saved?.state, saved?.memberIds.map(id => {
      const member = saved.members[id]
      return [member.status, member.order, member.mount?.hp === 0, member.formation?.commandId]
    })])
    if (!townPersonalCheckpointDue(this.personalSaveElapsed, critical !== this.personalCriticalState, force, Boolean(this.profile.careerRetirement))) return
    const next = cloneCareerProfile(this.profile)
    next.playerAerialState = aerial
    const active = next.activeMission ?? next.activeOutpostMission
    if (active?.personalSquad && saved) active.personalSquad = saved
    else if (!active) next.personalSquadRuntime = saved
    if (this.commit(next)) { this.personalSaveElapsed = 0; this.personalCriticalState = critical }
  }

  private bindBlockingProgression(player = this.player): void {
    player.setDamageHud(this.hp)
    syncPlayerSkillCombatLevels(player, this.skills.skillState)
    player.onShieldBlock = impact => this.awardCareerSkillXp({ skill: 'blocking', xp: impact * SHIELD_CONFIG.xpPerBlockedImpact })
  }

  private releaseDefensePresentation?: () => void
  private releaseCorpseRetention?: () => void
  /**
   * Hit feel and feedback see each event once: routed events arrive here through
   * awardCareerDamageXp, and mission actors bound straight to the defense stream (four-gate
   * attackers, building hits during an assault) arrive through its subscription.
   */
  private presentCombatEvent(event: CombatEvent): void {
    if (presentedCombatEvents.has(event)) return
    presentedCombatEvents.add(event)
    this.combatFeel?.handle(event)
    this.combatFeedback?.handle(event)
  }

  /** Damage events own offensive progression; manual shield absorption owns Blocking only. */
  private awardCareerDamageXp(event: CombatEvent, lod = 0, priority = event.source.actorType === 'player'): void {
    // Single entry for every Town combat event (routed NPC events and the player's direct hits).
    this.presentCombatEvent(event)
    playAppliedPunchHit(event, sound, lod, priority)
    const weapon = event.type === 'damage_applied' && event.weaponId
      ? WEAPONS[event.weaponId] : this.inventory.activeMelee
    const award = resolveActivePlayerSkillProgressionAward(event, {
      dead: this.player.dead, spectatorOnly: this.player.spectatorOnly, observer: Boolean(this.spectator),
    }, weapon, this.player.hasShield)
    if (award) this.awardCareerSkillXp(award)
  }

  private hasActiveCareerMission(): boolean {
    return Boolean(
      (this.profile.activeMission && !this.profile.activeMission.result)
      || (this.profile.activeOutpostMission && !this.profile.claimedBattleIds.includes(this.profile.activeOutpostMission.id))
      || (this.profile.activeRace && !this.profile.activeRace.result),
    )
  }

  private awardCareerSkillXp(award: SkillProgressionAward): void {
    const manualMissionOnly = this.hasActiveCareerMission() || Boolean(this.relayedArmy)
    applyTownSkillXp(award, {
      canAward: () => canAwardPlayerSkillProgression({ dead: this.player.dead, spectatorOnly: this.commandRelay ? false : this.player.spectatorOnly, observer: Boolean(this.spectator) }),
      profile: () => this.profile, publishProfile: next => { this.profile = next },
      skillState: () => this.skills.skillState, addXp: (skill, xp) => this.skills.addXp(skill, xp, sound),
      syncPlayerLevels: state => syncPlayerSkillCombatLevels(this.player, state),
      markDirty: () => this.careerSkillSave.markDirty(),
      flushNow: manualMissionOnly ? () => {} : () => { this.careerSkillSave.flush() },
      scheduleFlush: manualMissionOnly ? () => {} : () => this.careerSkillSave.schedule(),
      onLevelUp: levelsGained => {
        const oldHp = this.player.hp
        const newMaxHp = resolveCareerPlayerMaxHp(this.profile, DEFAULT_PLAYER_MAX_HP)
        this.player.setMaxHp(newMaxHp, false)
        this.player.setHp(Math.min(newMaxHp, oldHp + levelsGained))
        this.hp.setFill(this.player.hpRatio)
      },
    })
  }

  private enterMissionObserver(): void {
    if (this.profile.careerRetirement?.phase === 'completed' || this.spectator) return
    const retirementBattle = this.profile.careerRetirement?.phase === 'final-stand'
    if (!retirementBattle && (!this.profile.activeMission || this.event.hostile) && !this.profile.activeRace) return
    if (this.profile.activeMission?.kind === 'duel') {
      this.input.clear()
      this.player.clearTownAction()
      this.equipment.close()
      return
    }
    this.spectator = new SpectatorCameraController(this.camera)
    this.spectator.worldBound = TOWN_PLAYABLE_WORLD_BOUND
    this.spectator.initFromCamera()
    this.input.clear()
    this.player.clearTownAction()
    this.equipment.close()
    this.target = null
    this.hasPreviousTip = false
    document.getElementById('controls-hint')!.textContent = '觀戰 · WASD 移動 · Space／Ctrl 升降 · Shift 加速'
  }
  private key(e: KeyboardEvent): void {
    if (this.retirementFinale?.frozen || this.relayedArmy?.finaleHud?.frozen) { e.preventDefault(); e.stopImmediatePropagation(); return }
    if (this.panel || this.equipment.visible) {
      // Let focused equipment controls receive arrows, Enter and Space.
      if (this.equipment.visible && (e.target as Element | null)?.closest?.('#character-modal')
        && !['KeyQ', 'Escape', 'Tab'].includes(e.code)) return
      e.stopImmediatePropagation()
      if (this.panel && this.pauseMenuOpen && !e.repeat && e.code === 'KeyS'
        && (this.relayedArmy ? this.relayedArmy.activeMission : this.hasActiveCareerMission() && !this.coopGuest)) {
        e.preventDefault(); this.saveMissionManually(); return
      }
      if (['KeyQ', 'Escape', 'Tab'].includes(e.code)) { e.preventDefault(); if (!this.result && !this.missionResultOpen) this.closePanel() }
      return
    }
    if (e.code === 'Escape') {
      e.preventDefault(); e.stopImmediatePropagation()
      if (!e.repeat) this.openPauseMenu()
      return
    }
    // The co-op guest has no equipment, command or service access in the host's Town.
    if (this.relayedArmy && e.code === 'KeyH' && !e.repeat) { e.preventDefault(); e.stopImmediatePropagation(); this.relayedArmy.startBattle(); return }
    if (this.coopGuest && !(this.relayedArmy && e.code === 'KeyQ') && ['KeyQ', 'KeyG', 'KeyH'].includes(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); return }
    if (this.player.dead) {
      if (['Tab', 'KeyE', 'KeyQ', 'KeyG'].includes(e.code)) { e.preventDefault(); e.stopImmediatePropagation() }
      return
    }
    if (e.repeat) return
    if (e.code === 'KeyH' && this.defense instanceof CommanderFourGateDefenseController && this.defense.phase === 'PREPARING') {
      e.preventDefault(); e.stopImmediatePropagation()
      this.defense.skipPreparation()
      return
    }
    if (e.code === 'Tab') {
      e.preventDefault(); e.stopImmediatePropagation(); this.input.clear(); this.player.clearTownAction(); document.exitPointerLock?.()
      const adapters = createTownCareerEquipmentUI(() => this.profile, () => this.townEquipmentContext(),
        () => this.residents, next => this.commit(next),
        (previous, current, actorIds) => applyTownEquipmentRuntime(
          this.scene,
          this.residents,
          this.mounts,
          previous,
          current,
          actorIds,
          (point, actorId, reusedMount, vacatingMounts) => this.canPlaceMountedCivilian(point, actorId, reusedMount, vacatingMounts),
          {
            getCurrentProfile: () => this.profile,
            isDisposed: () => this.disposed,
            onStatusChange: status => {
              if (this.careerMounts) this.careerMounts.statusText = status
              updateTownEquipmentVisibleStatus(status)
            },
          },
        ))
      this.equipment.open(this.skills, this.inventory, () => this.input.clear(), this.careerMounts, adapters.personal, adapters.town)
      return
    }
    if (e.code === 'KeyE' && this.personalCommands?.isFormationPlacementMode) return
    if (e.code === 'KeyE') {
      e.preventDefault(); e.stopImmediatePropagation()
      // Recheck range and availability at the key event, using the same priority as the hint.
      this.interaction()
      if (this.target) this.talk(this.target)
      else if (this.player.isMounted) this.player.dismountFromMount()
      else if (this.nearbyTemporaryMount?.availableForPlayer) this.player.mountVehicle(this.nearbyTemporaryMount)
    }
  }
  private openPauseMenu(message?: string): void {
    // A guest's way out is leaving the room: its "上一頁" would only tear down the host's Town mirror.
    if (this.coopGuest && !this.relayedArmy) { this.openCoopGuestMenu(); return }
    if (this.disposed || this.retirementFinale?.frozen || this.relayedArmy?.finaleHud?.frozen || this.panel || this.equipment.visible || this.result || this.missionResultOpen) return
    const activeMission = this.relayedArmy ? this.relayedArmy.activeMission : this.hasActiveCareerMission() && !this.coopGuest
    const body = message ?? (activeMission
      ? '按 S 存檔。不存就離開，下次會從任務開頭重來。'
      : '你的生涯都記著，隨時可以回來。')
    const panel = this.openPanel('生涯模式 · 暫停', body)
    this.pauseMenuOpen = true
    const resume = panel.querySelector('button')
    if (resume) resume.textContent = '繼續遊戲'
    if (activeMission) this.button(panel, '存檔 (S)', () => this.saveMissionManually())
    if (!this.relayedArmy && this.profile.activeMission?.duelTutorialCareerId && !this.profile.activeMission.result) {
      this.button(panel, '取消切磋（不算勝負）', () => this.returnToTown('direct'))
    }
    const race = this.relayedArmy ? undefined : this.race
    if (race?.canCancelFailedStoryRace) {
      this.button(panel, '取消本次賽馬（不計勝負）', () => this.leaveRace(true, true))
    } else if (race && raceReturnAction(race.session?.phase, race.canWalkBack, race.returnComplete, true)) {
      this.button(panel, '改為直接返回小鎮', () => this.leaveRace(true))
    }
    this.button(panel, '上一頁', () => this.returnHome())
    appendCombatPresentationToggles(panel, 'town-button')
  }

  private saveMissionManually(): void {
    if (this.relayedArmy) {
      if (this.disposed || this.result || this.missionResultOpen || !this.relayedArmy.activeMission) return
      this.relayedArmy.requestSave(this.captureRelayedPlayerSnapshot())
      return
    }
    if (this.disposed || this.retirementFinale?.frozen || this.result || this.missionResultOpen || !this.hasActiveCareerMission() || this.coopGuest) return
    const failures = this.careerSaveFailures
    const skillsSaved = this.careerSkillSave.flush()
    this.persistPersonalSquad(0, true)
    if (this.captainPatrol?.active) this.captainPatrol.persist(true)
    else if (this.duel?.active) this.duel.persistRuntimeProgress(true)
    else if (this.defense?.active) this.defense.persistRuntimeProgress(true, this.careerMounts.checkpoint())
    else if (this.profile.activeMission) this.mission.persistRuntimeProgress(true)
    this.race?.snapshot()
    const raceSaved = this.race?.persist() ?? true
    const saved = this.commit(this.profile)
    this.panel?.remove(); this.panel = null; this.pauseMenuOpen = false
    const ok = raceSaved && skillsSaved && saved && this.careerSaveFailures === failures
    this.openPauseMenu(ok ? '存好了。' : '存檔失敗。檢查一下瀏覽器空間，再按 S 試一次。')
  }

  private returnHome(): void {
    if (this.relayedArmy) {
      if (this.disposed || this.result || this.missionResultOpen || this.relayedArmy.finaleHud?.frozen) return
      if (this.relayedArmy.finaleHud) {
        this.relayedArmy.requestExitHome(this.captureRelayedPlayerSnapshot())
        return
      }
      this.dispose()
      exitRelayedGuestToPage('home', TOWN_ENTRY_KEY)
      return
    }
    if (this.disposed || this.retirementFinale?.frozen || this.result || this.missionResultOpen) return
    if (this.hasActiveCareerMission()) {
      this.careerSkillSave.cancel()
      this.coopHost?.dispose()
      this.dispose()
      this.onHome()
      return
    }
    const failures = this.careerSaveFailures
    const skillsSaved = this.careerSkillSave.flush()
    this.persistPersonalSquad(0, true)
    if (this.captainPatrol?.active) this.captainPatrol.persist(true)
    else if (this.duel?.active) this.duel.persistRuntimeProgress(true)
    else if (this.defense?.active) this.defense.persistRuntimeProgress(true, this.careerMounts.checkpoint())
    else if (this.profile.activeMission) this.mission.persistRuntimeProgress(true)
    this.race?.snapshot()
    const raceSaved = this.race?.persist() ?? true
    const saved = this.commit(this.profile)
    if (!raceSaved || !skillsSaved || !saved || this.careerSaveFailures !== failures) {
      this.panel?.remove(); this.panel = null; this.pauseMenuOpen = false
      this.openPauseMenu('進度沒存好，還沒回主選單。檢查一下瀏覽器空間，再按「上一頁」試一次。')
      return
    }
    this.coopHost?.dispose()
    this.dispose()
    this.onHome()
  }

  private closePanel(): void {
    this.promotionPreviewCleanup?.(); this.promotionPreviewCleanup = undefined
    this.promotionAttempt = null
    this.pauseMenuOpen = false
    this.panel?.remove(); this.panel = null; this.equipment.close(); this.input.clear(); this.player.clearTownAction(); if (!location.search.includes('nolock')) this.input.requestPointerLock(this.renderer.domElement)
  }
  private openPanel(title: string, text: string): HTMLDivElement {
    this.promotionPreviewCleanup?.(); this.promotionPreviewCleanup = undefined
    this.promotionAttempt = null
    this.pauseMenuOpen = false
    this.personalCommands?.close()
    this.panel?.remove(); this.equipment.close(); this.input.clear(); this.player.clearTownAction(); document.exitPointerLock?.()
    const panel = document.createElement('div'); panel.id = 'town-dialog'; panel.className = 'town-panel'
    const eyebrow = document.createElement('small'); eyebrow.className = 'town-eyebrow'; eyebrow.textContent = this.profile.faction === 'roman' ? 'VINUM · LEGION RECORD' : 'ØKSE · HALL OF WARRIORS'; panel.append(eyebrow)
    const heading = document.createElement('h2'); heading.textContent = title; panel.append(heading)
    const body = document.createElement('p'); body.textContent = text; body.style.whiteSpace = 'pre-line'; panel.append(body)
    if (!this.result && !this.missionResultOpen) this.button(panel, '關閉 · Q / Esc', () => this.closePanel()).classList.add('town-close')
    document.body.append(panel); this.panel = panel; return panel
  }
  private button(parent: HTMLElement, label: string, action: () => void): HTMLButtonElement { const b = document.createElement('button'); b.textContent = label; b.className = 'town-button'; b.onclick = action; parent.append(b); return b }
  private tutorialBypass = false
  private talk(id: string, response?: string, shopPage: 'buy' | 'sell' = 'buy', shopCategory: EquipmentCategory = 'melee'): void {
    if (this.player.dead || !this.serviceAvailable(id)) return
    if (id === 'hr-officer') {
      if (!this.tutorialBypass && !this.coopGuest && this.tutorial?.hasDialogue('hr-officer')) {
        const panel = this.openPanel('HR Officer · 人力資源官', '')
        panel.querySelector('.town-panel > button')?.remove()
        this.tutorial.renderDialogue(panel, 'hr-officer')
        return
      }
      this.openRecruitmentPanel(response); return
    }
    const role = (id === 'eagle-trainer' ? 'ranger' : id) as DialogueRole, key = this.profile.faction + ':' + id
    const firstMeet = !this.profile.townDialogueSeen?.includes(key)
    const outpostKey = this.profile.faction + ':soldier-outpost'
    const firstOutpost = id === 'deployment' && this.profile.rank === 'soldier' && !this.profile.townDialogueSeen?.includes(outpostKey)
    if (firstMeet || firstOutpost) {
      const next = cloneCareerProfile(this.profile)
      next.townDialogueSeen = [...(next.townDialogueSeen ?? []), ...(firstMeet ? [key] : []), ...(firstOutpost ? [outpostKey] : [])]
      if (!this.commit(next)) { this.openPanel('無法保存交談紀錄', this.notice); return }
    }
    const p = this.profile
    // Veteran → Captain and Captain → Commander are class choices for both factions; the generic authority deliberately refuses them.
    const classAppointable = id === 'captain' && p.rank === 'veteran' && T4_CLASSES_BY_FACTION[p.faction].some(target => t4ClassOffer(p, target).kind === 'appoint')
      || id === 'commander' && p.rank === 'captain' && CAREER_CLASSES_BY_FACTION[p.faction].some(target => careerClassOffer(p, target).kind === 'appoint')
    const context: DialogueContext = { townFaction: p.faction, npcRole: role, playerRank: p.rank, firstMeet, promotionEligible: canAppointCareerRank(p, id) || classAppointable }
    const greeting = response ?? (id === 'eagle-trainer' ? `巨鷹訓練場\n隊長以上可以花 ${XONGKORO_PRODUCT.price.toLocaleString()} 軍功馴養一隻巨鷹（最多 ${MAX_PLAYER_OWNED_XONGKORO} 隻）。到空曠處召喚牠：W 起飛、滑鼠轉向、S 減速降落。` : selectTownDialogue(context))
    if (id === 'captain' || id === 'commander') {
      if (!this.tutorialBypass && !this.coopGuest && this.story?.hasDialogue(id)) {
        const panel = this.openPanel(NAMES[id], '')
        panel.querySelector('.town-panel > button')?.remove()
        this.story.renderDialogue(panel, id)
        return
      }
      if (!this.tutorialBypass && !this.coopGuest && this.tutorial?.hasDialogue(id)) {
        const panel = this.openPanel(id === 'captain' ? '騎兵隊長' : '指揮官', '')
        panel.querySelector('.town-panel > button')?.remove()
        this.tutorial.renderDialogue(panel, id)
        return
      }
      const next = CAREER_RANKS[CAREER_RANKS.indexOf(p.rank) + 1], eligible = canAppointCareerRank(p, id) || classAppointable
      const text = formatTownDialogue(selectTownDialogue({ ...context, nextRank: next, promotionEligible: eligible }, 'promotion'), { nextRank: next ?? '', required: next ? CAREER_RANK_THRESHOLDS[next] : 0 })
      const panel = this.openPanel(id === 'commander' ? `${p.faction === 'roman' ? '羅馬' : '維京'}指揮官 · 任命` : '騎兵隊長 · 任命', greeting + (response || greeting === text ? '' : '\n\n' + text))
      const detail = document.createElement('p'); detail.className = 'town-summary'; detail.textContent = promotionDetails(p); panel.append(detail)
      const firstMerits = <T extends string>(classes: readonly T[], heroes: Readonly<Record<T, HeroAssetId>>, merit: Readonly<Record<T, number>>) =>
        classes.map(target => `${HERO_ASSETS[heroes[target]].nameZh} ${merit[target].toLocaleString()}`).join('／')
      const t5Roads = id === 'commander' && (p.rank === 'captain' || p.rank === 'commander')
      if (t5Roads) {
        panel.querySelector('h2')!.textContent = '選擇你的晉升道路'
        panel.querySelector('p')!.textContent = '選擇職業，查看能力與解鎖進度。'
        detail.textContent = `戰功夠了就能免費任命（${firstMerits(CAREER_CLASSES_BY_FACTION[p.faction], CAREER_CLASS_HERO, CAREER_CLASS_FIRST_MERIT)}）。另一種職業要花軍功解鎖，之後隨時免費切換。`
        panel.style.width = 'min(94vw, 800px)'
        this.promotionPreviewCleanup = appendCareerPromotionCards(panel, () => this.profile, target => this.confirmCareerRoad(target))
      }
      // T4: Veterans choose a class (no legacy auto-Paladin/Varangian button); Captains return here to buy or switch.
      const t4Roads = id === 'captain' && (p.rank === 'veteran' || p.rank === 'captain')
      if (t4Roads) {
        panel.querySelector('h2')!.textContent = p.rank === 'veteran' ? '選擇你的 T4 職業' : 'T4 職業 · 購買與切換'
        // Short header, as on the T5 road, so both cards stay near the top of the panel.
        panel.querySelector('p')!.textContent = '選擇職業，查看能力與解鎖進度。'
        detail.textContent = p.rank === 'veteran'
          ? `戰功夠了就能免費任命（${firstMerits(T4_CLASSES_BY_FACTION[p.faction], T4_CLASS_HERO, T4_CLASS_FIRST_MERIT)}）。另一種職業以後可以花軍功解鎖。`
          : `另一種職業花軍功就能解鎖（你有 ${p.availableMerit.toLocaleString()}），解鎖後隨時免費切換。`
        panel.style.width = 'min(94vw, 800px)'
        this.promotionPreviewCleanup = appendT4PromotionCards(panel, () => this.profile, target => this.confirmCareerRoad(target))
      }
      if (eligible && !t5Roads && !t4Roads) {
        const accept = this.button(panel, next === 'captain' ? '接受隊長任命' : '接受任命', async () => {
          if (this.promotionAttempt) return
          accept.disabled = true; accept.textContent = '正在準備任命…'
          const promoted = await this.acceptCareerPromotion(id)
          if (this.disposed || this.panel !== panel) return
          if (promoted) this.talk(id, selectTownDialogue({ ...context, playerRank: this.profile.rank }, 'promotionSuccess'))
          else {
            detail.textContent = this.notice || '任命尚未完成，請重試。'
            accept.disabled = false; accept.textContent = '重試接受任命'
          }
        })
      }
      if (!this.coopGuest) this.tutorial?.appendPanel(panel, id, this.tutorialBypass)
      if (id === 'commander' && !this.coopGuest) appendCommanderRetirementOption(panel, this.profile, {
        available: () => !this.player.dead && this.serviceAvailable('commander'),
        openPanel: (title, text) => this.openPanel(title, text),
        start: () => this.startCommanderRetirement(), leave: () => this.closePanel(),
      })
    } else if (id === 'deployment') {
      this.openDeploymentPanel(greeting, context, firstOutpost)
    } else {
      const mount = id !== 'merchant', panel = this.openPanel(NAMES[id], greeting)
      const summary = document.createElement('p'); summary.className = 'town-summary'; summary.textContent = `可用軍功：${p.availableMerit.toLocaleString()} · 軍階：${CAREER_RANK_LABELS[p.rank]}` + (mount ? ' · 購買後按 Tab → 坐騎' : ' · 購買後按 Tab 開啟背包裝備'); panel.append(summary)
      const tabs = document.createElement('div'); tabs.className = 'town-shop-tabs'; panel.append(tabs)
      this.button(tabs, '購買', () => showProducts('buy'))
      this.button(tabs, '賣出', () => showProducts('sell'))
      let category = shopCategory
      const quantities = new Map<string, string>()
      const categories = document.createElement('div'); categories.className = 'town-shop-tabs town-shop-categories'
      categories.setAttribute('role', 'group'); categories.setAttribute('aria-label', '商品分類')
      if (!mount) {
        for (const [value, label] of EQUIPMENT_CATEGORIES) {
          const tab = this.button(categories, label, () => { category = value; showProducts('buy') })
          tab.dataset.category = value
        }
        panel.append(categories)
      }
      const showProducts = (page: 'buy' | 'sell' = shopPage) => {
        if (this.player.dead || !this.serviceAvailable(id)) return
        categories.hidden = page !== 'buy'
        for (const tab of Array.from(categories.children) as HTMLButtonElement[]) {
          tab.setAttribute('aria-pressed', String(tab.dataset.category === category))
        }
        for (const tab of Array.from(tabs.children) as HTMLButtonElement[]) tab.disabled = tab.textContent === (page === 'buy' ? '購買' : '賣出')
        summary.textContent = `可用軍功：${this.profile.availableMerit.toLocaleString()} · 軍階：${CAREER_RANK_LABELS[this.profile.rank]}` + (page === 'sell' ? ` · 回收價為原價的 ${TOWN_RESALE_PERCENT[this.profile.rank]}%` : id === 'eagle-trainer' ? ` · 隊長／指揮官限定 · 最多持有 ${MAX_PLAYER_OWNED_XONGKORO} 隻 · 購買後按 Tab → 坐騎` : mount ? ' · 任何軍階都能買 · 購買後按 Tab → 坐騎，召喚並騎乘' : ' · 任何軍階都能買 · 購買後按 Tab 開啟背包裝備')
        panel.querySelector('.town-products')?.remove()
        panel.querySelector('.town-sale')?.remove()
        panel.querySelector('.town-native-sale')?.remove()
        const list = document.createElement('div'); list.className = page === 'buy' ? 'town-products town-purchase-products' : 'town-products'
        let section = ''
        const catalog = townShopProducts(id)
        const sections = !mount && page === 'buy' ? equipmentSections(catalog, category) : []
        const products = !mount && page === 'buy' ? sections.flatMap(section => section.items)
          : catalog.filter(i => page === 'buy' || isTownProductOwned(this.profile, i))
        if (page === 'sell') {
          summary.textContent += ' · 穿在身上或發給士兵的要先卸下才能賣'
          appendTownSaleDropdown(panel, products.filter(item => availableCareerItem(this.profile, item.id) > 0).map(item => {
            const quantity = availableCareerItem(this.profile, item.id)
            return { id: item.id, name: item.name, quantity, refund: townResalePrice(this.profile, item.id) * quantity }
          }), ids => {
            if (this.player.dead || !this.serviceAvailable(id)) return
            const result = sellTownProducts(this.profile, ids)
            if (!result.sold) { this.talk(id, '沒有能賣的東西。穿在身上或發給士兵的都不能賣。', 'sell'); return }
            if (!this.commit(result.profile)) { this.talk(id, this.notice, 'sell'); return }
            this.inventory.syncOwnership()
            this.careerMounts.syncOwnership()
            this.player.clearTownAction()
            this.talk(id, `已賣出 ${result.soldCount} 件物品，收回 ${result.earnedMerit.toLocaleString()} 軍功。`, 'sell')
          })
        }
        panel.append(list)
        if (!products.length) { const empty = document.createElement('p'); empty.textContent = page === 'buy' ? '此分類目前沒有商品。' : '你沒有可賣出的物品。'; list.append(empty) }
        for (const item of products.sort((a, b) => {
          const group = (item: typeof a) => item.category === 'armor' ? 2 : WEAPONS[item.id]?.type === 'ranged' ? 1 : 0
          return mount || page === 'buy' ? 0 : group(a) - group(b)
        })) {
          if (!mount) {
            const heading = page === 'buy' ? `TIER ${item.tier}` : item.category === 'armor' ? '盾牌' : WEAPONS[item.id]?.type === 'ranged' ? '遠程武器' : '近戰武器'
            if (heading !== section) { const h = document.createElement('h3'); h.textContent = heading; list.append(h); section = heading }
          }
          const row = document.createElement('article'); row.className = 'town-product'
          const unit = townProductUnit(item)
          const title = document.createElement('strong'); title.textContent = !mount ? item.name : item.id === 'horse' ? `${item.name} · 隨軍階提升（最高 T4）` : item.name
          row.dataset.tier = String(item.tier); row.append(createTierSeal(item.tier))
          const shortfall = item.price - this.profile.availableMerit
          const meta = document.createElement('small'); meta.style.whiteSpace = 'pre-line'
          meta.textContent = `價格：${item.price.toLocaleString()} 軍功${shortfall > 0 ? `（還差 ${shortfall.toLocaleString()}）` : ''}\n${townHoldingText(this.profile, item)}`
          const gear = WEAPONS[item.id] ?? ARMORS[item.id]
          let mountDetailText = ''
          if (gear && page === 'buy') {
            // Plain traits and a comparison with what the player holds in that slot; exact figures stay in the title tooltip.
            const held = ARMORS[item.id] ? this.inventory.equippedShield : gear.type === 'ranged' ? this.inventory.selectedRanged : this.inventory.equippedMelee
            const versus = compareEquipment(gear, held)
            meta.textContent += `\n${equipmentTraits(gear).join(' · ')}` + (versus.relation === 'none' ? '' : `\n比目前${held?.name ? `「${held.name}」` : '裝備'}：${versus.lines.join(' · ')}`)
            row.title = equipmentDetails(gear).join(' ｜ ')
          } else if (mount && page === 'buy') {
            // Short traits and the difference first; exact figures sit under 詳細屬性, like the bag. Speed follows the Player's real hero.
            const kind = careerMountType(item.id as CareerMountId), rider = this.player.heroAssetId
            meta.textContent += `\n${mountTraits(mountStats(kind, rider)).join(' · ')}\n${mountComparisonText(compareMounts(item.id, kind, this.careerMounts.comparisonBasis(this.profile), rider))}`
            mountDetailText = mountDetails(kind, rider).join(' ｜ ')
          }
          row.append(title, meta)
          if (mountDetailText) {
            const details = document.createElement('details'); details.style.cssText = 'font-size:12px;margin:4px 0'
            const summary = document.createElement('summary'); summary.textContent = '詳細屬性'; summary.style.cursor = 'pointer'
            const text = document.createElement('div'); text.style.cssText = 'margin-top:4px;line-height:1.5'; text.textContent = mountDetailText
            details.append(summary, text); row.append(details)
          }
          if (page === 'sell') {
            const price = townResalePrice(this.profile, item.id)
            meta.textContent = `回收價：${price.toLocaleString()} 軍功\n${townHoldingText(this.profile, item)}`
            const button = document.createElement('button'); button.className = 'town-button'
            button.disabled = townSaleStatus(this.profile, item.id) !== 'sellable'
            button.textContent = button.disabled ? '已裝備或分配中，請先卸下' : `賣出 1 ${unit} · 收回 ${price.toLocaleString()} 軍功`
            button.onclick = () => {
              if (this.player.dead || !this.serviceAvailable(id)) return
              const result = sellTownProduct(this.profile, item.id)
              if (!result.sold) { this.talk(id, result.reason === 'allocated' ? '這件還在身上或在士兵手上，先卸下才能賣。' : '這件物品已不存在，無法賣出。', 'sell'); return }
              if (!this.commit(result.profile)) { this.talk(id, this.notice, 'sell'); return }
              this.inventory.syncOwnership()
              this.careerMounts.syncOwnership()
              this.player.clearTownAction()
              this.talk(id, `賣出成功：${item.name}\n收回 ${result.earnedMerit.toLocaleString()} 軍功。`, 'sell')
            }
            row.append(button); list.append(row); continue
          }
          const status = productStatus(this.profile, item)
          const button = document.createElement('button'); button.className = 'town-button town-buy-button town-button-primary'
          const eagleRemaining = item.id === 'xongkoro'
            ? Math.max(0, MAX_PLAYER_OWNED_XONGKORO - careerItemTotal(this.profile, item.id)) : Infinity
          const maxQuantity = Math.min(MAX_BULK_PURCHASE_QUANTITY, Math.floor(this.profile.availableMerit / item.price), eagleRemaining)
          const label = document.createElement('label'); label.className = 'town-purchase-quantity'; label.textContent = '購買數量：'
          const quantity = document.createElement('select'); quantity.className = 'town-purchase-select'
          quantity.setAttribute('aria-label', '購買數量')
          for (let count = 1; count <= maxQuantity; count++) {
            const option = document.createElement('option'); option.value = String(count); option.textContent = String(count); quantity.append(option)
          }
          quantity.value = maxQuantity > 0 ? String(Math.min(maxQuantity, Number(quantities.get(item.id) ?? 1))) : ''
          quantity.disabled = maxQuantity < 1 || status === '軍階未解鎖'
          label.append(quantity)
          const total = document.createElement('small'); total.className = 'town-purchase-total'
          const updatePurchase = () => {
            const count = Number(quantity.value)
            total.textContent = `總價：${(item.price * count).toLocaleString()} 軍功`
            button.textContent = eagleRemaining === 0 ? `已達 ${MAX_PLAYER_OWNED_XONGKORO} 隻持有上限` : status === '軍階未解鎖' ? '需要隊長或指揮官軍階'
              : maxQuantity < 1 ? `軍功不足（還差 ${Math.max(0, shortfall).toLocaleString()}）` : `購買 ${count} ${unit}`
            button.disabled = quantity.disabled
          }
          quantity.onchange = () => { quantities.set(item.id, quantity.value); updatePurchase() }
          updatePurchase()
          row.append(label, total)
          button.onclick = () => {
            if (this.player.dead || !this.serviceAvailable(id)) return
            if (mount && (this.player.isFalling || this.player.currentMount?.isAirborne)) { this.talk(id, '請先安全降落，再購買或切換坐騎。', 'buy', category); return }
            const before = this.profile
            const result = mount ? purchaseTownMount(this.profile, item.id, Number(quantity.value)) : purchaseTownEquipment(this.profile, item.id, Number(quantity.value))
            if (!result.purchased) {
              const cost = item.price * Number(quantity.value)
              const message = result.reason === 'ownership-limit' ? `你已持有 ${careerItemTotal(this.profile, item.id)} 隻巨鷹，達到 ${MAX_PLAYER_OWNED_XONGKORO} 隻持有上限。`
                : result.reason === 'tier-locked' ? '需要隊長或指揮官軍階才能購買。'
                : result.reason === 'insufficient-merit' ? `軍功不足，還差 ${Math.max(0, cost - this.profile.availableMerit).toLocaleString()} 軍功。`
                : result.reason === 'already-owned' ? '你已經擁有這件商品。' : '這項商品目前無法購買。'
              this.talk(id, message, 'buy', category); return
            }
            if (!this.commit(result.profile)) { this.talk(id, this.notice, 'buy', category); return }
            playStinger('purchase')
            if (mount) {
              const boughtFeline = felineVariantFromMountId(item.id)
              if (boughtFeline) void BlackCatVisual.preload(boughtFeline).catch(() => {})
            }
            this.inventory.syncOwnership()
            this.careerMounts.syncOwnership()
            const message = `購買成功！\n${item.name} × ${Number(quantity.value)} ${unit}\n花費：${result.spentMerit.toLocaleString()} 軍功\n剩餘軍功：${this.profile.availableMerit.toLocaleString()}`
            // The vendor mentions the invitation only when this very purchase opened it.
            const storyLine = careerStoryPurchaseLine(before, this.profile)
            this.talk(id, message + (mount ? '\n如何使用：按 Tab → 坐騎，召喚並騎乘。' : '\n如何使用：按 Tab 開啟背包，選擇並裝備。') + (storyLine ? `\n\n「${storyLine}」` : ''), 'buy', category)
          }
          row.append(button); list.append(row)
        }
        if (page === 'sell' && id === 'merchant') this.appendNativeSale(panel)
      }
      if (id === 'cat' && !response) this.button(panel, '查看坐騎', () => showProducts())
      else showProducts()
    }
  }
  private nativeSaleContext(): TownNativeSaleContext {
    return { townFaction: this.sceneContext.worldFaction, peaceful: areOrdinaryTownServicesPeaceful(this.profile, this.event.hostile),
      playerAlive: !this.player.dead, merchantAvailable: this.serviceAvailable('merchant') }
  }
  private appendNativeSale(panel: HTMLElement): void {
    const context = this.nativeSaleContext()
    if (this.profile.rank !== 'commander' || context.townFaction !== this.profile.faction) return
    const section = document.createElement('section'); section.className = 'town-native-sale'
    const heading = document.createElement('h3'); heading.textContent = '城鎮舊裝備'; section.append(heading)
    const summary = document.createElement('p'); summary.className = 'town-summary'
    summary.textContent = `已賣出 ${this.profile.townEquipment?.[context.townFaction]?.soldNativeIds?.length ?? 0} 件 · 只收購已卸下的城鎮武器與盾牌`
    section.append(summary); panel.append(section)
    const stock = townNativeSaleStock(this.profile, context.townFaction), enabled = !townNativeSaleGate(this.profile, context)
    const sell = (requests: TownNativeSaleRequest[]) => {
      const result = sellTownNativeProducts(() => this.profile, () => this.nativeSaleContext(), requests, next => this.commit(next))
      if (!result.sold) {
        this.talk('merchant', result.reason === 'save-failed' ? this.notice : '這批舊裝備已經變動過，請重新挑選。', 'sell'); return
      }
      this.player.clearTownAction()
      this.talk('merchant', `已賣出 ${result.soldCount} 件城鎮舊裝備，收回 ${result.earnedMerit.toLocaleString()} 軍功。`, 'sell')
    }
    appendTownSaleDropdown(section, stock.map(entry => ({ id: entry.product.id, name: entry.product.name,
      quantity: entry.nativeIds.length, refund: entry.price * entry.nativeIds.length })), ids => {
      sell(ids.map(itemId => ({ itemId, quantity: stock.find(entry => entry.product.id === itemId)!.nativeIds.length })))
    }, '件', enabled)
    if (!stock.length) { const empty = document.createElement('p'); empty.textContent = '沒有可賣出的城鎮舊裝備。'; section.append(empty) }
    for (const entry of stock) {
      const row = document.createElement('article'); row.className = 'town-product'
      const title = document.createElement('strong'); title.textContent = entry.product.name
      const meta = document.createElement('small'); meta.textContent = `T${entry.product.tier} · 可賣 ${entry.nativeIds.length} 件 · 單價 ${entry.price.toLocaleString()} 軍功`
      row.append(title, meta)
      const button = this.button(row, `賣出 1 件 · 收回 ${entry.price.toLocaleString()} 軍功`, () => sell([{ itemId: entry.product.id, quantity: 1 }]))
      button.disabled = !enabled; section.append(row)
    }
  }
  private personalCommandsEnabled(): boolean {
    const active = this.profile.activeMission ?? this.profile.activeOutpostMission
    return Boolean(!this.player?.dead && !this.profile.activeMission?.result && this.profile.activeMission?.kind !== 'duel'
      && (!active || active.personalSquad) && this.profile.personalSquad?.members.length)
  }
  private commandsEnabled(): boolean { return this.personalCommandsEnabled() || Boolean(!this.player?.dead && !isTownCommandRevokedByRetirement(this.profile) && (this.civilianCommand?.commandsEnabled || this.townCommand?.commandsEnabled || this.profile.activeMission?.officialSquad && !this.profile.activeMission.result)) }
  private isAuthorizedCommandActor(npc: NPC): boolean {
    if (isAutonomousTownGuard(npc.combatantId)
      && !(isCommanderFourGateHallTrooper(npc.combatantId) && this.profile.activeMission?.officialSquad?.actorIds.includes(npc.combatantId))) return false
    // HR standby answers only Follow, except soldiers already standing in the four-gate defense.
    if (this.personalSquad?.owns(npc)) return this.personalCommandsEnabled() && this.personalSquad.acceptsCommand(npc)
    if (isTownCommandRevokedByRetirement(this.profile)) return false
    if (this.civilianCommand?.accepts(npc)) return true
    if (this.captainPatrol?.active?.officialSquad?.actorIds.includes(npc.combatantId)) return this.captainPatrol.accepts(npc)
    const mission = this.profile.activeMission, authority = mission?.officialSquad
    if (authority && mission && !mission.result && mission.phase !== 'RETURNING' && authority.missionId === mission.id
      && (authority.commandRank !== 'commander' || this.profile.rank === 'commander')
      && officialCommandAcceptsActor(authority, npc)) return true
    return Boolean(this.townCommand?.accepts(npc) && this.townCommand.commandsEnabled)
  }
  /** Snapshot HUD membership from this scene and the current persisted authority only. */
  private readonly commandHudTypes = new CareerCommandHudTypes()
  private commandHudRoster() {
    const mission = this.profile.activeMission
    const active = mission ?? this.profile.activeOutpostMission
    const official = mission?.officialSquad?.type === 'mission-official'
      && mission.officialSquad.missionId === mission.id ? mission.officialSquad
      : !active && this.townCommand?.commandsEnabled
        && this.profile.townCommandSquad?.sceneKey === this.townCommand.sceneKey
        ? this.profile.townCommandSquad : undefined
    const accepted = active?.personalSquad
    const live = this.personalSquad?.hudMission
    // Match the accepted mission roster before using live checkpoints; today's HR list
    // is not permission to append new recruits to a running mission.
    const sameRoster = Boolean(accepted && live
      && accepted.memberIds.length === live.memberIds.length
      && accepted.memberIds.every((id, index) => id === live.memberIds[index]))
    const personal: PersonalSquadMission | undefined = accepted
      // The saved state lags the runtime until the next save; a squad already given an order is no longer in reserve.
      ? sameRoster ? { ...accepted, state: live!.state, members: live!.members } : accepted
      : !active ? live ? { ...live } : snapshotPersonalMission(this.profile) : undefined
    return careerCommandHudRoster({
      careerRetirement: this.profile.careerRetirement,
      unitTypes: { ...this.commandHudTypes.read(this.profile),
        ...Object.fromEntries(this.residents.filter(resident => resident.spec.eagle).map(resident => [resident.spec.id, 'eagle' as const])) },
      personalMembers: this.profile.personalSquad?.members,
      sceneKey: `town:${this.world?.faction ?? this.profile.faction}`,
      faction: this.profile.faction,
      ...(active ? { missionId: active.id } : {}),
      official,
      civilians: this.civilianCommand?.commandsEnabled ? this.civilianCommand.hudState : undefined,
      civilianReturningIds: this.civilianCommand?.returningActorIds,
      officialReturningIds: mission?.kind === 'captain-patrol-command' ? this.captainPatrol?.returningActorIds
        : official?.type === 'town-command' ? this.townCommand?.returningActorIds : undefined,
      officialTrainingIds: official?.type === 'town-command' ? this.townCommand?.trainingActorIds : undefined,
      officialPending: Boolean(mission && official?.type === 'mission-official'
        && !this.deploymentReady && !this.deploymentFailed),
      personal,
      personalPendingIds: this.personalSquad?.hudPendingIds,
      personalReturningIds: this.personalSquad?.hudReturningIds,
      actors: this.commandActors,
    })
  }

  private synchronizeCommandActors(): void {
    const mission = isTownCommandRevokedByRetirement(this.profile) ? undefined : this.profile?.activeMission
    const authority = mission?.officialSquad?.type === 'mission-official' && mission.officialSquad.missionId === mission.id
      ? mission.officialSquad : !mission && !this.profile?.activeOutpostMission && this.townCommand?.commandsEnabled
        ? this.profile.townCommandSquad : undefined
    this.personalCommandUI?.setOfficialSquadLabel?.(officialCommandHudLabel(authority, mission?.fourGateDefense?.assignedSquadId))
    if (!this.commandActors) return
    this.commandActors.length = 0
    const seen = this.commandActorsSeen
    seen.clear()
    if (this.residents) {
      for (const resident of this.residents) {
        if (!seen.has(resident.npc)) { seen.add(resident.npc); this.commandActors.push(resident.npc) }
      }
    }
    if (this.mission?.fieldNpcs) {
      for (const npc of this.mission.fieldNpcs) {
        if (!seen.has(npc)) { seen.add(npc); this.commandActors.push(npc) }
      }
    }
    if (this.defense?.fieldNpcs) {
      for (const npc of this.defense.fieldNpcs) {
        if (!seen.has(npc)) { seen.add(npc); this.commandActors.push(npc) }
      }
    }
    if (this.personalSquad?.actors) {
      for (const npc of this.personalSquad.actors) {
        if (!seen.has(npc)) { seen.add(npc); this.commandActors.push(npc) }
      }
    }
    seen.clear()
  }

  /** One transaction grants every selected official/civilian owner before the shared controller mutates actors. */
  private preparePlayerCommand(order: TacticalOrder | 'dismiss', target: ArmyCommandTarget, participants: readonly NPC[], assignments?: readonly FormationCommandAssignment[]): boolean {
    const official = stageOfficialCommandOrder(this.profile, participants, order, assignments, npc => this.snapshotOfficialActor(npc))
    const civilian = this.civilianCommand?.stageCommand(official ?? this.profile, order, target, participants)
    const town = this.townCommand?.stageCommand(civilian ?? official ?? this.profile, order, target, participants, assignments)
    const next = town ?? civilian ?? official
    if (!next) return true
    if (order === 'formation' && civilian?.civilianCommandSquad) for (const assignment of assignments ?? []) {
      const member = next.civilianCommandSquad?.members[assignment.npc.combatantId]
      if (member) member.formation = { commandId: assignment.commandId, position: { ...assignment.position }, reached: assignment.reached }
    }
    if (!this.commit(next)) return false
    if (civilian) this.civilianCommand?.applySavedState(this.profile.civilianCommandSquad)
    return true
  }

  private onPlayerCommandIssued(order: TacticalOrder, target: ArmyCommandTarget, formation?: 'gather' | 'battle' | 'circle'): void {
    if (target === 'squad:personal' || target === 'all') this.personalSquad?.resumeCommand(order)
    for (const npc of this.commandActors) {
      if (this.profile.activeMission?.officialSquad?.actorIds.includes(npc.combatantId)
        && matchesArmyCommandTarget(npc, target)) {
        npc.missionMovement = false
        this.defense?.releasePlayerCommand(npc)
        this.mission?.releasePlayerCommand?.(npc)
      }
    }
    const voice = commanderCommandVoice(order, formation)
    if (voice) sound.playCommanderCommand(this.profile.faction, voice)
  }

  private snapshotOfficialActor(npc: NPC) {
    return this.defense?.snapshotCommandActor(npc) ?? this.mission?.snapshotCommandActor(npc)
      ?? snapshotCommandActor(npc, this.residents?.find(resident => resident.npc === npc)?.homeMount)
  }

  private issuePartyOrder(order: TacticalOrder | 'dismiss', target: ArmyCommandTarget): boolean {
    const townCommandedBefore = this.townCommand?.hasPlayerCommand(target) ?? false
    const participants = (this.commandActors ?? []).filter(npc => !npc.dead && this.isAuthorizedCommandActor(npc) && matchesArmyCommandTarget(npc, target))
    if (!this.preparePlayerCommand(order, target, participants)) return false
    let accepted = participants.some(npc => this.civilianCommand?.owns(npc)
        || this.townCommand?.owns(npc))
      || order === 'dismiss' && townCommandedBefore
    if (target === 'all' || target === 'squad:personal') {
      const personalAccepted = (order === 'follow' ? this.personalSquad?.follow() : this.personalSquad?.dismiss()) ?? false
      accepted = personalAccepted || accepted
      // Follow can be accepted by the reserve roster before its asynchronous actors exist.
      if (personalAccepted && order === 'follow' && target === 'squad:personal') this.tutorial?.commandAccepted({
        order, target, participantCount: this.profile.personalSquad?.members.length ?? 0,
      })
    }
    const ids = new Set(this.profile.activeMission?.officialSquad?.actorIds ?? [])
    const actors = participants.filter(npc => ids.has(npc.combatantId))
    for (const npc of actors) {
      const index = this.profile.activeMission!.officialSquad!.actorIds.indexOf(npc.combatantId)
      if (order === 'dismiss') {
        this.defense?.returnPlayerCommand?.(npc)
        if (this.eagleGarrison?.owns(npc)) this.eagleGarrison.releasePlayerCommand(npc, false)
        else {
          this.mission?.returnPlayerCommand?.(npc)
          this.captainPatrol?.returnPlayerCommand?.(npc)
        }
      } else {
        npc.missionMovement = false
        this.defense?.releasePlayerCommand(npc)
        this.mission?.releasePlayerCommand?.(npc)
        this.captainPatrol?.releasePlayerCommand?.(npc)
        if (this.defense instanceof CommanderFourGateDefenseController) this.defense.assignOfficialFollow(npc)
        else npc.assignFollowTarget(this.player, index, officialFollowLocalOffset(index, npc.isMounted, Boolean(this.profile.personalSquad?.members.length)))
      }
    }
    if (actors.length) accepted = true
    if (accepted) {
      this.playMissionVoice(order === 'follow' ? 'follow' : 'dismiss')
    }
    return accepted
  }
  /** Eligibility is derived from actual resident identities and existing return/refit owners. */
  private townEquipmentContext(): TownEquipmentContext {
    const peaceful = areOrdinaryTownServicesPeaceful(this.profile, this.event.hostile) && !this.player.dead && !this.sceneContext.missionOnlyResidents
    const safeActorIds = new Set<string>()
    if (peaceful && !this.profile.activeMission && !this.profile.activeOutpostMission) {
      for (const { spec, npc, homeMount } of this.residents) {
        const duty = this.eagleGarrison?.dutyFor(npc)
        if (npc.combatantId !== spec.id || this.event.allActors.get(spec.id) !== npc
          || npc.faction === Faction.ENEMY || npc.faction === Faction.BANDIT || npc.hostileToPlayer || npc.dead || npc.isFalling || npc.inCombat || npc.mount?.isAirborne
          || homeMount?.isAirborne || homeMount?.dead || homeMount?.riderPlayer
          || homeMount?.riderNpc && homeMount.riderNpc !== npc
          || npc.combatOwnership === 'mission-official' || npc.combatOwnership === 'player-personal'
          || npc.combatOwnership === 'town-eagle-command' || this.eagleGarrison?.isPlayerCommandOwned(npc)
          || npc.combatOwnership === 'player-civilian' && ['attack', 'charge'].includes(npc.tacticalOrder)
          || this.profile.townCommandSquad?.members?.[spec.id]?.status === 'deployed' && ['attack', 'charge'].includes(npc.tacticalOrder)
          || this.patrol?.combatEnabled(npc) || this.patrol?.isRefitting(spec.id)
          || Boolean(this.profile.townCommandSquad?.nativeReturnStates?.[spec.id])
          || this.profile.townCommandSquad?.members?.[spec.id]?.formation?.commandId === TOWN_COMMAND_RETURN_ID
            && !this.profile.townCommandSquad.members[spec.id].formation?.reached
          || this.civilianCommand?.returningActorIds.includes(spec.id)
          || duty && !['standby', 'resting', 'mounted-waiting'].includes(duty)
          || !this.canRefitSquad([npc])) continue
        safeActorIds.add(spec.id)
      }
      if (this.personalSquad?.state === 'RESERVE' && this.canRefitSquad([])) {
        for (const member of this.profile.personalSquad?.members ?? []) safeActorIds.add(member.id)
      }
    }
    return { townFaction: this.sceneContext.worldFaction, peaceful, safeActorIds, personalState: this.personalSquad?.state ?? 'RESERVE' }
  }
  private usesNativeRangerCat(): boolean {
    const faction = this.sceneContext.worldFaction
    return faction !== this.profile.faction || !this.profile.townEquipment?.[faction]
      || resolveTownActorEquipment(this.profile, faction, 'ranger').refs.mount?.nativeId === `${faction}/ranger/mount`
  }
  private townRefitEngaged(npc: NPC): boolean {
    const resident = this.residents.find(r => r.npc === npc)
    if (resident?.spec.eagle) return this.eagleGarrison?.serviceCombatActive(npc) ?? npc.inCombat
    if (resident?.spec.duty === 'patrol') return Boolean(npc.hasLiveCombatTarget || this.patrol?.combatEnabled(npc))
    return npc.inCombat
  }
  private canRefitSquad(actors: readonly NPC[], nativeTravel = false): boolean {
    return areOrdinaryTownServicesPeaceful(this.profile, this.event.hostile) && this.squadRefitSafety.allows(this.player, actors, [], undefined, nativeTravel ? npc => this.townRefitEngaged(npc) : undefined)
      && !this.shots.some(shot => !shot.training && (shot.player || actors.some(actor => actor.combatantId === shot.sourceRef?.actorId)))
  }
  private canRefitCivilians(actors: readonly NPC[], orders: readonly TacticalOrder[]): boolean {
    return !this.restoringAerialState && !this.commanderReturnPending
      && (this.residentSpawnBatch?.ready ?? true) && this.deploymentReady
      && !this.defense.active && !this.defense.servicesLocked && areOrdinaryTownServicesPeaceful(this.profile, this.event.hostile)
      && !this.profile.activeMission && !this.profile.activeOutpostMission
      && this.world.faction === this.profile.faction
      && this.squadRefitSafety.allows(this.player, actors, orders, undefined,
        npc => npc.hasLiveCombatTarget || npc.inCombat && !['follow', 'formation'].includes(npc.tacticalOrder))
      && !this.shots.some(shot => !shot.training && (shot.player || actors.some(actor => actor.combatantId === shot.sourceRef?.actorId)))
  }
  private feedbackNpc(id: string): NPC | undefined {
    return this.feedbackNpcs.find(id, this.isLiveSceneNpc)
  }

  private holdActorForImpact(actorId: string, seconds: number): void {
    if (actorId === PLAYER_ACTOR_ID) {
      this.player.holdForImpact(seconds)
      return
    }
    // Co-op: the host's NPC clocks are authoritative and the guest only mirrors them.
    if (this.coopHost || this.coopGuest) return
    const npc = this.feedbackNpc(actorId)
    if (npc && !this.duel?.isParkedResident(npc)) npc.holdForImpact(seconds)
  }

  /** Feet position of a combat actor or target for presentation; ids follow CombatAttribution. */
  private locateForFeedback(id: string, out: THREE.Vector3): boolean {
    if (id === PLAYER_ACTOR_ID) {
      const mount = this.player.isMounted ? this.player.currentMount : null
      if (mount && !mount.isFlyingMount) out.copy(mount.group.position)
      else out.copy(this.player.position).setY(this.player.position.y - PLAYER_FOOT_OFFSET)
      return true
    }
    const uuid = id.startsWith('mount:') ? id.slice(6) : id.startsWith('structure:') ? id.slice(10) : null
    if (uuid) {
      let root = this.feedbackObjects.get(uuid)
      if (root === undefined) {
        // Walking the whole scene for a uuid stalls a battle for tens of milliseconds, so it is the last resort.
        root = this.feedbackMounts.find(uuid, mount => this.isInScene(mount.group))?.group
          ?? this.world.obstacles.find(obstacle => obstacle.damageable?.root.uuid === uuid)?.damageable!.root
          ?? this.scene.getObjectByProperty('uuid', uuid) ?? null
        this.feedbackObjects.set(uuid, root)
      }
      if (!root?.parent) return false
      root.getWorldPosition(out)
      return true
    }
    const npc = this.feedbackNpc(id)
    if (npc) {
      out.copy(npc.combatPosition)
      return true
    }
    // Buildings struck during an assault report under their town id (see damageBuilding).
    const building = this.world.buildings.find(b => b.id === id)
    if (!building) return false
    building.hp.root.getWorldPosition(out)
    return true
  }

  private playerFooting(): PlayerFooting {
    const footing = this.feedbackFooting, player = this.player
    footing.position.copy(player.position).setY(player.position.y - PLAYER_FOOT_OFFSET)
    footing.onFoot = !player.isMounted && !player.dead
    footing.surface = footingSurface(this.feedbackGround, footing.position.y, getTerrainHeight(footing.position.x, footing.position.z))
    return footing
  }

  private updateCombatFeedback(dt: number): void {
    const feedback = this.combatFeedback
    if (!feedback) return
    this.feedbackHostileTimer -= dt
    if (this.feedbackHostileTimer <= 0) {
      this.feedbackHostileTimer = 0.5
      this.feedbackGround = this.sceneContext.worldFaction === 'viking' ? 'snow' : 'grass'
      const origin = this.player.combatPosition
      let hostiles = 0
      for (const npc of this.collectLiveSceneNpcs()) {
        if (!npc.dead && isPlayerHostileNpc(npc) && npc.combatPosition.distanceToSquared(origin) < MUSIC_ENEMY_RADIUS * MUSIC_ENEMY_RADIUS) hostiles++
      }
      this.feedbackHostiles = hostiles
    }
    feedback.update(dt, {
      camera: this.camera,
      viewHeading: this.orbit.cameraYaw + Math.PI,
      playerHpRatio: this.player.hpRatio,
      playerDead: this.player.dead,
      playerAction: this.player.combatAnimationAction,
      nearbyHostiles: this.feedbackHostiles,
      playing: !this.spectator && !this.player.spectatorOnly,
      footing: this.playerFooting(),
    })
  }

  private emitCombatEvent(event: CombatEvent, lod = 0, priority = event.source.actorType === 'player'): void {
    this.coopHost?.recordCombatEvent(event)
    const routed = this.relayPlayerCombatEvent(event)
    routeTownCombatEvent(routed, {
      duel: this.duel, retirementFinale: this.retirementFinale, captainPatrol: this.captainPatrol, defense: this.defense, mission: this.mission,
      refitSafety: this.squadRefitSafety ??= new SquadRefitSafety(),
      awardXp: () => this.awardCareerDamageXp(routed, lod, priority || routed.source.actorType === 'player'),
    })
  }

  /** Relay host: attribute the single page player's stand-in hits and wounds to the player for stats, merit and skills. */
  private relayPlayerCombatEvent(event: CombatEvent): CombatEvent {
    const proxy = this.relayedPlayerProxy()
    if (!proxy) return event
    const id = proxy.combatantId
    const fromProxy = event.source.actorId === id
    const toProxy = 'target' in event && event.target.targetId === id
    if (!fromProxy && !toProxy) return event
    const source = fromProxy ? createPlayerCombatActorRef(this.player) : event.source
    if (!toProxy) return { ...event, source }
    return { ...event, source, target: { ...event.target, targetId: 'player', targetType: 'player' } } as CombatEvent
  }
  private recruitmentChoice: PersonalRecruitmentChoice = { characterTier: 1, recruitmentRole: 'swordsman' }
  private openRecruitmentPanel(response?: string): void {
    if (this.player.dead || !this.serviceAvailable('hr-officer')) return
    const greeting = response ?? personalSquadGreeting(this.profile)
    const panel = this.openPanel('人力資源中心', greeting)
    if (canRecruitPersonalSquad(this.profile) && !this.profile.townDialogueSeen?.includes(`${this.profile.faction}:hr-unlocked`)) {
      const next = cloneCareerProfile(this.profile)
      next.townDialogueSeen = [...(next.townDialogueSeen ?? []), `${next.faction}:hr-unlocked`]
      if (!this.commit(next)) { this.openPanel('無法保存交談紀錄', this.notice); return }
    }
    const members = this.profile.personalSquad?.members ?? []
    const summary = document.createElement('p'); summary.className = 'town-summary'; summary.style.whiteSpace = 'pre-line'
    summary.textContent = `私兵：${members.length} / 30 人 · ${personalSquadStateLabel(this.personalSquad?.state ?? 'RESERVE')}\n可用軍功：${this.profile.availableMerit.toLocaleString()}`
      + (members.length === 30 ? '\n你的隊伍滿了，三十人。' : '')
      + '\n出發：按 Q 選私兵（9），下令「跟隨」。\n回營：在城裡下令「收隊」，才能整補、遣散或升級技能。'
    const skillTotals = personalSkillUpgradeTotals(members)
    if (skillTotals.count) summary.textContent += `\n有 ${skillTotals.count} 項技能可升級，全部升級共 ${skillTotals.cost.toLocaleString()} 軍功。`
    panel.append(summary)
    if (skillTotals.count) {
      const upgradeAll = this.button(panel, `全部升級（${skillTotals.cost.toLocaleString()} 軍功）`,
        () => this.upgradePersonalSkills(members.map(member => ({ memberId: member.id })), message => this.openRecruitmentPanel(message)))
      upgradeAll.disabled = !this.personalSkillUpgradeOpen()
    }
    const refit = this.button(panel, '整補全隊', () => {
      if (this.player.dead || !this.serviceAvailable('hr-officer')) return
      const repaired = this.personalSquad?.refit(next => this.commit(next))
      this.openRecruitmentPanel(repaired ? '弟兄們都歇好了：人、馬、箭和盾都補齊了。' : this.notice || '目前無法整補私兵。')
    })
    refit.disabled = !this.personalSquad?.canRefit
    if (this.personalSquad?.standbyError) {
      const failed = document.createElement('p'); failed.className = 'town-summary'
      failed.textContent = '有些私兵還沒到人資中心報到。再試一次就好，不會重複扣軍功。'
      panel.append(failed)
      this.button(panel, '重試私兵就位', () => { this.personalSquad?.retryStandby(); this.openRecruitmentPanel() })
    }
    if (refit.disabled) {
      const why = document.createElement('p'); why.className = 'town-summary'
      why.textContent = !members.length ? '還沒有私兵可整補。' : this.profile.activeMission || this.profile.activeOutpostMission ? '任務還沒結束，回來後才能整補。'
        : '弟兄們還沒回營。先下令「收隊」，等大家回來再整補。'
      panel.append(why)
    }
    const list = document.createElement('div'); list.className = 'town-products'; panel.append(list)
    appendPersonalRecruitmentConfigurator(list, {
      readProfile: () => this.profile, serviceAvailable: () => !this.player.dead && this.serviceAvailable('hr-officer'),
      choice: this.recruitmentChoice, onChoice: choice => { this.recruitmentChoice = choice },
      recruit: (choice, quantity) => {
        if (this.player.dead || !this.serviceAvailable('hr-officer')) return
        const type = choice.heroArchetype ?? 'soldier'
        const first = !this.profile.townDialogueSeen?.includes(`${this.profile.faction}:hr-recruit-${type}`)
        const result = recruitPersonalSquadMembers(this.profile, choice, quantity, next => this.commit(next))
        // Only a saved hire materializes: the new member appears at its HR muster slot without a Follow order.
        // A co-op guest's hire joins its squad in its own save; the host's Town never spawns it.
        if (result.recruited) { this.inventory.syncOwnership(); this.careerMounts.syncOwnership(); if (!this.coopGuest) this.personalSquad?.materializeStandby() }
        const price = (resolvePersonalRecruitment(this.profile.faction, choice)?.price ?? 0) * quantity
        const message = result.recruited ? first ? PERSONAL_RECRUIT_DIALOGUE[type] : `招募 ${result.recruitedCount} 人成功！目前私兵 ${this.profile.personalSquad?.members.length ?? 0}/30 人。`
          : result.reason === 'rank-locked' ? choice.characterTier === 5 ? '招募 T5 需要正式任命為指揮官。' : '需要正式任命為隊長才能招募。'
            : result.reason === 'insufficient-merit' ? `軍功不足，還差 ${Math.max(0, price - this.profile.availableMerit).toLocaleString()} 軍功。` : result.reason === 'squad-full'
            ? `空位不足：目前私兵 ${this.profile.personalSquad?.members.length ?? 0}/30 人，請減少招募人數。` : result.reason === 'save-failed' ? this.notice : '目前無法招募。'
        this.openRecruitmentPanel(message)
      },
    })
    const heading = document.createElement('h3'); heading.textContent = '遣散隊員'; list.append(heading)
    const canRelease = (this.coopGuest || this.personalSquad?.state === 'RESERVE') && !this.profile.activeMission && !this.profile.activeOutpostMission
    if (members.length && !canRelease) {
      const why = document.createElement('p'); why.className = 'town-summary'
      why.textContent = '還有人沒回營，先下令「收隊」，等大家回來再遣散。'
      list.append(why)
    }
    appendTownSaleDropdown(list, members.map((member, index) => ({
      id: member.id, name: personalUnitDisplayName(member, this.profile.faction, index),
      quantity: 1, refund: personalMemberRefund(this.profile, member),
    })), ids => this.confirmPersonalSales(ids), '人', canRelease, '遣散')
    for (const [index, member] of members.entries()) {
      const row = document.createElement('article'); row.className = 'town-product'
      const name = personalUnitDisplayName(member, this.profile.faction, index)
      const title = document.createElement('strong'); title.textContent = name
      const upgradeable = upgradeablePersonalSkills(member).length
      const detail = document.createElement('small'); detail.textContent = `遣散可退還 ${personalMemberRefund(this.profile, member).toLocaleString()} 軍功 · ${personalSquadStateLabel(this.personalSquad?.state ?? 'RESERVE')}`
        + (upgradeable ? ` · ${upgradeable} 項技能可升級` : '')
      const skills = document.createElement('button'); skills.className = 'town-button'; skills.textContent = upgradeable ? '技能（可升級）' : '技能'
      skills.onclick = () => this.openPersonalSkillsPanel(member.id)
      const sell = document.createElement('button'); sell.className = 'town-button'; sell.textContent = '遣散'
      sell.disabled = !canRelease
      sell.onclick = () => this.confirmPersonalSales([member.id])
      row.append(title, detail, skills, sell); list.append(row)
    }
  }
  private personalSkillUpgradeOpen(): boolean {
    return (this.coopGuest || this.personalSquad?.state === 'RESERVE') && !this.profile.activeMission && !this.profile.activeOutpostMission
  }
  /** One member's skills (#630): banked XP is spent at HR, n×10 merit to reach Lv.n. */
  private openPersonalSkillsPanel(memberId: string, response?: string): void {
    if (this.player.dead || !this.serviceAvailable('hr-officer')) return
    const members = this.profile.personalSquad?.members ?? []
    const index = members.findIndex(member => member.id === memberId)
    if (index < 0) { this.openRecruitmentPanel(); return }
    const member = members[index]
    const name = personalUnitDisplayName(member, this.profile.faction, index)
    const open = this.personalSkillUpgradeOpen()
    const panel = this.openPanel(`${name}的戰鬥技能`, response ?? `可用軍功：${this.profile.availableMerit.toLocaleString()}`
      + (open ? '' : '\n要等私兵全員回營待命、沒有任務時才能升級。'))
    const reopen = (message: string) => this.openPersonalSkillsPanel(memberId, message)
    appendPersonalSkillRows(panel, member, { canUpgrade: open, upgrade: skill => this.upgradePersonalSkills([{ memberId, skill }], reopen) })
    if (upgradeablePersonalSkills(member).length) this.button(panel, '這位全部升級', () => this.upgradePersonalSkills([{ memberId }], reopen)).disabled = !open
    this.button(panel, '返回', () => this.openRecruitmentPanel())
  }
  private upgradePersonalSkills(requests: PersonalSkillUpgradeRequest[], reopen: (message: string) => void): void {
    if (this.player.dead || !this.serviceAvailable('hr-officer')) return
    // A co-op guest's squad lives only in its own save while in the host's Town: always at HR.
    const authority = this.coopGuest ? { state: 'RESERVE' as const } : this.personalSquad ?? { state: 'RESERVE' as const }
    const result = upgradePersonalSquadSkills(() => this.profile, authority, requests, next => this.commit(next))
    if (result.upgraded && !this.coopGuest) {
      // Standby actors at HR take the new HP and damage now; deployed copies read it at their next spawn.
      for (const npc of this.personalSquad?.actors ?? []) {
        const member = this.profile.personalSquad?.members.find(member => member.id === npc.combatantId)
        if (member) npc.applyPersonalSkills(normalizePersonalSkills(member.skills))
      }
    }
    reopen(result.upgraded ? `升了 ${result.levels} 級，花了 ${result.cost.toLocaleString()} 軍功。`
      : result.reason === 'insufficient-merit' ? `軍功不足，還差 ${Math.max(0, result.cost - this.profile.availableMerit).toLocaleString()} 軍功。`
        : result.reason === 'not-reserve' ? '要等私兵全員回營待命、沒有任務時才能升級。'
          : result.reason === 'save-failed' ? this.notice : '現在沒有可升級的技能。')
  }
  private confirmPersonalSales(memberIds: string[]): void {
    if (this.player.dead || !this.serviceAvailable('hr-officer')) return
    const ids = [...new Set(memberIds)]
    const members = ids.map(id => this.profile.personalSquad?.members.find(member => member.id === id))
    if (!ids.length || members.some(member => !member) || this.personalSquad?.state !== 'RESERVE'
      || this.profile.activeMission || this.profile.activeOutpostMission || !canRecruitPersonalSquad(this.profile)) {
      this.openRecruitmentPanel('要等私兵全員回營待命，才能遣散。'); return
    }
    const refund = members.reduce((sum, member) => sum + personalMemberRefund(this.profile, member!), 0)
    const confirm = this.openPanel(`確定遣散 ${ids.length} 名隊員？`, `將退還 ${refund.toLocaleString()} 軍功。\n注意：隊員目前攜帶的武器、盾牌與坐騎會隨他們離開，不會回到背包；想保留的裝備，請先卸下。\n（非遊俠隊員至少要帶一把武器離開。）\n此操作無法復原。`)
    this.button(confirm, '確認遣散', () => {
      if (this.player.dead || !this.serviceAvailable('hr-officer')) return
      // A co-op guest's squad lives only in its own save while in the host's Town: always at HR.
      const authority = this.coopGuest ? { state: 'RESERVE' as const } : this.personalSquad!
      const result = sellPersonalSquadMembers(() => this.profile, authority, ids, next => this.commit(next))
      if (result.sold) { this.inventory.syncOwnership(); this.careerMounts.syncOwnership(); if (!this.coopGuest) this.personalSquad?.materializeStandby() }
      this.openRecruitmentPanel(result.sold ? `已遣散 ${result.soldCount} 人，退還 ${result.refund.toLocaleString()} 軍功。` : result.reason === 'save-failed' ? this.notice : result.reason === 'last-weapon' ? '遣散的人至少要帶一把武器走（遊俠除外），先替他們換上武器。' : '目前無法遣散隊員。')
    })
    this.button(confirm, '取消', () => this.openRecruitmentPanel())
  }
  private openSquadRefitPanel(message = '選一支要整補的小隊。全滅的小隊也能補回原編制。'): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    const panel = this.openPanel('城防部隊整補', message)
    for (const squad of this.townCommand?.refitSquads ?? []) {
      const row = document.createElement('article'); row.className = 'town-product'
      const title = document.createElement('strong')
      title.textContent = `第 ${squad.squadId} 小隊：${squad.alive}/${squad.total} 人`
      const state = document.createElement('small')
      const allowed = this.townCommand!.canRefitSquad(squad.squadId)
      state.textContent = squad.pending ? '整補中 · 等弟兄們回營' : `${squad.alive === 0 ? '全滅 · ' : ''}${allowed ? '可整補' : '還在打仗或在路上，等他們回來'}`
      const button = document.createElement('button'); button.className = 'town-button'; button.textContent = '整補此隊'
      button.disabled = !allowed
      button.onclick = () => {
        if (this.player.dead || !this.serviceAvailable('deployment')) return
        button.disabled = true
        const repaired = this.townCommand!.refit(squad.squadId)
        const pending = this.townCommand!.refitSquads.find(s => s.squadId === squad.squadId)?.pending
        this.openSquadRefitPanel(repaired ? pending ? `第 ${squad.squadId} 小隊整補進行中；巡邏與巨鷹正在安全復原。`
          : `第 ${squad.squadId} 小隊已恢復完整戰力。` : this.notice || '還在打仗或在路上，等他們回來再整補。')
      }
      row.append(title, state, button); panel.append(row)
    }
    if (this.profile.rank === 'commander' && this.civilianCommand) {
      const squad = this.civilianCommand.refitSquad
      const row = document.createElement('article'); row.className = 'town-product'
      const title = document.createElement('strong'); title.textContent = `平民小隊：${squad.alive}/${squad.total} 人`
      const state = document.createElement('small'); state.textContent = this.civilianCommand.canRefit() ? '可整補' : '還在打仗或在路上，等他們回來'
      const button = document.createElement('button'); button.className = 'town-button'; button.textContent = '整補平民小隊'
      button.disabled = !this.civilianCommand.canRefit()
      button.onclick = () => {
        if (this.player.dead || !this.serviceAvailable('deployment')) return
        button.disabled = true
        if (!this.civilianCommand!.canRefit()) { this.openSquadRefitPanel('目前無法整補'); return }
        const repaired = this.civilianCommand!.refit()
        this.openSquadRefitPanel(repaired ? '平民小隊已恢復完整編制：21/21。' : '平民小隊沒補上，一切照舊。')
      }
      row.append(title, state, button); panel.append(row)
    }
    this.button(panel, '重新整理', () => this.openSquadRefitPanel())
  }
  private openDeploymentPanel(greeting: string, context: DialogueContext, firstOutpost: boolean, bypassIntro = this.tutorialBypass): void {
    openDeploymentVisit(bypassIntro, {
      available: () => !this.player.dead && this.serviceAvailable('deployment'),
      showPendingResult: () => {
        const result = this.profile.activeMission?.result
        if (result) this.openMissionResult(result, true)
        return Boolean(result)
      },
      story: this.story, tutorial: this.tutorial,
      showStory: () => {
        const panel = this.openPanel('士官長', '')
        panel.querySelector('.town-panel > button')?.remove()
        this.story!.renderDialogue(panel, 'deployment')
      },
      showTutorial: () => {
        const panel = this.openPanel('士官長', '')
        panel.querySelector('.town-panel > button')?.remove()
        this.tutorial!.renderDialogue(panel, 'deployment')
      },
      showServices: reopen => this.openDeploymentServices(greeting, context, firstOutpost, bypassIntro, reopen),
    })
  }
  private openDeploymentServices(greeting: string, context: DialogueContext, firstOutpost: boolean, bypassIntro: boolean, reopen: () => void): void {
    const active = this.profile.activeMission
    const line = this.profile.tutorial?.town.step === 'weapon' ? '空手也能接任務，武器晚點再買。' : greeting
    const panel = this.openPanel('士官長', line)
    this.tutorial?.appendPanel(panel, 'deployment', bypassIntro)
    if (this.townCommand?.commandsEnabled) {
      this.button(panel, '城防部隊整補', () => this.openSquadRefitPanel())
    }
    const arrows = document.createElement('p'); arrows.className = 'town-summary'; arrows.textContent = `箭袋 ${this.player.arrowCount}/${PLAYER_ARROW_CAPACITY}`; panel.append(arrows)
    if (this.player.arrowCount < PLAYER_ARROW_CAPACITY) this.button(panel, '申請補滿箭矢', () => {
      if (this.player.dead || !this.serviceAvailable('deployment')) return
      this.player.setArrowCount(PLAYER_ARROW_CAPACITY)
      this.quiver.setArrowCount(this.player.arrowCount)
      const line = this.profile.faction === 'roman'
        ? '把箭袋張開。軍團不讓士兵空著手上前線——三十發，一發不少。讓敵人學會數數。'
        : '把箭袋拿來。三十支都給你塞滿——讓下一群蠢蛋替你數到零。'
      this.openDeploymentPanel(line, context, firstOutpost, bypassIntro)
    })
    if (active) {
      const template = getCareerMissionTemplate(active.templateId)
      const badge = document.createElement('p'); badge.className = 'town-summary'
      badge.textContent = `任務進行中：${active.kind === 'duel' ? '1v1 單挑' : template?.name ?? active.templateId}\n目前：${missionPhaseLabel(active.phase)}${active.kind === 'duel' ? ` · ${careerDuelMissionLabel(active, id => UNIT_PRESETS[id as UnitPresetId].nameZh)}${active.duelClassId ? ` · ${HERO_CLASS_NAMES[active.duelClassId].zh}` : ''}` : active.kind === 'commander-four-gate-defense' ? ' · 守住所屬城鎮' : active.kind === 'veteran-field' ? ' · 野戰任務' : active.kind === 'bandit' ? ' · 目標：盜匪營地' : ''}\n先把手上的任務做完，才能接新任務。`
      badge.style.whiteSpace = 'pre-line'
      panel.append(badge)
      return
    }
    // The board's later tab clicks outlive talk()'s temporary bypass. Keep this visit in the service panel.
    this.missionBoard.render(panel, { context, firstOutpost, reopen })
  }
  private missionBoardHost(): MissionBoardHost {
    const scene = this
    return {
      get profile() { return scene.profile },
      get tutorial() { return scene.tutorial },
      get captainPatrol() { return scene.captainPatrol },
      defenseForce: () => scene.townDefenseBoardForce(),
      accept: request => scene.acceptBoardRequest(request),
    }
  }
  /** Runs the accept transaction for a mission chosen on the Sergeant's board. */
  private acceptBoardRequest(request: MissionBoardRequest): void {
    switch (request.kind) {
      case 'mission': this.acceptMission(request.templateId); return
      case 'veteran': this.acceptVeteranCareerMission(request.templateId); return
      case 'captain': this.acceptCaptainMission(request.templateId); return
      case 'commander': this.acceptCommanderMission(request.templateId); return
      case 'four-gate-tier': this.acceptTieredFourGateMission(request.templateId, request.squadId); return
      case 'heavy-field': this.acceptHeavyFieldCareerMission(request.templateId); return
      case 'outpost': this.acceptOutpost(request.stageId); return
      case 'outpost-relief': this.acceptOutpostRelief(); return
      case 'duel': void this.acceptDuel(request.presetId, request.tier, request.mode, request.classId); return
      case 'race': this.acceptRace(request.raceId); return
      case 'arena-trial': this.acceptArenaTrial(request.tier, request.arena); return
    }
  }
  private townDefenseBoardForce() {
    return townDefenseForceCountsForProfile(this.profile, this.residents.map(r => r.spec),
      new Set(this.residents.filter(r => r.npc.dead).map(r => r.spec.id)))
  }
  private acceptCommanderMission(templateId: string): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    const fresh = this.store.loadChecked().profile
    if (!fresh || !getCommanderMissionDefinition(templateId) || this.player.dead || this.event.hostile) return
    const availability = getCommanderMissionAvailability(fresh, templateId)
    if (!availability.unlocked) { this.openPanel('無法接受任務', availability.reason ?? '目前無法接受。'); return }
    const next = acceptCommanderCareerMission(fresh, templateId)
    if (!next || !this.commit(next)) { this.openPanel('任務保存失敗', '任務尚未開始，請重試。'); return }
    if (templateId === COMMANDER_BRIDGEHEAD_ID) {
      const launch = createCareerBridgeBattleLaunch(this.profile)
      this.dispose(true); this.onCampaign(launch); return
    }
    if (templateId === COMMANDER_FELINE_CAVALRY_ID || templateId === COMMANDER_IRON_LEGION_ID) {
      const launch = createCareerFelineBattleLaunch(this.profile)
      this.dispose(true); this.onCampaign(launch); return
    }
    if (templateId === COMMANDER_LAST_STAND_ID) {
      const launch = createCareerCommanderOutpostLaunch(this.profile)
      this.dispose(true); this.onCampaign(launch); return
    }
    this.dispose(); this.onRestart(this.profile)
  }
  private acceptTieredFourGateMission(templateId: TieredFourGateDefenseId, squadId: FourGateDefenseSquadId): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    const fresh = this.store.loadChecked().profile
    if (!fresh || this.player.dead || this.event.hostile) return
    const availability = getFourGateSquadOptionAvailability(fresh, templateId, squadId)
    if (!availability.unlocked) { this.openPanel('無法接受任務', availability.reason ?? '目前無法接受。'); return }
    const next = acceptTieredFourGateDefenseMission(fresh, templateId, squadId)
    if (!next || !this.commit(next)) { this.openPanel('任務保存失敗', '任務尚未開始，請重試。'); return }
    this.dispose(); this.onRestart(this.profile)
  }
  /** Soldier / Veteran / Captain heavy-cavalry battles launch straight into the shared open-field runtime. */
  private acceptHeavyFieldCareerMission(templateId: string): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    const fresh = this.store.loadChecked().profile
    if (!fresh || !getHeavyFieldMissionDefinition(templateId) || this.event.hostile) return
    const availability = getHeavyFieldMissionAvailability(fresh, templateId)
    if (!availability.unlocked) { this.openPanel('無法接受任務', availability.reason ?? '目前無法接受。'); return }
    const next = acceptHeavyFieldMission(fresh, templateId)
    if (!next || !this.commit(next)) { this.openPanel('任務保存失敗', '任務尚未開始，請重試。'); return }
    const launch = createCareerHeavyBattleLaunch(this.profile)
    this.dispose(true); this.onCampaign(launch)
  }
  private acceptCaptainMission(templateId: string): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    const fresh = this.store.loadChecked().profile, definition = getCaptainMissionDefinition(templateId)
    if (!fresh || !definition || this.player.dead || this.event.hostile) return
    const availability = getCaptainMissionAvailability(fresh, templateId)
    if (!availability.unlocked) { this.openPanel('無法接受任務', availability.reason ?? '目前已有任務。'); return }
    let next: CareerProfile | null = null
    if (templateId === CAPTAIN_PATROL_COMMAND_ID) {
      const selected = this.captainPatrol?.selectAvailableSquad()
      if (!selected) { this.openPanel('巡邏隊暫時不可用', this.captainPatrol?.unavailableReason ?? '巡邏隊還在整隊，稍後再來接任務。'); return }
      const mission = this.captainPatrol!.captureForMission(createCaptainPatrolCommandMission(fresh, selected.actorIds))
      if (!mission) return
      next = cloneCareerProfile(fresh); next.activeMission = mission
    } else if (templateId === CAPTAIN_CAVALRY_COMMAND_ID) next = acceptCaptainCavalryCommand(fresh, undefined,
      selectMissionCavalryActorIds(this.residents, 59, this.unavailableTownCavalryActorIds()))
    else if (templateId === CAPTAIN_FRONTLINE_COMMAND_ID) next = acceptCaptainFrontline(fresh)
    else if (templateId === CAPTAIN_EAGLE_BATTLE_ID) {
      if (!this.careerMounts.list().find(mount => mount.id === 'xongkoro')?.available) {
        this.openPanel('巨鷹目前不可用', '你需要一隻還活著的巨鷹。看看牠是不是分給別人了，或這趟已經倒下。'); return
      }
      next = acceptCaptainEagle(fresh)
      if (next?.activeMission) next.activeMission.mountState = this.careerMounts.checkpoint()
    }
    if (!next) { this.openPanel('無法接受任務', templateId === CAPTAIN_EAGLE_BATTLE_ID ? '你需要一隻自己的巨鷹。看看牠是不是分給私兵了。' : '部隊或坐騎目前不可用。'); return }
    if (!this.commit(next)) return
    if (templateId === CAPTAIN_FRONTLINE_COMMAND_ID || templateId === CAPTAIN_EAGLE_BATTLE_ID || templateId === CAPTAIN_CAVALRY_COMMAND_ID) {
      const launch = templateId === CAPTAIN_FRONTLINE_COMMAND_ID ? createCaptainFrontlineLaunch(this.profile)
        : templateId === CAPTAIN_EAGLE_BATTLE_ID ? createCaptainEagleLaunch(this.profile) : createCareerFieldBattleLaunch(this.profile)
      this.dispose(true); this.onCampaign(launch); return
    }
    const started = templateId === CAPTAIN_PATROL_COMMAND_ID ? this.captainPatrol!.resume(false)
      : this.mission.startActiveMission()
    if (!started) { this.openPanel('部隊沒能出發', '任務和兵權都交接好了。'); return }
    if (templateId === CAPTAIN_CAVALRY_COMMAND_ID) this.careerMounts.activate(this.profile.selectedMountId!)
    this.inventory.prepareForCombat(); this.synchronizeCommandActors(); this.closePanel()
    if (templateId === CAPTAIN_PATROL_COMMAND_ID) this.updateCaptainPatrolGuide()
  }
  private acceptVeteranCareerMission(templateId: string): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    const definition = getVeteranMissionDefinition(templateId)
    const fresh = this.store.loadChecked().profile
    if (!definition || !fresh || this.player.dead || this.event.hostile) return
    const townCavalryReserveActorIds = definition.kind === 'veteran-field'
      ? selectTownCavalryReserve(this.residents,
        veteranTownCavalryReserveSlots(createVeteranRoster(definition.id, fresh.faction)),
        this.unavailableTownCavalryActorIds())
      : undefined
    const next = acceptVeteranMission(fresh, definition.id, { townCavalryReserveActorIds })
    if (!next) { this.openPanel('無法接受任務', getVeteranMissionAvailability(fresh, definition.id).reason ?? '先把手上的任務做完；城裡打仗時也不能接。'); return }
    if (!this.commit(next)) return
    if (definition.kind !== 'veteran-field') {
      const launch = createCareerVeteranOutpostLaunch(this.profile)
      this.dispose(true); this.onCampaign(launch)
      return
    }
    if (isMigratedCareerFieldMission(this.profile.activeMission)) {
      const launch = createCareerFieldBattleLaunch(this.profile)
      this.dispose(true); this.onCampaign(launch)
      return
    }
    if (isCareerEnemyTerritoryFieldMission(next.activeMission)) {
      this.dispose()
      this.onRestart(this.profile)
      return
    }
    if (!this.mission.startActiveMission()) { this.openPanel('部隊沒能出發', '任務已存檔。'); return }
    this.careerMounts.activate(next.selectedMountId!)
    this.inventory.prepareForCombat()
    this.notice = `已接受 ${definition.name}。前往兵營集合。`
    this.playMissionVoice('missionAccepted')
    this.closePanel()
  }
  /** A chosen Duel class the resident does not wear fights in a temporary body built like its resident; its assets are preloaded before acceptance. */
  private createDuelOpponent({ resident, hero, presetId, loadout }: CareerDuelOpponentRequest): NPC | null {
    const native = resident.npc
    try {
      const npc = new NPC(this.scene, native.group.position.x, native.group.position.z, native.faction, native.characterFaction,
        loadout.rangedWeaponId ? AIType.RANGED : AIType.MELEE, NAMES[resident.spec.role] ?? resident.spec.id, 4, Boolean(loadout.mountId), loadout, presetId,
        undefined, native.combatantId, undefined, hero.visualAssetId, hero.combatProfileId, undefined, undefined, undefined, undefined, undefined, hero.tier, hero.heroArchetype)
      npc.enableBattlefieldEngagement()
      if (native.combatTargetAllowed) npc.combatTargetAllowed = target => this.residentCombatTargetAllowed(resident.spec, npc, target)
      npc.setTownPeaceful(); npc.group.rotation.y = native.group.rotation.y
      return npc
    } catch (error) { console.error('Duel opponent could not be created', error); return null }
  }
  /** Loads the saved opponent's assets, then builds the saved duel; false leaves the accepted mission untouched. */
  private async deployActiveDuel(): Promise<boolean> {
    const active = this.profile.activeMission
    if (active?.kind !== 'duel') return true
    if (active.duelPresetId && active.duelTier && !await this.preloadDuelOpponent(active.duelPresetId, active.duelTier, active.duelClassId)) return false
    return this.duel.startActiveMission()
  }
  /** A technical failure has no defeat settlement: the saved duel stays resumable, with retry or a reward-free cancel. */
  private showDuelDeployFailure(): void {
    if (this.disposed) return
    this.openPanel('單挑沒能開始', '對手還沒上場。可以再試一次，或取消這場單挑（不算勝負）。')
    this.button(this.panel!, '重試開始單挑', () => void this.deployActiveDuel().then(ok => {
      if (this.disposed) return
      if (!ok) { this.showDuelDeployFailure(); return }
      this.inventory.prepareForCombat(); this.closePanel()
    }))
    this.button(this.panel!, '取消本次單挑', () => this.returnToTown('direct'))
  }
  private async preloadDuelOpponent(presetId: UnitPresetId, tier: CareerDuelTier, classId?: HeroCombatProfileId): Promise<boolean> {
    const hero = classId ? resolveCareerDuelClass(this.profile.faction, presetId, tier, classId) : undefined
    if (!hero) return true
    const loadout = duelLoadout(presetId, tier, hero)
    try {
      const [, equipment] = await Promise.all([HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[hero.visualAssetId].descriptor), prepareByzantineEquipment([loadout.meleeWeaponId, loadout.shieldId])])
      return equipment === 'ready'
    } catch (error) { console.error('Duel opponent assets could not be loaded', error); return false }
  }
  /**
   * Sergeant point first, then a backup near the ordinary Town entry; both are checked against the
   * final stance (`mounted` uses the wider mount body). Null means no legal point exists.
   */
  private resolveSergeantReturnPoint(mounted = Boolean(this.player?.currentMount)): SergeantReturnPoint | null {
    const options = this.sergeantReturnOptions(mounted)
    return sergeantReturnFromResidents(this.residents ?? [], options)
      ?? resolveTownEntryFallbackPoint(townPlayerEntryPoint(), options)
  }
  /** Residents, unridden mounts and (DEV QA only) injected blockers all count as occupied floor. */
  private townReturnBlockers(except?: Mount | null): { x: number; z: number; radius: number }[] {
    return [
      ...(this.residents ?? []).filter(r => !r.npc.dead && r.spec.id !== 'deployment').map(r => ({
        x: r.npc.combatPosition.x, z: r.npc.combatPosition.z, radius: r.npc.mount ? 1.5 : 0.7,
      })),
      ...(except === undefined ? this.townParkedMountBlockers() : this.townParkedMountBlockers(except)),
      ...(import.meta.env.DEV ? (window as unknown as { __townQaBlockers?: () => { x: number; z: number; radius: number }[] }).__townQaBlockers?.() ?? [] : []),
    ]
  }
  /**
   * Every mount standing in Town, whoever owns it (stable, garrison eagles, personal squad, outskirts, patrols, temporary),
   * by its own body radius. Only the one being planned is excluded, by identity.
   */
  private townParkedMountBlockers(except: Mount | null | undefined = this.player?.currentMount): { x: number; z: number; radius: number }[] {
    const raceOwn = new Set<Mount>(this.race?.allMounts ?? [])
    const all = new Set<Mount>([...(this.mounts ?? []), ...(this.combatMounts ?? []), ...(this.personalSquad?.mounts ?? []), ...(this.outskirts?.mounts ?? []),
      ...(this.enemyEaglePatrol?.mounts ?? []), ...(this.defense?.enemyMounts ?? []), ...(this.defense?.garrisonMounts ?? []), ...(this.temporaryMounts?.all ?? []),
      ...(this.residents ?? []).flatMap(r => [r.homeMount, r.npc.mount].filter((m): m is Mount => Boolean(m)))])
    return [...all].filter(m => !m.dead && !m.disposed && !m.riderNpc && m !== except && !raceOwn.has(m)).map(m => ({
      x: m.group.position.x, z: m.group.position.z, radius: m.combatRadius,
    }))
  }
  private sergeantReturnGroundHeight(x: number, z: number): number {
    return this.world.civicSupportY('town-center', { x, z }) ?? getTerrainHeight(x, z)
  }
  private sergeantReturnOptions(mounted: boolean) {
    return { clearanceRadius: mounted ? 1.25 : 0.75, obstacles: this.world?.obstacles, blockers: this.townReturnBlockers(),
      terrainHeight: (x: number, z: number) => this.sergeantReturnGroundHeight(x, z) }
  }
  private readonly sergeantReturnIntent = new SergeantReturnIntent()
  /** After any formal Career mission, arena duel or race settles, place the player directly in front of the Sergeant. */
  private settleCareerMissionReturnPlan(): SergeantReturnPlan | null {
    if (this.profile.activeMission || this.profile.activeOutpostMission || this.sceneContext.missionOnlyResidents) {
      consumeCareerMissionReturnFlag()
      return null
    }
    return settleCareerMissionReturn(typeof sessionStorage !== 'undefined' ? sessionStorage : undefined, () => this.planSergeantReturn(true))
  }
  /** `useRace`: a saved race pose may put the player back on a mount; every stance and the mount's parking spot are checked. */
  private planSergeantReturn(useRace: boolean): SergeantReturnPlan {
    const race = useRace ? this.profile.racePlayerState : undefined
    return planSergeantReturn({
      resolve: mounted => this.resolveSergeantReturnPoint(mounted),
      restoreMounted: Boolean(race?.mounted && !race.dead),
      hasMount: Boolean(race),
      findMountPark: point => findMountParkingPoint(point, { obstacles: this.world?.obstacles, terrainHeight: (x, z) => this.sergeantReturnGroundHeight(x, z),
        occupied: [{ x: point.x, z: point.z, radius: 0.75 }, ...(this.residents ?? []).filter(r => !r.npc.dead).map(r => ({ x: r.npc.combatPosition.x, z: r.npc.combatPosition.z, radius: 1.0 })), ...this.townReturnBlockers()] }),
    })
  }
  /** No legal Sergeant/backup point yet: keep the intent and retry instead of teleporting to an unchecked spot. */
  private deferSergeantReturn(): void {
    this.sergeantReturnIntent.begin(this.player?.group.position ?? townPlayerEntryPoint())
    this.notice = '士官長面前太擠了，空出來後會自動帶你回去。'
  }
  private updateSergeantReturnRetry(dt: number): void {
    if (!this.sergeantReturnIntent.pending || this.disposed || !this.player) return
    const here = this.player.group.position
    const outcome = this.sergeantReturnIntent.tick(dt, here, () => {
      if (this.profile.activeMission || this.profile.activeOutpostMission || this.player.dead) return false
      const flagged = settleCareerMissionReturn(typeof sessionStorage !== 'undefined' ? sessionStorage : undefined, () => this.planSergeantReturn(true))
      const plan = flagged ?? this.planSergeantReturn(false)
      if (plan.status !== 'placed') return false
      this.player.standOn(plan.point.x, plan.point.y, plan.point.z)
      this.player.group.rotation.y = plan.point.yaw
      this.player.faceDirection(Math.sin(plan.point.yaw), Math.cos(plan.point.yaw))
      if (flagged) this.race?.restorePlayer({ preservePlacement: true, dismount: plan.dismount, mountPark: plan.mountPark })
      this.player.syncMountTransform()
      this.orbit.setYaw(plan.point.yaw + Math.PI)
      this.notice = ''
      return true
    })
    if (outcome === 'abandoned') { consumeCareerMissionReturnFlag(); this.notice = '' }
  }

  private acceptRace(id: RaceId): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    const fresh = this.store.loadChecked().profile
    if (!fresh || !this.race?.accept(id, fresh)) {
      this.openPanel('無法接受賽馬', this.race?.error || '無法讀取生涯存檔。'); return
    }
    this.closePanel()
    this.notice = '跟隊長去北門。比賽中可以按 Shift 衝刺。'
  }
  private showRaceResult(): void {
    const race = this.race, session = race?.session
    if (!race || !session?.result || session.phase === 'finishing') return
    if (!race.resultSaved && !race.persist()) {
      const panel = this.openPanel('賽果還沒存好', '成績已經定了，只是還沒存好。再試一次就會公布。')
      this.button(panel, '重試保存結果', () => { if (race.persist()) { this.closePanel(); this.showRaceResult() } })
      return
    }
    const name = raceDefinitionForSchedule(session.raceId, session.scheduleVersion)!.name
    const merit = this.profile.raceRecords?.find(record => record.sessionId === session.id)?.merit ?? 0
    const time = (seconds: number | undefined): string => seconds !== undefined ? `${seconds.toFixed(2)} 秒` : '沒跑完'
    const verdict = session.result === 'win' ? '「好馬，好騎手。這圈是你的。」' : session.result === 'loss' ? '「還差一點。多跟你的馬培養感情吧。」' : '「平手？那就改天再分高下。」'
    const reason = raceReasonLabel(session.reason)
    const panel = this.openPanel(`${name} · ${session.result === 'win' ? '勝利' : session.result === 'loss' ? '落敗' : '平手'}`,
      `${verdict}${reason ? `\n${reason}` : ''}\n\n你：${time(session.player.finishSeconds)} · ${session.opponent.actorId === 'commander' ? '指揮官' : '對手'}：${time(session.opponent.finishSeconds)}\n\n軍功 +${merit}${this.profile.raceRecords?.find(record => record.sessionId === session.id)?.story ? '（指揮官邀請賽獎勵）' : ''}`)
    this.button(panel, '直接返回小鎮', () => this.leaveRace())
    if (race.canWalkBack) this.button(panel, '跟隊長走回去', () => {
      if (!race.startReturning()) { this.notice = '還沒存好，請再試一次。'; return }
      this.closePanel()
    })
  }
  /** Loading could not deploy the saved race's opponent: stay in Town and offer the saved, no-result cancel. */
  private showRaceDeployFailure(): void {
    const race = this.race
    if (!race?.session || race.ready) return
    const panel = this.openPanel('賽手沒能就位', `${race.error || '賽手部署失敗。'}\n本場賽事尚未開跑，不記勝負、不發軍功。`)
    if (race.canCancelFailedStoryRace) this.button(panel, '取消本次賽馬（不計勝負）', () => this.leaveRace(true, true))
  }
  private leaveRace(direct = true, cancelFailed = false): void {
    if (!this.checkpointRaceTownResult()) return
    const pendingTownResult = this.profile.townEvent?.pendingResult
    const dead = this.player.dead
    const left = cancelFailed ? this.race?.cancelFailedStoryRace() : this.race?.clear(direct)
    if (!left) {
      this.notice = this.race?.error || '還沒存好，請再試一次。'
      if (cancelFailed) {
        const canRetry = this.race?.canCancelFailedStoryRace
        const panel = this.openPanel('賽馬尚未取消', canRetry
          ? `${this.notice}\n原賽事仍保留，沒有發放軍功。` : '對手已就緒，請繼續本場賽事。')
        if (canRetry) this.button(panel, '重試取消（不計勝負）', () => this.leaveRace(true, true))
      }
      return
    }
    if (pendingTownResult) { this.showTownResult(pendingTownResult); return }
    const saved = this.profile.racePlayerState!
    // Two different animals: `ridden` is what the player steps down from (it may be a borrowed stable horse),
    // `ownMount` is the one clear() planned and saved a position for. Only the latter ever receives that position.
    const ridden = this.player.currentMount
    const ownMount = this.careerMounts.activeMount
    if (dead) {
      // Recover only the player, without rebuilding/refitting the Town or ending hostility.
      this.player.resetForScene(saved.position.x, saved.position.y, saved.position.z)
      this.spectator = null
      this.hp.setFill(this.player.hpRatio)
    } else if (ridden && ridden === ownMount && saved.mounted) {
      ridden.group.position.set(saved.mountPosition.x, saved.mountPosition.y, saved.mountPosition.z)
      ridden.group.rotation.y = saved.mountPosition.yaw
      this.player.syncMountTransform()
    } else {
      if (ridden) this.player.dismountFromMount({ preserveWorldPosition: true })
      this.player.setPosition(saved.position.x, saved.position.y, saved.position.z)
    }
    // Dead or alive, the proven parking spot reaches the owned mount only, so the next Town save reads the same place.
    if (ownMount && !saved.mounted && saved.mountPosition) {
      ownMount.group.position.set(saved.mountPosition.x, saved.mountPosition.y, saved.mountPosition.z)
      ownMount.group.rotation.y = saved.mountPosition.yaw
    }
    this.player.faceDirection(Math.sin(saved.position.yaw), Math.cos(saved.position.yaw))
    this.orbit.setYaw(saved.position.yaw + Math.PI)
    this.closePanel(); this.notice = cancelFailed ? '賽馬取消了，不算勝負。想再跑，指揮官還在等你。' : '賽事已結束，已返回小鎮。'
  }
  private updateRaceHud(): void {
    const race = this.race
    const session = !this.panel && !this.equipment.visible ? race?.session ?? null : null
    const target = race?.guideTarget ?? null
    const distance = target ? Math.hypot(target.x - this.player.combatPosition.x, target.z - this.player.combatPosition.z) : null
    this.raceHud.update(session, { ready: race?.ready ?? false, resultSaved: race?.resultSaved ?? false,
      saveFailed: race?.saveFailed ?? false, error: race?.error ?? '', canCancelFailedStoryRace: race?.canCancelFailedStoryRace ?? false, distance })
    if (!session) { this.raceGuide.hide(); return }
    this.raceGuide.updateRace(this.player.combatPosition, this.orbit.cameraYaw, target,
      session.phase === 'racing' || session.phase === 'finishing' ? `下一站：${RACE_LINES[session.player.checkpoint]?.label ?? '完成'}`
        : session.phase === 'returning' ? '返回小鎮' : '北門起跑區')
  }
  private acceptTutorialDuel(): void {
    if (this.player.dead || !this.serviceAvailable('captain') || !canStartCareerTutorial(this.profile)) return
    const fresh = this.store.loadChecked().profile
    if (!fresh || fresh.tutorial?.careerId !== this.profile.tutorial?.careerId || !canStartCareerTutorial(fresh)
      || fresh.tutorial?.town.step !== 'duel') {
      this.openPanel('無法開始新兵切磋', '先照士官長說的去買武器，也先結束手上的事。'); return
    }
    const mission = this.duel.createTutorialMission()
    if (!mission) { this.openPanel('無法開始新兵切磋', '隊長或裁判暫時走不開，晚點再來。'); return }
    const next = cloneCareerProfile(fresh); next.activeMission = mission
    if (!this.commit(next)) { this.openPanel('切磋尚未開始', '保存失敗，請重試。'); return }
    this.deployTutorialDuel()
  }
  /** Deploys the already-saved tutorial duel; retry reuses that mission and never creates or rewards a new one. */
  private deployTutorialDuel(): void {
    if (!this.profile.activeMission) return
    if (!this.duel.startActiveMission()) {
      // Technical deployment failure has no defeat settlement and no consolation reward.
      this.openPanel('切磋沒能開始', '重新載入可以再打同一場，或先取消、晚點再來。')
      this.button(this.panel!, '重試開始切磋', () => this.deployTutorialDuel())
      this.button(this.panel!, '取消本次切磋', () => this.returnToTown('direct'))
      return
    }
    this.inventory.prepareForCombat()
    this.notice = '跟隊長去場地。這場步戰，30 秒內分不出勝負就算輸。'
    this.closePanel()
  }
  /** The veteran's invitation: the ordinary T1 trial in the faction's default arena, accepted together with its story receipt. */
  private acceptStoryTrial(): void { this.acceptArenaTrial(1, defaultDuelArenaForFaction(this.profile.faction), true) }
  /** The Commander's invitation: the ordinary Race I entry, accepted together with its story receipt. */
  private acceptStoryRace(): void {
    if (this.player.dead || !this.serviceAvailable('commander')) return
    const fresh = this.store.loadChecked().profile
    if (!fresh || !this.race?.accept(RACE_STORY_RACE_ID, fresh, { story: true })) {
      // The invitation stays pending: nothing was saved.
      this.openPanel('無法接受賽馬', this.race?.error || '無法讀取生涯存檔。'); return
    }
    this.closePanel()
    this.notice = '跟隊長去北門。指揮官會衝刺，你也可以按 Shift。'
  }
  private acceptArenaTrial(tier: ArenaTrialTier, arena: DuelArenaId, story = false): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    const fresh = this.store.load()
    const blocker = fresh ? arenaTrialBlocker(fresh, tier) : '讀不到你的生涯存檔。'
    const accepted = fresh && !blocker ? story ? acceptArenaStoryTrial(fresh, arena) : (() => {
      const mission = createArenaTrialMission(fresh, tier, arena)
      if (!mission) return null
      const staged = cloneCareerProfile(fresh); staged.activeMission = mission
      return staged
    })() : null
    if (!fresh || !accepted) { this.openPanel(story ? '無法接受小隊切磋' : '無法接受試煉', blocker ?? '這場試煉開不了，邀請可能已經過期。'); return }
    const next = accepted
    // The trial leaves the private squad untouched: keep its latest live Town snapshot for the return.
    next.personalSquadRuntime = this.personalSquad?.checkpoint() ?? next.personalSquadRuntime
    if (!this.commit(next)) { this.openPanel('試煉保存失敗', '試煉沒能開始。檢查一下瀏覽器空間再試一次。'); return }
    this.playMissionVoice('missionAccepted')
    // The saved trial is loaded by its own arena scene; Town is released, not hidden.
    this.dispose(); this.onRestart(this.profile)
  }
  private async acceptDuel(presetId: UnitPresetId | undefined, tier: CareerDuelTier, mode: 'armed' | 'unarmed' = 'armed', classId?: HeroCombatProfileId): Promise<void> {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    // Assets come first: a failed load must never leave a saved mission that cannot be deployed.
    if (mode === 'armed' && presetId && !await this.preloadDuelOpponent(presetId, tier, classId)) { this.openPanel('單挑沒能開始', '對手還沒準備好，單挑還沒開始。請稍後再試。'); return }
    if (this.disposed || this.player.dead || !this.serviceAvailable('deployment')) return
    const fresh = this.store.load()
    if (!fresh || this.player.dead || this.event.hostile || !(mode === 'unarmed' ? isUnarmedDuelUnlocked(fresh, tier) : presetId && isCareerDuelUnlocked(fresh, presetId, tier)) || fresh.activeRace || fresh.activeMission || fresh.activeOutpostMission || fresh.townEvent?.state === 'hostile') {
      this.openPanel('無法接受單挑', '這一級還沒解鎖，或你正在打仗、手上還有任務。'); return
    }
    // Every new formal duel names its arena; the arena never changes the opponent, rules or rewards.
    const arena = this.missionBoard.selectedDuelArena
    const mission = mode === 'unarmed' ? this.duel.createUnarmedMission(tier, arena) : presetId ? this.duel.createMission(presetId, tier, 'armed', classId, arena) : null
    if (!mission) { this.openPanel('無法接受單挑', '目前沒有可出戰的城鎮士兵。'); return }
    // The ridden ground mount comes along to an armed duel; an unarmed duel only remembers it.
    mission.mountState = this.careerMounts.checkpoint()
    const next = cloneCareerProfile(fresh); next.activeMission = mission
    if (!this.commit(next)) { this.openPanel('單挑保存失敗', '單挑沒能開始。檢查一下瀏覽器空間再試一次。'); return }
    this.playMissionVoice('missionAccepted')
    // The saved duel is loaded by its own arena scene; Town is released, not hidden.
    this.dispose(); this.onRestart(this.profile)
  }
  private acceptOutpostRelief(): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    const fresh = this.store.loadChecked().profile
    const next = fresh && acceptCareerOutpostRelief(fresh)
    if (!next) { this.openPanel('無法接受任務', '要先升為士兵、有一匹自己的馬，手上也不能有任務。'); return }
    if (!this.commit(next)) return
    const launch = createCareerOutpostLaunch(this.profile)
    this.dispose(true)
    this.onCampaign(launch)
  }

  private acceptOutpost(stageId: CareerOutpostStageId): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    const fresh = this.store.loadChecked().profile
    if (!fresh) { this.openPanel('無法接受任務', '讀不到你的生涯存檔。'); return }
    const next = acceptCareerOutpost(fresh, stageId)
    if (!next) { this.openPanel('無法接受任務', '這個任務還沒解鎖，或你手上還有任務。'); return }
    if (!this.commit(next)) return
    const launch = createCareerOutpostLaunch(this.profile)
    this.dispose(true)
    this.onCampaign(launch)
  }

  /** NPC riders already belong to the shared grid; duplicating crew as anonymous
   * blockers would stop their own vehicle. Only Player and unoccupied mounts are extra. */
  private siegeMovementBlockers(): import('../world/Terrain').EntityCollisionBody[] {
    const bodies: import('../world/Terrain').EntityCollisionBody[] = []
    const playerMount = this.player.currentMount
    if (!this.player.dead && !playerMount) bodies.push({ position: this.player.position, radius: .42, height: 1.8, bottomOffset: .9 })
    if (playerMount && !playerMount.dead) bodies.push({ position: playerMount.group.position,
      radius: playerMount.combatRadius, height: playerMount.isFlyingMount ? XONGKORO.bodyHeight : 2.6, bottomOffset: 0 })
    for (const mount of this.combatMounts) if (!mount.dead && !mount.disposed && mount !== playerMount && !mount.riderNpc && !mount.riderPlayer)
      bodies.push({ position: mount.group.position, radius: mount.combatRadius,
        height: mount.isFlyingMount ? XONGKORO.bodyHeight : 2.6, bottomOffset: 0 })
    return bodies
  }

  private initializeEnemyEaglePatrol(faction: CareerProfile['faction']): void {
    // The external enemy base serializes its own approaches independently of Town/HR pads.
    this.enemyEaglePatrol = new EnemyEaglePatrolController(this.scene, faction,
      () => this.profile, this.world.airspaceObstacles, this.navigation, undefined, undefined,
      !this.ambientEaglePatrolAllowed())
    this.enemyEaglePatrol.restoreCheckpoint(this.profile.enemyEaglePatrols?.[faction])
  }

  private initializePersonalSquad(): void {
    const context = this.sceneContext, profile = this.profile
    const home = context.worldFaction === profile.faction
    const privateEaglePads = this.privateEaglePads = new EaglePadReservations(home ? this.world.eagleTraining.pads : [])
    this.personalSquad = new TownPersonalSquadController(this.scene, this.world.hr, () => this.profile, () => this.player, undefined, {
      canRefit: () => this.canRefitSquad(this.personalSquad?.actors ?? []),
      sceneKey: context.worldFaction === profile.faction ? 'town-home' : `town-enemy:${context.worldFaction}`,
      hasHR: home, eaglePads: privateEaglePads,
      eagleLandingQueue: this.privateEagleLandingQueue, layoutVersion: home ? TOWN_LAYOUT_VERSION : undefined,
      eaglePadClear: (pad, ownMount) => isEagleLandingClearOfMounts(pad, this.world.obstacles,
        this.combatMounts, ownMount, TOWN_PLAYABLE_WORLD_BOUND),
      formationSlots: (anchor, occupied, count) => personalTownDeployment(anchor, occupied, count,
        TOWN_NAVIGATION_BOUNDS, this.world.obstacles, this.navigation),
      emit: event => this.emitCombatEvent(event),
      onSpawn: (npc, mount) => {
        // Older checkpoints may still store terrain Y beneath the new slab.
        if (mount && !mount.isFlyingMount) {
          const y = this.world.civicSupportY('hr-center', mount.group.position)
          if (y !== undefined && mount.group.position.y < y) { mount.group.position.y = y; if (npc.mount === mount) npc.mountVehicle(mount) }
        }
        if (!npc.mount) {
          const y = this.world.civicSupportY('hr-center', npc.group.position)
          if (y !== undefined && npc.group.position.y < y) npc.group.position.y = y
        }
        const mission = this.captainPatrol?.active ? this.captainPatrol : this.defense?.active ? this.defense : this.mission
        mission?.registerPersonalActor(npc)
        this.synchronizeCommandActors()
      },
    })
  }

  private initializeCareerMounts(): void {
    this.careerMounts = new CareerMountController(
      this.scene,
      () => this.player,
      () => this.playerProfile,
      p => this.commitPlayerProfile(p),
      () => this.careerMounts?.activeMount?.isFlyingMount ? this.world.airspaceObstacles : this.world.obstacles,
      () => [
        ...this.residents.filter(r => !r.npc.dead).map(r => r.npc.combatPosition),
        ...this.mounts.filter(mount => !mount.dead && (!this.sceneContext.missionOnlyResidents || mount !== this.cat)).map(mount => mount.group.position),
        ...this.mission.fieldNpcs.filter(npc => !npc.dead).map(npc => npc.combatPosition),
        ...this.defense.fieldNpcs.filter(npc => !npc.dead).map(npc => npc.combatPosition),
        ...(this.personalSquad?.actors ?? []).filter(npc => !npc.dead).map(npc => npc.combatPosition),
        ...(this.personalSquad?.mounts ?? []).filter(mount => !mount.dead).map(mount => mount.group.position),
      ],
      () => this.personalSquad?.sceneKey ?? 'town-home',
      { eaglePads: this.privateEaglePads,
        eagleDeployment: () => this.restoringAerialState && !this.personalSquad?.hasHR
          ? this.privateEaglePads?.get(PLAYER_EAGLE_PAD_OWNER) : undefined },
    )
  }

  private preparePersonalFieldDeployment(saved: CareerProfile['personalSquadRuntime']): void {
    if (!this.personalSquad || this.personalSquad.hasHR) return
    const initial = this.defense instanceof CommanderTownMissionController ? this.defense.initialDeployment : undefined
    if (initial) {
      const owned = new Map(this.profile.personalSquad?.members.map(member => [member.id, member]))
      let ground = 0
      const muster = (saved?.memberIds ?? []).map(id => owned.get(id)?.equipment?.mount === 'xongkoro'
        ? initial.player : initial.personal[ground++])
      this.personalSquad.setMuster(muster, initial.eaglePads)
      return
    }
    const active = this.profile.activeMission, aerial = this.profile.playerAerialState
    // An airborne checkpoint may be above an unwalkable roof. Plan only its reserve
    // pads at the lawful entry; the actual saved Player/squad flight stays authoritative.
    const airborne = aerial?.sceneKey === this.personalSquad.sceneKey
      && (aerial.mount && aerial.mount.flight.phase !== 'grounded' || aerial.fall?.active)
    const entry = airborne && (active?.kind === 'commander-sky-raid'
      || active?.kind === 'commander-decapitation') ? siegeMuster('north', 1)
      : airborne && active?.kind === 'veteran-field' ? veteranPlayerSpawn(active.templateId) : null
    const anchor = entry ? { x: entry.x, z: entry.z, yaw: active?.kind === 'veteran-field' ? veteranPlayerYaw(active.templateId) : 0 }
      : { x: this.player.combatPosition.x, z: this.player.combatPosition.z, yaw: this.player.facingYaw }
    const official = (this.defense.active ? this.defense.deploymentPositions : this.mission.deploymentPositions)
      .filter(point => Math.hypot(point.x - anchor.x, point.z - anchor.z) < 110)
    const pads = personalTownEagleDeployment(anchor, official, careerItemTotal(this.profile, 'xongkoro') > 0 ? MAX_PLAYER_OWNED_XONGKORO : 0,
      TOWN_NAVIGATION_BOUNDS, this.world.obstacles, this.navigation)
    const landingObstacles = pads.map(pad => ({ box: eagleLandingFootprint(pad), isBarricade: false }))
    const muster = personalTownDeployment(anchor, official, saved?.memberIds.length ?? this.profile.personalSquad?.members.length ?? 0,
      TOWN_NAVIGATION_BOUNDS, [...this.world.obstacles, ...landingObstacles], this.navigation)
    this.personalSquad.setMuster(muster, pads)
  }

  private async restoreActiveCareerMission(): Promise<void> {
    let { profile } = this
    // Capture scenery batches before starting the official mission. Waiting for
    // these preserves ordinary Town entry; mission jobs continue under frame().
    const backgroundBatches = [...this.mission.spawnBatches, ...(this.outskirts?.batches ?? []), ...(this.enemyEaglePatrol?.batches ?? [])]
    const waitForBackground = async () => {
      for (const batch of backgroundBatches) {
        if (batch.status === 'pending' || batch.status === 'failed')
          await gameplayNpcSpawns.wait(batch)
      }
    }
    if (profile.activeMission) {
      if ((profile.activeMission.kind === 'cavalry-sweep' || profile.activeMission.kind === 'veteran-field')
        && (profile.activeMission.phase !== 'ASSEMBLING' || profile.activeMission.templateId === 'veteran-tragedy-of-the-scouts')) {
        const saved = profile.activeMission.mountedMarchPosition
        const anchor = saved ? new THREE.Vector3(saved.x, 0, saved.z) : undefined
        const position = profile.activeMission.kind === 'veteran-field' ? veteranPlayerSpawn(profile.activeMission.templateId, anchor) : sweepPlayerSpawn(anchor)
        position.y = standingPlayerY(getTerrainHeight(position.x, position.z))
        this.player.group.position.copy(position)
        const yaw = profile.activeMission.kind === 'veteran-field' ? veteranPlayerYaw(profile.activeMission.templateId) : SWEEP_YAW
        this.player.faceDirection(Math.sin(yaw), Math.cos(yaw))
      }
      if (profile.activeMission.kind === 'captain-patrol-command') {
        this.captainPatrol?.resume()
      } else if (profile.activeMission.kind === 'duel') {
        if (!await this.deployActiveDuel()) this.showDuelDeployFailure()
      } else if (profile.activeMission.kind === 'commander-four-gate-defense' || profile.activeMission.kind === 'commander-sky-raid' || profile.activeMission.kind === 'commander-decapitation') {
        if (!profile.activeMission.result || profile.activeMission.phase === 'RETURNING') {
          this.defense.startActiveMission()
        }
      } else {
        this.mission.startActiveMission()
      }
      await waitForBackground()
      profile = this.profile
      const active = profile.activeMission!
      if (active.kind === 'captain-patrol-command') {
        for (const actor of this.mission.ambientBandits) {
          const saved = active.patrolAmbient?.members?.[actor.combatantId]
          if (saved) restoreCommandActor(actor, saved)
        }
        this.captainPatrol?.setEligibleTargets([...this.mission.ambientBandits, ...(this.outskirts?.actors ?? []), ...(this.enemyEaglePatrol?.actors ?? [])])
      }
      if (!active.result || active.phase === 'RETURNING') this.inventory.prepareForCombat()
      this.preparePersonalFieldDeployment(active.personalSquad)
      const siegeAnchor = active.kind === 'commander-sky-raid'
        || active.kind === 'commander-decapitation'
        ? this.player.combatPosition.clone() : null
      const siegeHeading = this.player.facingYaw
      this.careerMounts.restoreActiveMount(!(this.defense instanceof CommanderTownMissionController && this.defense.initialDeployment))
      if ((active.kind === 'cavalry-sweep' || active.kind === 'veteran-field') && this.player.currentMount) {
        this.player.currentMount.group.rotation.y = active.kind === 'veteran-field' ? veteranPlayerYaw(active.templateId) : SWEEP_YAW
      }
      if (active.kind === 'commander-sky-raid'
        || active.kind === 'commander-decapitation') {
        if (!active.result && !active.playerDead && !active.mountState && profile.selectedMountId) this.careerMounts.activate(profile.selectedMountId)
      }
      if (active.kind === 'commander-four-gate-defense' && !active.result && !active.playerDead
        && !active.fourGateDefense?.player && active.fourGateDefense?.assignedSquadId === FOUR_GATE_RESERVE_SQUAD && !this.player.currentMount) {
        const reliefMount = resolveCareerReliefMount(profile)
        if (reliefMount) this.careerMounts.activate(reliefMount)
      }
      if (this.defense instanceof CommanderTownMissionController || this.defense instanceof CommanderFourGateDefenseController) this.defense.preparePlayerDeployment()
      if (siegeAnchor && this.player.currentMount && !this.player.currentMount.isFlyingMount) {
        const mount = this.player.currentMount
        mount.group.position.set(siegeAnchor.x, getTerrainHeight(siegeAnchor.x, siegeAnchor.z), siegeAnchor.z)
        this.player.faceDirection(Math.sin(siegeHeading), Math.cos(siegeHeading))
        this.player.syncMountTransform()
      }
      if ((active.kind === 'veteran-field' || active.kind === 'commander-sky-raid'
        || active.kind === 'commander-decapitation' || active.kind === 'commander-four-gate-defense') && !active.playerDead) {
        if (active.playerHp !== undefined) this.player.setHp(active.playerHp)
        if (active.playerStamina !== undefined) this.player.setStamina(active.playerStamina)
      }
      if (active.playerDead || active.result?.stats.survived === false) {
        this.player.dismountFromMount()
        this.player.takeDamage(this.player.maxHp * 100, this.hp)
      }
      this.restorePersonalSquad(active.personalSquad)
    } else {
      await waitForBackground()
      this.restoreRetirementPlayer()
      this.restorePersonalSquad(profile.personalSquadRuntime)
      if (profile.careerRetirement?.phase !== 'final-stand' && profile.playerAerialState?.sceneKey === this.personalSquad?.sceneKey) this.careerMounts.restoreActiveMount()
    }
    const aerialSceneKey = this.personalSquad?.sceneKey ?? 'town-home'
    const initialDecapitation = this.defense instanceof CommanderTownMissionController && this.defense.initialDeployment
    if (!initialDecapitation && this.profile.activeMission?.kind !== 'commander-four-gate-defense' && profile.playerAerialState?.sceneKey === aerialSceneKey && profile.playerAerialState.dead && !this.player.dead) {
      this.player.takeDamage(this.player.maxHp * 100, this.hp)
    }
    if (!initialDecapitation && this.profile.activeMission?.kind !== 'commander-four-gate-defense')
      restoreCareerAerialState(this.player, this.careerMounts.activeMount, profile.playerAerialState, aerialSceneKey)
    this.restoringAerialState = false
    this.applyRetirementDeparture()
  }

  /** Entry/reload owns Loading. In-place mission acceptance never calls this
   * barrier, so home defense keeps the existing free-movement spawn flow.
   * Only batches already declared at entry belong to the initial roster. */
  private async waitForInitialMissionDeployment(progress: (text: string) => void = () => {}): Promise<void> {
    const initial = [...this.mission.spawnBatches, ...this.defense.spawnBatches]
    for (const batch of initial) await gameplayNpcSpawns.wait(batch,
      (done, total) => progress(`部署開場部隊 ${done} / ${total}…`))
    await this.personalSquad?.waitForSpawns()
    // Attackers are built behind this loading screen, so neither the H skip nor a short preparation stalls on their arrival.
    if (this.defense instanceof CommanderFourGateDefenseController) await this.defense.waitForPrebuiltAttackers(
      (done, total) => progress(`建立攻方 ${done} / ${total}…`))
    if (this.defense instanceof CommanderTownMissionController) this.defense.completeInitialDeployment()
  }

  private restorePersonalSquad(saved: CareerProfile['personalSquadRuntime']): void {
    if (!saved || !this.personalSquad) return
    if (this.personalSquad.hasHR && !this.profile.activeMission && !this.profile.activeOutpostMission
      && !this.profile.careerRetirement) saved = placePersonalMissionAtHR(saved,
      { muster: this.world.hr.muster, eaglePads: this.world.eagleTraining.pads,
        padForMember: id => this.privateEaglePads?.get(id) })
    if (saved.sceneKey !== this.personalSquad.sceneKey && this.personalSquad.hasHR) {
      const anchor = { x: this.player.combatPosition.x, z: this.player.combatPosition.z, yaw: this.player.group.rotation.y }
      const official = this.defense.active ? this.defense.deploymentPositions : this.mission.deploymentPositions
      this.personalSquad.setMuster(personalTownDeployment(anchor, official, saved.memberIds.length,
        TOWN_NAVIGATION_BOUNDS, this.world.obstacles, this.navigation))
    }
    this.personalSquad.restoreMission(saved)
    if (this.profile.activeMission?.kind === 'commander-four-gate-defense' && this.profile.activeMission.personalSquad) this.personalSquad.materializeStandby()
  }
  private playMissionVoice(cue: CareerMissionVoiceCue): void {
    sound ??= new SoundManager()
    sound.playCareerMissionVoice(this.profile.faction, cue)
  }
  private async playTownDefenseAlert(): Promise<void> {
    const missionId = this.profile.activeMission?.id
    const played = await (sound ??= new SoundManager()).playTownAlarm(true)
    if (played && !this.disposed && this.profile.activeMission?.id === missionId) this.playMissionVoice('townDefense')
  }
  private acceptMission(templateId: string): void {
    if (this.player.dead || !this.serviceAvailable('deployment')) return
    if (getHeavyFieldMissionDefinition(templateId)) { this.acceptHeavyFieldCareerMission(templateId); return }
    if (getCaptainMissionDefinition(templateId)) { this.acceptCaptainMission(templateId); return }
    if (getVeteranMissionDefinition(templateId)) { this.acceptVeteranCareerMission(templateId); return }
    const fresh = this.store.load()
    const template = availableRecruitMissions(fresh ?? this.profile).find(candidate => candidate.id === templateId)
    if (!fresh || !template) { this.openPanel('無法接受任務', '存檔更新過了，請再跟士官長說一次話。'); return }
    if (fresh.activeMission || this.event.hostile || fresh.townEvent?.state === 'hostile') { this.openPanel('無法接受任務', '你手上還有任務，或城裡正在打仗。'); return }
    if (this.player.dead) { this.openPanel('無法接受任務', '你目前仍在另一場交戰中。'); return }
    if (template.kind === 'cavalry-sweep') {
      const next = acceptCavalrySweep(fresh, undefined, selectMissionCavalryActorIds(this.residents, 59, this.unavailableTownCavalryActorIds()))
      if (!next || !this.commit(next)) return
      this.dispose(true)
      this.onCampaign(createCareerFieldBattleLaunch(this.profile))
      return
    }
    const mission = this.mission.createMission(template, template.preferredCampIndex ?? 0, this.unavailableTownCavalryActorIds())
    const next = cloneCareerProfile(fresh); next.activeMission = mission
    if (!this.commit(next)) { this.openPanel('任務保存失敗', '任務沒能開始。檢查一下瀏覽器空間再試一次。'); return }
    this.dispose(true)
    this.onCampaign(createCareerFieldBattleLaunch(this.profile))
  }
  private unavailableTownCavalryActorIds(refitTownCommand = false): ReadonlySet<string> {
    return new Set(this.residents.filter(({ spec }) => this.patrol && !this.patrol.isReserveAvailable(spec.id)
      || !refitTownCommand && this.townCommand && !this.townCommand.isReserveAvailable(spec.id))
      .map(({ npc }) => npc.combatantId))
  }
  private confirmCareerRoad(target: CareerClassId | T4ClassId): void {
    const t4 = isT4ClassId(target), role: CareerAppointingRole = t4 ? 'captain' : 'commander'
    const copy = careerClassConfirmation(target, t4 ? t4ClassOffer(this.profile, target) : careerClassOffer(this.profile, target))
    if (!copy) return
    const panel = this.openPanel(copy.title, copy.body)
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true')
    this.button(panel, '取消', () => this.talk(role))
    const accept = this.button(panel, copy.accept, async () => {
      if (this.promotionAttempt) return
      accept.disabled = true
      const success = await this.acceptCareerPromotion(role, target)
      if (this.disposed || this.panel !== panel) return
      if (success) {
        const hero = HERO_ASSETS[t4 ? T4_CLASS_HERO[target] : CAREER_CLASS_HERO[target]]
        const result = this.openPanel(`${hero.nameZh} ${hero.nameEn}`,
          `${hero.nameEn.toUpperCase()}\n${hero.nameZh} · ${t4 ? 'T4 隊長' : target === 'byzantine-cataphract' ? 'T5+' : 'T5 指揮官'}\n\n從今天起，你就是${hero.nameZh}。想換回另一種職業，隨時找${t4 ? '騎兵隊長' : '指揮官'}，不花軍功。`)
        this.button(result, '返回遊戲', () => this.closePanel())
      } else {
        const error = document.createElement('p'); error.textContent = this.notice || '條件不夠或軍功不足，職業和軍功都沒變。'; panel.append(error)
        accept.disabled = false
      }
    })
  }

  private async acceptCareerPromotion(npcRole: CareerAppointingRole, target?: CareerClassId | T4ClassId): Promise<boolean> {
    // Live authority is re-read each time: after the async model load nothing from the first snapshot is trusted.
    // T4 classes belong to the Captain NPC, T5 classes to the Commander NPC; the generic path never appoints a Roman Captain.
    const stage = () => target === undefined ? promoteCareer(this.profile)
      : isT4ClassId(target) ? (npcRole === 'captain' ? applyT4Class(this.profile, target) : null)
      : npcRole === 'commander' ? applyCareerClass(this.profile, target) : null
    const authorized = () => (target !== undefined ? stage() !== null : canAppointCareerRank(this.profile, npcRole))
      && (Boolean(this.coopGuest) || this.residents.some(resident => resident.spec.id === npcRole && resident.spec.role === npcRole && !resident.npc.dead))
      && this.serviceAvailable(npcRole)
      && !this.player.dead && !this.player.isFalling && !this.player.currentMount?.isAirborne && (this.coopGuest ? !this.coopHostHostile : !this.event.hostile)
    if (this.promotionAttempt || this.disposed || !authorized()) return false
    const next = stage()
    if (!next) return false
    const attempt = {}; this.promotionAttempt = attempt
    const panel = this.panel, rank = this.profile.rank, faction = this.profile.faction
    const stamp = () => JSON.stringify([this.profile.availableMerit, this.profile.eliteClass, this.profile.unlockedCareerClasses,
      this.profile.t4Specialization, this.profile.unlockedT4Classes])
    const before = stamp()
    const stillCurrent = () => this.promotionAttempt === attempt && !this.disposed && this.panel === panel
      && this.profile.rank === rank && this.profile.faction === faction && stamp() === before && authorized()
    try {
      const hero = resolveCareerHeroAsset(next)
      if (hero && hero !== this.player.heroAssetId) await HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[hero].descriptor)
      if (!stillCurrent()) return false
      // Re-read live progress after loading rather than overwriting changes with the initial snapshot.
      const fresh = stage()
      const appointed = fresh ? this.applyCareerPlayerIdentity(fresh) : false
      if (appointed) playStinger('promotion')
      return appointed
    } catch (error) {
      if (stillCurrent()) this.notice = `任命尚未完成，原有角色、軍階與軍功已保留。請重試。${error instanceof Error ? `（${error.message}）` : ''}`
      return false
    } finally {
      if (this.promotionAttempt === attempt) this.promotionAttempt = null
    }
  }

  private applyCareerPlayerIdentity(profile: CareerProfile): boolean {
    const hero = resolveCareerHeroAsset(profile)
    if (this.player.heroAssetId === hero && this.player.characterTier === resolveCareerCharacterTier(profile)) return this.commit(profile)
    const old = this.player
    const position = old.group.position.clone()
    const facing = old.facingYaw
    const mount = old.currentMount
    const mountHeading = mount?.group.rotation.y
    const oldOrbit = this.orbit
    // Build away from the live scene; failed creation leaves the original actor usable.
    const stagingScene = new THREE.Scene()
    setScenePlayableWorldBound(stagingScene, getScenePlayableWorldBound(this.scene))
    const candidate = new Player(stagingScene, profile.faction, hero, resolveCareerOrdinaryTier(profile))
    let committed = false
    try {
      this.bindBlockingProgression(candidate)
      const newMaxHp = resolveCareerPlayerMaxHp(profile, DEFAULT_PLAYER_MAX_HP)
      candidate.setMaxHp(newMaxHp, true)
      candidate.group.position.copy(position)
      candidate.faceDirection(Math.sin(facing), Math.cos(facing))
      candidate.setHp(preserveHpRatio(old.hp, old.maxHp, newMaxHp))
      candidate.setStamina(old.staminaValue)
      candidate.setArrowCount(old.arrowCount)
      candidate.onPlayerDeath = () => this.enterMissionObserver()
      candidate.onFireArrow = event => this.fire(event.origin, event.direction, event.speed, event.damage, true, false, event.visualKind)
      candidate.update(0, this.input, oldOrbit.cameraYaw, oldOrbit.getAimPoint(new THREE.Vector3()), this.world.obstacles, this.stamina, this.quiver, sound, this.inventory, this.skills.getRangedMultiplier())
      candidate.shield.restoreDurability(old.shield.captureDurability())
      candidate.shieldCollider.refreshVisibility()
      if (mount) {
        old.dismountFromMount({ preserveWorldPosition: true })
        candidate.mountVehicle(mount, mountHeading)
        if (candidate.currentMount !== mount) throw new Error('坐騎交接失敗')
      }
      candidate.group.position.copy(position)
      candidate.faceDirection(Math.sin(facing), Math.cos(facing))
      this.player = candidate
      oldOrbit.followPlayer(candidate)
      this.scene.add(candidate.group)
      if (!this.commit(profile)) return false
      committed = true
      old.dispose()
      this.hp.setFill(candidate.hpRatio)
      return true
    } finally {
      if (!committed) {
        if (candidate.currentMount) candidate.dismountFromMount({ preserveWorldPosition: true })
        if (mount && old.currentMount !== mount) old.mountVehicle(mount, mountHeading)
        old.group.position.copy(position)
        old.faceDirection(Math.sin(facing), Math.cos(facing))
        this.player = old
        oldOrbit.followPlayer(old)
        candidate.dispose()
      }
    }
  }
  private finishMission(outcome: CareerMissionOutcome): void {
    this.careerSkillSave.flush()
    if (this.captainPatrol?.active) { this.captainPatrol.persist(true); this.captainPatrol.freezeStats() }
    else if (this.defense?.active) this.defense.freezeStats()
    else if (!this.duel?.active) this.mission?.freezeStats()
    const finished = this.missionSettlement.finish(outcome)
    if (finished.status === 'ignored') return
    if (finished.status === 'save-failed') {
      this.missionResultOpen = true
      const panel = this.openPanel('戰果還沒存好', '戰果還沒存好，軍功也還沒發。成績都還在，再試一次就好。')
      this.button(panel, '再存一次', () => this.finishMission(outcome))
      return
    }
    // The host's claim is saved: the guest earns its own merit for this mission now.
    this.coopHost?.notifySettled()
    this.temporaryMounts.cleanup()
    if (this.commandRelay) {
      this.missionResultOpen = true
      const raw = gameStorage().getItem(CAREER_STORAGE_KEY)
      const payload = this.relayedMissionResult()
      if (raw && payload) this.commandRelay.publishSave(raw, 'settlement', { missionResult: payload })
      return
    }
    this.openMissionResult(finished.result, false)
  }
  private openMissionResult(result: CareerMissionResult, _reloaded: boolean): void {
    this.missionResultOpen = true
    const complete = result.outcome === 'victory'
    const merit = result.merit
    const active = this.profile.activeMission
    const verdict = missionVerdict(this.profile.faction, active?.kind, complete, Boolean(result.defense))
    const defenseText = result.defense ? `\n居民：平安 ${result.defense.civilianSurvived} 人・遇害 ${result.defense.civilianDeaths} 人` : ''
    const combined = result.meritStats ? `\n全隊戰果：擊倒 ${result.meritStats.kills} 人｜造成 ${Math.round(result.meritStats.damageDealt)} 傷害${result.meritStats.structureDamage > 0 ? `｜破壞工事 ${Math.round(result.meritStats.structureDamage)}` : ''}${result.meritStats.gateBreaches > 0 ? `｜攻破城門 ${result.meritStats.gateBreaches} 次` : ''}` : ''
    const illegalText = active?.duelFailureReason === 'illegal_attack' ? `\n\n${UNARMED_FOUL_LINE}` : ''
    const squadSkills = formatPersonalSkillXp(active?.personalSquad?.contribution.skillXp)
    const skillText = squadSkills ? `\n私兵技能經驗：${squadSkills}（回人資中心付軍功升級）` : ''
    const dealtDamage = (result.meritStats ?? result.stats).damageDealt > 0
    if (active?.duelTutorialCareerId) {
      const panel = this.openPanel(complete ? '新兵切磋 · 勝利' : '新兵切磋 · 結束',
        `${verdict}\n\n軍功 +${merit.total}\n\n想再切磋，隨時找士官長安排 1v1。現在先回去找士官長，接你的第一個正式任務。`)
      this.button(panel, `返回 ${townName(this.profile.faction)}`, () => this.returnToTown('direct'))
      return
    }
    const objectiveMerit = result.objective ? result.objective.merit : 0
    const objectiveText = result.objective
      ? `\n\n${result.objective.achieved ? '✔' : '✘'} ${result.objective.summary}${objectiveMerit ? `（+${objectiveMerit} 軍功）` : ''}`
      : ''
    const meritSection = result.objective
      ? `\n\n軍功 +${merit.total}\n（守城 ${merit.total - objectiveMerit}・目標 ${objectiveMerit}）`
      : `\n\n${meritLine(merit, dealtDamage)}`
    playStinger(complete ? 'victory' : 'defeat')
    const panel = this.openPanel(
      result.defense || result.objective ? `守城戰 · ${complete ? '勝利' : '失利'}` : complete ? '任務成功' : '任務失敗',
      `${verdict}\n\n你的表現\n${playerPerformanceLine(result.stats)}${combined}${skillText}${defenseText}${objectiveText}${meritSection}${illegalText}`)
    this.button(panel, this.profile?.activeMission?.kind === 'captain-patrol-command' ? '直接返回城鎮' : `返回 ${townName(this.profile.faction)}`, () => this.returnToTown('direct'))
    if (this.profile?.activeMission?.kind === 'captain-patrol-command') {
      if (complete && result.stats.survived) this.button(panel, '跟隊伍走回去', () => {
        if (!this.captainPatrol?.startReturning()) { this.notice = '還沒存好，請再試一次。'; return }
        this.clearMissionCombatShots()
        this.missionResultOpen = false; this.closePanel(); this.updateCaptainPatrolGuide()
      })
      this.updateCaptainPatrolGuide()
      return
    }
    if (this.profile?.activeMission?.kind === 'duel') {
      if (complete && result.stats.survived) this.button(panel, '跟隊長返回市政廳', () => {
        if (!this.duel.startReturning()) { this.notice = '還沒存好，請再試一次。'; return }
        this.clearMissionCombatShots()
        this.missionResultOpen = false
        this.closePanel()
      })
      return
    }
    if (!result.defense && !isCommanderTownMission(this.profile?.activeMission)
      && !isCareerEnemyTerritoryFieldMission(this.profile?.activeMission) && complete && result.stats.survived) this.button(panel, this.mission.friendlies.some(npc => !npc.dead) ? '跟隊伍走回去' : '自行走回小鎮', () => {
      if (this.mission.phase === 'RETURNING') return
      if (!this.mission.startReturning()) { this.notice = '還沒存好，請再試一次。'; return }
      if (this.mission.friendlies.some(npc => !npc.dead)) this.playMissionVoice('return')
      this.missionResultOpen = false
      this.closePanel()
    })
  }
  private clearMissionCombatShots(): void {
    for (const shot of this.shots ?? []) shot.arrow.destroy()
    this.shots = []
  }
  private restPlayerInTown(options?: { persistMount?: boolean }): void {
    this.temporaryMounts.cleanup()
    this.careerMounts.restInTown({ persist: options?.persistMount ?? false })
    this.inventory.sheathAll()
    this.player.restoreForTown()
    if (this.townRefitOnReturn) {
      this.townCommand?.applyRefit(this.profile.townCommandSquad)
      this.townRefitOnReturn = false
      this.townCommand?.grant()
    }
    if (this.spectator) {
      this.spectator = null
      document.getElementById('controls-hint')!.textContent = 'E 交談 · Tab 背包 · 滾輪 換武器 · Shift 奔跑 · Esc 選單'
      this.orbit.update(this.input, 0.016, this.world?.obstacles ?? [])
    }
    this.hp.setFill(1)
    this.stamina.setFill(1)
    this.quiver.setArrowCount(this.player.arrowCount)
  }
  private cancelPendingSpawns(): void {
    this.residentSpawnBatch?.cancel()
    for (const batch of [...(this.mission?.spawnBatches ?? []), ...(this.defense?.spawnBatches ?? []), ...(this.outskirts?.batches ?? []), ...(this.enemyEaglePatrol?.batches ?? [])]) batch.cancel()
    this.personalSquad?.cancelPendingSpawns()
  }
  private returnToTown(intent: 'direct' | 'arrived'): void {
    if (intent === 'direct' && !this.captainPatrol?.active) this.cancelPendingSpawns()
    const returned = this.missionSettlement.returnToTown(intent)
    if (returned.status === 'ignored' || returned.status === 'restarted') return
    if (returned.status === 'save-failed') {
      const message = returned.destination === 'defense' ? '守城戰果都還在。再試一次，軍功不會重複發。'
        : returned.destination === 'party' ? '隊伍回城了，但戰果還沒存好。再試一次，軍功不會重複發。'
        : '戰果都還在。再存一次，就能回城鎮。'
      const panel = this.openPanel('還沒存好', message)
      this.button(panel, returned.destination === 'restart' ? '重試返回小鎮' : '再存一次', () => this.returnToTown(intent))
      return
    }
    this.missionResultOpen = false
    this.target = null
    this.hasPreviousTip = false
    this.notice = returned.kind === 'defense' ? '守城結束。駐軍與居民已歸位，城鎮服務恢復。'
      : returned.kind === 'sweep' ? '清剿結束。駐軍已返營，臨時騎兵正在離開。'
      : '隊伍已整隊返營。駐軍歸位，馬廄與城鎮服務已恢復。'
    if (this.panel) this.closePanel()
    this.updateCaptainPatrolGuide()
    if (returned.kind === 'defense') {
      this.outskirts?.resumeAfterSiege()
      void this.ensureTownCommanderAfterReturn()
    }
  }
  private async ensureTownCommanderAfterReturn(): Promise<void> {
    if (this.disposed || this.commanderReturnPending || !shouldSpawnTownCommander(this.profile)) return
    const existing = this.residents.find(resident => resident.spec.id === 'commander')
    if (existing) {
      restoreMissionReturnResident(existing, npc => this.missionCombat.releaseExternalThreat(npc))
      return
    }
    this.commanderReturnPending = true
    try {
      await HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[townCommanderHeroAsset(this.profile.faction)].descriptor)
      if (this.disposed || !shouldSpawnTownCommander(this.profile)) return
      this.navigation.sync(this.world.obstacles)
      const spec = townCommanderSpec(resolveTownCommanderPosition(this.world.serviceStation('commander'), this.navigation, this.residents.map(resident => resident.spec)))
      const entries = careerTownSceneRoster(this.profile, [spec], this.sceneContext)
      await this.initializeResidents(entries, this.sceneContext, () => {}, true)
      this.residentRoster.push(...entries)
      this.townCommand?.grant()
    } catch (error) {
      if (this.disposed || !shouldSpawnTownCommander(this.profile)) return
      this.notice = `指揮官尚未返回，其他城鎮服務不受影響。${error instanceof Error ? error.message : String(error)}`
      const panel = this.openPanel('指揮官返回失敗', this.notice)
      this.button(panel, '重試指揮官返回', () => { this.closePanel(); void this.ensureTownCommanderAfterReturn() })
    } finally { this.commanderReturnPending = false }
  }
  private serviceAvailable(id: string): boolean {
    // Co-op guest: host owns Town peace and resident availability; guest owns its Career save for services.
    if (this.coopGuest) {
      if (id === 'deployment' || !this.coopOwnSave) return false
      // With the host away nothing in the Town is happening: every service it shows is open.
      if (this.coopHostAway) return (COOP_GUEST_SERVICE_IDS as readonly string[]).includes(id) && this.coopServiceBody(id) !== null
      return !this.coopHostHostile && this.coopHostServices.has(id)
    }
    if (this.sceneContext.missionOnlyResidents || !areOrdinaryTownServicesPeaceful(this.profile, this.event.hostile)) return false
    if (id === 'merchant' && this.civilianCommand?.returningActorIds.includes(id)) return false
    if (id === 'commander' && !this.residents.some(resident => resident.spec.id === id)) return false
    if (this.duel?.active && (id === 'captain' || id === 'commander' || id === 'ranger' || id === 'cat')) return false
    if (this.defense?.servicesLocked) return false
    if (id === 'captain' && this.mission?.missionLeader) return false
    if (this.event.allActors.get(id)?.dead) return false
    const building = id === 'hr-officer' ? 'hr-center' : id === 'merchant' ? 'weapons' : id === 'ranger' || id === 'cat' ? 'stable' : null
    return !building || !this.world.buildings.find(b => b.id === building)?.hp.destroyed
  }
  /** Persist before applying the first effective hit; failure leaves the target unchanged. */
  private prepareDamage(): boolean {
    if (!canStartOrdinaryTownHostility(this.profile)) return false
    if (this.event.hostile) return true
    const active = this.profile.activeMission
    if (this.defense?.active) return false
    const p = active ? clearCareerMission(this.profile, active.id) : cloneCareerProfile(this.profile)
    const command = this.townCommand?.checkpoint() ?? p.townCommandSquad
    if (command && (p.rank === 'captain' || p.rank === 'commander')) p.townCommandSquad = { ...command, authorized: true }
    p.townEvent = { id: crypto.randomUUID(), state: 'hostile',
      authorizedTownCommandActorIds: p.townCommandSquad?.authorized ? [...p.townCommandSquad.actorIds] : [] }
    if (!this.commit(p)) return false
    if (active) {
      this.temporaryMounts.cleanup()
      if (active.kind === 'captain-patrol-command') this.captainPatrol?.release()
      else if (active.kind === 'duel') this.duel.cleanupMission()
      else this.mission.cleanupMission(active.targetCampId)
      this.clearMissionCombatShots()
      this.missionResultOpen = false
    }
    return true
  }
  private activateHostility(shout = true): void {
    if (!canStartOrdinaryTownHostility(this.profile)) return
    if (this.event.hostile) return
    this.event.hostile = true
    this.event.excludeAuthorizedActors(this.profile.townEvent?.authorizedTownCommandActorIds ?? [])
    // A real hit must not cancel the current swing or clear held movement / Shift keys.
    if (this.panel || this.equipment.visible) this.closePanel()
    this.notice = '全鎮反擊！所有服務停止。'
    this.patrol?.stopForHostility()
    const loyal = new Set(this.profile.townEvent?.authorizedTownCommandActorIds ?? [])
    for (const r of this.residents) {
      if (loyal.has(r.spec.id)) { r.npc.setTownPeaceful(); r.npc.setCommandAllegiance(Faction.PLAYER) }
      else r.npc.beginTownHostility()
    }
    this.townCommand?.beginHostility()
    const speaker = this.residents.find(r => r.spec.role === 'captain' && !r.npc.dead) ?? this.residents.find(r => !r.npc.dead && !isCivilian(r.spec.role))
    this.chargeSpeakerId = speaker?.spec.id ?? null
    if (shout && speaker) sound.playCommanderCommand(this.profile.faction, 'charge')
  }
  private refreshCombatMounts(): void {
    this.combatMountGrid.clear()
    this.combatMounts.length = 0
    const seen = this.combatMountSeen
    seen.clear()
    const owned = this.careerMounts?.activeMount
    const active = this.profile.activeMission
    const combatActive = !this.result && (this.retirementFinale?.active || this.event?.hostile || Boolean(active && !active.result && active.phase !== 'RETURNING'))
    const combatId = active?.id ?? this.profile.townEvent?.id ?? 'field'
    if (combatActive) for (const resident of this.residents ?? []) {
      // T5 borrows the Commander only; its parked service mount never becomes duel loot.
      if (active?.kind === 'duel' && active.duelTier === 5 && resident.spec.id === 'commander') continue
      const mount = resident.homeMount
      if (resident.npc.dead && mount && !mount.dead && mount !== owned
        && !resident.spec?.eagle && mount !== this.cat && !(this.stableHorses ?? []).includes(mount)) this.temporaryMounts.track(mount, combatId)
    }
    const add = (mount: Mount | null | undefined, battlefield = false): void => {
      if (!mount || mount.disposed || !mount.group.visible || seen.has(mount)) return
      seen.add(mount)
      if (combatActive && battlefield && !this.mounts.includes(mount) && mount !== owned && !mount.reservedForTown) {
        this.temporaryMounts.track(mount, combatId)
      }
      this.combatMounts.push(mount)
      if (!mount.dead) this.combatMountGrid.insert(mount)
    }
    for (const mount of this.mounts ?? []) add(mount)
    for (const mount of this.mission?.battlefieldMounts ?? []) add(mount, true)
    for (const mount of this.defense?.enemyMounts ?? []) add(mount, true)
    for (const mount of this.defense?.garrisonMounts ?? []) add(mount, true)
    for (const mount of this.duel?.allMounts ?? []) add(mount, true)
    for (const mount of this.race?.allMounts ?? []) add(mount)
    // Outskirts mounts keep their controller's lifetime, independently of mission settlement.
    for (const mount of this.outskirts?.mounts ?? []) add(mount)
    for (const mount of this.enemyEaglePatrol?.mounts ?? []) add(mount)
    for (const mount of this.personalSquad?.mounts ?? []) add(mount)
    for (const mount of this.temporaryMounts.all) add(mount)
    add(owned)
    this.enemyEaglePatrol?.setLandingOccupants(this.combatMounts)
    const mountGrid = this.combatMountGrid
    for (const r of this.residents ?? []) r.npc.combatMountGrid = mountGrid
    for (const npc of this.mission?.fieldNpcs ?? []) npc.combatMountGrid = mountGrid
    for (const npc of this.mission?.ambientBandits ?? []) npc.combatMountGrid = mountGrid
    for (const npc of this.defense?.fieldNpcs ?? []) npc.combatMountGrid = mountGrid
    for (const npc of this.duel?.fieldNpcs ?? []) npc.combatMountGrid = mountGrid
    for (const npc of this.race?.actors ?? []) npc.combatMountGrid = mountGrid
    for (const npc of this.outskirts?.actors ?? []) npc.combatMountGrid = mountGrid
    for (const npc of this.enemyEaglePatrol?.actors ?? []) npc.combatMountGrid = mountGrid
    for (const npc of this.personalSquad?.actors ?? []) npc.combatMountGrid = mountGrid
  }
  private isRetirementEvacuating(npc: NPC): boolean {
    return Boolean(this.outskirts?.isRetirementEvacuating(npc)
      || this.enemyEaglePatrol?.isRetirementEvacuating(npc) || this.mission?.isRetirementEvacuating(npc))
  }

  private hitBattlefieldMount(mount: Mount, amount: number, method: CombatDamageMethod, source?: NPC, contact?: CombatContact, sourceRef?: CombatActorRef): void {
    if (this.duel?.isParkedResident(mount)) return
    if (this.retirementFinale?.frozen || this.fourGateCombatHeld || source && this.isRetirementEvacuating(source)) return
    if (this.defense?.phase === 'PREPARING' && (source?.combatOwnership === 'player-personal' || this.personalSquad?.mounts.includes(mount))) return
    if (mount.dead || mount.disposed || amount <= 0) return
    if (!this.retirementFinale?.active && !this.profile.activeMission && !this.event?.hostile && this.mounts.includes(mount) && !source) {
      this.hitResident(mount, amount, method, contact)
      return
    }
    if (!this.canHitTownMount(mount, source)) return
    const rider = mount.riderNpc
    const playerMountHit = mount === this.player.currentMount
    const result = damageMount(mount, amount, {
      contact, source: sourceRef ?? (source ? createNpcCombatActorRef(source) : createPlayerCombatActorRef(this.player)), method,
      weaponId: source ? (method === 'projectile' ? source.rangedWeaponId : (contact?.attackSource === 'unarmed' ? 'unarmed' : source.meleeWeaponId)) ?? undefined
        : (method === 'projectile' ? this.inventory.equippedRanged?.id : (this.inventory.activeMelee?.id ?? 'unarmed')),
      emit: event => {
        if (rider) this.missionCombat?.notePlayerContact(rider, event)
        this.emitCombatEvent(event, mount.currentLod, !source)
      },
    })
    if (result.appliedDamage > 0 && rider && !this.isRetirementEvacuating(rider)) {
      this.outskirts?.noteHit(rider, !source)
      this.enemyEaglePatrol?.noteHit(rider, !source)
      this.missionCombat?.noteExternalHit(rider, source)
    }
    if (source && playerMountHit && result.appliedDamage > 0) this.missionCombat?.noteExternalPlayerHit(source)
    if (!source && result.appliedDamage > 0) {
      this.damageNumbers.spawn(result.appliedDamage, mount.group.position.clone().add(new THREE.Vector3(0, 1, 0)))
      this.showCombatTarget(result.targetName, result.hpRatio)
    }
    if (result.hitSuccess) {
      if (method === 'projectile') sound?.playProjectileImpact(mount.currentLod, !source, mount.group.position)
      else if (contact?.attackSource !== 'unarmed') sound?.playSwordHit(mount.currentLod, !source, mount.group.position)
    }
    if (mount === this.cat && mount.dead && this.event.hostile) this.persistCasualties()
  }
  private showCombatTarget(name: string, ratio: number): void {
    this.combatTargetHud.show(name, ratio)
  }
  private updateMountHud(): void {
    if (typeof document === 'undefined') return
    const mount = this.player.isMounted ? this.player.currentMount : null
    this.mountVital ??= new MountVitalHud()
    this.mountVital.sync(mount, Boolean(mount && !mount.dead && !this.player.dead))
  }
  private get townServiceMounts(): Mount[] {
    return isCareerEnemyTerritoryFieldMission(this.profile?.activeMission) ? [] : [...(this.cat ? [this.cat] : []), ...(this.stableHorses ?? [])]
  }
  /** A formal Commander cannot accidentally create a new hostile event in their own peaceful Town. */
  private get commanderProtectsOwnTown(): boolean {
    return this.profile?.rank === 'commander'
      && (this.sceneContext?.worldFaction ?? this.world?.faction) === this.profile.faction
      && !this.sceneContext?.missionOnlyResidents
      && !this.profile.activeRace && !this.profile.activeMission && !this.profile.activeOutpostMission
      && this.profile.careerRetirement?.phase !== 'final-stand'
      && this.profile.townEvent?.state !== 'hostile' && !this.event?.hostile
  }
  private isProtectedTownAlly(target: NPC | Mount): boolean {
    const owner = target instanceof NPC ? target : target.riderNpc
      ?? (this.residents ?? []).find(resident => resident.homeMount === target)?.npc
      ?? this.outskirts?.actors.find(actor => actor.combatantId === target.combatOwner?.actorId)
    if (this.duel?.active && owner === this.duel.opponent) return !this.duel.canDamageOpponent(target)
    if (this.duel?.isParkedResident(target) || owner && this.duel?.isParkedResident(owner)) return true
    if (this.commanderProtectsOwnTown && (target instanceof NPC
      ? (this.residents ?? []).some(resident => resident.npc === target)
      : target === this.cat || (this.stableHorses ?? []).includes(target)
        || (this.residents ?? []).some(resident => resident.homeMount === target))) return true
    if (owner && this.personalSquad?.owns(owner)) return true
    if (owner && (this.townCommand?.authorizedActorIds.includes(owner.combatantId)
      || this.profile.activeMission?.officialSquad?.actorIds.includes(owner.combatantId))) return true
    if (target instanceof Mount && this.personalSquad?.mounts.includes(target)) return true
    if (owner && this.enemyEaglePatrol?.owns(owner)) return !owner.hostileToPlayer
    if (owner && this.outskirts?.owns(owner)) return !owner.hostileToPlayer
    if (this.duel?.active && owner && this.duel.isMissionActor?.(owner)) return true
    if (this.duel?.active && owner && !owner.hostileToPlayer && (this.residents ?? []).some(resident => resident.npc === owner
      && (resident.spec.duty === 'patrol' || resident.spec.duty === 'gate_guard' || resident.spec.duty === 'training' || resident.spec.duty === 'eagle_garrison'))) return true
    if (isCareerEnemyTerritoryFieldMission(this.profile?.activeMission) && (target === this.cat || (this.stableHorses ?? []).includes(target as Mount))) return true
    const active = this.profile?.activeMission
    if (active?.kind === 'commander-four-gate-defense') {
      if (target instanceof NPC) return target.faction !== Faction.ENEMY && target.faction !== Faction.BANDIT
      return target === this.cat || (this.stableHorses ?? []).includes(target)
        || (this.residents ?? []).some(resident => resident.homeMount === target)
    }
    const ally = target instanceof NPC
      ? target
      : target.riderNpc ?? (this.residents ?? []).find(resident => resident.homeMount === target)?.npc
    return Boolean(ally && (this.mission?.friendlies?.includes(ally) || this.missionCombat?.isExternalThreatDefender(ally)))
  }
  /** Independent mount contacts retain their geometry while respecting their rider's protection. */
  private canHitTownMount(mount: Mount, source?: NPC): boolean {
    // Retained corpses stay visible (and so in combatMounts) but are never targets.
    if (mount.dead || this.duel?.isParkedResident(mount)) return false
    if (!source) return mount !== this.player.currentMount && !this.isProtectedTownAlly(mount)
    if (mount.riderPlayer === this.player) return source.hostileToPlayer || Boolean(this.duel?.canDamagePlayer(source))
    const owner = mount.riderNpc ?? (this.residents ?? []).find(resident => resident.homeMount === mount)?.npc
    if (owner) return source !== owner && townWartimeHostile(source, owner)
    return !mount.combatOwner || mount.combatOwner.allegiance !== source.faction
  }
  private hitResident(npc: NPC | Mount, amount: number, method: CombatDamageMethod = 'melee', contact?: CombatContact): void {
    if (this.retirementFinale?.active) {
      if (npc instanceof NPC) this.hitFieldNpc(npc, amount, method, undefined, contact)
      else this.hitBattlefieldMount(npc, amount, method, undefined, contact)
      return
    }
    if (this.duel?.active) return
    if (this.isProtectedTownAlly(npc) || npc.dead || amount <= 0 || !this.prepareDamage()) return
    let applied = 0
    const position = npc instanceof NPC ? npc.combatPosition.clone() : npc.group.position.clone()
    if (npc instanceof NPC) {
      const playerAmount = method === 'mount-impact'
        ? Math.round(amount * this.skills.getMountedImpactMultiplier())
        : amount
      const result = damageNpc(npc, playerAmount, { source: createPlayerCombatActorRef(this.player), method, weaponId: method === 'melee' ? (this.inventory.activeMelee?.id ?? 'unarmed') : this.inventory.equippedRanged?.id, contact: contact ?? (method === 'melee' ? this.player.weaponSweep?.contact : undefined), emit: event => this.awardCareerDamageXp(event) })
      applied = result.appliedDamage
      if (method === 'mount-impact' && result.hitSuccess && !result.isMountHit && this.player.currentMount) applyMountImpactKnockback(this.player.currentMount, npc, { obstacles: this.world.obstacles, worldBound: getScenePlayableWorldBound(this.scene) })
      if (result.hitSuccess) this.showCombatTarget(result.targetName, result.hpRatio)
    } else {
      const result = damageMount(npc, amount, { source: createPlayerCombatActorRef(this.player), method, contact, weaponId: method === 'projectile' ? this.inventory.equippedRanged?.id : (this.inventory.activeMelee?.id ?? 'unarmed'), emit: event => this.awardCareerDamageXp(event) })
      applied = result.appliedDamage
      this.showCombatTarget(result.targetName, result.hpRatio)
    }
    if (applied > 0) {
      this.damageNumbers.spawn(applied, position)
      if (method === 'projectile') sound?.playProjectileImpact(0, true, position)
      else if (method === 'mount-impact') sound?.playHorseImpact(0, true, position)
      else if (contact?.attackSource !== 'unarmed') sound?.playSwordHit(0, true, position)
    }
    this.activateHostility(); this.persistCasualties()
  }
  private get ranger(): NPC { return this.residents.find(r => r.spec.role === 'ranger')!.npc }
  private readonly structureBase = new THREE.Vector3()
  private damageBuilding(index: number, amount: number, hitPosition?: THREE.Vector3, source?: NPC, sourceRef?: CombatActorRef, method: CombatDamageMethod = 'melee'): void {
    if (this.retirementFinale?.frozen || this.fourGateCombatHeld || source && this.isRetirementEvacuating(source)) return
    if (this.duel?.active) return
    if (source && (this.defense?.phase === 'PREPARING' || !this.defense?.assault)) return
    const b = this.world.buildings[index]; if (!b || b.hp.destroyed || !Number.isFinite(amount) || amount <= 0) return
    const townOwned = b.ownerFaction === Faction.TOWN
    if (townOwned && this.commanderProtectsOwnTown) return
    if (townOwned && (this.profile?.activeMission?.kind === 'commander-four-gate-defense')) return
    if (townOwned && !this.defense?.assault && !this.prepareDamage()) return
    const position = hitPosition ?? b.hp.root.getWorldPosition(new THREE.Vector3())
    const { appliedDamage } = b.hp.takeDamage(amount)
    if (appliedDamage <= 0) return
    const reported = Boolean(this.defense?.assault && townOwned)
    if (reported) emitStructureDamage({ source: sourceRef ?? (source ? createNpcCombatActorRef(source) : createPlayerCombatActorRef(this.player)), method, weaponId: source ? (method === 'projectile' ? source.rangedWeaponId : source.meleeWeaponId) ?? undefined : (this.inventory.activeMelee?.id ?? 'unarmed'), emit: this.defense.events.emit }, { targetId: b.id, targetType: 'structure', name: b.id, allegiance: Faction.ENEMY, structureKind: b.hp.kind }, amount, appliedDamage, b.hp.hpRatio, b.hp.destroyed)
    this.damageNumbers.spawn(appliedDamage, position)
    // Unreported building hits (camps, town buildings outside an assault) carry no event: draw their chips here.
    if (!reported) this.combatFeedback?.structureImpact(position, b.hp.root.getWorldPosition(this.structureBase), appliedDamage, b.hp.destroyed)
    this.world.refreshDamage(); this.navigation.sync(this.world.obstacles)
    if (townOwned && !this.defense?.assault) this.activateHostility()
    else if (b.campId !== undefined) this.mission.provokeCamp(b.campId)
    this.persistCasualties()
  }
  /** Write only deaths/destructions, never a per-hit log or a health snapshot. */
  private persistCasualties(): void {
    const current = this.profile.townEvent
    if (!current || current.state !== 'hostile') return
    const deadActorIds = [...new Set([...(current.deadActorIds ?? []),
      ...[...this.event.allActors].filter(([, actor]) => actor.dead).map(([id]) => id)])]
    const destroyedBuildingIds = this.world.buildings.filter(b => b.ownerFaction !== Faction.BANDIT && b.hp.destroyed).map(b => b.id)
    if (deadActorIds.length === (current.deadActorIds?.length ?? 0) && destroyedBuildingIds.length === (current.destroyedBuildingIds?.length ?? 0)) return
    const next = cloneCareerProfile(this.profile)
    next.townEvent = { ...current, deadActorIds, destroyedBuildingIds }
    if (!this.commit(next)) {
      const panel = this.openPanel('事件保存失敗', '剛才的傷亡還沒存好。再試一次就能繼續；直接重新載入的話，追兵不會因此消失。')
      this.button(panel, '重試保存事件', () => { if (this.commit(next)) this.closePanel() })
    }
  }
  private restoreTownCasualties(): void {
    restoreTownCasualties(this.profile, {
      actor: id => id === 'cat' ? this.cat : this.residents.find(r => r.spec.id === id)?.npc,
      building: id => this.world.buildings.find(b => b.id === id),
    })
  }
  private hitFieldNpc(target: NPC, amount: number, method: CombatDamageMethod, source?: NPC, contact?: CombatContact, sourceRef?: CombatActorRef): void {
    contact ??= source?.unarmedContact
    if (this.duel?.isParkedResident(target)) return // Parked residents are untouchable by every source.
    if (this.retirementFinale?.frozen || this.fourGateCombatHeld || source && this.isRetirementEvacuating(source)) return
    if (source && this.isCoopPartner(target)) { this.damageCoopPartner(source, amount, method, contact, target); return }
    if (this.defense?.phase === 'PREPARING' && (source?.combatOwnership === 'player-personal' || target.combatOwnership === 'player-personal')) return
    contact ??= method === 'melee' ? (source ?? this.player).weaponSweep?.contact : undefined
    if (contact?.kind === 'mount' && contact.mount) {
      this.hitBattlefieldMount(contact.mount, amount, method, source, contact, sourceRef)
      return
    }
    if (!source && this.duel?.active && target === this.duel.opponent && !this.duel.canDamageOpponent(target)) return
    if (target.dead || amount <= 0) return
    if (!source && this.race?.actors.includes(target) && !this.prepareDamage()) return
    if (!source && this.isProtectedTownAlly(target)) return
    if (source && !townWartimeHostile(source, target)) return
    if (this.defense?.active && !source && target.faction !== Faction.ENEMY && target.faction !== Faction.BANDIT) return
    const playerAmount = !source && method === 'mount-impact'
      ? Math.round(amount * this.skills.getMountedImpactMultiplier())
      : amount
    const result = damageNpc(target, playerAmount, {
      contact: contact ?? (method === 'melee' ? (source ?? this.player).weaponSweep?.contact : undefined),
      source: sourceRef ?? (source ? createNpcCombatActorRef(source) : createPlayerCombatActorRef(this.player)),
      method,
      weaponId: source ? (method === 'projectile' ? source.rangedWeaponId : (contact?.attackSource === 'unarmed' ? 'unarmed' : source.meleeWeaponId)) ?? undefined : (method === 'projectile' ? this.inventory.equippedRanged?.id : (this.inventory.activeMelee?.id ?? 'unarmed')),
      emit: event => {
        this.missionCombat?.notePlayerContact(target, event)
        this.emitCombatEvent(event, target.currentLod, !source)
      },
    })
    if (!result.hitSuccess) return
    const impactMount = source ? source.mount : this.player.currentMount
    if (method === 'mount-impact' && impactMount && !result.isMountHit) applyMountImpactKnockback(impactMount, target, { obstacles: this.world.obstacles, worldBound: getScenePlayableWorldBound(this.scene) })
    if (!source && result.appliedDamage > 0 && this.race?.actors.includes(target)) this.activateHostility()
    if (result.appliedDamage > 0 && !this.isRetirementEvacuating(target)) {
      this.outskirts?.noteHit(target, !source)
      this.enemyEaglePatrol?.noteHit(target, !source)
      this.missionCombat?.noteExternalHit(target, source)
    }
    if (result.blockedImpact > 0 && result.appliedDamage === 0 && source && !this.isRetirementEvacuating(target)) {
      this.missionCombat?.noteExternalHit(target, source)
    }
    if (target.dead && this.event?.hostile && this.residents.some(resident => resident.npc === target)) this.persistCasualties()
    if (target.dead && this.profile.activeMission?.kind !== 'commander-four-gate-defense'
      && this.profile.activeMission && this.residents.some(resident => resident.npc === target && resident.spec.duty === 'watchtower_guard'))
      this.commit(cloneCareerProfile(this.profile))
    if (this.defense.active && (this.defense.assault || source?.faction === Faction.ENEMY)) this.defense.noteEffectiveFriendlyDamage(target)
    const struck = target.combatPosition
    if (method === 'projectile') sound?.playProjectileImpact(target.currentLod, !source, struck)
    else if (method === 'mount-impact') sound?.playHorseImpact(target.currentLod, !source, struck)
    else if (contact?.attackSource === 'unarmed') { /* Played by the applied-damage event. */ }
    else if ((source?.meleeCombatKind ?? this.inventory.activeMelee?.combatKind) === 'lance') sound?.playLanceImpact(target.currentLod, !source, struck)
    else sound?.playSwordHit(target.currentLod, !source, struck)
    if (target.faction === Faction.BANDIT && !this.isRetirementEvacuating(target)) {
      if (source) this.mission.alertGroupFor(target)
      else this.mission.provokeGroupFor(target)
    }
    if (!source && !this.isRetirementEvacuating(target) && !(this.defense.active && target.townCategory === 'civilian') && !target.dead && (target.faction === Faction.BANDIT || target.faction === Faction.ENEMY)) target.retaliateAgainstPlayer()
    if (!source) {
      if (result.appliedDamage > 0) this.damageNumbers.spawn(result.appliedDamage, target.combatPosition.clone().add(new THREE.Vector3(0, 1, 0)))
      this.showCombatTarget(result.targetName, result.hpRatio)
    }
  }
  private damagePlayerFromNpc(source: NPC, amount: number, method: CombatDamageMethod, contact?: CombatContact, sourceRef?: CombatActorRef): void {
    contact ??= source.unarmedContact
    if (this.retirementFinale?.frozen || this.fourGateCombatHeld) return
    if (this.isRetirementEvacuating(source)) return
    if (!source.hostileToPlayer && !this.duel?.canDamagePlayer(source)) return
    if (this.defense?.active && !source.hostileToPlayer) return
    const result = damagePlayer(this.player, amount, this.hp, this.inventory.shieldEnabled ? this.inventory.equippedShield?.id ?? null : null, {
      contact: contact ?? (method === 'melee' ? source.weaponSweep?.contact : undefined),
      hostileToTarget: source.hostileToPlayer || Boolean(this.duel?.canDamagePlayer(source)),
      source: sourceRef ?? createNpcCombatActorRef(source), method, weaponId: (method === 'projectile' ? source.rangedWeaponId : (contact?.attackSource === 'unarmed' ? 'unarmed' : source.meleeWeaponId)) ?? undefined, emit: event => this.emitCombatEvent(event, source.currentLod, true),
    })
    if (method === 'mount-impact' && source.mount && result.hitSuccess && !result.isMountHit) applyMountImpactKnockback(source.mount, this.player, { obstacles: this.world.obstacles, worldBound: getScenePlayableWorldBound(this.scene) }, .95)
    if (result.hitSuccess && (result.appliedDamage > 0 || result.blockedImpact > 0)) this.missionCombat?.noteExternalPlayerHit(source)
    if (result.appliedDamage <= 0) return
    if (method === 'projectile') sound?.playProjectileImpact(0, true)
    else if (method === 'mount-impact') sound?.playHorseImpact(0, true)
    else if (contact?.attackSource === 'unarmed') { /* Played by the applied-damage event. */ }
    else if (source.meleeCombatKind === 'lance') sound?.playLanceImpact(0, true)
    else sound?.playSwordHit(0, true)
  }
  private fire(origin: THREE.Vector3, direction: THREE.Vector3, speed: number, damage: number, player: boolean, training: boolean, kind: 'arrow' | 'pilum', source?: NPC, lifecycle?: ProjectileFlightBudget): boolean {
    if (!training && (this.retirementFinale?.frozen || this.fourGateCombatHeld || source && this.isRetirementEvacuating(source))) return this.projectileAdmission.reject()
    if (player && this.player.dead) return this.projectileAdmission.reject()
    if (player && !training && kind === 'arrow' && this.player.isMounted && this.player.currentMount?.isFlyingMount) lifecycle ??= playerEagleProjectileBudget(origin, direction, speed)
    const accepted = this.projectileAdmission.launch(this.shots.length, training ? this.shots.filter(s => s.training).length : 0, training, () => {
      const shooterFaction = player ? Faction.PLAYER : source?.faction ?? Faction.ENEMY
      this.shots.push({ arrow: ArrowProjectile.acquire(this.scene, origin, direction, speed, damage, shooterFaction, player, kind, undefined, lifecycle), training, player, source, maxLifetimeSeconds: lifecycle?.maxLifetimeSeconds ?? 5, sourceRef: source ? createNpcCombatActorRef(source) : createPlayerCombatActorRef(this.player), age: 0 })
    })
    if (!accepted) return false
    if (!training) this.coopHost?.onProjectile(origin, direction, speed, kind, player ? Faction.PLAYER : source?.faction ?? Faction.ENEMY)
    if (!training && kind === 'arrow') sound?.playBowRelease(player ? 0 : source?.currentLod ?? 0, player, player ? 0 : origin.distanceTo(this.player.combatPosition))
    return true
  }

  private updateCoopVisualArrows(dt: number): void {
    for (let i = this.coopVisualArrows.length - 1; i >= 0; i--) {
      const arrow = this.coopVisualArrows[i]
      arrow.update(dt, this.player, [], this.world.obstacles, () => {}, () => damagePlayer(this.player, 0, this.hp, null), undefined, true)
      if (!arrow.isAlive) this.coopVisualArrows.splice(i, 1)
    }
  }
  /** Physical participants never become mission objective, checkpoint or contribution rosters. */
  private runtimeCombatActors(): readonly NPC[] {
    const seen = this.shotRuntimeActorSet
    const actors = this.shotRuntimeActors
    seen.clear()
    actors.length = 0
    const addList = (list?: readonly NPC[]) => {
      if (!list) return
      for (let i = 0; i < list.length; i++) {
        const npc = list[i]
        if (!seen.has(npc)) { seen.add(npc); actors.push(npc) }
      }
    }
    for (const resident of this.residents ?? []) {
      if (!seen.has(resident.npc)) { seen.add(resident.npc); actors.push(resident.npc) }
    }
    addList(this.mission?.fieldNpcs)
    addList(this.mission?.ambientBandits)
    addList(this.defense?.fieldNpcs)
    addList(this.duel?.fieldNpcs)
    addList(this.race?.actors)
    addList(this.missionCombat?.enemyTownHostiles)
    addList(this.outskirts?.actors)
    addList(this.enemyEaglePatrol?.actors)
    addList(this.personalSquad?.actors)
    return actors
  }
  private applyShotHit(
    s: Shot,
    hit: ProjectileContact<Player | NPC | Mount>,
    runtimeActors: readonly NPC[] | null,
    mutatedTargets?: (Player | NPC | Mount)[],
  ): void {
    if (hit.kind === 'obstacle') {
      const buildingIndex = this.world.buildings.findIndex(building => building.obstacles.includes(hit.obstacle))
      const structure = hit.obstacle.damageable
      if (structure && this.profile.activeMission?.kind === 'commander-four-gate-defense')
        this.damageSiegeStructure(structure, s.arrow.damage, hit.point, s.source, s.sourceRef, 'projectile')
      else if (buildingIndex >= 0 && (s.player || s.source?.combatOwnership === 'player-personal' && this.defense?.assault))
        this.damageBuilding(buildingIndex, s.arrow.damage, hit.point, s.source, s.sourceRef, 'projectile')
    } else if (hit.kind === 'siege') {
      this.damageSiegeStructure(hit.target, s.arrow.damage, hit.point, s.source, s.sourceRef, 'projectile')
    } else if (hit.kind === 'actor') {
      const { target, contact } = hit
      this.combatFeedback?.embedProjectile(s.arrow, target, contact, hit.point)
      // Damage can move or detach the target's mount/rider; remember them before it does.
      const ridden = target instanceof NPC ? target.mount : target instanceof Mount ? target.riderNpc : null
      const riddenByPlayer = target instanceof Mount ? target.riderPlayer : null
      if (s.source && target instanceof NPC && this.isCoopPartner(target)) this.damageCoopPartner(s.source, s.arrow.damage, 'projectile', contact, target)
      else if (contact.kind === 'mount' && contact.mount) this.hitBattlefieldMount(contact.mount, s.arrow.damage, 'projectile', s.source, contact, ...(s.sourceRef ? [s.sourceRef] as const : []))
      else if (target instanceof Player && s.source) this.damagePlayerFromNpc(s.source, s.arrow.damage, 'projectile', contact, ...(s.sourceRef ? [s.sourceRef] as const : []))
      else if (target instanceof NPC && (this.race?.actors.includes(target) || this.duel?.isMissionTarget(target) || target.faction === Faction.BANDIT || target.faction === Faction.ENEMY || Boolean(s.source && target.faction !== s.source.faction))) this.hitFieldNpc(target, s.arrow.damage, 'projectile', s.source, contact, ...(s.sourceRef ? [s.sourceRef] as const : []))
      else if (target === this.cat && this.defense.active && s.source?.faction === Faction.ENEMY) {
        damageMount(this.cat, s.arrow.damage, { source: s.sourceRef ?? createPlayerCombatActorRef(this.player), method: 'projectile', contact, weaponId: s.source?.rangedWeaponId ?? this.inventory.equippedRanged?.id })
        if (this.cat.dead && this.ranger.mount === this.cat) this.ranger.dismountFromMount()
      }
      else if (target instanceof NPC || target instanceof Mount) this.hitResident(target, s.arrow.damage, 'projectile', contact)
      if (runtimeActors) {
        const index = this.shotTargetIndex
        index.updateTarget(target)
        if (ridden) index.updateTarget(ridden)
        if (riddenByPlayer) index.updateTarget(riddenByPlayer)
        if (target instanceof NPC && target.mount) index.updateTarget(target.mount)
        if (target instanceof Mount && target.riderNpc) index.updateTarget(target.riderNpc)
        if (mutatedTargets) {
          const note = (t: Player | NPC | Mount | null | undefined): void => {
            if (t && !t.dead && !mutatedTargets.includes(t)) mutatedTargets.push(t)
          }
          note(target); note(ridden); note(riddenByPlayer)
          if (target instanceof NPC) note(target.mount)
          if (target instanceof Mount) note(target.riderNpc)
        }
      }
    }
  }
  private updateShots(dt: number): void {
    if (!this.shots.length) return
    const devProf = import.meta.env.DEV && this.devProfiler?.isEnabled() ? this.devProfiler : null
    const tShots = devProf ? performance.now() : 0
    const runtimeActors = this.profile.activeRace || this.duel?.active || this.defense?.active || this.outskirts?.actors.length || this.enemyEaglePatrol?.actors.length || this.personalSquad?.actors.length ? this.runtimeCombatActors() : null
    const externalDefenders = runtimeActors ? [] : this.missionCombat?.externalDefenders ?? []
    if (runtimeActors) {
      this.shotPlayerTarget.length = 0
      this.shotPlayerTarget.push(this.player)
      this.shotPlayerTarget.push(...this.coopPartners)
      this.shotTargetGroups[1] = runtimeActors
      this.shotTargetGroups[2] = this.combatMounts
      this.shotTargetIndex.reset(this.shotTargetGroups)
    }
    this.shotRuntimeActorsFlag = Boolean(runtimeActors)
    this.shotExternalDefenders = externalDefenders

    const useSyncWorker = Boolean(
      runtimeActors
      && this.profile.activeMission?.kind === 'commander-four-gate-defense'
      && this.shots.length >= PROJECTILE_WORKER_MIN_SHOTS
      && !this.projectileWorkerPoolFailed
      && isSyncProjectileWorkerEnabled(),
    )
    if (useSyncWorker && !this.projectileWorkerPool) {
      try {
        this.projectileWorkerPool = new ProjectileWorkerPool<Player | NPC | Mount>()
      } catch {
        this.projectileWorkerPoolFailed = true
      }
    }
    const pool = useSyncWorker ? this.projectileWorkerPool : null

    if (pool) {
      let write = 0
      const activeShots = this.screenedShots
      const activeSegs = this.screenedSegments
      const activeMasks = this.screenedShotMasks
      activeShots.length = 0
      activeSegs.length = 0
      activeMasks.length = 0
      for (let i = 0; i < this.shots.length; i++) {
        const s = this.shots[i]
        if (!s.arrow.isAlive) continue
        if (!s.training && this.fourGateCombatHeld) { s.arrow.destroy(); continue }
        s.age += dt
        if (!s.training && s.age > (s.maxLifetimeSeconds ?? 5)) { s.arrow.destroy(); continue }
        const step = s.arrow.stepFlight(dt)
        if (!step) {
          if (s.arrow.isAlive) this.shots[write++] = s
          continue
        }
        if (s.training) {
          if (s.age > .3) s.arrow.destroy()
          if (s.arrow.isAlive) this.shots[write++] = s
          continue
        }
        activeShots.push(s)
        activeSegs.push(step)
        let mask: number = TargetMetaFlag.SIDE_ALL
        if (!s.player && s.source) {
          const sf = s.source.faction
          // combat-faction: broad-phase side mask for worker screening; acceptsShotTarget decides hostility on the main thread.
          if (sf === Faction.ENEMY) mask = TargetMetaFlag.SIDE_ALLY | TargetMetaFlag.SIDE_OTHER
          // combat-faction: broad-phase side mask for worker screening; acceptsShotTarget decides hostility on the main thread.
          else if (sf === Faction.TOWN || sf === Faction.PLAYER) mask = TargetMetaFlag.SIDE_ENEMY | TargetMetaFlag.SIDE_OTHER
        }
        activeMasks.push(mask)
      }
      const activeCount = activeShots.length
      if (activeCount > 0 && pool.screenFrame(
        activeSegs, activeMasks, activeCount, this.shotTargetGroups,
        this.world.obstacles, this.siegeHitTargets, this.world.targets, HumanoidAssetRegistry.undrawn,
      )) {
        const mutated = this.shotMutatedTargets
        mutated.length = 0
        this.siegeMatricesFreshThisFrame = HumanoidAssetRegistry.undrawn
        try {
        for (let i = 0; i < activeCount; i++) {
          const s = activeShots[i]
          const { from, to } = activeSegs[i]
          const flags = pool.getShotFlags(i)
          const candCount = pool.getShotCandidateCount(i)
          if (flags === 0 && candCount === 0 && !this.segmentNearAnyMutated(from, to, mutated)) {
            this.shots[write++] = s
            continue
          }
          this.activeShot = s
          const hit = this.shotContacts.find(from, to, {
            world: {
              kind: 'town',
              practiceTargets: (flags & ShotScreenFlag.PRACTICE) !== 0 ? this.world.targets : TownScene.EMPTY_PRACTICE_TARGETS,
              traceSiege: (flags & ShotScreenFlag.SIEGE) !== 0
                ? (start, end, maximum) => this.traceSiegeContact(start, end, maximum)
                : TownScene.NOOP_TRACE_SIEGE,
            },
            obstacles: (flags & ShotScreenFlag.OBSTACLE) !== 0
              ? this.projectileObstacles.query(from, to, this.world.obstacles)
              : TownScene.EMPTY_SHOT_OBSTACLES,
            targets: (flags & ShotScreenFlag.OVERFLOW) !== 0
              ? this.shotTargetIndex
              : pool.collectShotCandidates(i, mutated),
            acceptsTarget: this.acceptsShotTarget,
          })
          if (hit) {
            this.applyShotHit(s, hit, runtimeActors, mutated)
            s.arrow.destroy()
            continue
          }
          if ((s.age > (s.maxLifetimeSeconds ?? 5)) || ((flags & ShotScreenFlag.TERRAIN) !== 0 && to.y < getTerrainHeight(to.x, to.z))) {
            s.arrow.destroy()
            continue
          }
          this.shots[write++] = s
        }
        } finally {
          this.siegeMatricesFreshThisFrame = false
        }
        this.activeShot = null
        this.shots.length = write
        if (devProf) devProf.add('shotsMs', performance.now() - tShots)
        return
      }
      // Unlikely fallback if screenFrame returned false (pool disposed mid-frame): run standard path on remaining activeShots.
      for (let i = 0; i < activeCount; i++) {
        const s = activeShots[i]
        const { from, to } = activeSegs[i]
        this.activeShot = s
        const hit = this.shotContacts.find(from, to, {
          world: { kind: 'town', practiceTargets: this.world.targets,
            traceSiege: (start, end, maximum) => this.traceSiegeContact(start, end, maximum) },
          obstacles: this.projectileObstacles.query(from, to, this.world.obstacles),
          targets: this.shotTargetIndex,
          acceptsTarget: this.acceptsShotTarget,
        })
        if (hit) {
          this.applyShotHit(s, hit, runtimeActors)
          s.arrow.destroy(); continue
        }
        if ((s.age > (s.maxLifetimeSeconds ?? 5)) || to.y < getTerrainHeight(to.x, to.z)) {
          s.arrow.destroy(); continue
        }
        this.shots[write++] = s
      }
      this.activeShot = null
      this.shots.length = write
      if (devProf) devProf.add('shotsMs', performance.now() - tShots)
      return
    }

    let write = 0
    for (let i = 0; i < this.shots.length; i++) {
      const s = this.shots[i]
      if (!s.arrow.isAlive) continue
      if (!s.training && this.fourGateCombatHeld) { s.arrow.destroy(); continue }
      s.age += dt
      if (!s.training && s.age > (s.maxLifetimeSeconds ?? 5)) { s.arrow.destroy(); continue }
      const step = s.arrow.stepFlight(dt)
      if (!step) {
        if (s.arrow.isAlive) this.shots[write++] = s
        continue
      }
      const { from, to } = step
      if (s.training) {
        if (s.age > .3) s.arrow.destroy()
        if (s.arrow.isAlive) this.shots[write++] = s
        continue
      }
      this.activeShot = s
      const hit = this.shotContacts.find(from, to, {
        world: { kind: 'town', practiceTargets: this.world.targets,
          traceSiege: (start, end, maximum) => this.traceSiegeContact(start, end, maximum) },
        obstacles: this.projectileObstacles.query(from, to, this.world.obstacles),
        targets: runtimeActors ? this.shotTargetIndex : this.shotTargets(s, this.shotExternalDefenders),
        acceptsTarget: this.acceptsShotTarget,
      })
      if (hit) {
        this.applyShotHit(s, hit, runtimeActors)
        s.arrow.destroy(); continue
      }
      if ((s.age > (s.maxLifetimeSeconds ?? 5)) || to.y < getTerrainHeight(to.x, to.z)) {
        s.arrow.destroy(); continue
      }
      this.shots[write++] = s
    }
    this.activeShot = null
    this.shots.length = write
    if (devProf) devProf.add('shotsMs', performance.now() - tShots)
  }
  private segmentNearAnyMutated(from: THREE.Vector3, to: THREE.Vector3, mutated: readonly (Player | NPC | Mount)[]): boolean {
    if (mutated.length === 0) return false
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z
    const lenSq = dx * dx + dy * dy + dz * dz
    for (let i = 0; i < mutated.length; i++) {
      const target = mutated[i]
      if (target.dead) continue
      const p = target.group.position
      const ox = p.x - from.x, oy = p.y - from.y, oz = p.z - from.z
      let t = lenSq > 0 ? (ox * dx + oy * dy + oz * dz) / lenSq : 0
      if (t < 0) t = 0
      else if (t > 1) t = 1
      const ex = ox - dx * t, ey = oy - dy * t, ez = oz - dz * t
      const reach = 4 + ('mountCollider' in target && target.mountCollider ? (target.combatRadius ?? 0) : 0)
      if (ex * ex + ey * ey + ez * ez <= reach * reach) return true
    }
    return false
  }
  private static readonly EMPTY_SHOT_OBSTACLES: readonly ObstacleData[] = []
  private static readonly EMPTY_PRACTICE_TARGETS: readonly THREE.Vector3[] = []
  private static readonly NOOP_TRACE_SIEGE = (): null => null
  private projectileWorkerPool: ProjectileWorkerPool<Player | NPC | Mount> | null = null
  private projectileWorkerPoolFailed = false
  private siegeMatricesFreshThisFrame = false
  private readonly screenedShots: Shot[] = []
  private readonly screenedSegments: { readonly from: THREE.Vector3; readonly to: THREE.Vector3 }[] = []
  private readonly screenedShotMasks: number[] = []
  private readonly shotMutatedTargets: (Player | NPC | Mount)[] = []
  private readonly shotPlayerTarget: (Player | NPC)[] = []
  private readonly shotTargetGroups: (readonly (Player | NPC | Mount)[])[] = [this.shotPlayerTarget, [], []]
  private readonly shotTargetIndex = new ProjectileTargetIndex<Player | NPC | Mount>()
  private readonly shotRuntimeActorSet = new Set<NPC>()
  private readonly shotRuntimeActors: NPC[] = []
  /** Mission-local targets when no runtime actor snapshot owns the shot. */
  private shotTargets(s: Shot, externalDefenders: readonly NPC[]): Array<Player | NPC | Mount> {
    const targets: Array<Player | NPC | Mount> = s.player
      ? [...this.mission.ambientBandits, ...this.mission.missionBandits, ...this.defense.playerEnemies,
        ...[...this.residents.map(r => r.npc), ...this.townServiceMounts].filter(target => !this.isProtectedTownAlly(target))]
      : s.source && externalDefenders.includes(s.source)
        ? [...this.mission.ambientBandits, ...this.mission.missionBandits, ...(this.missionCombat?.enemyTownHostiles ?? [])]
          .filter(npc => townWartimeHostile(s.source!, npc))
      : s.source && (this.mission.missionBandits.includes(s.source) || this.mission.ambientBandits.includes(s.source) || this.mission.friendlies.includes(s.source) || this.missionCombat?.enemyTownHostiles?.includes(s.source))
        ? [...(s.source.hostileToPlayer || this.mission.missionBandits.includes(s.source) || this.mission.ambientBandits.includes(s.source) ? [this.player] : []),
          ...[...this.mission.combatPeersFor(s.source), ...(this.missionCombat?.enemyTownHostiles ?? []), ...externalDefenders].filter(npc => npc.faction !== s.source!.faction)]
        : this.defense.active && s.source
          ? [...(s.source.hostileToPlayer ? [this.player] : []), ...this.defense.peersFor(s.source),
            ...externalDefenders.filter(npc => townWartimeHostile(s.source!, npc)),
            ...(!this.defense.assault && s.source.faction === Faction.ENEMY && this.cat && !this.cat.dead ? [this.cat] : [])]
        : s.source?.faction === Faction.TOWN
          ? s.source.hostileToPlayer
            ? [this.player]
            : this.mission.combatPeersFor(s.source).filter(npc => npc.faction === Faction.BANDIT)
        : s.source?.faction === Faction.PLAYER
          ? this.mission.combatPeersFor(s.source).filter(npc => npc.faction === Faction.BANDIT)
          : [this.player]
    targets.push(...this.combatMounts.filter(mount => this.canHitTownMount(mount, s.source)))
    for (const partner of this.coopPartners) if (s.source && townWartimeHostile(s.source, partner)) targets.push(partner)
    return targets
  }

  private traceSiegeContact(from: THREE.Vector3, to: THREE.Vector3, maximum = from.distanceTo(to)):
    { target: DamageableObstacle; point: THREE.Vector3; distance: number } | null {
    if (!this.siegeHitTargets.size || maximum <= 0) return null
    const direction = this.siegeRayDir.subVectors(to, from), length = direction.length()
    if (length <= 1e-6) return null
    this.siegeRaycaster.set(from, direction.multiplyScalar(1 / length))
    this.siegeRaycaster.near = 0; this.siegeRaycaster.far = Math.min(maximum, length)
    let nearest: { target: DamageableObstacle; point: THREE.Vector3; distance: number } | null = null
    for (const target of this.siegeHitTargets) {
      if (target.destroyed) continue
      const radius = this.siegeHitRadius.get(target) ?? 0
      if (target.root.position.distanceToSquared(from) > (maximum + radius) ** 2
        || this.siegeRaycaster.ray.distanceSqToPoint(target.root.position) > radius * radius) continue
      if (HumanoidAssetRegistry.undrawn && !this.siegeMatricesFreshThisFrame) target.root.updateMatrixWorld(true)
      this.siegeRayHits.length = 0
      for (const mesh of target.hitMeshes) this.siegeRaycaster.intersectObject(mesh, false, this.siegeRayHits)
      this.siegeRayHits.sort((a, b) => a.distance - b.distance)
      const contact = this.siegeRayHits[0]
      if (contact && (!nearest || contact.distance < nearest.distance))
        nearest = { target, point: contact.point.clone(), distance: contact.distance }
    }
    return nearest
  }

  private damageSiegeStructure(target: DamageableObstacle, amount: number, point: THREE.Vector3,
    source?: NPC, sourceRef?: CombatActorRef, method: CombatDamageMethod = 'melee'): void {
    // Native Ranger/civilian visuals can use the opposite culture; their army
    // allegiance, rather than their appearance, owns friendly structure protection.
    const sourceFaction = resolveStructureAttackerFaction(source ? source.faction : Faction.PLAYER, this.world.faction)
    if (this.profile.activeMission?.kind !== 'commander-four-gate-defense' || this.fourGateCombatHeld
      || target.destroyed || !target.isDamageableBy(sourceFaction)) return
    const result = damageObstacle(target, amount, {
      source: sourceRef ?? (source ? createNpcCombatActorRef(source) : createPlayerCombatActorRef(this.player)), method,
      weaponId: source ? (method === 'projectile' ? source.rangedWeaponId : source.meleeWeaponId) ?? undefined
        : (method === 'projectile' ? this.inventory.equippedRanged?.id : (this.inventory.activeMelee?.id ?? 'unarmed')),
      emit: event => this.emitCombatEvent(event),
    })
    if (!source && result.appliedDamage > 0) {
      this.damageNumbers.spawn(result.appliedDamage, point)
      this.showCombatTarget(target.displayName, result.hpRatio)
    }
    // Destroy listeners own dock/gate topology and airspace changes synchronously.
    if (result.destroyed) this.navigation.sync(this.world.obstacles)
  }

  private melee(): void {
    // Drained every frame so a shove that lands while combat is held never replays later.
    const shieldBashLanded = this.player.consumeShieldBashImpact()
    if (this.fourGateCombatHeld) return
    const eagle = this.player.currentMount
    if (eagle?.isFlyingMount && !this.player.dead) {
      if (!eagle.eagleAttack?.active) return
      const targets = this.runtimeCombatActors().filter(target => !target.dead && !this.isProtectedTownAlly(target))
      for (const contact of eagle.traceEagleAttack(targets, this.combatMounts.filter(mount => this.canHitTownMount(mount)), this.world.obstacles)) {
        const amount = XONGKORO.attackDamage * this.skills.getMountedImpactMultiplier()
        const target = contact.target
        if (contact.kind === 'mount' && contact.mount) this.hitBattlefieldMount(contact.mount, amount, 'melee', undefined, contact)
        else if (target instanceof NPC) {
          if (this.race?.actors.includes(target) || this.duel?.isMissionTarget(target) || this.outskirts?.owns(target) || this.enemyEaglePatrol?.owns(target) || target.faction === Faction.BANDIT || target.faction === Faction.ENEMY) this.hitFieldNpc(target, amount, 'melee', undefined, contact)
          else this.hitResident(target, amount, 'melee', contact)
        }
      }
      return
    }
    if (this.player.dead) { this.player.consumeFistStrikes(); this.hasPreviousTip = false; return }
    if (shieldBashLanded) this.resolvePlayerShieldBash()
    const activeMelee = this.inventory.activeMelee
    if (!activeMelee) {
      this.hasPreviousTip = false
      const targets = [...this.runtimeCombatActors().filter(target => !target.dead && !this.isProtectedTownAlly(target)),
        ...this.combatMounts.filter(mount => this.canHitTownMount(mount) && mount !== this.player.currentMount)]
      for (const strike of this.player.consumeFistStrikes()) {
        const contact = traceFistStrike(strike, this.player.position, targets, this.world.obstacles)
        if (!contact) continue
        const target = contact.target as NPC | Mount
        const amount = unarmedDamage(this.skills.getMultiplier('unarmed'), this.player.heroAssetId)
        if (contact.kind === 'mount' && contact.mount) this.hitBattlefieldMount(contact.mount, amount, 'melee', undefined, contact)
        else if (target instanceof NPC) {
          if (this.race?.actors.includes(target) || this.duel?.isMissionTarget(target) || this.outskirts?.owns(target)
            || this.enemyEaglePatrol?.owns(target) || target.faction === Faction.BANDIT || target.faction === Faction.ENEMY) this.hitFieldNpc(target, amount, 'melee', undefined, contact)
          else this.hitResident(target, amount, 'melee', contact)
        }
      }
      return
    }
    const currentTip = this.player.getSwordTipPosition()
    const previousTip = this.hasPreviousTip ? this.previousTip.clone() : currentTip
    this.previousTip.copy(currentTip); this.hasPreviousTip = true
    if (!this.player.isHitFrame(this.inventory.equippedMelee)) return
    const weapon = activeMelee, from = this.player.getWeaponGripPosition(new THREE.Vector3()), tip = this.player.getSwordTipPosition()
    const damageResult = calculatePlayerMeleeDamage({
      baseDamage: weapon.damageMax,
      combatKind: weapon.combatKind,
      isLance: weapon.isLance === true,
      isMounted: this.player.isMounted,
      mountSpeed: this.player.currentMount?.movementSpeed ?? 0,
      oneHandedMultiplier: this.skills.getMultiplier(resolveCombatSkill('melee', weapon, Boolean(this.inventory.shieldEnabled && this.inventory.equippedShield))!),
      faction: this.player.characterFaction,
      hasShield: this.inventory.shieldEnabled,
      heroAssetId: this.player.heroAssetId ?? undefined,
    })
    // Buildings block melee before residents behind them.
    let buildingHit = -1, nearestBuilding = Infinity, buildingHitPosition: THREE.Vector3 | undefined
    for (let i = 0; i < this.world.buildings.length; i++) {
      const b = this.world.buildings[i]
      if (b.hp.destroyed) continue
      for (const { box } of b.obstacles) {
        if (!townMeleeBuildingContact(this.player.position, this.player.facingYaw, from, tip, previousTip, box, weapon.range ?? 1.8, weapon.combatKind === 'lance')) continue
        const distance = box.distanceToPoint(this.player.position)
        if (distance < nearestBuilding) { nearestBuilding = distance; buildingHit = i; buildingHitPosition = box.clampPoint(this.player.position, new THREE.Vector3()) }
      }
    }
    const bladeContact = this.traceSiegeContact(from, tip)
    const sweepContact = this.traceSiegeContact(previousTip, tip)
    const siegeContact = bladeContact ?? sweepContact
    if (siegeContact && (buildingHit < 0 || siegeContact.point.distanceTo(this.player.position) < nearestBuilding)) {
      this.player.markHitProcessed()
      this.damageSiegeStructure(siegeContact.target, damageResult.damage, siegeContact.point)
      return
    }
    if (buildingHit >= 0) { this.player.markHitProcessed(); this.damageBuilding(buildingHit, damageResult.damage, buildingHitPosition); return }
    if (this.world.targets.some(p => p.distanceTo(tip) < .8)) { this.player.markHitProcessed(); return }
    const combatTargets = this.profile.activeRace || this.duel?.active || this.defense?.active || this.outskirts?.actors.length || this.enemyEaglePatrol?.actors.length || this.personalSquad?.actors.length ? this.runtimeCombatActors().filter(target => !this.isProtectedTownAlly(target))
      : [...this.mission.ambientBandits, ...this.mission.missionBandits, ...this.defense.playerEnemies,
        ...(this.missionCombat?.enemyTownHostiles ?? []),
        ...this.residents.map(r => r.npc).filter(target => !this.isProtectedTownAlly(target))]
    const targets = combatTargets.filter(target => !target.dead
      && target.combatPosition.distanceToSquared(this.player.combatPosition) <= ((weapon.range ?? 1.8) + 4) ** 2)
    const mounts = this.combatMountGrid.getNearbyInto(this.player.combatPosition, (weapon.range ?? 1.8) + 4, this.meleeMountCandidates).filter(mount => this.canHitTownMount(mount))
    const contact = this.player.weaponSweep.traceFirst(targets, mounts, this.player.currentMount)
    if (!contact) return
    this.player.markHitProcessed()
    const target = contact.target as NPC | Mount
    const amount = Math.round(damageResult.damage * getAntiCavalryMultiplier(weapon.combatKind, this.player.isMounted, contact.kind === 'mount' || target.isMounted))
    if (contact.kind === 'mount' && contact.mount) this.hitBattlefieldMount(contact.mount, amount, 'melee', undefined, contact)
    else if (target instanceof NPC) {
      if (this.race?.actors.includes(target) || this.duel?.isMissionTarget(target) || this.outskirts?.owns(target) || this.enemyEaglePatrol?.owns(target) || target.faction === Faction.BANDIT || target.faction === Faction.ENEMY) this.hitFieldNpc(target, amount, 'melee', undefined, contact)
      else this.hitResident(target, amount, 'melee', contact)
    }
    if (damageResult.isCharge && this.player.currentMount) this.player.currentMount.skipImpactThisFrame = true
  }

  private resolvePlayerVsNpcList(playerBody: { position: THREE.Vector3; radius: number; height: number; bottomOffset: number }, list: readonly NPC[] | undefined): void {
    if (!list) return
    const px = playerBody.position.x, pz = playerBody.position.z
    for (let i = 0; i < list.length; i++) {
      const npc = list[i]
      if (npc.dead) continue
      const pos = npc.combatPosition
      const dx = pos.x - px, dz = pos.z - pz
      if (dx * dx + dz * dz >= 9) continue
      if (pos.distanceToSquared(this.player.combatPosition) < 9) {
        resolveEntityCollision(playerBody, { position: pos, radius: .42, height: 1.8, bottomOffset: 0, anchored: false }, this.world.obstacles)
      }
    }
  }
  private resolveBodies(): void {
    if (this.player.dead || this.player.isFalling || this.player.currentMount?.isFlyingMount) return
    const playerBody = { position: this.player.group.position, radius: .42, height: 1.8, bottomOffset: .9 }
    for (const r of this.residents) {
      if (this.mission.friendlies.includes(r.npc) || this.duel?.isMissionActor(r.npc) || this.duel?.isParkedResident(r.npc)) continue
      if (r.npc.dead) continue
      const position = r.npc.mount?.group.position ?? r.npc.group.position
      if (Math.hypot(position.x - playerBody.position.x, position.z - playerBody.position.z) > 3) continue
      resolveEntityCollision(playerBody, { position, radius: r.npc.mount ? .95 : .42, height: r.npc.mount ? 2.8 : 1.8, bottomOffset: 0, anchored: true }, this.world.obstacles)
    }
    for (const mount of this.townServiceMounts) if (!mount.dead && mount !== this.player.currentMount && !this.coopLentHorses.has(mount)) resolveEntityCollision(playerBody, { position: mount.group.position, radius: .85, height: 2, bottomOffset: 0, anchored: true }, this.world.obstacles)
    this.resolvePlayerVsNpcList(playerBody, this.mission.fieldNpcs)
    this.resolvePlayerVsNpcList(playerBody, this.defense.fieldNpcs)
    this.resolvePlayerVsNpcList(playerBody, this.duel?.fieldNpcs)
    this.resolvePlayerVsNpcList(playerBody, this.race?.actors)
    this.resolvePlayerVsNpcList(playerBody, this.outskirts?.actors)
    this.resolvePlayerVsNpcList(playerBody, this.enemyEaglePatrol?.actors)
    this.resolvePlayerVsNpcList(playerBody, this.personalSquad?.actors)
    this.player.group.position.y = Math.max(this.player.group.position.y, standingPlayerY(getTerrainHeight(this.player.group.position.x, this.player.group.position.z)))
  }
  private updateAmbient(): void {
    if (this.retirementFinale?.active || this.sceneContext.missionOnlyResidents || this.event.hostile || this.defense.active || this.panel || this.equipment.visible || this.result) { this.ambientLabel.hidden = true; return }
    const nearby = this.residents.find(r => r.spec.role === 'civilian' && !r.npc.dead && r.npc.combatPosition.distanceTo(this.player.combatPosition) < 5)
    if (nearby) {
      const line = this.ambient.take(this.elapsed, this.profile.faction, this.profile.rank)
      if (line) { this.ambientActor = nearby.npc; this.ambientUntil = this.elapsed + 4; this.ambientLabel.textContent = line }
    }
    const actor = this.ambientActor
    this.ambientLabel.hidden = !actor || actor.dead || this.elapsed > this.ambientUntil
    if (this.ambientLabel.hidden || !actor) return
    const point = actor.combatPosition.clone().add(new THREE.Vector3(0, 2.4, 0)).project(this.camera)
    if (point.z > 1 || point.z < -1) { this.ambientLabel.hidden = true; return }
    this.ambientLabel.style.left = (point.x * .5 + .5) * innerWidth + 'px'; this.ambientLabel.style.top = (-point.y * .5 + .5) * innerHeight + 'px'
  }
  private ambientEaglePatrolAllowed(): boolean {
    const mission = this.profile.activeMission
    return mission?.kind !== 'duel' && mission?.kind !== 'commander-four-gate-defense' && !this.profile.activeOutpostMission
      && this.profile.townEvent?.state !== 'hostile' && !this.event?.hostile
  }

  private synchronizeEaglePatrolPolicy(): void {
    if (!this.eagleGarrison && !this.enemyEaglePatrol) return
    const allowed = this.ambientEaglePatrolAllowed()
    if (!allowed && this.enemyEaglePatrol?.actors.length) {
      // A suspended ambient owner cannot leave projectiles in a protected mission.
      for (const shot of this.shots ?? []) if (shot.source && this.enemyEaglePatrol.owns(shot.source)) shot.arrow.destroy()
    }
    // Siege owns its native air roster; the independent opposing air patrol still flies.
    this.eagleGarrison?.setAmbientPatrolAllowed(allowed && !isTownCommandRevokedByRetirement(this.profile)
      && this.profile.activeMission?.kind !== 'commander-four-gate-defense')
    this.enemyEaglePatrol?.setAmbientPatrolAllowed(allowed)
  }

  /** Restore autonomous native resources after mission snapshots. */
  private restoreEagleGarrison(): void {
    this.eagleGarrison?.restore(this.profile.townEagleGarrisons?.[this.world.faction], `town:${this.world.faction}`,
      this.profile.activeMission?.kind === 'commander-four-gate-defense')
    this.garrisonRestored = true
  }
  private updateEagleDuty(npc: NPC, dt: number, combat: boolean): boolean {
    const consumed = this.eagleGarrison?.update(npc, dt, combat, this.camera.position, this.world.airspaceObstacles, this.navigation,
      this.grid.getNearbyInto(npc.combatPosition, 60, this.neighbors), this.combatMounts) ?? false
    if (!consumed && this.retirementFinale?.active) {
      let target = this.player.dead ? undefined : this.player.combatPosition
      if (!target) {
        let distance = Infinity
        for (const ally of this.personalSquad?.actors ?? []) {
          if (ally.dead) continue
          const nextDistance = npc.combatPosition.distanceToSquared(ally.combatPosition)
          if (nextDistance < distance) { target = ally.combatPosition; distance = nextDistance }
        }
      }
      if (target) this.eagleGarrison?.approachRetirementTarget(npc, target)
    }
    return consumed
  }
  /** Service-time validation only; mounted residents keep their native movement and command owner. */
  private canPlaceMountedCivilian(point: { x: number; z: number }, actorId: string, reusedMount?: Mount | null, vacatingMounts: readonly Mount[] = []): boolean {
    if (!civilianBodyClear(point, this.world.airspaceObstacles)) return false
    // Omitted = restore/refit the allocated horse; null = spawn a new physical horse.
    const reused = reusedMount === undefined ? this.residents.find(r => r.spec.id === actorId)?.homeMount : reusedMount ?? undefined
    const coveredRiders = new Set<unknown>(this.residents.filter(r => r.spec.id !== actorId && !r.npc.dead).map(r => r.npc))
    coveredRiders.add(this.player)
    // Use fresh owners rather than the per-frame combat list, which may predate restore/equipment.
    if (!civilianMountsClear(point, [
      ...this.mounts, ...this.residents.map(r => r.homeMount), this.careerMounts?.activeMount, this.player.currentMount,
      ...(this.mission?.battlefieldMounts ?? []), ...(this.defense?.enemyMounts ?? []), ...(this.defense?.garrisonMounts ?? []), ...(this.duel?.allMounts ?? []),
      ...(this.race?.allMounts ?? []), ...(this.outskirts?.mounts ?? []), ...(this.enemyEaglePatrol?.mounts ?? []),
      ...(this.personalSquad?.mounts ?? []), ...this.temporaryMounts.all,
    ], [reused, ...vacatingMounts], coveredRiders)) return false
    // Housing's 4.5m home spacing is not a physical collision radius at service time.
    const blocked = (position: { x: number; z: number }, radius: number) =>
      Math.hypot(point.x - position.x, point.z - position.z) < CIVILIAN_MOUNT_CLEARANCE.radius + radius
    return !this.residents.some(r => r.spec.id !== actorId && !r.npc.dead && blocked(r.npc.combatPosition,
      r.npc.mount && !vacatingMounts.includes(r.npc.mount) ? r.npc.mount.combatRadius : .5))
      && !blocked(this.player.combatPosition, this.player.currentMount?.combatRadius ?? .5)
  }
  private updatePeace(r: Resident, dt: number): void {
    if (this.retirementMobilization?.updateResident(r, dt, this.camera.position)) return
    if (this.race?.owns(r.npc)) return
    if (this.civilianCommand?.updateResident(r, dt, this.camera.position, this.world.obstacles, this.navigation)) {
      this.civilianLife?.suspend(r.spec.id); return
    }
    if (this.townCommand?.updateResident(r, dt, this.camera.position, this.world.obstacles, this.navigation)) return
    if (this.captainPatrol?.active && this.captainPatrol.owns(r.npc)) return
    if (this.updateEagleDuty(r.npc, dt, false)) return
    if (this.patrol?.updateResident(r, dt, this.camera.position, this.world.obstacles, this.navigation)) return
    if (r.spec.duty === 'watchtower_guard' && !r.npc.dead && !r.npc.isTownRampartGarrisonActive) r.npc.activateTownRampartGarrison()
    const { npc, spec, target } = r, distance = npc.group.position.distanceTo(this.camera.position), phase = this.elapsed + spec.index * .41
    const inFrustum = this.isBodyInView(npc.group.position, 6)
    let speed = 0
    if (npc.mount) {
      npc.mount.setInFrustum?.(inFrustum)
      npc.mount.beginControlledFrame()
      if (target) {
        const dest = new THREE.Vector3(spec.x + Math.sin(phase * .5) * .65, 0, spec.z + Math.cos(phase * .5) * .65), dir = dest.sub(npc.mount.group.position); dir.y = 0
        speed = .65; npc.mount.addControlledMovement(dir.normalize(), speed, dt)
      }
      npc.mount.finishControlledFrame(dt, this.world.obstacles)
    } else if (spec.role === 'civilian') {
      if (!npc.dead && !npc.isFalling && !this.event.hostile) {
        const occupied = this.residents.filter(other => other.npc !== npc && !other.npc.dead).map(other => other.npc.combatPosition)
        occupied.push(this.player.combatPosition)
        const movement = (this.civilianLife ??= new TownCivilianLife()).update(spec.id, spec, npc.group.position, dt, this.navigation, this.world.obstacles, occupied)
        speed = movement.speed
        if (movement.yaw !== undefined) npc.group.rotation.y = movement.yaw
      } else this.civilianLife?.suspend(spec.id)
    }
    if (target) { const pos = npc.mount?.group.position ?? npc.group.position; const yaw = Math.atan2(target.x - pos.x, target.z - pos.z); npc.group.rotation.y = yaw; if (npc.mount) npc.mount.group.rotation.y = yaw }
    const cycle = Math.floor(phase / 3), start = cycle !== r.cycle; r.cycle = cycle
    const release = npc.updateTownPeace(dt, distance, Boolean(target), start, speed, phase % 3, inFrustum)
    if (release && distance < 22 && this.elapsed >= this.nextTrainingSound) { sound.playBowRelease(npc.currentLod, false, distance); this.nextTrainingSound = this.elapsed + .6 }
    if (release && target) { const origin = npc.group.position.clone().add(new THREE.Vector3(0, 1.4, 0)); this.fire(origin, target.clone().sub(origin).normalize(), 16, 0, false, true, npc.rangedCombatKind === 'javelin' ? 'pilum' : 'arrow') }
  }
  private updateCareerCommandCue(): void {
    const active = this.profile.activeMission
    let cue: AudioCommand | null = null
    if (active?.kind === 'duel' || active?.kind === 'cavalry-sweep' || active?.kind === 'veteran-field') return
    if (active?.phase === 'ENGAGING') cue = 'attack'
    if (cue === this.careerCommandCue) return
    this.careerCommandCue = cue
    if (cue) sound?.playCommanderCommand(this.profile.faction, cue)
  }
  private updateCareerHorseAudio(): void {
    const candidates: HorseGallopCandidate[] = []
    const playerMount = this.player.currentMount
    if (playerMount && !playerMount.dead && playerMount.type === MountType.HORSE) candidates.push({
      id: playerMount,
      active: playerMount.movementSpeed >= 7.5,
      lod: playerMount.currentLod,
      distance: playerMount.group.position.distanceTo(this.camera.position),
      isPlayer: true,
    })
    const actors = [...(this.duel?.active ? this.duel.fieldNpcs : this.defense.active ? this.defense.fieldNpcs : this.mission.fieldNpcs), ...(this.outskirts?.actors ?? []), ...(this.enemyEaglePatrol?.actors ?? []), ...(this.personalSquad?.actors ?? [])]
    for (const actor of actors) {
      const mount = actor.mount
      if (!mount || mount.dead || mount.type !== MountType.HORSE || actor.dead || mount === playerMount) continue
      candidates.push({
        id: mount,
        active: mount.movementSpeed >= 7.5,
        lod: mount.currentLod,
        distance: mount.group.position.distanceTo(this.camera.position),
        isPlayer: false,
      })
    }
    sound?.updateHorseGallopLoops(candidates)
    updateEagleWingbeatAudio(sound, [playerMount, this.careerMounts.activeMount, ...this.mounts,
      ...this.temporaryMounts.all, ...(this.outskirts?.mounts ?? []), ...(this.enemyEaglePatrol?.mounts ?? []), ...(this.personalSquad?.mounts ?? [])], this.camera.position, playerMount)
  }
  private updateHostile(dt: number): void {
    this.navigation.sync(this.world.obstacles); this.navigation.beginFrame()
    this.missionCombat.updateOutskirtsHostile(dt, this.elapsed)
    if (this.npcObstacles.length !== this.world.obstacles.length || this.npcObstacleRevision !== obstacleTopologyRevision(this.world.obstacles)) {
      this.npcObstacles = this.world.obstacles.slice()
      this.npcObstacleRevision = obstacleTopologyRevision(this.world.obstacles)
    }
    this.grid.clear(); for (const r of this.residents) if (!r.npc.dead) this.grid.insert(r.npc)
    const ranger = this.ranger, status = this.usesNativeRangerCat()
      ? updateRangerMount(ranger, this.cat, ranger.combatPosition.distanceTo(this.cat.group.position)) : 'unavailable'
    for (const r of this.residents) {
      if (this.retirementFinale?.active && !this.retirementFinale.owns(r.npc)) continue
      if (this.race?.owns(r.npc)) continue
      if (this.retirementFinale?.active && this.retirementMobilization?.updateResident(r, dt, this.camera.position)) continue
      if (r.npc === ranger && status === 'approach') {
        const dir = this.cat.group.position.clone().sub(ranger.group.position); dir.y = 0; ranger.group.position.addScaledVector(dir.normalize(), dt * 3.5); ranger.group.position.y = getTerrainHeight(ranger.group.position.x, ranger.group.position.z); ranger.group.rotation.y = Math.atan2(dir.x, dir.z); ranger.updateTownPeace(dt, ranger.group.position.distanceTo(this.camera.position), false, false, 3.5); continue
      }
      if (this.updateEagleDuty(r.npc, dt, true)) continue
      const warfare = Boolean(this.outskirts?.actors.length || this.enemyEaglePatrol?.actors.length || this.personalSquad?.actors.length || this.townCommand?.authorizedActorIds.length)
      // Co-op: the whole Town hunts every player.
      const partners = this.event.hostile && r.npc.hostileToPlayer ? this.coopPartners : []
      const participants = warfare ? this.missionCombat.runtimeParticipants : []
      r.npc.update(dt, this.player, partners.length ? [...participants, ...partners] : participants,
        this.grid.getNearbyInto(r.npc.combatPosition, 2, this.neighbors), r.npc.mount?.isFlyingMount ? this.world.airspaceObstacles : this.npcObstacles, this.hp,
        (damage, isPlayer, targetNpc, targetMount) => {
          if (isPlayer) this.damagePlayerFromNpc(r.npc, damage, 'melee')
          else if (partners.length && partners.some(p => targetNpc === p || targetMount === p.mount))
            this.damageCoopPartner(r.npc, damage, 'melee', undefined, partners.find(p => targetNpc === p || targetMount === p.mount)!)
          else if (targetNpc) this.hitFieldNpc(targetNpc, damage, 'melee', r.npc)
          else if (targetMount) this.hitBattlefieldMount(targetMount, damage, 'melee', r.npc, r.npc.weaponSweep.contact)
        }, (origin, direction, kind, lifecycle) => this.fire(origin, direction, r.npc.rangedProjectileSpeed, r.npc.rangedDamage, false, false, kind, r.npc, lifecycle), false,
        r.npc.group.position.distanceTo(this.camera.position), null, warfare ? this.missionCombat.runtimeGrid : null, this.navigation)
    }
    this.missionCombat.updateRaceActorsHostile(dt)
    for (const mount of this.mounts) if (!mount.dead && mount.riderNpc?.hostileToPlayer && checkMountImpact(mount, this.player.combatPosition, .6)) {
      applyMountImpactDamage(mount, this.player, this.player.combatPosition, this.elapsed, amount => this.damagePlayerFromNpc(mount.riderNpc!, amount, 'mount-impact'))
    }
    const playerMount = this.player.currentMount
    if (playerMount && !playerMount.dead) {
      for (const resident of this.residents) {
        const target = resident.npc
        if (target.dead || this.isProtectedTownAlly(target) || !checkMountImpact(playerMount, target.combatPosition, .5)) continue
        applyMountImpactDamage(playerMount, target, target.combatPosition, this.elapsed, amount => this.hitResident(target, amount, 'mount-impact'))
      }
    }
    if (!this.cat.dead && status === 'foot') {
      const dir = this.player.position.clone().sub(this.cat.group.position); dir.y = 0
      this.cat.beginControlledFrame(); this.cat.group.rotation.y = Math.atan2(dir.x, dir.z)
      if (dir.length() > 1.5) this.cat.addControlledMovement(dir.normalize(), 7, dt)
      else if (this.cat.canImpact(this.player, this.elapsed)) damagePlayer(this.player, 15, this.hp, null, { source: createNpcCombatActorRef(ranger), method: 'mount-impact' })
      this.cat.finishControlledFrame(dt, this.world.obstacles)
    }
  }
  private interaction(): void {
    if (this.player.dead) { this.target = null; renderTownHint(this.hint, ''); return }
    this.nearbyTemporaryMount = null
    const playerPosition = this.player.currentMount?.group.position ?? this.player.combatPosition
    if (!this.player.isMounted && !this.player.isFalling) {
      let mountDistance = CAREER_MOUNT_INTERACTION_DISTANCE
      const mounts = new Set([this.careerMounts?.activeMount, ...this.temporaryMounts.all, ...this.stableHorses, ...(this.outskirts?.mounts ?? [])])
      for (const mount of mounts) {
        if (!mount?.availableForPlayer || this.coopLentHorses.has(mount) || this.coopTakenHorses.has(mount) || mount.isAirborne || Math.abs(mount.group.position.y - playerPosition.y) > 3) continue
        const distance = Math.hypot(mount.group.position.x - playerPosition.x, mount.group.position.z - playerPosition.z)
        if (distance < mountDistance) { mountDistance = distance; this.nearbyTemporaryMount = mount }
      }
    }
    this.target = null; let nearest = 4.2
    if (!this.profile.activeRace && !this.defense.active && !this.player.isFalling && !this.player.currentMount?.isAirborne) for (const id of ['captain', 'commander', 'deployment', 'merchant', 'ranger', 'cat', 'hr-officer', 'eagle-trainer']) {
      if (!this.serviceAvailable(id)) continue
      const pos = this.servicePoint(id)
      if (!pos) continue
      // Use the grounded mount's base, so the giant eagle's standing seat can still talk.
      const delta = pos.clone().sub(playerPosition)
      if (Math.abs(delta.y) > 2.6) continue
      delta.y = 0; const distance = delta.length()
      const maxDistance = id === 'deployment' ? 4.2 : 2.6
      if (distance > maxDistance || distance > nearest || delta.normalize().dot(new THREE.Vector3(Math.sin(this.player.facingYaw), 0, Math.cos(this.player.facingYaw))) < .35) continue
      const start = this.player.position.clone(), end = pos.clone().add(new THREE.Vector3(0, 1, 0)), ray = new THREE.Ray(start, end.clone().sub(start).normalize())
      if (this.world.obstacles.some(o => { const hit = ray.intersectBox(o.box, new THREE.Vector3()); return hit && hit.distanceTo(start) < end.distanceTo(start) })) continue
      this.target = id; nearest = distance
    }
    renderTownHint(this.hint, this.target ? 'E 與 ' + NAMES[this.target] + ' 交談' : this.player.isMounted ? 'E 下馬' : this.nearbyTemporaryMount ? `E 騎乘 ${this.nearbyTemporaryMount.displayName}` : this.event.hostile ? '全鎮追擊中' : this.defense.active ? '城鎮正在遭受攻擊' : '')
  }
  /**
   * Co-op guest: shop, mounts, HR, promotion, equipment and skills on the guest's own save.
   * The live Town (command squads, patrols, garrisons, missions) is the host's world and is never
   * captured into it, unlike the ordinary Town commit.
   */
  private commitCoopGuestProfile(profile: CareerProfile): boolean {
    // In worker relay, equipment/mount changes stay in memory until manual save or settlement persists from the worker.
    if (this.relayedArmy) { this.profile = cloneCareerProfile(profile); return true }
    if (!this.coopOwnSave) { this.notice = '這台電腦沒有生涯存檔，也還沒選出征身分，合作時不能用城鎮服務。'; return false }
    const latest = this.store.loadChecked()
    if (latest.error || !latest.profile || latest.profile.tutorial?.careerId !== this.profile.tutorial?.careerId
      || profile.tutorial?.careerId !== this.profile.tutorial?.careerId) {
      this.notice = '存檔在別處更新過了，這次操作沒存到。請重新載入。'; return false
    }
    const next = cloneCareerProfile(profile)
    next.skills = this.skills.skillState
    if (!this.store.save(next)) { this.careerSaveFailures++; this.notice = '沒存好，什麼都沒變。檢查一下瀏覽器空間再試一次。'; return false }
    this.profile = next
    this.careerSkillSave.clearDirty()
    return true
  }

  /** Guest: re-read its own save after a co-op settlement wrote it (race award, Town result). */
  private reloadCoopGuestProfile(): void {
    if (!this.coopOwnSave) return
    const latest = this.store.loadChecked().profile
    if (latest) this.profile = latest
  }

  /** Where a service stands; a co-op guest talks to the host's mirrored resident. */
  private servicePoint(id: string): THREE.Vector3 | null {
    if (this.coopGuest) {
      const body = this.coopServiceBody(id)
      if (!body) return null
      return body instanceof NPC ? body.combatPosition : body.group.position
    }
    return id === 'cat' ? this.cat.group.position : this.residents.find(r => r.spec.id === id)?.npc.combatPosition ?? null
  }
  private finish(result: TownResult): void {
    if (this.profile.townEvent?.state !== 'hostile') return
    this.result = result
    const finished = this.townResult.finish(result)
    if (finished.status === 'ignored') return
    if (finished.status === 'save-failed') { const p = this.openPanel('戰果還沒存好', '沒存好，軍功沒有扣，你也還在原地。'); this.button(p, '重試保存', () => this.finish(result)); return }
    this.showTownResult(result)
  }
  private showTownResult(result: TownResult): void {
    this.result = result
    const next = this.profile
    this.temporaryMounts.cleanup()
    const panel = this.openPanel(result === 'player_defeated' ? '弱者必須服從法律' : '小鎮已擊敗', result === 'player_defeated' ? '實際扣除 ' + next.townEvent!.penalty + ' 可用軍功，餘額 ' + next.availableMerit : '轉投 ' + next.faction + '，從新兵重新開始。這趟的軍功歸零，過去的戰績和收藏都還在。')
    this.button(panel, (result === 'player_defeated' ? '返回 ' : '前往 ') + (next.faction === 'viking' ? 'økse 村' : 'vinum 村'), () => this.townResult.leave(result))
  }
  private showAmbientDefeat(): void {
    if (this.ambientDefeatShown) return
    this.ambientDefeatShown = true
    this.missionResultOpen = true
    const panel = this.openPanel('你被擊敗', '這是自由野外戰鬥：不增加軍功，也不扣除可用軍功。')
    this.button(panel, '返回小鎮', () => {
      const next = cloneCareerProfile(this.profile)
      this.missionResultOpen = false
      this.dispose()
      this.onRestart(next, 'death-return')
    })
  }
  /** 比分板只在四門守城戰存在；任務結束、離場或重載時一併釋放。 */
  private syncFourGateHud(active: boolean): void {
    if (active && !this.fourGateHud) { this.fourGateHud = new FourGateDefenseHUD(); this.fourGateHudElapsed = Infinity }
    else if (!active && this.fourGateHud) { this.fourGateHud.dispose(); this.fourGateHud = undefined }
  }
  private updateFourGateHud(dt: number, active: boolean): void {
    if (active && !this.fourGateHud && this.relayedArmy) {
      this.syncFourGateHud(true)
      this.compass?.dispose()
      this.compass = new CompassUI(this.camera, this.fourGateHud!.element)
    }
    this.syncFourGateHud(active)
    // 4 Hz：倒數與人數對掃視足夠，且避免每幀掃描全部 NPC。
    if (!this.fourGateHud) return
    this.fourGateHudElapsed += dt
    if (this.fourGateHudElapsed < 0.25) return
    this.fourGateHudElapsed = 0
    const source = this.relayedArmy ? this.relayedArmy.hud : this.fourGateHudSource()
    if (source) this.fourGateHud.update(source)
  }
  private fourGateHudSource(): FourGateHudSource | undefined {
    if (!(this.defense instanceof CommanderFourGateDefenseController)) return undefined
    const gates = this.world.gates
    return this.defense.hudSource(Boolean(this.spectator) || this.player.dead, id => {
      const gate = gates.get(id)
      return gate ? { state: gate.state, hpRatio: gate.damageable.hpRatio } : undefined
    })
  }

  private veteranMissionHud(): string {
    const active = this.profile.activeMission!
    const definition = getVeteranMissionDefinition(active.templateId)!
    if (active.templateId === 'veteran-tragedy-of-the-scouts') {
      const remaining = Math.max(0, Math.ceil(120 - (this.mission?.survivalElapsedSeconds ?? active.survivalElapsed ?? 0)))
      return `\n${definition.name}\n撐住 ${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`
    }
    const orders = active.phase === 'ASSEMBLING' ? '前往兵營集合' : active.phase === 'MARCHING' ? '跟隨隊長行軍' : active.phase === 'ENGAGING' ? '衝鋒！' : missionPhaseLabel(active.phase)
    return `\n${definition.name} · 敵軍還剩 ${this.mission.remainingEnemies}\n${orders}`
  }
  private updatePlayerCommands(dt: number): void {
    this.civilianCommand?.synchronize()
    if (this.commandRelay) {
      this.leadFromRelayedPlayer()
      this.synchronizeCommandActors()
      this.commandRelay.update(dt)
      return
    }
    if (this.player.dead || this.spectator) {
      if (this.personalCommands?.isSubmenuOpen || this.personalCommands?.isFormationPlacementMode) this.personalCommands.close()
      this.personalCommandUI?.setEnabled(false)
      return
    }
    this.synchronizeCommandActors()
    if (this.commandsEnabled()) {
      // 4 Hz: head counts are for a glance; a new mission must reset command state at once.
      const missionId = (this.profile.activeMission ?? this.profile.activeOutpostMission)?.id
      this.commandRosterElapsed += dt
      const rosterDue = this.commandRosterElapsed >= .25 || missionId !== this.commandRosterMissionId
      if (rosterDue) { this.commandRosterElapsed = 0; this.commandRosterMissionId = missionId }
      if (this.personalCommands?.update(rosterDue)) this.player.clearTownAction()
    } else {
      this.personalCommandUI?.setEnabled(false)
      let step: -1 | 0 | 1
      while ((step = this.input.consumeWheelStep()) !== 0) this.weaponWheel.cycle(this.inventory, step)
    }
  }

  /** One living-player update per frame, independent of official mission readiness. */
  private updateGameplay(dt: number): void {
    if (this.coopGuest) { this.updateCoopGuestTown(dt); return }
    if (this.retirementFinale?.frozen) {
      this.retirementFinale.beforeCombat(dt, this.player.combatPosition, this.player.dead)
      this.personalCommandUI?.setEnabled(false)
      this.commandRelay?.update(dt)
      return
    }
    if (this.panel || this.equipment.visible || this.result || this.spawnErrorShown || this.deploymentFailed) {
      this.personalCommandUI?.setEnabled(false)
      this.commandRelay?.update(dt)
      if (this.coopWorldKeepsRunning && this.deploymentReady) {
        // The host is in a menu: its own control pauses, the shared Town keeps running for the guest.
        this.beginReadyFrame(dt)
        this.updateMissionSimulation(dt)
        return
      }
      sound?.updateHorseGallopLoops([])
      sound?.updateEagleWingbeats([])
      this.missionCombat.updateDefeatedActors(dt)
      return
    }
    const ready = this.deploymentReady
    if (ready) this.beginReadyFrame(dt)
    this.updatePlayerCommands(dt)
    this.updateSergeantReturnRetry(dt)
    if (this.commandRelay?.applyCamera(this.camera)) {
      // Page camera drives frustum and occlusion in single-player worker relay.
    } else if (!this.spectator) this.orbit.update(this.input, dt, this.world.obstacles)
    if (!this.player.dead) this.player.update(dt, this.input, this.orbit.cameraYaw,
      this.orbit.getAimPoint(new THREE.Vector3()), this.player.currentMount?.isFlyingMount ? this.world.airspaceObstacles : this.world.obstacles, this.stamina,
      this.quiver, sound, this.inventory, this.skills.getRangedMultiplier(), ready && !this.fourGateCombatHeld)
    this.player.group.updateWorldMatrix(true, true)
    if (ready && !this.player.dead && !this.retirementMobilization?.updateBoundary(this.player.combatPosition) && this.profile.careerRetirement)
      this.notice = '退役動員尚未完成，請稍後重試。'
    if (ready && this.retirementFinale?.beforeCombat(dt, this.player.combatPosition, this.player.dead)) return
    if (this.disposed || this.panel) return
    if (ready) this.race?.beginFrame(this.raceClockDt, dt)
    if (ready) {
      this.race?.prepare()
      this.updateMissionSimulation(dt)
    } else {
      this.updateCameraFrustum()
      this.missionCombat.updateCommandTravel(dt, (this.commandActors ?? []).filter(npc => this.isAuthorizedCommandActor(npc)))
      this.personalCommands?.postUpdate()
      // Player.update owns ridden locomotion; this only maintains an unoccupied
      // owned mount (including eagle landing) and never runs impact/combat checks.
      this.careerMounts.update(dt)
      this.updateCareerHorseAudio()
      if (this.spectator) this.spectator.update(this.input, dt)
      this.interaction()
      this.missionCombat.updateDefeatedActors(dt)
    }
  }

  private beginReadyFrame(dt: number): void {
    this.elapsed += dt
    this.eagleLandingQueue?.beginFrame(dt)
    this.privateEagleLandingQueue?.beginFrame(dt)
    this.townCommand?.beginFrame()
    this.synchronizeEaglePatrolPolicy()
    this.eagleGarrison?.beginFrame(dt)
    this.outskirts?.synchronizeRank()
    this.refreshCombatMounts()
  }

  /** Remember the first native Town outcome without interrupting the trailing racer. */
  private checkpointRaceTownResult(): boolean {
    if (!this.profile.activeRace || this.profile.townEvent?.pendingResult) return true
    const outcome = this.event.evaluate(this.coopTeamDown)
    if (!outcome) return true
    if (this.commit(deferTownResult(this.profile, outcome))) return true
    const panel = this.openPanel('城鎮結果尚未保存', '比賽還在。再存一次就能繼續觀戰或回去。')
    this.button(panel, '重試保存', () => { if (this.checkpointRaceTownResult()) this.closePanel() })
    return false
  }

  private updateCameraFrustum(): void {
    this.camera.updateMatrixWorld()
    this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert()
    this.projScreenMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)
    this.cameraFrustum.setFromProjectionMatrix(this.projScreenMatrix)
    const revision = obstacleTopologyRevision(this.world.obstacles)
    if (revision !== this.horizonRevision) {
      this.horizonRevision = revision
      this.horizon.setBlockers(this.world.sightBlockers())
    }
    this.horizon.look(this.camera.position)
  }

  private isPointInFrustum(position: THREE.Vector3, radius = 6): boolean {
    this.frustumSphere.center.copy(position)
    this.frustumSphere.radius = radius
    return this.cameraFrustum.intersectsSphere(this.frustumSphere)
  }

  private isBodyInView(position: THREE.Vector3, radius = 6): boolean {
    return this.isPointInFrustum(position, radius) && !this.horizon.hides(position, HIDDEN_BODY_RADIUS, HIDDEN_BODY_HEIGHT)
  }

  private updateExtraMountList(mounts: readonly Mount[] | undefined, dt: number): void {
    if (!mounts?.length) return
    for (let i = 0; i < mounts.length; i++) {
      const mount = mounts[i]
      if (mount.disposed) continue
      mount.setCameraDistance(mount.group.position.distanceTo(this.camera.position))
      mount.setInFrustum?.(this.isBodyInView(mount.group.position, 6))
      if (mount.dead || !mount.riderNpc && !mount.riderPlayer) mount.update(dt, mount.isFlyingMount ? this.world.airspaceObstacles : this.world.obstacles)
    }
  }

  private updateMissionSimulation(dt: number): void {
    this.updateCameraFrustum()
    if (this.captainPatrol?.active) {
      this.captainPatrol.setEligibleTargets([...(this.mission.ambientBandits ?? []), ...(this.outskirts?.actors ?? []), ...(this.enemyEaglePatrol?.actors ?? [])])
    }
    if (!this.player.dead) this.melee()
    if (this.retirementFinale?.active || this.event.hostile) this.updateHostile(dt)
    else this.missionCombat.update(dt, this.orbit.cameraYaw, this.elapsed)
    this.personalSquad?.updateLifecycle()
    this.personalCommands?.postUpdate()
    if (this.retirementFinale?.active) this.careerMounts.update(dt)
    this.missionCombat.updateDepartingCavalry(dt)
    this.updateCareerHorseAudio()
    for (const mount of this.stableHorses) if (!mount.dead && !mount.riderNpc && !mount.riderPlayer) {
      mount.setCameraDistance(mount.group.position.distanceTo(this.camera.position))
      mount.setInFrustum?.(this.isBodyInView(mount.group.position, 6))
      mount.beginControlledFrame(); mount.finishControlledFrame(dt, this.world.obstacles)
    }
    for (const m of this.mounts) {
      m.setCameraDistance(m.group.position.distanceTo(this.camera.position))
      m.setInFrustum?.(this.isBodyInView(m.group.position, 6))
      if (m.dead || !m.riderNpc && !m.riderPlayer && m !== this.cat && !this.stableHorses.includes(m)) m.update(dt, m.isFlyingMount ? this.world.airspaceObstacles : this.world.obstacles)
    }
    this.updateExtraMountList(this.outskirts?.mounts, dt)
    this.updateExtraMountList(this.enemyEaglePatrol?.mounts, dt)
    this.updateExtraMountList(this.personalSquad?.mounts, dt)
    if (!this.sceneContext.missionOnlyResidents && !this.event.hostile && !this.cat.dead && !this.cat.riderNpc && this.cat !== this.careerMounts.activeMount) { this.cat.beginControlledFrame(); this.cat.finishControlledFrame(dt, this.world.obstacles) }
    for (const mount of this.race?.allMounts ?? []) {
      mount.setCameraDistance(mount.group.position.distanceTo(this.camera.position))
      mount.setInFrustum?.(this.isBodyInView(mount.group.position, 6))
      if (mount.dead || !mount.riderNpc && !mount.riderPlayer) mount.update(dt, this.world.obstacles)
    }
    this.resolveBodies(); this.updateShots(dt); this.updateCoopVisualArrows(dt)
    if (this.retirementFinale?.active) {
      this.retirementFinale.afterCombat(this.player.combatPosition, this.player.dead)
      if (this.disposed) return
      if (!this.retirementFinale.frozen) this.persistPersonalSquad(dt)
      if (this.player.dead) this.enterMissionObserver()
      this.spectator?.update(this.input, dt)
      this.interaction()
      return
    }
    this.race?.advance(this.raceClockDt)
    if (!this.checkpointRaceTownResult()) return
    if (this.race?.session?.phase === 'result' && !this.panel) this.showRaceResult()
    const returning = this.race && raceReturnAction(this.race.session?.phase, this.race.canWalkBack, this.race.returnComplete)
    if (returning) this.leaveRace(returning === 'direct')
    const devProf = import.meta.env.DEV && this.devProfiler?.isEnabled() ? this.devProfiler : null
    const tPersist = devProf ? performance.now() : 0
    if (!this.hasActiveCareerMission()) this.persistPersonalSquad(dt)
    this.captainPatrol?.update(dt)
    if (this.player.dead) this.enterMissionObserver()
    if (devProf) devProf.add('persistMs', performance.now() - tPersist)
    if (this.spectator) this.spectator.update(this.input, dt)
    this.interaction()
    if (this.profile.activeRace) return
    const townOutcome = this.event.evaluate(this.coopTeamDown)
    if (townOutcome && !this.panel) this.finish(townOutcome)
    else if (!this.event.hostile) {
      // Sky Raid keeps private eagle knights in the count and ends a no-damage stalemate instead.
      const personalAlive = (this.defense.active?.kind === 'commander-sky-raid' ? this.personalSquad?.aliveCombatants : this.personalSquad?.defeatBlockingCombatants) ?? 0
      const missionOutcome = this.captainPatrol?.active ? this.captainPatrol.evaluateOutcome() : this.duel?.active ? this.duel.evaluate(this.player.dead) : this.defense.active ? this.defense.evaluate(this.player.dead, personalAlive) : this.mission.evaluate(this.player.dead, personalAlive)
      if (missionOutcome && !this.panel) this.finishMission(missionOutcome)
      else if (!this.profile.activeMission && this.player.dead && !this.panel) this.showAmbientDefeat()
      else if ((this.captainPatrol?.active ? this.captainPatrol.returnComplete : this.duel?.active ? this.duel.returnComplete : !this.defense.active && this.mission.returnComplete) && !this.panel) this.returnToTown('arrived')
    }
  }

  private updateCaptainPatrolGuide(): void {
    const active = this.captainPatrol?.active
    this.captainPatrolGuide?.updateCaptainPatrol(active && !this.panel && !this.equipment.visible ? active.phase : null,
      this.player.combatPosition, this.orbit.cameraYaw, this.captainPatrol?.guideTarget ?? null)
  }

  private frame(time: number): void {
    if (this.disposed) return
    const devProf = import.meta.env.DEV && this.devProfiler?.isEnabled() ? this.devProfiler : null
    const devFrameStart = devProf ? (devProf.beginFrame(), this.renderProbe?.beginFrame(), performance.now()) : 0
    // A settled mission cannot resolve again, and a corpse cannot finish the walk home.
    // Use the result panel's direct return, including when restoring a saved return.
    const active = this.profile.activeMission
    // In the four-gate siege the Town's armed residents are the Player's allies; show them blue.
    setAllegianceRimTownAllied(active?.kind === 'commander-four-gate-defense' && !active.result)
    if (this.player.dead && active?.result && active.phase === 'RETURNING' && !this.event.hostile && !this.panel) {
      this.cancelPendingSpawns()
      this.returnToTown('direct')
      if (this.disposed) {
        if (devProf) devProf.endFrame(performance.now() - devFrameStart)
        return
      }
    }
    if (!this.coopGuest) gameplayNpcSpawns.tick(time)
    if (this.disposed) {
      if (devProf) devProf.endFrame(performance.now() - devFrameStart)
      return
    }
    if (this.raceDeployFailedOnLoad && !this.panel && !this.result) { this.raceDeployFailedOnLoad = false; this.showRaceDeployFailure() }
    if (this.deploymentFailed && !this.spawnErrorShown) {
      this.spawnErrorShown = true
      const airFailed = this.enemyEaglePatrol?.batches.some(batch => batch.status === 'failed')
      const panel = this.openPanel('部隊建立失敗', `${airFailed ? '空軍' : '部隊'}沒能出發，名冊都還在。再試一次，或重新載入繼續任務。`)
      if (this.defense instanceof CommanderFourGateDefenseController) this.button(panel, '重試敵軍部署', () => {
        this.dispose(); this.onRestart(this.profile)
      })
      if (airFailed) this.button(panel, '重試空軍部署', () => {
        this.enemyEaglePatrol?.retryFailedDeployment()
        if (!this.deploymentFailed) { this.spawnErrorShown = false; this.closePanel() }
      })
    }
    this.updatePointerPrompt()
    this.raceClockDt = Math.max(0, (time - this.last) / 1000)
    const realDt = Math.min(.05, this.raceClockDt); this.last = time
    // Final-blow slow motion stays offline: co-op peers share real time.
    const dt = this.coopHost || this.coopGuest ? realDt : this.combatFeedback?.simulationDt(realDt) ?? realDt
    // Keep the collapse playing even when death immediately opens a result panel.
    if (this.player.dead) this.player.update(dt, this.input, this.orbit.cameraYaw, this.orbit.getAimPoint(new THREE.Vector3()), this.player.currentMount?.isFlyingMount ? this.world.airspaceObstacles : this.world.obstacles, this.stamina, this.quiver, sound, this.inventory, this.skills.getRangedMultiplier())
    const preparationElapsed = this.preparationClock.advance(time,
      !document.hidden && document.hasFocus() && !this.panel && !this.equipment.visible
      && !this.result && !this.spawnErrorShown && !this.deploymentFailed && this.deploymentReady)
    if (this.defense instanceof CommanderFourGateDefenseController) {
      // DEV `&skipprep`: the first counted frame consumes the countdown; afterwards remaining is 0,
      // so released combat still advances by the real frame time.
      const skip = this.devSkipPreparation && preparationElapsed > 0
      this.defense.setPreparationElapsed(skip ? Math.max(preparationElapsed, this.defense.preparationRemaining) : preparationElapsed)
    }
    const gameplayMark = devProf ? devProf.accountingMark() : 0
    const gameplayStart = devProf ? performance.now() : 0
    if (devProf) devProf.add('preludeMs', gameplayStart - devFrameStart)
    this.updateGameplay(dt)
    if (devProf) devProf.addRemainder('gameplayOtherMs', performance.now() - gameplayStart, gameplayMark)
    if (this.disposed) {
      if (devProf) devProf.endFrame(performance.now() - devFrameStart)
      return
    }
    const presentationStart = devProf ? performance.now() : 0
    if (!this.commandRelay) separateLocalPlayerFromPeers(this.player, this.coopHost?.guestProxies ?? this.coopGuest?.peerBodies ?? [],
      this.player.currentMount?.isFlyingMount ? this.world.airspaceObstacles : this.world.obstacles)
    // Lance hits suppress mount impact only for that simulation frame, as in Game.
    // Clear after all Career impact checks so subsequent guarded riding can hit again.
    for (const mount of this.combatMounts) mount.skipImpactThisFrame = false
    for (const mount of this.mounts) mount.skipImpactThisFrame = false
    const duelPhase = this.duel.active && !this.panel && !this.equipment.visible ? this.duel.phase : null
    this.weaponWheelUI.update(this.inventory, !this.panel && !this.equipment.visible && !this.result && !this.player.dead && !this.spectator)
    this.duelHud.update(duelPhase, this.duel.countdownRemaining, this.duel.combatRemaining, this.duel.combatElapsedSeconds)
    this.duelGuide.updateDuel(duelPhase, this.player.combatPosition, this.orbit.cameraYaw, this.duel.guideTarget)
    this.updateCaptainPatrolGuide()
    const retirementPoint = townRetirementRallyTarget(this.player.combatPosition)
    const retirementTarget = ['departing', 'mobilizing'].includes(this.profile.careerRetirement?.phase ?? '')
      && this.world.faction === this.profile.faction && !this.sceneContext.missionOnlyResidents
      && !this.panel && !this.equipment.visible
      ? new THREE.Vector3(retirementPoint.x, getTerrainHeight(retirementPoint.x, retirementPoint.z), retirementPoint.z) : null
    this.retirementGuide.updateRetirement(this.player.combatPosition, this.orbit.cameraYaw, retirementTarget)
    this.updateRaceHud()
    if (!this.coopGuest) { this.story?.update(); this.tutorial?.update() }
    this.syncCoopLentHorse()
    this.coopHost?.update(dt)
    this.sendCoopRaceStatus(dt)
    for (const [id, marker] of this.serviceMarkers) marker.visible = !this.defense.active && this.serviceAvailable(id)
    const tHud = devProf ? performance.now() : 0
    if (devProf) devProf.add('presentationMs', tHud - presentationStart)
    const missionHud = this.profile.activeMission && !this.coopGuest
      ? this.mission?.travelEncounter?.active
        ? '\n途中遇襲\n先跟弟兄們擊退敵人，再繼續趕路'
        : this.profile.activeMission.kind === 'captain-patrol-command'
        ? `\n肅清巡邏路線 · 擊退敵人 ${this.captainPatrol?.killCount ?? this.profile.activeMission.patrolKilledActorIds?.length ?? 0}/30\n巡邏隊 ${this.captainPatrol?.aliveCombatants ?? 0}/20 人 · Q 下令`
        : this.profile.activeMission.kind === 'duel'
        ? `\n單挑 · ${careerDuelMissionLabel(this.profile.activeMission, id => UNIT_PRESETS[id as UnitPresetId].nameZh)}${this.profile.activeMission.duelClassId ? ` · ${HERO_CLASS_NAMES[this.profile.activeMission.duelClassId].zh}` : ''}\n${this.duel.phase === 'PREPARING' ? '單挑倒數 ' + Math.ceil(this.duel.countdownRemaining) + ' 秒' : this.duel.phase === 'ENGAGING' ? (duelFightBannerVisible(this.duel.combatElapsedSeconds) ? '開打！\n' : '') + '剩餘時間 ' + this.duel.combatRemaining.toFixed(1) + ' 秒\n對手生命值 ' + Math.round(this.duel.opponent?.hp ?? 0) : this.duel.phase === 'RETURNING' ? '跟隊長回市政廳' : this.duel.phase === 'ASSEMBLING' || this.duel.phase === 'MARCHING' ? '前往單挑場地' : missionPhaseLabel(this.duel.phase ?? 'RESULT')}`
        : this.profile.activeMission.kind === 'veteran-field'
        ? this.veteranMissionHud()
        : this.profile.activeMission.kind === 'cavalry-sweep'
        ? `\n清剿盜匪 · 還剩 ${this.mission.remainingEnemies}/${CAVALRY_SWEEP_BANDITS}\n${this.profile.activeMission.phase === 'RETURNING' ? '跟部隊回營' : this.profile.activeMission.templateId === CAPTAIN_CAVALRY_COMMAND_ID ? '帶騎兵找到盜匪，靠近後下令衝鋒' : this.profile.activeMission.phase === 'ASSEMBLING' ? '到軍營集合，跟騎兵一起出城' : this.profile.activeMission.phase === 'MARCHING' ? '跟隊長出城，看到敵人一起衝' : '衝過敵陣，拉開距離再衝一次'}`
        : this.profile.activeMission.kind === 'commander-sky-raid'
        ? `\n空襲敵城 · 擊倒守軍 ${this.profile.activeMission.deadTargetActorIds?.length ?? 0}/100\n遊俠 ${this.defense.defenders.filter(npc => !npc.dead).length}/50 · 巨鷹 ${this.defense.enemyMounts.filter(mount => !mount.dead).length}/50`
        : this.profile.activeMission.kind === 'commander-decapitation'
        ? `\n斬首行動 · ${this.defense.remainingEnemies ? '找到敵方指揮官，擊倒他' : '敵方指揮官倒下了！'}\n行動隊 ${this.defense.defenders.filter(npc => !npc.dead).length}/30 人`
        : this.profile.activeMission.kind === 'commander-four-gate-defense'
        ? ''
        : fieldMissionHud(
          'bandit',
          this.profile.activeMission.phase,
          this.mission.remainingEnemies,
        )
      : ''
    const compactDefense = this.coopGuest ? Boolean(this.relayedArmy?.hud) : this.profile.activeMission?.kind === 'commander-four-gate-defense'
    const faction = this.sceneContext.worldFaction === 'viking' ? 'viking' : 'roman'
    if (this.retirementFinale?.active) {
      const seconds = Math.ceil(this.retirementFinale.remainingSeconds)
      const stats = this.retirementFinale.stats
      const clock = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
      const noticeText = this.retirementFinale.frozen ? this.notice : undefined
      this.careerHud.render({
        mode: 'finale',
        hidden: compactDefense,
        faction,
        location: '撐過最後一戰',
        rankLabel: CAREER_RANK_LABELS[this.profile.rank],
        availableMerit: this.profile.availableMerit,
        totalMerit: this.profile.totalMerit,
        finale: {
          clock,
          playerKills: stats.player.kills,
          squadKills: stats.personal.kills,
          aliveSquad: this.personalSquad?.aliveCombatants ?? 0,
          spectator: Boolean(this.spectator),
          notice: noticeText,
        },
        banner: this.spectator
          ? { tone: 'alert', title: '你已戰死 · 戰鬥仍在繼續', detail: noticeText }
          : noticeText
            ? { tone: 'info', title: noticeText }
            : { tone: 'info', title: 'Q / 反引號 指揮部隊' },
      })
    } else if (this.coopGuest) {
      // The co-op guest sees its own character, never the host's rank or merit (this.profile is the host's
      // world without a save of the guest's own), and no command lines it cannot use.
      const own = this.coopOwnSave ? this.profile : this.coopPlayerSource?.read() ?? this.profile
      if (this.relayedArmy) {
        const finaleHud = this.relayedArmy.finaleHud
        if (finaleHud) {
          this.careerHud.render({
            mode: 'finale',
            hidden: compactDefense,
            faction,
            location: '撐過最後一戰',
            rankLabel: CAREER_RANK_LABELS[own.rank],
            availableMerit: own.availableMerit,
            totalMerit: own.totalMerit,
            finale: {
              clock: finaleHud.clock,
              playerKills: finaleHud.playerKills,
              squadKills: finaleHud.squadKills,
              aliveSquad: finaleHud.aliveSquad,
              spectator: Boolean(this.spectator),
              notice: finaleHud.notice,
            },
            banner: this.spectator
              ? { tone: 'alert', title: '你已戰死 · 戰鬥仍在繼續', detail: finaleHud.notice }
              : finaleHud.notice
                ? { tone: 'info', title: finaleHud.notice }
                : { tone: 'info', title: 'Q / 反引號 指揮部隊' },
          })
        } else {
          const missionBanner = this.relayedArmy.missionBanner
          const banner: TownCareerHudBanner = this.spectator
            ? { tone: 'alert', title: '你已戰死 · 戰鬥仍在繼續', detail: missionBanner ? [missionBanner.title, missionBanner.detail].filter(Boolean).join(' · ') : undefined }
            : missionBanner
              ? { tone: 'mission', title: missionBanner.title, detail: missionBanner.detail }
              : this.coopHostHostile
                ? { tone: 'alert', title: '全鎮追擊中 · 服務暫停' }
                : { tone: 'info', title: 'Q / 反引號 指揮部隊' }
          this.careerHud.render({
            mode: 'town',
            hidden: compactDefense,
            faction,
            location: townName(faction),
            rankLabel: CAREER_RANK_LABELS[own.rank],
            availableMerit: own.availableMerit,
            totalMerit: own.totalMerit,
            banner,
          })
        }
      } else {
        this.careerHud.render({
          mode: 'coop',
          hidden: compactDefense,
          faction,
          location: '合作模式 · 主機城鎮',
          rankLabel: CAREER_RANK_LABELS[own.rank],
          availableMerit: own.availableMerit,
          totalMerit: own.totalMerit,
          banner: this.coopHostHostile
            ? { tone: 'alert', title: '全鎮追擊中 · 服務暫停' }
            : this.coopOwnSave ? { tone: 'info', title: '可使用商店、坐騎、HR 與晉升',
              detail: this.coopSessionCareer ? '這次合作的角色，離開分頁後不保留 · 任務由主機接取' : '任務由主機接取' }
              : { tone: 'info', title: '沒有生涯存檔：城鎮服務不開放', detail: 'Tab 背包照常可用 · 任務由主機接取' },
        })
      }
    } else {
      const squads: TownCareerHudSquad[] = []
      if (this.townCommand?.authorizedActorIds.length) {
        squads.push({
          label: this.profile.townCommandSquad?.commandRank === 'commander' ? '全城部隊' : '城防指揮隊',
          alive: this.townCommand.actors.filter(npc => !npc.dead).length,
          total: this.townCommand.authorizedActorIds.length,
          state: townCommandStateLabel(this.townCommand.state),
        })
      }
      if (this.profile.personalSquad?.members.length) {
        squads.push({
          label: '私兵',
          alive: this.profile.personalSquad.members.length,
          total: 30,
          state: personalSquadStateLabel(this.personalSquad?.state ?? 'RESERVE'),
        })
      }
      const trimmedMission = missionHud.trim()
      const missionLines = trimmedMission ? trimmedMission.split('\n') : []
      let banner: TownCareerHudBanner | undefined
      if (this.spectator) {
        banner = { tone: 'alert', title: '你已戰死 · 戰鬥仍在繼續', detail: missionLines.join(' · ') || undefined }
      } else if (missionLines.length > 0) {
        banner = { tone: 'mission', title: missionLines[0], detail: missionLines.slice(1).join('\n') || undefined }
      } else if (this.profile.careerRetirement && this.notice) {
        banner = { tone: 'info', title: this.notice }
      }
      this.careerHud.render({
        mode: 'town',
        hidden: compactDefense,
        faction,
        location: this.sceneContext.missionOnlyResidents ? '敵境 · 斥候遭遇戰' : faction === 'viking' ? 'økse 村' : 'vinum 村',
        rankLabel: CAREER_RANK_LABELS[this.profile.rank],
        availableMerit: this.profile.availableMerit,
        totalMerit: this.profile.totalMerit,
        squads,
        banner,
      })
    }
    this.updateMountHud()
    this.damageNumbers.update(dt, this.camera)
    this.updateCombatFeedback(dt)
    this.updateAmbient()
    this.quiver.setArrowCount(this.player.arrowCount)
    document.getElementById('quiver-hud')!.style.display = this.inventory.rangedEnabled ? '' : 'none'
    this.aerialView.update(this.camera, this.scene, usesAerialView(Boolean(this.player.isMounted && this.player.currentMount?.isFlyingMount), Boolean(this.spectator), this.camera.position.y - getTerrainHeight(this.camera.position.x, this.camera.position.z)))
    this.compass?.update(this.camera)
    // Same input ownership as updatePlayerCommands(): panels, dialogs, equipment, results and death hide markers.
    this.commandSelectionMarker?.update(!this.panel && !this.equipment.visible && !this.result
      && !this.spawnErrorShown && !this.deploymentFailed && !this.retirementFinale?.frozen
      && !this.player.dead && !this.spectator, this.camera, dt)
    this.updateFourGateHud(dt, compactDefense)
    if (devProf) devProf.add('hudMs', performance.now() - tHud)
    const frameTotalMs = devProf ? performance.now() - devFrameStart : 0
    if (HumanoidAssetRegistry.undrawn) {
      if (devProf) {
        const afterStart = performance.now()
        this.scheduleSiegeOpening()
        this.raf = requestAnimationFrame(t => this.frame(t))
        devProf.add('afterRenderMs', performance.now() - afterStart)
        devProf.endFrame(frameTotalMs)
      } else {
        this.scheduleSiegeOpening()
        this.raf = requestAnimationFrame(t => this.frame(t))
      }
      return
    }
    if (devProf) {
      const gatherStart = performance.now()
      const actors = this.collectLiveSceneNpcs()
      const npcListMs = performance.now() - gatherStart
      const syncTiming: Lod2SyncTiming = { matrixWorldMs: 0, lodInstanceMs: 0, lod1FlushMs: 0 }
      this.lod2EquipmentBatcher.renderScene(this.renderer, this.camera, actors, () => {
        const sceneGatherMs = performance.now() - gatherStart
        devProf.add('sceneGatherMs', sceneGatherMs)
        devProf.addSceneGatherChildren(sceneGatherMs, {
          npcListMs,
          matrixWorldMs: syncTiming.matrixWorldMs,
          lodInstanceMs: syncTiming.lodInstanceMs,
          lod1FlushMs: syncTiming.lod1FlushMs,
        })
      }, syncTiming)
      const afterStart = performance.now()
      this.scheduleSiegeOpening()
      this.raf = requestAnimationFrame(t => this.frame(t))
      devProf.add('afterRenderMs', performance.now() - afterStart)
      const sample = this.renderProbe?.sample()
      if (sample) devProf.recordRender(sample)
      devProf.endFrame(frameTotalMs)
    } else {
      this.lod2EquipmentBatcher.renderScene(this.renderer, this.camera, this.collectLiveSceneNpcs())
      this.scheduleSiegeOpening()
      this.raf = requestAnimationFrame(t => this.frame(t))
    }
  }
  dispose(preservePointerLock = false): void {
    installShadowCasterCulling(this.renderer, null)
    if (import.meta.env.DEV) {
      delete (window as unknown as { __townScene?: unknown }).__townScene
      this.renderProbe?.detach()
      this.devProfiler?.disable()
      setDevCareerSaveTelemetrySink(null)
    }
    this.promotionPreviewCleanup?.(); this.promotionPreviewCleanup = undefined
    this.projectileObstacles.clear()
    this.projectileWorkerPool?.dispose(); this.projectileWorkerPool = null
    this.promotionAttempt = null
    this.cancelPendingSpawns()
    this.careerSkillSave.flush()
    sound?.updateHorseGallopLoops([])
    sound?.updateEagleWingbeats([])
    if (this.disposed) return
    // Moving to another co-op scene announces itself; leaving Career entirely is announced by returnHome.
    this.commandRelay?.dispose(); this.commandRelay = undefined
    if (this.relayedArmy) { this.relayedArmy.dispose(); this.relayedArmy = undefined; setCoopBadgeHidden(false) }
    this.coopHost?.dispose(false); this.coopHost = undefined
    this.coopGuest?.dispose(); this.coopGuest = undefined
    for (const off of this.coopUnsubscribe.splice(0)) off()
    this.combatTargetHud.dispose()
    this.compass?.dispose()
    this.compass = undefined
    this.personalSquad?.cleanup()
    this.race?.snapshot(); this.race?.persist(); this.race?.dispose(); this.raceGuide.dispose(); this.raceHud.dispose()
    this.captainPatrol?.dispose()
    this.captainPatrolGuide.dispose()
    this.retirementGuide.dispose()
    this.retirementFinale?.dispose()
    this.personalCommands?.close()
    this.personalFormation?.cancelPlacement()
    this.commandSelectionMarker?.dispose()
    this.commandSelectionMarker = undefined
    this.personalCommandUI?.dispose()
    this.enemyEaglePatrol?.dispose()
    this.outskirts?.dispose()
    this.weaponWheelUI?.dispose()
    this.story?.dispose()
    this.tutorial?.dispose()
    this.duelHud?.dispose()
    this.duelGuide?.dispose()
    sound?.cancelCareerAudio()
    const controlsHint = document.getElementById('controls-hint')
    if (controlsHint) controlsHint.textContent = this.previousControls
    const quiverHud = document.getElementById('quiver-hud')
    if (quiverHud) quiverHud.style.display = ''
    this.temporaryMounts.cleanup()
    setAllegianceRimTownAllied(false)
    this.disposed = true; cancelAnimationFrame(this.raf); this.listeners.abort(); this.input?.dispose(); this.panel?.remove(); this.equipment?.close(); this.careerHud.dispose(); this.fourGateHud?.dispose(); this.fourGateHud = undefined; this.hint?.remove(); this.pointerPrompt?.remove(); this.careerMounts?.dispose(); this.missionCombat?.dispose(); this.mission?.dispose(); this.defense?.dispose(); this.duel?.dispose(); this.player?.dispose(); document.getElementById('mount-hud')?.classList.remove('visible'); document.getElementById('enemy-hud')?.classList.remove('visible'); this.ambientLabel?.remove(); this.damageNumbers.update(100, this.camera); this.combatFeedback?.dispose(); this.combatFeedback = undefined; this.releaseDefensePresentation?.(); this.releaseCorpseRetention?.(); this.residents.forEach(r => r.npc.dispose()); this.mounts.forEach(m => m.dispose()); this.shots.forEach(s => s.arrow.destroy()); this.coopGuestArrows.forEach(a => a.destroy()); this.coopVisualArrows.forEach(a => a.destroy()); ProjectileInstanceBatch.dispose(this.scene); this.lod2EquipmentBatcher.dispose(); this.world.dispose(); this.renderer.dispose(); this.renderer.domElement.remove()
    if (!preservePointerLock) document.exitPointerLock?.()
  }

  private updatePointerPrompt(): void {
    const locked = Boolean(document.pointerLockElement)
    const released = this.pointerWasLocked && !locked
    this.pointerWasLocked = locked
    // Browsers may consume Escape while releasing pointer lock, without a keydown.
    if (released) this.openPauseMenu()
    const unlocked = !locked && !location.search.includes('nolock')
    this.pointerPrompt.style.display = unlocked && !this.panel && !this.equipment.visible ? '' : 'none'
  }
}
