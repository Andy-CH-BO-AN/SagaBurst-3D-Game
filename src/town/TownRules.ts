import { CAREER_SHOP_PRODUCTS, isCareerShopItemUseUnlocked, type CareerShopProduct } from '../career/CareerShopCatalog'
export { XONGKORO_PRODUCT } from '../career/CareerShopCatalog'
import { careerCommanderLoadout } from '../career/CareerCommanderEquipment'
import { civilianHomeAnchor } from './TownCivilianLife'
import { assignTownGarrison, type TownGarrisonStation } from './TownGarrison'
import { townWatchtowerGuardRoster } from './TownWatchtowerGuardPolicy'
import { townAssaultRequiredActorIds, townEagleRoster } from './TownEagleGarrison'
import { addCareerItem, availableCareerItem, canAllocateCareerItemToPlayer, careerItemTotal, normalizeCareerInventory } from '../career/CareerInventory'
import { canonicalCareerMountId, cloneCareerProfile, ownsCareerHorse, purchaseCareerContent, type CareerPurchaseResult, type CareerProfile, type CareerRank, type CareerMountId } from '../career/CareerProfile'
import { PLAYER_MOUNT_IDS, type PlayerMountId } from '../battle/BattleConfig'
import { defaultRangerMeleeWeaponId, T4_RANGER_BOW_RANGED_ID, WEAPONS } from '../rpg/WeaponDatabase'
import type { CharacterFaction } from '../world/CharacterVisuals'
import type { NPC } from '../world/NPC'
import { MountType, type Mount } from '../world/Mount'
import { HEAVY_T4_HERO, heavyT4Variant, resolveT4UnitLoadout, T4_UNIT_PROFILES } from '../battle/T4HeroCatalog'
import { getT5ProfileForPreset, resolveT5UnitLoadout } from '../battle/T5HeroCatalog'
import type { HeroCombatProfileId } from '../battle/HeroCombatProfile'
import type { HeroAssetId } from '../world/HeroAssetCatalog'
import { followLocalOffset } from '../battle/FollowOrder'
import { TOWN_CENTER, TOWN_GATES, townGatePoint, type TownGateId } from './TownLayout'
import { UNIT_PRESETS, type UnitLoadout, type UnitPresetId } from '../battle/UnitPresetCatalog'
export const townName = (faction: CharacterFaction): string => faction === 'roman' ? 'vinum 村' : 'økse 村'
export const TOWN_RULES = { garrisonTier: 2, deathPenalty: 100, civilians: 20, stableHorses: 5 } as const
export const CIVILIAN_PROFILE = { category: 'civilian', name: '平民 Civilian', hp: 50, retaliationWeapon: 'gladius_rusty' } as const
export type TownRole = 'melee_cavalry' | 'lancer_cavalry' | 'ranged_cavalry' | 'ranged_infantry' | 'archer_infantry' | 'melee_infantry' | 'spearman_infantry' | 'captain' | 'commander' | 'deployment' | 'merchant' | 'ranger' | 'cat' | 'civilian' | 'hr-officer' | 'eagle-trainer'
export type TownDuty = 'eagle_garrison' | 'watchtower_guard' | 'training' | 'gate_guard' | 'patrol' | 'service' | 'civilian'
export type TownPatrolId = 'A' | 'B'
export type TownDefenseGroupId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F'
export type TownUnitKind = 'sword_cavalry' | 'lancer' | 'horse_archer' | 'melee' | 'spearman' | 'ranged' | 'archer'
export interface TownActorSpec {
  id: string
  /** Unit/service identity; never used to infer training or objective membership. */
  role: TownRole
  unitKind?: TownUnitKind
  duty: TownDuty
  mounted: boolean
  training: boolean
  defenseGroup?: TownDefenseGroupId
  assaultObjective: boolean
  patrolId?: TownPatrolId
  /** Permanent Captain identity, independent of the runtime acting leader. */
  patrolLeader?: boolean
  gateId?: TownGateId
  /** Permanent Town pair identity; never inferred from resident array order. */
  eagle?: { riderId: string; mountId: string; homePadId: string; cruiseAltitude: number; home: { x: number; z: number; yaw: number } }
  tier: 2 | 3 | 4
  garrison?: TownGarrisonStation
  y?: number
  x: number
  z: number
  index: number
  yaw?: number
}
export function townMilitaryEquipment(faction: CharacterFaction, actor: TownRole | TownActorSpec) {
  const role = typeof actor === 'string' ? actor : actor.role
  const kinds: Partial<Record<TownRole, TownUnitKind>> = {
    melee_cavalry: 'sword_cavalry', lancer_cavalry: 'lancer', ranged_cavalry: 'horse_archer',
    melee_infantry: 'melee', spearman_infantry: 'spearman', ranged_infantry: 'ranged', archer_infantry: 'archer',
    captain: 'sword_cavalry', commander: 'sword_cavalry', deployment: 'melee',
  }
  const unitKind = role === 'hr-officer' || role === 'commander' ? 'sword_cavalry' : typeof actor === 'string' ? kinds[role] : actor.unitKind
  const kind = unitKind === 'melee' || !unitKind ? faction === 'roman' ? 'heavy_infantry' : 'berserker'
    : unitKind === 'ranged' ? faction === 'roman' ? 'javelin_infantry' : 'archer' : unitKind
  // The deployment officer is a T5 heavy cavalry commander; its resident record stays an infantry-squad member.
  const presetId = (role === 'deployment' ? `${faction}_heavy_cavalry` : `${faction}_${kind}`) as UnitPresetId
  const patrolCaptain = typeof actor !== 'string' && actor.duty === 'patrol' && actor.patrolLeader
  const rangerGuard = typeof actor !== 'string' && (actor.duty === 'eagle_garrison' || actor.duty === 'watchtower_guard')
  const tier = rangerGuard || role === 'captain' || role === 'commander' || role === 'hr-officer' || role === 'deployment' || patrolCaptain ? 3 : TOWN_RULES.garrisonTier
  const level: 1 | 2 | 3 | 4 = rangerGuard || role === 'captain' || role === 'commander' || role === 'hr-officer' || role === 'deployment' || patrolCaptain ? 4 : tier
  const base = UNIT_PRESETS[presetId].tierLoadouts[tier]
  // Town owns mount placement; only standard hero equipment comes from the T4 catalog.
  // Eagle and watchtower guards fight as T4 rangers. Their xongkoro is a separate mount, not this loadout.
  return { presetId, tier: rangerGuard ? 4 as const : tier, level, loadout: rangerGuard
    ? { ...resolveT4UnitLoadout(`${faction}_archer`), mountId: null }
    : role === 'deployment' ? resolveT5UnitLoadout(presetId) : level === 4
    ? { ...(role === 'commander' ? careerCommanderLoadout(faction) : resolveT4UnitLoadout(presetId)), mountId: base.mountId } : { ...base } }
}
/** Native-token baseline of the deployment officer: the T4 officer weapon and shield its saved tokens were issued as, plus its
 * class mount. Weapon and shield tokens never change identity, so old and new saves share one catalogue; the T5 class kit is
 * applied over untouched default weapon/shield slots at resolution. */
