import { BRIDGEHEAD_ENEMIES, BRIDGEHEAD_FRIENDLIES, BRIDGEHEAD_FRIENDLY_SQUADS, BRIDGEHEAD_SQUAD_SIZE, bridgeheadEnemySquadsPerRole } from '../battle/BridgeheadRosterConfig'
import { COMMANDER_FOUR_GATE_DEFENSE_ID, COMMANDER_FULL_SIEGE_ID, isCommanderFullSiegeMission, commanderFourGateEnemyCount, FULL_SIEGE_RESERVE_ARCHERS, FULL_SIEGE_SQUAD_SIZE, COMMANDER_FOUR_GATE_DEFENSE_ENEMIES, COMMANDER_FOUR_GATE_HEAVY_CAVALRY, commanderFourGateMissionSquads, COMMANDER_FOUR_GATE_DEFENSE_PREPARATION_SECONDS, commanderFourGateDefenseActorIds, fourGateAutonomousActorIds } from './CommanderFourGateDefenseRoster'
import { COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS, createCommanderFourGateDefenseState } from './CommanderFourGateDefenseState'
import { COMMANDER_IRON_LEGION_ID, COMMANDER_IRON_LEGION_KIND, ironLegionEnemyActorIds, ironLegionVanguardActorId } from './HeavyCavalryMissions'
export { COMMANDER_IRON_LEGION_ID, COMMANDER_IRON_LEGION_KIND } from './HeavyCavalryMissions'
export { COMMANDER_FOUR_GATE_DEFENSE_ID, COMMANDER_FULL_SIEGE_ID } from './CommanderFourGateDefenseRoster'
import { planNorthBankInfantryDeployment, planSouthBankCavalryStaging } from '../world/RiverCrossingBattlefield'
import { careerCommanderLoadout } from './CareerCommanderEquipment'
import type { NpcSpawnSpec } from '../battle/BattleSpawner'
import type { CombatEvent } from '../combat/CombatAttribution'
import { HERO_COMBAT_PROFILE_BY_ASSET } from '../battle/HeroCombatProfile'
import { T4_UNIT_PROFILES, heavyT4Variant, resolveT4UnitLoadout } from '../battle/T4HeroCatalog'
import { UNIT_PRESETS, type UnitPresetId, type UnitLoadout } from '../battle/UnitPresetCatalog'
import { AIType, Faction } from '../world/NPC'
import { townCommanderHeroAsset } from '../town/TownCommander'
import { TOWN_COMMANDER_ID, TOWN_COMMANDER_MOUNT_ID } from '../town/TownCommanderIdentity'
import { isCivilian, townRosterIdentity } from '../town/TownRules'
import { createMissionCommandAuthority, officialMissionSourcePolicy, type OfficialCommandSquad } from './CareerCommandAuthority'
import { personalMissionSourcePolicy, snapshotPersonalMission } from './CareerPersonalSquadMission'
import { CAREER_RANK_THRESHOLDS, cloneCareerProfile, enlistmentMerit, type CareerProfile } from './CareerProfile'
import { BRIDGEHEAD_PREPARATION_SECONDS, createCareerMissionId, type ActiveCareerMission, type CareerMissionKind } from './CareerMissionState'

export const COMMANDER_SKY_RAID_ID = 'commander-sky-raid'
export const COMMANDER_DECAPITATION_ID = 'commander-operation-decapitation'
export const COMMANDER_BRIDGEHEAD_ID = 'commander-bridgehead-battle'
export const COMMANDER_LAST_STAND_ID = 'commander-outpost-last-stand'

export const COMMANDER_FELINE_CAVALRY_ID = 'commander-six-feline-cavalry'
export const COMMANDER_FELINE_CAVALRY_KIND = 'commander-six-feline-cavalry' as const

export type FelineCavalryRole = 'melee' | 'lancer' | 'horse_archer'
export interface FelineCavalryGroup {
  role: FelineCavalryRole
  tier: 4 | 5
  count: number
}

