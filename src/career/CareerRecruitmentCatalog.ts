import { characterIdentityMaxHp,resolveCharacterIdentity,type CharacterIdentity,type CharacterTier,type HeroArchetype } from '../combat/CharacterIdentity'
import { careerHeroClasses,heroClassLabel } from './CareerHeroClasses'
import type { PersonalEquipment } from './CareerInventory'
import { PLAYER_MOUNT_IDS, type PlayerMountId } from '../battle/BattleConfig'
import { resolveUnitLoadout, type UnitLoadout, type UnitPresetId } from '../battle/UnitPresetCatalog'
import { resolveT4UnitLoadout } from '../battle/T4HeroCatalog'
import { resolveT5UnitLoadout } from '../battle/T5HeroCatalog'
import type { PersonalSquadMemberType } from './CareerPersonalSquad'

export const PERSONAL_RECRUITMENT_ROLES = ['archer', 'swordsman', 'javelin', 'axeman', 'spearman'] as const
export type PersonalRecruitmentRole = typeof PERSONAL_RECRUITMENT_ROLES[number]
/** Explicit serialized elite body of a Captain (T4) or Commander (T5); the faction's default class omits it. */
export type PersonalHeroVariantAssetId = 'roman-centurion-t4' | 'viking-heavy-hero-t4' | 'byzantine-cataphract-t5' | 'viking-heavy-hero-t5'
export interface PersonalRecruitmentChoice {
  characterTier: CharacterTier
  heroArchetype?: HeroArchetype
  /** Elite T4/T5 hero only, and only the one of the recruiting faction. Identity is never inferred from equipment. */
  visualAssetId?: PersonalHeroVariantAssetId
  recruitmentRole: PersonalRecruitmentRole
  /** Heavy Cavalry at any tier: the faction's Heavy Cavalry default kit; T4/T5 are always the elite heavy body. */
  heavyCavalry?: true
}
/** Heavy Cavalry fight with the lance, so a heavy hire is always recorded as a spearman. */
export const HEAVY_CAVALRY_RECRUITMENT_ROLE: PersonalRecruitmentRole = 'spearman'
export interface PersonalRecruitmentProduct extends PersonalRecruitmentChoice {
  characterFaction: CharacterIdentity['characterFaction']
  type: PersonalSquadMemberType
  price: number
  maxHp: number
  equipment: PersonalEquipment
}
export const PERSONAL_ROLE_NAMES: Record<PersonalRecruitmentRole, string> = {
  archer: '弓兵', swordsman: '劍兵', javelin: '標槍兵', axeman: '斧兵', spearman: '槍兵',
}
const PRICES: Record<CharacterTier, number> = { 1: 100, 2: 200, 3: 300, 4: 500, 5: 2000 }
/** Elite T5 private-soldier price (Byzantine Cataphract / Ironblood Warlord); unrelated to the player's class unlock prices. */
export const ELITE_T5_RECRUIT_PRICE = 3000
export const BYZANTINE_RECRUIT_PRICE = ELITE_T5_RECRUIT_PRICE
/** The only elite variant a faction may recruit at a hero tier; the T4 variant keeps the ordinary T4 price. */
export function personalHeroVariantFor(faction: CharacterIdentity['characterFaction'], tier: 4 | 5): PersonalHeroVariantAssetId {
  return careerHeroClasses(faction, tier)[1].visualAssetId as PersonalHeroVariantAssetId
}

/** Only recruitment owns these grants. Mission loadouts and saved equipment never use this table. */
export function resolvePersonalRecruitment(faction: CharacterIdentity['characterFaction'], choice: PersonalRecruitmentChoice): PersonalRecruitmentProduct | undefined {
  if (faction !== 'roman' && faction !== 'viking' || !choice || ![1, 2, 3, 4, 5].includes(choice.characterTier)
    || !(PERSONAL_RECRUITMENT_ROLES as readonly string[]).includes(choice.recruitmentRole)) return undefined
  if (choice.heavyCavalry) return resolveHeavyCavalryRecruitment(faction, choice)
  const { characterTier, heroArchetype, recruitmentRole, visualAssetId } = choice
  if (characterTier <= 3 ? heroArchetype !== undefined : characterTier === 4
    ? heroArchetype !== 'captain' && heroArchetype !== 'ranger' : heroArchetype !== 'commander') return undefined
  // An elite body is a Captain/Commander body of the recruiting faction; the Ranger has no second body.
  if (visualAssetId !== undefined && (characterTier < 4 || heroArchetype === 'ranger'
    || visualAssetId !== personalHeroVariantFor(faction, characterTier as 4 | 5))) return undefined
  const weaponTier = characterTier <= 3 ? 1 : 2
  const index = weaponTier - 1
  const sword = (faction === 'roman' ? ['gladius_rusty', 'gladius_standard'] : ['rusty_dagger', 'steel_sword'])[index]!
  const equipment: PersonalEquipment = { melee: sword, ranged: null, shield: null, mount: characterTier <= 3 ? null : 'horse' }
  switch (recruitmentRole) {
    case 'archer': equipment.ranged = ['wooden_shortbow', 'recurve_longbow'][index]!; break
    case 'javelin': equipment.ranged = ['pilum_basic', 'pilum_standard'][index]!; break
    case 'spearman': equipment.melee = ['hunting_spear', 'steel_lance'][index]!; break
    case 'axeman': equipment.melee = ['viking_axe_t1', 'viking_axe_t2'][index]!; break
  }
  if (recruitmentRole === 'swordsman' || recruitmentRole === 'axeman') equipment.shield = `${faction === 'roman' ? 'scutum' : 'round_shield'}_t${weaponTier}`
  const type = heroArchetype ?? 'soldier'
  const maxHp = characterIdentityMaxHp(resolveCharacterIdentity({ characterFaction: faction, characterTier, heroArchetype, visualAssetId }))
  return { characterFaction: faction, characterTier, ...(heroArchetype ? { heroArchetype } : {}), ...(visualAssetId ? { visualAssetId } : {}), recruitmentRole, type,
    price: visualAssetId && characterTier === 5 ? ELITE_T5_RECRUIT_PRICE : PRICES[characterTier], maxHp, equipment }
}