export function townDeploymentTokenLoadout(faction: CharacterFaction): UnitLoadout {
  return { ...resolveT4UnitLoadout(faction === 'roman' ? 'roman_heavy_infantry' : 'viking_berserker'),
    mountId: resolveT5UnitLoadout(`${faction}_heavy_cavalry`).mountId }
}
export const TOWN_SITES = {
  /** Civic hall faces the open plaza, clear of the four main roads. */
  hall: TOWN_CENTER,
  weapons: { x: -6, z: -17, yaw: Math.PI / 2 },
  stable: { x: -5, z: -39, yaw: Math.PI / 2 },
  /** Training entrance/refit anchor; the former Barracks building is removed. */
  barracks: { x: 33, z: 16, yaw: -Math.PI / 2 },
} as const
export function townSitePoint(site: keyof typeof TOWN_SITES, side: number, forward: number) {
  const { x, z, yaw } = TOWN_SITES[site]
  return { x: x + Math.cos(yaw) * side + Math.sin(yaw) * forward, z: z - Math.sin(yaw) * side + Math.cos(yaw) * forward, yaw }
}
export function townPlayerEntryPoint() {
  const point = townSitePoint('hall', 8, 24)
  return { ...point, yaw: Math.PI }
}
/** Fixed mounted refit slots beside the training entrance, separate from Patrol startup formations. */
export function townPatrolRefitPoint(actor: Pick<TownActorSpec, 'patrolId' | 'index'>) {
  const slot = (actor.patrolId === 'B' ? 20 : 0) + actor.index
  return townSitePoint('barracks', 22 + Math.floor(slot / 8) * 4.5, -(slot % 8) * 4.5)
}
/** Authored resident identity and initial pose, before daily garrison/home placement.
 * Membership-only policies use this same source without allocating unrelated stations. */