export const FELINE_FRIENDLY_GROUPS: readonly FelineCavalryGroup[] = [
  { role: 'melee', tier: 4, count: 60 },
  { role: 'lancer', tier: 4, count: 60 },
  { role: 'horse_archer', tier: 4, count: 60 },
  { role: 'lancer', tier: 5, count: 20 },
]
export const FELINE_ENEMY_GROUPS: readonly FelineCavalryGroup[] = [
  { role: 'melee', tier: 4, count: 70 },
  { role: 'melee', tier: 5, count: 30 },
  { role: 'lancer', tier: 4, count: 70 },
  { role: 'lancer', tier: 5, count: 30 },
  { role: 'horse_archer', tier: 4, count: 70 },
  { role: 'horse_archer', tier: 5, count: 30 },
]
export const IRON_LEGION_ENEMY_TOTAL = 300
export const FELINE_FRIENDLY_TOTAL = FELINE_FRIENDLY_GROUPS.reduce((sum, group) => sum + group.count, 0)
export const FELINE_ENEMY_TOTAL = FELINE_ENEMY_GROUPS.reduce((sum, group) => sum + group.count, 0)
export const FELINE_FRIENDLY_SQUAD_SIZES = [30, 30, 30, 30, 30, 30, 20] as const
export const FELINE_VANGUARD_ADVANCE_METERS = 4
export const FELINE_T4_MOUNTS = ['black-cat', 'white-cat', 'orange-cat'] as const
export const FELINE_T5_MOUNTS = ['serval', 'caracal', 'snow-leopard'] as const

export function felineCavalryActorIds(
  missionId: string,
  side: 'friendly' | 'enemy',
  groups: readonly FelineCavalryGroup[] = side === 'friendly' ? FELINE_FRIENDLY_GROUPS : FELINE_ENEMY_GROUPS,
): string[] {
  return groups.flatMap(group => Array.from({ length: group.count }, (_, index) =>
    `${missionId}:${side}:t${group.tier}:${group.role}:${index}`))
}

export function felineVanguardActorId(missionId: string): string {
  return `${missionId}:enemy:t5:lancer:0`
}

export const COMMANDER_SKY_RAID_REQUIRED_KILLS = 100
export const COMMANDER_SKY_RAID_RANGERS = 50
export const COMMANDER_DECAPITATION_ESCORTS = 29
export const COMMANDER_LAST_STAND_FRIENDLIES = 120
export const COMMANDER_LAST_STAND_ENEMIES = 100
export const COMMANDER_FORMER_COMMANDER_SLOT = 'former-commander'

export interface CommanderMissionDefinition {
  id: typeof COMMANDER_SKY_RAID_ID | typeof COMMANDER_DECAPITATION_ID | typeof COMMANDER_LAST_STAND_ID | typeof COMMANDER_BRIDGEHEAD_ID | typeof COMMANDER_FOUR_GATE_DEFENSE_ID | typeof COMMANDER_FULL_SIEGE_ID | typeof COMMANDER_FELINE_CAVALRY_ID | typeof COMMANDER_IRON_LEGION_ID
  kind: Extract<CareerMissionKind, 'commander-sky-raid' | 'commander-decapitation' | 'commander-outpost-last-stand' | 'commander-bridgehead-battle' | 'commander-four-gate-defense' | 'commander-six-feline-cavalry' | 'commander-iron-legion'>
  name: string
  briefing: string
  friendlyCombatants: number
  enemyCombatants: number
  risk: '極高'
  minRank: 'commander'
  requiresCompletions: 0
  requiresEnlistmentMerit: 0
  storyOnce: false
}

const entry = (
  id: CommanderMissionDefinition['id'],
  kind: CommanderMissionDefinition['kind'],
  name: string,
  briefing: string,
  friendlyCombatants: number,
  enemyCombatants: number,
): CommanderMissionDefinition => ({
  id, kind, name, briefing, friendlyCombatants, enemyCombatants, risk: '極高', minRank: 'commander',
  requiresCompletions: 0, requiresEnlistmentMerit: 0, storyOnce: false,
})

const felineTierTotal = (groups: readonly FelineCavalryGroup[], tier: 4 | 5) =>
  groups.filter(group => group.tier === tier).reduce((sum, group) => sum + group.count, 0)