/** The faction's Heavy Cavalry default loadout for a tier, as personal equipment; null when it is not a valid hire kit. */
function heavyCavalryEquipment(faction: CharacterIdentity['characterFaction'], tier: CharacterTier): PersonalEquipment | null {
  const presetId: UnitPresetId = faction === 'roman' ? 'roman_heavy_cavalry' : 'viking_heavy_cavalry'
  const loadout: UnitLoadout = tier <= 3 ? resolveUnitLoadout(presetId, tier as 1 | 2 | 3)
    : tier === 4 ? resolveT4UnitLoadout(presetId) : resolveT5UnitLoadout(presetId)
  const mount = loadout.mountId
  if (!loadout.meleeWeaponId || !mount || !(PLAYER_MOUNT_IDS as readonly string[]).includes(mount)) return null
  return { melee: loadout.meleeWeaponId, ranged: loadout.rangedWeaponId ?? null, shield: loadout.shieldId ?? null, mount: mount as PlayerMountId }
}

/** Heavy Cavalry hire: T1-T3 soldiers, T4 elite Captain, T5 elite Commander, each with the faction's Heavy Cavalry kit. */
function resolveHeavyCavalryRecruitment(faction: CharacterIdentity['characterFaction'], choice: PersonalRecruitmentChoice): PersonalRecruitmentProduct | undefined {
  const { characterTier, heroArchetype, recruitmentRole, visualAssetId } = choice
  if (recruitmentRole !== HEAVY_CAVALRY_RECRUITMENT_ROLE) return undefined
  if (characterTier <= 3 ? heroArchetype !== undefined || visualAssetId !== undefined
    : heroArchetype !== (characterTier === 4 ? 'captain' : 'commander') || visualAssetId !== personalHeroVariantFor(faction, characterTier as 4 | 5)) return undefined
  const equipment = heavyCavalryEquipment(faction, characterTier)
  if (!equipment) return undefined
  const maxHp = characterIdentityMaxHp(resolveCharacterIdentity({ characterFaction: faction, characterTier, heroArchetype, visualAssetId }))
  return { characterFaction: faction, characterTier, ...(heroArchetype ? { heroArchetype } : {}), ...(visualAssetId ? { visualAssetId } : {}),
    recruitmentRole, heavyCavalry: true, type: heroArchetype ?? 'soldier',
    price: characterTier === 5 ? ELITE_T5_RECRUIT_PRICE : PRICES[characterTier], maxHp, equipment }
}

/** The complete Heavy Cavalry choice for a tier (role and elite body are fixed by the tier). */
export function heavyCavalryRecruitmentChoice(faction: CharacterIdentity['characterFaction'], characterTier: CharacterTier): PersonalRecruitmentChoice {
  return { characterTier, recruitmentRole: HEAVY_CAVALRY_RECRUITMENT_ROLE, heavyCavalry: true,
    ...(characterTier >= 4 ? { heroArchetype: characterTier === 4 ? 'captain' as const : 'commander' as const,
      visualAssetId: personalHeroVariantFor(faction, characterTier as 4 | 5) } : {}) }
}

/** Hero choices a faction's HR officer offers at a tier: its two classes, plus the Ranger at T4. Tiers 1-3 offer none. */
export interface PersonalHeroOption { key: string; label: string; heroArchetype: HeroArchetype; visualAssetId?: PersonalHeroVariantAssetId }
export function personalHeroOptions(faction: CharacterIdentity['characterFaction'], tier: CharacterTier): PersonalHeroOption[] {
  if (tier < 4) return []
  const [standard, elite] = careerHeroClasses(faction, tier as 4 | 5)
  return [
    { key: standard.heroArchetype, label: heroClassLabel(standard.combatProfileId), heroArchetype: standard.heroArchetype },
    { key: elite.visualAssetId, label: heroClassLabel(elite.combatProfileId), heroArchetype: elite.heroArchetype, visualAssetId: elite.visualAssetId as PersonalHeroVariantAssetId },
    ...(tier === 4 ? [{ key: 'ranger', label: '遊俠 Ranger', heroArchetype: 'ranger' as const }] : []),
  ]
}

/** Compatibility for callers of the old four-product API; all new hires still use the catalog. */
export function defaultPersonalRecruitmentChoice(type: PersonalSquadMemberType, faction: CharacterIdentity['characterFaction']): PersonalRecruitmentChoice {
  const recruitmentRole = type === 'ranger' ? 'archer' : faction === 'roman' ? 'swordsman' : 'axeman'
  return type === 'soldier' ? { characterTier: 2, recruitmentRole }
    : { characterTier: type === 'commander' ? 5 : 4, heroArchetype: type, recruitmentRole }
}