export function townAuthoredRoster(): TownActorSpec[] {
  const result: TownActorSpec[] = []
  // Preserve the original IDs even where mounted training slots become infantry.
  const infantry = [
    ['melee_cavalry', 'melee_infantry', 'melee', 5, 35, -38, 'E'],
    ['lancer_cavalry', 'spearman_infantry', 'spearman', 5, 35, -31, 'E'],
    ['ranged_cavalry', 'ranged_infantry', 'ranged', 10, 62, -38, 'F'],
    ['ranged_infantry', 'ranged_infantry', 'ranged', 20, 40, 8, 'C'],
    ['melee_infantry', 'melee_infantry', 'melee', 10, 62, 8, 'A'],
    ['spearman_infantry', 'spearman_infantry', 'spearman', 10, 62, 26, 'B'],
  ] as const
  for (const [idPrefix, role, unitKind, count, x, z, group] of infantry) for (let i = 0; i < count; i++) result.push({
    id: `${idPrefix}-${i}`, role, unitKind, index: i, x: x + i % 5 * 4, z: z + Math.floor(i / 5) * 7,
    duty: 'training', mounted: false, training: true, tier: 2,
    defenseGroup: group === 'C' && i >= 10 ? 'D' : group, assaultObjective: true,
  })
  for (const [role, unitKind, x] of [['melee_cavalry', 'sword_cavalry', 35], ['lancer_cavalry', 'lancer', 70], ['ranged_cavalry', 'horse_archer', 105]] as const) {
    for (let i = 0; i < 20; i++) result.push({
      id: `cavalry-training:${role}:${i}`, role, unitKind, index: i, x: x + i % 5 * 6, z: -90 + Math.floor(i / 5) * 8,
      duty: 'training', mounted: true, training: true, tier: 2, assaultObjective: false,
    })
  }
  for (const gate of TOWN_GATES) for (let i = 0; i < 10; i++) {
    const role = i < 4 ? 'melee_infantry' : i < 7 ? 'spearman_infantry' : 'archer_infantry'
    result.push({
      id: `gate:${gate.id}:${i}`, role, unitKind: i < 4 ? 'melee' : i < 7 ? 'spearman' : 'archer', index: i,
      ...townGatePoint(gate, (i % 2 ? 1 : -1) * (11 + Math.floor(i / 2) % 3 * 3), 5 + Math.floor(i / 6) * 4),
      duty: 'gate_guard', gateId: gate.id, mounted: false, training: false, tier: 2, assaultObjective: false,
    })
  }
  for (const [role, site, side, forward] of [['captain', 'hall', -8, 20], ['deployment', 'hall', 8, 20], ['merchant', 'weapons', 0, 7.5], ['ranger', 'stable', 3, 8], ['cat', 'stable', -3, 8]] as const) result.push({
    id: role, role, index: 0, ...townSitePoint(site, side, forward), duty: 'service', mounted: role === 'captain', training: false,
    ...(role === 'captain' ? { unitKind: 'sword_cavalry' as const } : role === 'deployment' ? { unitKind: 'melee' as const } : {}),
    tier: role === 'captain' || role === 'ranger' || role === 'deployment' ? 4 : 2,
    assaultObjective: role === 'captain' || role === 'deployment' || role === 'ranger',
  })
  for (const patrolId of ['A', 'B'] as const) {
    const muster = townSitePoint('barracks', patrolId === 'A' ? 46 : 66, patrolId === 'A' ? -43 : 35)
    const yaw = patrolId === 'A' ? Math.PI / 2 : -Math.PI / 2
    for (let i = -1; i < 19; i++) {
      const offset = i < 0 ? { x: 0, z: 0 } : followLocalOffset(i, true)
      result.push({
        id: `town-patrol:${patrolId.toLowerCase()}:${i < 0 ? 'captain' : i}`,
        role: 'melee_cavalry', unitKind: 'sword_cavalry', duty: 'patrol', patrolId, patrolLeader: i < 0,
        mounted: true, training: false, tier: i < 0 ? 4 : 2, index: i + 1,
        assaultObjective: false,
        x: muster.x + Math.cos(yaw) * offset.x + Math.sin(yaw) * offset.z,
        z: muster.z - Math.sin(yaw) * offset.x + Math.cos(yaw) * offset.z, yaw,
      })
    }
  }
  result.push(...townEagleRoster(), ...townWatchtowerGuardRoster())
  return result
}
/** Fixed civilian residents placed by townRoster(); their IDs are `civilian-0` … `civilian-19`. */
const TOWN_CIVILIAN_COUNT = 20