const FELINE_GROUP_TEXT = `${FELINE_FRIENDLY_TOTAL} 名騎乘貓科坐騎的遊俠（T4 ${felineTierTotal(FELINE_FRIENDLY_GROUPS, 4)}、T5 ${felineTierTotal(FELINE_FRIENDLY_GROUPS, 5)}，全員配備 T5 弓）`
const CHARGE_TRIGGER_TEXT = '敵方 T5 先鋒一受到有效傷害，敵軍就會全軍衝鋒。'

export const COMMANDER_MISSION_CATALOG: readonly CommanderMissionDefinition[] = [
  entry(COMMANDER_SKY_RAID_ID, 'commander-sky-raid', 'Commander I · Sky Raid · 空襲敵城',
    `目標：率領 ${COMMANDER_SKY_RAID_RANGERS} 名騎乘巨鷹的 T4 遊俠空降敵城，擊倒 ${COMMANDER_SKY_RAID_REQUIRED_KILLS} 名敵城人員（每人只計一次）。`, 51, COMMANDER_SKY_RAID_REQUIRED_KILLS),
  entry(COMMANDER_DECAPITATION_ID, 'commander-decapitation', 'Commander II · Operation Decapitation · 斬首行動',
    `目標：與前任指揮官及 ${COMMANDER_DECAPITATION_ESCORTS} 名 T4 騎兵攻入敵城，擊敗敵方 T5 指揮官（全城守軍都會迎戰）。`, 31, 1),
  entry(COMMANDER_LAST_STAND_ID, 'commander-outpost-last-stand', 'Commander III · Outpost Last Stand · 前哨決戰',
    `目標：用 60 秒部署 4 隊共 ${COMMANDER_LAST_STAND_FRIENDLIES} 名步兵守住前哨，全殲同時進攻的 ${COMMANDER_LAST_STAND_ENEMIES} 名敵方騎兵。`, 121, COMMANDER_LAST_STAND_ENEMIES),
  entry(COMMANDER_BRIDGEHEAD_ID, 'commander-bridgehead-battle', 'Commander IV · Bridgehead Battle · 橋頭決戰',
    `目標：用 ${BRIDGEHEAD_PREPARATION_SECONDS} 秒在北岸部署 ${BRIDGEHEAD_FRIENDLY_SQUADS} 隊（每隊 ${BRIDGEHEAD_SQUAD_SIZE} 人，共 ${BRIDGEHEAD_FRIENDLIES} 名步兵），守住石橋，擊退渡河進攻的 ${BRIDGEHEAD_ENEMIES} 名敵方騎兵。利用橋面狹窄限制騎兵衝鋒。`, BRIDGEHEAD_FRIENDLIES, BRIDGEHEAD_ENEMIES),
  entry(COMMANDER_FOUR_GATE_DEFENSE_ID, 'commander-four-gate-defense', 'Commander V · Town Siege · 守城決戰',
    `目標：守住你的城鎮。敵軍主力 ${COMMANDER_FOUR_GATE_DEFENSE_ENEMIES} 人從南門強攻，推著 4 台攻城車並以 4 個龜甲陣壓境，弓兵在後方掩護，${COMMANDER_FOUR_GATE_HEAVY_CAVALRY} 名重騎兵在城外待命；你有 ${COMMANDER_FOUR_GATE_DEFENSE_PREPARATION_SECONDS} 秒準備。撐過 ${COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS / 60} 分鐘，或提前殲滅敵軍即獲勝。全城守軍已集結至南門防線迎戰：城牆上的龜甲陣守住攻城車接牆處，城樓與城牆有弓兵，拒馬後由龜甲陣堵住城門，門後弧形排開遠程部隊；城鎮中心的重裝步兵與武裝平民會死守大門。你可以用 [0] 指揮城鎮中心後方的機動騎兵，用 [9] 帶領最多 30 名私兵。`,
    commanderFourGateMissionSquads('count').reduce((total, squad) => total + squad.actorIds.length, 1 + fourGateAutonomousActorIds('count').length), COMMANDER_FOUR_GATE_DEFENSE_ENEMIES),
  entry(COMMANDER_FULL_SIEGE_ID, 'commander-four-gate-defense', 'Commander V · Full Siege · 四門全開守城',
    `目標：守住你的城鎮。敵軍 ${commanderFourGateEnemyCount(COMMANDER_FULL_SIEGE_ID)} 人兵分四路，同時強攻四座城門：每一路都推著 4 台攻城車並以 4 個龜甲陣壓境，弓兵在後方掩護，${COMMANDER_FOUR_GATE_HEAVY_CAVALRY} 名重騎兵在城外待命；你有 ${COMMANDER_FOUR_GATE_DEFENSE_PREPARATION_SECONDS} 秒準備。撐過 ${COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS / 60} 分鐘，或提前殲滅敵軍即獲勝。四座城門各由兩隊守軍、每隊 ${FULL_SIEGE_SQUAD_SIZE} 人把守：一隊登上城牆迎擊攻城車，一隊在門後築起拒馬與弓陣。[1][2] 守北門、[3][4] 守南門、[5][6] 守東門、[7][8] 守西門。城內另有 ${FULL_SIEGE_RESERVE_ARCHERS} 名預備弓兵，城鎮中心由 100 人的龜甲陣死守大門。你可以用 [0] 指揮城鎮中心後方的 ${FULL_SIEGE_SQUAD_SIZE} 名機動騎兵，用 [9] 帶領最多 30 名私兵。`,
    commanderFourGateMissionSquads(COMMANDER_FULL_SIEGE_ID).reduce((total, squad) => total + squad.actorIds.length, 1 + fourGateAutonomousActorIds(COMMANDER_FULL_SIEGE_ID).length), commanderFourGateEnemyCount(COMMANDER_FULL_SIEGE_ID)),
  entry(COMMANDER_FELINE_CAVALRY_ID, 'commander-six-feline-cavalry', 'Commander VI · Six Feline Cavalry · 六貓騎兵團',
    `目標：率領 ${FELINE_GROUP_TEXT}，迎戰 ${FELINE_ENEMY_TOTAL} 名戰馬騎兵（T4 ${felineTierTotal(FELINE_ENEMY_GROUPS, 4)}、T5 ${felineTierTotal(FELINE_ENEMY_GROUPS, 5)}）。${CHARGE_TRIGGER_TEXT}`, FELINE_FRIENDLY_TOTAL, FELINE_ENEMY_TOTAL),
  entry(COMMANDER_IRON_LEGION_ID, COMMANDER_IRON_LEGION_KIND, 'Commander VII · Iron Legion · 鐵甲軍團決戰',
    `目標：率領與六貓騎兵團相同的 ${FELINE_FRIENDLY_TOTAL} 名貓騎遊俠，迎戰 ${IRON_LEGION_ENEMY_TOTAL} 名鐵甲重騎兵（T4 210、T5 90）。${CHARGE_TRIGGER_TEXT}`, FELINE_FRIENDLY_TOTAL, IRON_LEGION_ENEMY_TOTAL),
]