export function townRoster(): TownActorSpec[] {
  const result = townAuthoredRoster()
  // Civilians retain their original position before the authored service residents.
  const civilianStart = result.findIndex(actor => actor.duty === 'service')
  assignTownGarrison(result)
  const occupied = result.flatMap<{ x: number; z: number }>(a => a.garrison?.groundFallback ? [a.garrison, a.garrison.groundFallback] : [a.garrison ?? a])
  const civilians: TownActorSpec[] = []
  // Allocate once against final garrison stations; retain the original roster ordering.
  for (let i = 0; i < TOWN_CIVILIAN_COUNT; i++) {
    const home = civilianHomeAnchor(i, occupied)
    const civilian: TownActorSpec = { id: 'civilian-' + i, role: 'civilian', index: i, x: home.x, y: home.y, z: home.z,
      duty: 'civilian', mounted: false, training: false, tier: 2, assaultObjective: false }
    civilians.push(civilian); occupied.push(civilian)
  }
  result.splice(civilianStart, 0, ...civilians)
  return result
}
type TownRosterIdentity = Readonly<Pick<TownActorSpec, 'id' | 'role'>>
let rosterIdentity: readonly TownRosterIdentity[] | undefined
/** IDs and roles only. They come from the authored roster and fixed civilian slots, never from
 * placement, so save validation and mission catalogs share one result instead of re-placing the Town. */
export function townRosterIdentity(): readonly TownRosterIdentity[] {
  if (rosterIdentity) return rosterIdentity
  // Same order as townRoster(): the fixed civilian slots sit before the authored service residents.
  const authored = townAuthoredRoster(), civilianStart = authored.findIndex(actor => actor.duty === 'service')
  const identity: TownRosterIdentity[] = authored.map(({ id, role }) => Object.freeze({ id, role }))
  identity.splice(civilianStart, 0, ...Array.from({ length: TOWN_CIVILIAN_COUNT },
    (_, i) => Object.freeze({ id: 'civilian-' + i, role: 'civilian' as const })))
  return rosterIdentity = Object.freeze(identity)
}
export function townAssaultObjectiveRoster(roster = townRoster()): TownActorSpec[] { return roster.filter(actor => isTownMilitary(actor) || actor.role === 'ranger' || actor.role === 'eagle-trainer') }
/** Catalogs use authored natives; live boards pass the same residents as acceptance,
 * including any service defenders added by the built Town. Player is counted once. */
export function townDefenseForceCounts(roster: readonly TownActorSpec[] = townAuthoredRoster(), additionalDefenderIds: readonly string[] = []) {
  const friendlySoldiers = new Set([...townAssaultObjectiveRoster([...roster]).map(actor => actor.id), ...additionalDefenderIds]).size
  return { friendlySoldiers, friendlyCombatants: friendlySoldiers + 1 }
}
/** Captain's fixed T2 training residents. Selection never draws from officers, gates or Patrols. */
export function townCommandSquadRoster(faction: CharacterFaction, roster: readonly TownActorSpec[] = townRoster()): TownActorSpec[] {
  const ids = [
    ...Array.from({ length: 5 }, (_, i) => `cavalry-training:melee_cavalry:${i}`),
    ...Array.from({ length: 5 }, (_, i) => `cavalry-training:lancer_cavalry:${i}`),
    ...Array.from({ length: 4 }, (_, i) => `cavalry-training:ranged_cavalry:${i}`),
    ...Array.from({ length: 8 }, (_, i) => `ranged_infantry-${i}`),
    ...Array.from({ length: 4 }, (_, i) => `melee_infantry-${i}`),
    ...Array.from({ length: 4 }, (_, i) => `spearman_infantry-${i}`),
  ]
  const actors = new Map(roster.map(actor => [actor.id, actor]))
  return ids.flatMap(id => {
    const actor = actors.get(id)
    if (!actor || actor.duty !== 'training' || actor.tier !== 2) return []
    if (actor.id.startsWith('ranged_infantry-')) {
      const archer = faction === 'viking' || actor.index < 4
      return [{ ...actor, role: archer ? 'archer_infantry' as const : 'ranged_infantry' as const,
        unitKind: archer ? 'archer' as const : 'ranged' as const }]
    }
    return [{ ...actor }]
  })
}