export function getCommanderMissionDefinition(id: string): CommanderMissionDefinition | null {
  return COMMANDER_MISSION_CATALOG.find(definition => definition.id === id) ?? null
}

export function isCommanderMission(mission: ActiveCareerMission | undefined): mission is ActiveCareerMission & {
  templateId: CommanderMissionDefinition['id']
  kind: CommanderMissionDefinition['kind']
} {
  const definition = mission && getCommanderMissionDefinition(mission.templateId)
  return Boolean(definition && mission?.kind === definition.kind)
}

export function isCommanderTownMission(mission: ActiveCareerMission | undefined): boolean {
  return mission?.kind === 'commander-sky-raid' || mission?.kind === 'commander-decapitation'
}

/** Returns the stable objective identity for a qualifying Commander mission kill.
 * Sky Raid counts native losses from any source; personal kills and merit retain their own attribution.
 */
export function commanderObjectiveDeathId(mission: ActiveCareerMission, event: CombatEvent): string | null {
  if (!isCommanderTownMission(mission) || event.type !== 'actor_killed' || event.target.targetType !== 'npc'
    || !mission.targetActorIds.includes(event.target.targetId)) return null
  // Objective losses describe the world; BattleStatsTracker separately validates kill/merit sources.
  if (mission.kind === 'commander-sky-raid') return event.target.targetId
  if (event.source.actorType === 'player') return event.target.targetId
  if (mission.officialSquad && officialMissionSourcePolicy(mission.officialSquad)(event.source)) return event.target.targetId
  if (mission.personalSquad && personalMissionSourcePolicy(mission)(event.source)) return event.target.targetId
  return null
}

/** Adds one new qualifying native death. Replayed or duplicated kill events are no-ops. */
export function recordCommanderObjectiveDeath(mission: ActiveCareerMission, event: CombatEvent): boolean {
  const targetId = commanderObjectiveDeathId(mission, event)
  if (!targetId || mission.deadTargetActorIds?.includes(targetId)) return false
  mission.deadTargetActorIds = [...(mission.deadTargetActorIds ?? []), targetId]
  return true
}

export function getCommanderMissionAvailability(profile: CareerProfile, templateId: string): { unlocked: boolean; reason?: string } {
  if (!getCommanderMissionDefinition(templateId) || profile.rank !== 'commander') {
    const missing = CAREER_RANK_THRESHOLDS.commander - enlistmentMerit(profile)
    return { unlocked: false, reason: profile.rank !== 'captain' ? '需要先晉升為隊長，再晉升為指揮官。'
      : missing > 0 ? `需要晉升為指揮官：還差 ${missing.toLocaleString()} 軍功。` : '軍功已達標！請先找城鎮指揮官接受任命。' }
  }
  if (profile.activeRace || profile.activeMission || profile.activeOutpostMission) return { unlocked: false, reason: '請先完成目前的任務。' }
  if (profile.townEvent?.state === 'hostile') return { unlocked: false, reason: '目前仍在交戰，暫時無法接取。' }
  return { unlocked: true }
}

export function availableCommanderMissions(profile: CareerProfile): CommanderMissionDefinition[] {
  return COMMANDER_MISSION_CATALOG.filter(definition => getCommanderMissionAvailability(profile, definition.id).unlocked)
}

function officialIds(missionId: string, count: number, label: string): string[] {
  return Array.from({ length: count }, (_, index) => `${missionId}:${label}:${index}`)
}

function commandSquads(ids: readonly string[], sizes: readonly number[]): OfficialCommandSquad[] {
  let offset = 0
  return sizes.map((size, index) => {
    const actorIds = ids.slice(offset, offset + size)
    offset += size
    return { squadId: index + 1 as OfficialCommandSquad['squadId'], actorIds }
  })
}

/** Stable native identities; the runtime may append conquest residents before the first checkpoint. */
export function skyRaidNativeActorIds(): string[] {
  return [...new Set([...townRosterIdentity().filter(spec => spec.role !== 'cat').map(spec => spec.id), TOWN_COMMANDER_ID, 'hr-officer', 'eagle-trainer'])]
}