/** Render the whole existing population with the Captain roster's faction-native equipment. */
export function withTownCommandSquadRoster(faction: CharacterFaction, roster: readonly TownActorSpec[]): TownActorSpec[] {
  const command = new Map(townCommandSquadRoster(faction, roster).map(actor => [actor.id, actor]))
  return roster.map(actor => command.get(actor.id) ?? actor)
}
export function isCivilian(role: TownRole): boolean { return role === 'civilian' || role === 'merchant' }
export function isTownMilitary(actor: TownActorSpec): boolean { return Boolean(actor.unitKind) }
export type TownResult = 'player_defeated' | 'town_defeated'
export class TownEvent {
  /** Stable resident identities only; mounts and temporary combatants are not objectives. */
  readonly allActors = new Map<string, { dead: boolean }>()
  readonly actors = new Map<string, { dead: boolean }>()
  private readonly expectedIds: Set<string>
  private readonly requiredIds: Set<string>
  private readonly additionalResidentIds = new Set<string>()
  private excludedActorIds: ReadonlySet<string> = new Set()
  hostile = false
  registrationComplete = false
  constructor(objectiveRoster: readonly (Pick<TownActorSpec, 'id'> & Partial<Pick<TownActorSpec, 'eagle'>>)[]) {
    this.expectedIds = new Set(objectiveRoster.map(actor => actor.id))
    if (!this.expectedIds.size || this.expectedIds.size !== objectiveRoster.length) throw new Error('Invalid town objective roster')
    // Keep every resident registered for casualties; native Eagle riders never gate defection.
    this.requiredIds = townAssaultRequiredActorIds(objectiveRoster, [...this.expectedIds])
  }
  register(id: string, actor: { dead: boolean }): void {
    if (this.allActors.has(id)) throw new Error('Duplicate town actor: ' + id)
    this.allActors.set(id, actor)
    if (this.expectedIds.has(id)) this.actors.set(id, actor)
  }
  /** Admit a materialized normal-Town resident after an in-place formal mission return.
   * Pending/failed spawns never alter the completed population contract. */
  registerAdditionalResident(id: string, actor: { dead: boolean }): void {
    if (this.expectedIds.has(id)) throw new Error('Duplicate town objective resident: ' + id)
    this.register(id, actor)
    this.expectedIds.add(id)
    this.requiredIds.add(id)
    this.additionalResidentIds.add(id)
    this.actors.set(id, actor)
  }
  /** Roll back only dynamically admitted residents, never the original formal roster. */
  unregisterAdditionalResident(id: string): void {
    if (!this.additionalResidentIds.delete(id)) return
    this.expectedIds.delete(id)
    this.requiredIds.delete(id)
    this.allActors.delete(id)
    this.actors.delete(id)
  }
  complete(): void {
    const missing = [...this.expectedIds].filter(id => !this.actors.has(id))
    if (missing.length) throw new Error('Town objective roster incomplete: ' + missing.join(', '))
    this.registrationComplete = true
  }
  /** Saved event-start authority IDs are the exclusion contract, independent of current rank or faction. */
  excludeAuthorizedActors(actorIds: readonly string[]): void {
    this.excludedActorIds = new Set(actorIds.filter(id => this.expectedIds.has(id)))
  }
  evaluate(playerDead: boolean): TownResult | null {
    if (!this.hostile) return null
    if (playerDead) return 'player_defeated'
    return this.registrationComplete && [...this.requiredIds].every(id => this.excludedActorIds.has(id) || this.actors.get(id)?.dead === true) ? 'town_defeated' : null
  }
}
/** Defer only presentation/transition; preserve the native first outcome across race reloads. */
export function deferTownResult(current: CareerProfile, result: TownResult): CareerProfile {
  const profile = cloneCareerProfile(current)
  if (profile.activeRace && profile.townEvent?.state === 'hostile' && !profile.townEvent.pendingResult) profile.townEvent.pendingResult = result
  return profile
}
export function settleTown(current: CareerProfile, id: string, result: TownResult): CareerProfile {
  const profile = cloneCareerProfile(current)
  if (profile.townEvent?.id !== id || profile.townEvent.state !== 'hostile') return profile
  result = profile.townEvent.pendingResult ?? result
  const penalty = result === 'player_defeated' ? Math.min(profile.availableMerit, TOWN_RULES.deathPenalty) : 0
  profile.availableMerit -= penalty
  if (result === 'town_defeated') { profile.faction = profile.faction === 'roman' ? 'viking' : 'roman'; profile.rank = 'recruit'; profile.eliteClass = null; delete profile.unlockedCareerClasses; delete profile.t4Specialization; delete profile.unlockedT4Classes; profile.enlistmentMeritBase = profile.totalMerit; delete profile.activeMission; delete profile.townCommandSquad }
  profile.townEvent = { id, state: 'settled', result, penalty }
  return profile
}
export const STARTER_WEAPONS = ['gladius_rusty', 'viking_axe_t1', 'hunting_spear', 'wooden_shortbow', 'pilum_basic'] as const
export function grantStarter(current: CareerProfile, weapon: string): CareerProfile {
  if (current.starterWeaponId || !STARTER_WEAPONS.includes(weapon as typeof STARTER_WEAPONS[number])) return current
  const profile = cloneCareerProfile(current); profile.starterWeaponId = weapon
  addCareerItem(profile, weapon, 1)
  profile.equipment = { ...profile.equipment, [WEAPONS[weapon].type === 'ranged' ? 'ranged' : 'melee']: weapon }
  if (WEAPONS[weapon].type === 'ranged') profile.equipment.shield = null
  else profile.meleeSelectionOrigin = 'starter'
  return profile
}
export function careerTownWeapon(profile: CareerProfile): string {
  const id = profile.equipment?.melee
  return id && WEAPONS[id]?.type === 'melee' && isTownShopWeapon(id) && canAllocateCareerItemToPlayer(profile, id) ? id : ''
}
export type TownProduct = CareerShopProduct
// Ranger Bow remains the same ranged shop item; melee uses normal equipment.
export function isTownShopWeapon(id: string): boolean {
  return Boolean(WEAPONS[id])
}
export const TOWN_PRODUCTS = CAREER_SHOP_PRODUCTS
export function townShopProducts(serviceId: string): TownProduct[] {
  if (serviceId === 'eagle-trainer') return TOWN_PRODUCTS.filter(item => item.id === 'xongkoro')
  return TOWN_PRODUCTS.filter(item => item.id !== 'xongkoro' && (item.category === 'mount') === (serviceId !== 'merchant'))
}
/** Counting word for a shop product, used only for display. */
export function townProductUnit(item: Pick<TownProduct, 'id' | 'category'>): string {
  return item.category === 'mount' ? item.id === 'horse' || item.id === 'armored-horse' ? '匹' : '隻' : item.category === 'armor' ? '面' : '件'
}
/** "持有 / 未分配" line shared by the shop and the town equipment lists. */
export function townHoldingText(profile: CareerProfile, item: Pick<TownProduct, 'id' | 'category'>): string {
  const unit = townProductUnit(item)
  return `持有：${careerItemTotal(profile, item.id)} ${unit}｜未分配：${availableCareerItem(profile, item.id)} ${unit}`
}
export function productStatus(profile: CareerProfile, item: TownProduct): string {
  if (!isCareerShopItemUseUnlocked(profile, item.id)) return '軍階未解鎖'
  return profile.availableMerit < item.price ? '餘額不足・可使用' : '可購買・可使用'
}
export function townCampaignTarget(faction: CharacterFaction) { return { defenderFaction: faction, stageId: 1 as const } }
export function updateRangerMount(ranger: Pick<NPC, 'dead' | 'mount' | 'mountVehicle' | 'dismountFromMount'>, cat: Mount, distance: number): 'foot' | 'approach' | 'mounted' {
  if (ranger.dead || cat.dead) { if (ranger.mount) ranger.dismountFromMount(); return 'foot' }
  if (ranger.mount === cat) return 'mounted'
  if (distance > 2) return 'approach'
  ranger.mountVehicle(cat); return 'mounted'
}

export function townCaptainProfile(faction: CharacterFaction) { return T4_UNIT_PROFILES[faction === 'roman' ? 'roman_sword_cavalry' : 'viking_sword_cavalry'] }
export function stableHorsePositions(faction: CharacterFaction = 'roman') {
  const types = faction === 'viking'
    ? [MountType.SNOW_LEOPARD, MountType.ORANGE_CAT, MountType.WHITE_CAT, MountType.SERVAL, MountType.CARACAL]
    : [MountType.ORANGE_CAT, MountType.HORSE, MountType.ARMORED_HORSE, MountType.CORGI, MountType.BLACK_CAT]
  return Array.from({ length: TOWN_RULES.stableHorses }, (_, i) => ({ ...townSitePoint('stable', -5.2 + i * 2.6, 1), variant: (i % 3) as 0 | 1 | 2, type: types[i] })) }

export function isTownProductOwned(profile: CareerProfile, item: TownProduct): boolean {
  return item.id === 'horse' ? ownsCareerHorse(profile)
    : (item.category === 'weapon' ? profile.ownedWeapons : item.category === 'armor' ? profile.ownedArmors : profile.ownedMounts as string[]).includes(item.id)
}
/** Resolve mount purchases from the catalog and preserve legacy horse ownership. */
export function purchaseTownMount(profile: CareerProfile, productId: string, quantity = 1): CareerPurchaseResult {
  const item = TOWN_PRODUCTS.find(product => product.id === productId && product.category === 'mount')
  if (!item || !(PLAYER_MOUNT_IDS as readonly string[]).includes(item.id)) {
    return { profile: cloneCareerProfile(profile), purchased: false, spentMerit: 0, reason: 'invalid-id' }
  }
  const result = purchaseCareerContent(profile, {
    id: item.id, kind: 'mount', requiredTier: item.tier, cost: item.price, quantity,
  })
  if (result.purchased && !profile.selectedMountId) result.profile.selectedMountId = item.id as PlayerMountId
  return result
}