export function createCommanderMission(profile: CareerProfile, templateId: string,
  id = createCareerMissionId(templateId)): ActiveCareerMission | null {
  const definition = getCommanderMissionDefinition(templateId)
  if (!definition || !getCommanderMissionAvailability(profile, templateId).unlocked) return null
  // The full siege's layout follows from its mission id, so its id always carries the template prefix.
  if (templateId === COMMANDER_FULL_SIEGE_ID && !isCommanderFullSiegeMission(id)) id = `${COMMANDER_FULL_SIEGE_ID}-${id}`

  let friendlyActorIds: string[]
  let targetActorIds: string[]
  let squads: OfficialCommandSquad[]
  const fourGate = templateId === COMMANDER_FOUR_GATE_DEFENSE_ID || templateId === COMMANDER_FULL_SIEGE_ID
  if (fourGate) {
    squads = commanderFourGateMissionSquads(id)
    friendlyActorIds = squads.flatMap(squad => squad.actorIds)
    targetActorIds = commanderFourGateDefenseActorIds(id)
  } else if (templateId === COMMANDER_SKY_RAID_ID) {
    friendlyActorIds = officialIds(id, COMMANDER_SKY_RAID_RANGERS, 'ranger')
    targetActorIds = skyRaidNativeActorIds()
    squads = commandSquads(friendlyActorIds, [25, 25])
  } else if (templateId === COMMANDER_DECAPITATION_ID) {
    friendlyActorIds = [`${id}:${COMMANDER_FORMER_COMMANDER_SLOT}`, ...officialIds(id, COMMANDER_DECAPITATION_ESCORTS, 'escort')]
    targetActorIds = [TOWN_COMMANDER_ID]
    squads = commandSquads(friendlyActorIds, [30])
  } else if (templateId === COMMANDER_BRIDGEHEAD_ID) {
    friendlyActorIds = officialIds(id, BRIDGEHEAD_FRIENDLIES, 'infantry')
    targetActorIds = officialIds(id, BRIDGEHEAD_ENEMIES, 'cavalry')
    squads = commandSquads(friendlyActorIds, Array(BRIDGEHEAD_FRIENDLY_SQUADS).fill(BRIDGEHEAD_SQUAD_SIZE))
  } else if (templateId === COMMANDER_FELINE_CAVALRY_ID || templateId === COMMANDER_IRON_LEGION_ID) {
    friendlyActorIds = felineCavalryActorIds(id, 'friendly')
    targetActorIds = templateId === COMMANDER_IRON_LEGION_ID ? ironLegionEnemyActorIds(id) : felineCavalryActorIds(id, 'enemy')
    squads = commandSquads(friendlyActorIds, FELINE_FRIENDLY_SQUAD_SIZES)
  } else {
    friendlyActorIds = officialIds(id, COMMANDER_LAST_STAND_FRIENDLIES, 'defender')
    targetActorIds = officialIds(id, COMMANDER_LAST_STAND_ENEMIES, 'attacker')
    squads = commandSquads(friendlyActorIds, [30, 30, 30, 30])
  }
  return {
    id, templateId, kind: definition.kind, targetCampId: -1, phase: fourGate ? 'DEPLOYING' : 'PREPARING',
    targetActorIds, friendlyActorIds, acceptedAt: Date.now(),
    commanderMission: { version: 1, kind: definition.kind, deploymentComplete: false,
      ...(templateId === COMMANDER_FELINE_CAVALRY_ID ? { felineVanguardActorId: felineVanguardActorId(id), felineChargeTriggered: false } : {}),
      ...(templateId === COMMANDER_IRON_LEGION_ID ? { felineVanguardActorId: ironLegionVanguardActorId(id), felineChargeTriggered: false } : {}) },
    ...(fourGate ? {
      fourGateDefense: createCommanderFourGateDefenseState(id),
      civilianActorIds: townRosterIdentity().filter(actor => isCivilian(actor.role)).map(actor => actor.id),
    } : {}),
    ...(templateId === COMMANDER_BRIDGEHEAD_ID ? {
      bridgeDeployment: { phase: 'preparing' as const, preparationRemainingSeconds: BRIDGEHEAD_PREPARATION_SECONDS },
    } : {}),
    officialSquad: createMissionCommandAuthority(id, profile.faction, profile.rank, friendlyActorIds, squads),
    // The formal field roster stays fixed; HR soldiers deploy as a separate personal squad.
    personalSquad: snapshotPersonalMission(profile),
  }
}

export function acceptCommanderMission(profile: CareerProfile, templateId: string, id?: string): CareerProfile | null {
  const mission = createCommanderMission(profile, templateId, id)
  if (!mission) return null
  const next = cloneCareerProfile(profile)
  if (mission.kind === 'commander-bridgehead-battle' || mission.kind === 'commander-six-feline-cavalry' || mission.kind === 'commander-iron-legion') mission.officialSquad!.commandedSquadIds = mission.officialSquad!.squads!.map(squad => squad.squadId)
  next.activeMission = mission
  return next
}

function preset(faction: CareerProfile['faction'], role: 'melee' | 'spear' | 'archer' | 'lancer' | 'sword' | 'horse_archer'): UnitPresetId {
  if (role === 'melee') return faction === 'roman' ? 'roman_heavy_infantry' : 'viking_berserker'
  if (role === 'spear') return `${faction}_spearman`
  if (role === 'archer') return `${faction}_archer`
  if (role === 'sword') return `${faction}_sword_cavalry`
  return `${faction}_${role}`
}

function specForTier(
  actorId: string,
  faction: CareerProfile['faction'],
  allegiance: Faction,
  presetId: UnitPresetId,
  tier: 3 | 4,
  squadId: NpcSpawnSpec['squadId'],
  x = 0,
  z = 0,
  forcedMount?: UnitLoadout['mountId'],
  heavyHero = false,
): NpcSpawnSpec {
  const ranged = UNIT_PRESETS[presetId].traits.includes('bow_fire') || UNIT_PRESETS[presetId].traits.includes('javelin_throw')
  const classic = tier === 4 ? T4_UNIT_PROFILES[presetId] : undefined
  // A Ranger has no second body; heavy cavalry already hold the heavy class in the shared catalog.
  const hero = classic && heavyHero ? heavyT4Variant(classic, faction) : classic
  const loadout = tier === 4 ? resolveT4UnitLoadout(presetId) : { ...UNIT_PRESETS[presetId].tierLoadouts[3] }
  if (forcedMount !== undefined) loadout.mountId = forcedMount
  return {
    actorId, x, z, faction: allegiance, characterFaction: faction,
    aiType: ranged ? AIType.RANGED : AIType.MELEE, name: actorId.split(':').at(-1) ?? actorId,
    tier, characterTier: tier,
    ...(hero ? { heroArchetype: hero.combatProfileId === 'ranger' ? 'ranger' as const : 'captain' as const } : {}),
    cavalry: Boolean(loadout.mountId), respawnEnabled: false, presetId, squadId, loadout,
    ...(hero ? { visualAssetId: hero.visualAssetId, combatProfileId: hero.combatProfileId,
      ...(hero.specialCombatProfile ? { specialCombatProfile: hero.specialCombatProfile } : {}) } : {}),
  }
}

export function createSkyRaidRoster(mission: ActiveCareerMission, faction: CareerProfile['faction']): NpcSpawnSpec[] {
  if (mission.kind !== 'commander-sky-raid' || mission.friendlyActorIds.length !== COMMANDER_SKY_RAID_RANGERS) return []
  const presetId = preset(faction, 'archer')
  return mission.friendlyActorIds.map((actorId, index) => specForTier(actorId, faction, Faction.TOWN,
    presetId, 4, index < 25 ? 1 : 2, 0, 0, 'xongkoro'))
}

export function createDecapitationRoster(mission: ActiveCareerMission, faction: CareerProfile['faction']): NpcSpawnSpec[] {
  if (mission.kind !== 'commander-decapitation' || mission.friendlyActorIds.length !== 30) return []
  const canonicalMount = faction === 'roman' ? 'corgi' : 'black-cat'
  return mission.friendlyActorIds.map((actorId, index) => {
    if (index === 0) {
      const presetId = preset(faction, 'sword')
      const asset = townCommanderHeroAsset(faction)
      return { ...specForTier(actorId, faction, Faction.TOWN, presetId, 4, 1, 0, 0, TOWN_COMMANDER_MOUNT_ID),
        characterTier: 5, heroArchetype: 'commander',
        name: `Former ${faction === 'roman' ? 'Roman' : 'Viking'} Commander`, visualAssetId: asset,
        aiType: AIType.RANGED, loadout: { ...careerCommanderLoadout(faction), mountId: TOWN_COMMANDER_MOUNT_ID },
        combatProfileId: HERO_COMBAT_PROFILE_BY_ASSET[asset] }
    }
    const escortIndex = index - 1
    const role = escortIndex < 10 ? 'lancer' : escortIndex < 20 ? 'sword' : 'horse_archer'
    return specForTier(actorId, faction, Faction.TOWN, preset(faction, role), 4, 1, 0, 0, canonicalMount)
  })
}