/** Compatibility entry point for the canonical military-horse product. */
export function purchaseTownHorse(profile: CareerProfile, id: string): CareerProfile | null {
  if (id !== 'horse') return null
  const result = purchaseTownMount(profile, id)
  return result.purchased ? result.profile : null
}

/** Resolve every purchase field from the catalog; callers supply only a product ID and quantity. */
export function purchaseTownEquipment(profile: CareerProfile, productId: string, quantity = 1): CareerPurchaseResult {
  const item = TOWN_PRODUCTS.find(product => product.id === productId && product.category !== 'mount')
  if (!item || item.category === 'mount') return { profile: cloneCareerProfile(profile), purchased: false, spentMerit: 0, reason: 'invalid-id' }
  return purchaseCareerContent(profile, {
    id: item.id, kind: item.category, requiredTier: item.tier, cost: item.price, quantity,
  })
}

export const TOWN_RESALE_PERCENT: Readonly<Record<CareerRank, number>> = {
  recruit: 50, soldier: 60, veteran: 70, captain: 80, commander: 90,
}

export function townResalePrice(profile: CareerProfile, productId: string): number {
  const item = TOWN_PRODUCTS.find(product => product.id === productId)
  return item ? Math.floor(item.price * TOWN_RESALE_PERCENT[profile.rank] / 100) : 0
}

export function townSaleStatus(profile: CareerProfile, productId: string): 'sellable' | 'invalid-id' | 'not-owned' | 'allocated' {
  const item = TOWN_PRODUCTS.find(product => product.id === productId)
  if (!item) return 'invalid-id'
  if (!isTownProductOwned(profile, item)) return 'not-owned'
  if (availableCareerItem(profile, productId) < 1) return 'allocated'
  return 'sellable'
}

/** Selling changes spendable merit and ownership only; rank never gates resale. */
export function sellTownProduct(current: CareerProfile, productId: string, quantity = 1) {
  const status = townSaleStatus(current, productId)
  const profile = cloneCareerProfile(current)
  if (status !== 'sellable') return { profile, sold: false, earnedMerit: 0, reason: status }
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > availableCareerItem(current, productId)) {
    return { profile, sold: false, earnedMerit: 0, reason: 'invalid-quantity' as const }
  }
  const item = TOWN_PRODUCTS.find(product => product.id === productId)!
  const earnedMerit = townResalePrice(current, productId) * quantity
  if (!Number.isSafeInteger(earnedMerit) || !Number.isSafeInteger(profile.availableMerit + earnedMerit)) {
    return { profile, sold: false, earnedMerit: 0, reason: 'invalid-quantity' as const }
  }
  profile.availableMerit += earnedMerit
  normalizeCareerInventory(profile)
  addCareerItem(profile, productId, -quantity)
  if (item.category === 'mount' && careerItemTotal(profile, productId) === 0) {
    const canonical = canonicalCareerMountId(productId as CareerMountId)
    if (profile.mountArmor?.[canonical] !== undefined) {
      delete profile.mountArmor[canonical]
      if (!Object.keys(profile.mountArmor).length) delete profile.mountArmor
    }
    const state = profile.activeMission?.mountState
    if (state) {
      for (const id of Object.keys(state.hp) as (keyof typeof state.hp)[]) {
        if (canonicalCareerMountId(id) === productId) delete state.hp[id]
      }
      if (state.armorImpact?.[canonical] !== undefined) {
        delete state.armorImpact[canonical]
        if (!Object.keys(state.armorImpact).length) delete state.armorImpact
      }
      state.unavailable = state.unavailable.filter(id => canonicalCareerMountId(id) !== productId)
    }
  }
  return { profile, sold: true, earnedMerit }
}