export function createLastStandRoster(mission: ActiveCareerMission, faction: CareerProfile['faction']): {
  friendly: NpcSpawnSpec[]
  enemy: NpcSpawnSpec[]
} {
  if (mission.kind !== 'commander-outpost-last-stand'
    || mission.friendlyActorIds.length !== COMMANDER_LAST_STAND_FRIENDLIES
    || mission.targetActorIds.length !== COMMANDER_LAST_STAND_ENEMIES) return { friendly: [], enemy: [] }
  const enemyFaction = faction === 'roman' ? 'viking' : 'roman'
  const friendlyRoles = ['melee', 'spear', 'archer', 'archer'] as const
  const friendly = mission.friendlyActorIds.map((actorId, index) => {
    const squadIndex = Math.floor(index / 30)
    const tier = index % 30 === 0 ? 4 : 3
    return specForTier(actorId, faction, Faction.PLAYER, preset(faction, friendlyRoles[squadIndex]), tier,
      squadIndex + 1 as NpcSpawnSpec['squadId'], 0, 0, null)
  })
  const enemy = mission.targetActorIds.map((actorId, index) => {
    const role = index < 50 ? 'lancer' : index < 75 ? 'sword' : 'horse_archer'
    const withinGroup = index < 50 ? index : index < 75 ? index - 50 : index - 75
    const t4 = role === 'lancer' ? withinGroup < 2 : withinGroup < 1
    const mount = t4 ? enemyFaction === 'roman' ? 'corgi' : 'black-cat' : 'horse'
    const squadId = role === 'lancer' ? 5 : role === 'sword' ? 6 : 7
    return specForTier(actorId, enemyFaction, Faction.ENEMY, preset(enemyFaction, role), t4 ? 4 : 3,
      squadId, 0, 0, mount)
  })
  return { friendly, enemy }
}

/** Squad leaders alternate classic and heavy T4 by squad number (odd squads classic, even squads heavy); Rangers keep their body. */
const bridgeheadHeavyLeader = (squadId: number) => squadId % 2 === 0

/** Exact saved identities, shared tier loadouts and deterministic production deployment points. */
export function createBridgeheadRoster(mission: ActiveCareerMission, faction: CareerProfile['faction']): {
  friendly: NpcSpawnSpec[]; enemy: NpcSpawnSpec[]
} {
  const enemySquadsPerRole = bridgeheadEnemySquadsPerRole(mission.targetActorIds.length)
  if (mission.kind !== 'commander-bridgehead-battle' || mission.friendlyActorIds.length !== BRIDGEHEAD_FRIENDLIES
    || enemySquadsPerRole === undefined) throw new Error('Invalid Bridgehead roster')
  const enemyFaction = faction === 'roman' ? 'viking' : 'roman'
  const friendly = planNorthBankInfantryDeployment(faction).flatMap(squad => squad.slots.map((slot, index) => {
    const role = squad.role
    const presetId: UnitPresetId = role === 'javelin' ? 'roman_javelin_infantry'
      : preset(faction, role === 'spearman' ? 'spear' : role === 'melee_infantry' ? 'melee' : 'archer')
    return specForTier(mission.friendlyActorIds[(squad.squadId - 1) * BRIDGEHEAD_SQUAD_SIZE + index], faction, Faction.PLAYER,
      presetId, index === 0 ? 4 : 3, squad.squadId as NpcSpawnSpec['squadId'], slot.x, slot.z, null, bridgeheadHeavyLeader(squad.squadId))
  }))
  const enemy = planSouthBankCavalryStaging(230, enemySquadsPerRole).flatMap(squad => squad.slots.map((slot, index) =>
    specForTier(mission.targetActorIds[(squad.squadId - 1) * BRIDGEHEAD_SQUAD_SIZE + index], enemyFaction, Faction.ENEMY,
      preset(enemyFaction, squad.role === 'melee_cavalry' ? 'sword' : 'lancer'), index === 0 ? 4 : 3,
      // Enemy deployment groups beyond eight are not player command squads.
      squad.squadId <= 8 ? squad.squadId as NpcSpawnSpec['squadId'] : undefined, slot.x, slot.z,
      index === 0 ? enemyFaction === 'roman' ? 'corgi' : 'black-cat' : 'horse', bridgeheadHeavyLeader(squad.squadId))))
  return { friendly, enemy }
}