/** Stage every available copy of the selected products for a single shop save. */
export function sellTownProducts(current: CareerProfile, productIds: readonly string[]) {
  const ids = [...new Set(productIds)]
  const fail = (reason: string) => ({ profile: current, sold: false, soldCount: 0, earnedMerit: 0, reason })
  if (ids.some(id => !TOWN_PRODUCTS.some(item => item.id === id))) return fail('invalid-id')
  let profile = current, soldCount = 0, earnedMerit = 0
  for (const id of ids) {
    const quantity = availableCareerItem(profile, id)
    if (!quantity) continue
    const result = sellTownProduct(profile, id, quantity)
    if (!result.sold) return fail(result.reason!)
    profile = result.profile
    soldCount += quantity
    earnedMerit += result.earnedMerit
  }
  if (!soldCount) return fail('not-owned')
  return { profile, sold: true, soldCount, earnedMerit, reason: undefined }
}

export interface TownHeroProfile {
  visualAssetId: HeroAssetId
  combatProfileId: HeroCombatProfileId
  mountOverride: UnitLoadout['mountId']
  /** Display and identity tier; the resident's legacy NPC tier stays 4 for every hero. */
  characterTier: 4 | 5
  specialCombatProfile?: 'maki-ranger'
}
function townDeploymentHeroProfile(faction: CharacterFaction): TownHeroProfile {
  const presetId: UnitPresetId = `${faction}_heavy_cavalry`, { visualAssetId, combatProfileId } = getT5ProfileForPreset(presetId, faction)
  return { visualAssetId, combatProfileId, mountOverride: resolveT5UnitLoadout(presetId).mountId, characterTier: 5 }
}
/** Both Patrol leaders are the faction's heavy T4 class, riding the Captain's original mount. */
function townPatrolCaptainProfile(faction: CharacterFaction): TownHeroProfile {
  return { ...heavyT4Variant(townCaptainProfile(faction), faction), characterTier: 4 }
}
/** Town officers: the deployment officer is a T5 heavy cavalry commander, the Captain keeps the classic T4, and both Patrol
 * leaders are the heavy T4 class. Identity is explicit, never inferred from gear. */
export function townActorHeroProfile(faction: CharacterFaction, spec: TownActorSpec): TownHeroProfile | undefined {
  if (spec.role === 'deployment') return townDeploymentHeroProfile(faction)
  if (spec.role === 'captain' || spec.role === 'commander' || spec.role === 'hr-officer') return { ...townCaptainProfile(faction), characterTier: 4 }
  if (spec.duty === 'patrol' && spec.patrolLeader) return townPatrolCaptainProfile(faction)
  if (spec.duty === 'eagle_garrison' || spec.duty === 'watchtower_guard') {
    const profile = T4_UNIT_PROFILES[`${faction}_archer`]
    return { visualAssetId: profile.visualAssetId, combatProfileId: profile.combatProfileId,
      mountOverride: null, characterTier: 4, specialCombatProfile: 'maki-ranger' }
  }
  return undefined
}
/** Hero bodies and on-demand gear a Town must load before it spawns this faction's officers. */
export function townOfficerPreload(faction: CharacterFaction): { heroAssets: HeroAssetId[]; equipmentIds: string[] } {
  const { meleeWeaponId, shieldId } = resolveT5UnitLoadout(`${faction}_heavy_cavalry`)
  const ranger = T4_UNIT_PROFILES[`${faction}_archer`]
  const heavy = HEAVY_T4_HERO[faction]
  const hallShield = faction === 'roman' ? 'centurion_aquila_shield_t4' : 'viking_dragonward_shield_t4'
  return { heroAssets: [townDeploymentHeroProfile(faction).visualAssetId, townPatrolCaptainProfile(faction).visualAssetId, ranger.visualAssetId, heavy.visualAssetId],
    equipmentIds: [meleeWeaponId, shieldId, defaultRangerMeleeWeaponId(faction), T4_RANGER_BOW_RANGED_ID, hallShield, 'spear_t4'].filter((id): id is string => Boolean(id)) }
}

