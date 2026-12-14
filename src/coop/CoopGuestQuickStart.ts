/**
 * A co-op guest without a Career save picks how it starts: faction, full Commander, every Tier 5 item and
 * every mount in the pack, and a private squad. The choice lives in this tab's session only; the character it
 * builds plays in the host's scenes and is never written to any save.
 */
import { PLAYER_MOUNT_IDS } from '../battle/BattleConfig'
import { addCareerItem, careerItemTotal, normalizeCareerInventory } from '../career/CareerInventory'
import { PERSONAL_SQUAD_LIMIT, type CareerPersonalSquadMember } from '../career/CareerPersonalSquad'
import { CAREER_RANK_THRESHOLDS, createCareerProfile, promoteCareer, type CareerProfile } from '../career/CareerProfile'
import { CAREER_STORAGE_KEY, CareerProfileStore } from '../career/CareerProfileStore'
import {
  heavyCavalryRecruitmentChoice, PERSONAL_RECRUITMENT_ROLES, resolvePersonalRecruitment,
  type PersonalRecruitmentChoice, type PersonalRecruitmentRole,
} from '../career/CareerRecruitmentCatalog'
import type { CharacterTier } from '../combat/CharacterIdentity'
import { ARMORS } from '../rpg/ArmorDatabase'
import { createDefaultSkillState, MAX_SKILL_LEVEL } from '../rpg/SkillManager'
import { WEAPONS } from '../rpg/WeaponDatabase'
import type { CharacterFaction } from '../world/CharacterVisuals'

/** Session key of the guest's choice; the co-op launch keeps it while it swaps the page's session for the host's. */
export const COOP_GUEST_QUICK_START_KEY = 'sagaburst_coop_guest_quick_start'
/** Session key of the character built from that choice, as Career bytes: Town services and awards write it like a save. */
export const COOP_GUEST_SESSION_CAREER_KEY = 'sagaburst_coop_guest_career'

export interface CoopGuestSquadChoice {
  tier: CharacterTier
  /** Ignored for Heavy Cavalry, which always fights with the lance. */
  role: PersonalRecruitmentRole
  heavyCavalry: boolean
  count: number
}

export interface CoopGuestQuickStart {
  version: 1
  faction: CharacterFaction
  /** Appointed Commander with every class of the faction unlocked and every skill at its cap. */
  maxLevel: boolean
  /** One of the strongest item of every weapon kind and of shields, in the pack (a sword or axe and the faction shield equipped). */
  bestGear: boolean
  /** One of every mount in the pack. */
  allMounts: boolean
  squad: CoopGuestSquadChoice | null
}

/** What a guest starts with when it picks nothing: the same fresh recruit as before this choice existed. */
export function recruitQuickStart(faction: CharacterFaction): CoopGuestQuickStart {
  return { version: 1, faction, maxLevel: false, bestGear: false, allMounts: false, squad: null }
}

/** The "everything" preset: Commander, all Tier 5 gear and mounts, a full squad of Tier 5 Heavy Cavalry. */
export function fullQuickStart(faction: CharacterFaction): CoopGuestQuickStart {
  return { version: 1, faction, maxLevel: true, bestGear: true, allMounts: true,
    squad: { tier: 5, role: 'spearman', heavyCavalry: true, count: PERSONAL_SQUAD_LIMIT } }
}

const TIERS: readonly CharacterTier[] = [1, 2, 3, 4, 5]
const T4_CLASSES = { roman: ['paladin', 'centurion'], viking: ['varangian', 'dragon-oathguard'] } as const
const T5_CLASSES = { roman: ['roman-commander', 'byzantine-cataphract'], viking: ['viking-commander', 'ironblood-warlord'] } as const

/** The hire this squad choice stands for; T4/T5 take the faction's default class unless they are Heavy Cavalry. */
export function quickStartRecruitmentChoice(faction: CharacterFaction, squad: CoopGuestSquadChoice): PersonalRecruitmentChoice {
  if (squad.heavyCavalry) return heavyCavalryRecruitmentChoice(faction, squad.tier)
  return { characterTier: squad.tier, recruitmentRole: squad.role,
    ...(squad.tier === 4 ? { heroArchetype: 'captain' as const } : squad.tier === 5 ? { heroArchetype: 'commander' as const } : {}) }
}

/** Validates a stored or submitted choice; null for anything that is not a complete current choice. */
export function parseCoopGuestQuickStart(value: unknown): CoopGuestQuickStart | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<CoopGuestQuickStart>
  if (v.version !== 1 || v.faction !== 'roman' && v.faction !== 'viking') return null
  if (typeof v.maxLevel !== 'boolean' || typeof v.bestGear !== 'boolean' || typeof v.allMounts !== 'boolean') return null
  let squad: CoopGuestSquadChoice | null = null
  if (v.squad !== null) {
    const s = v.squad as Partial<CoopGuestSquadChoice> | undefined
    if (!s || typeof s !== 'object' || !TIERS.includes(s.tier as CharacterTier) || typeof s.heavyCavalry !== 'boolean'
      || !(PERSONAL_RECRUITMENT_ROLES as readonly unknown[]).includes(s.role)
      || !Number.isSafeInteger(s.count) || s.count! < 1 || s.count! > PERSONAL_SQUAD_LIMIT) return null
    squad = { tier: s.tier as CharacterTier, role: s.role as PersonalRecruitmentRole, heavyCavalry: s.heavyCavalry, count: s.count! }
    if (!resolvePersonalRecruitment(v.faction, quickStartRecruitmentChoice(v.faction, squad))) return null
  }
  return { version: 1, faction: v.faction, maxLevel: v.maxLevel, bestGear: v.bestGear, allMounts: v.allMounts, squad }
}

/**
 * The strongest gear: within each weapon kind (lance, sword, axe, bow, javelin…) and among shields, every item of
 * that kind's highest tier. Read from the item catalogs, so a stronger item is picked up without edits here.
 */
export function strongestItemIds(): string[] {
  const kinds = new Map<string, { tier: number; ids: string[] }>()
  const add = (kind: string, id: string, tier: number): void => {
    const best = kinds.get(kind)
    if (!best || tier > best.tier) kinds.set(kind, { tier, ids: [id] })
    else if (tier === best.tier) best.ids.push(id)
  }
  for (const weapon of Object.values(WEAPONS)) add(`${weapon.type}:${weapon.combatKind}:${weapon.animationKind}`, weapon.id, weapon.tier)
  for (const armor of Object.values(ARMORS)) add(`armor:${armor.type}`, armor.id, armor.tier)
  return [...kinds.values()].flatMap(kind => kind.ids)
}

function ensureOwned(profile: CareerProfile, id: string): void {
  if (careerItemTotal(profile, id) < 1) addCareerItem(profile, id, 1)
}

/**
 * The guest's character for this choice. Everything it uses is real inventory, so Tab equipment and the
 * squad's gear behave exactly as in a Career save. Throws only if the catalogs stop agreeing with the choice.
 */
export function buildCoopGuestQuickStartProfile(choice: CoopGuestQuickStart): CareerProfile {
  const faction = choice.faction
  let profile = createCareerProfile(faction)
  if (choice.maxLevel) {
    profile.totalMerit = CAREER_RANK_THRESHOLDS.commander
    while (profile.rank !== 'commander') {
      const next = promoteCareer(profile)
      if (!next) throw new Error('Commander appointment refused')
      profile = next
    }
    profile.unlockedT4Classes = [...T4_CLASSES[faction]]
    profile.unlockedCareerClasses = [...T5_CLASSES[faction]]
    profile.skills = createDefaultSkillState()
    for (const skill of Object.values(profile.skills)) skill.level = MAX_SKILL_LEVEL
  }
  if (choice.bestGear) {
    for (const id of strongestItemIds()) ensureOwned(profile, id)
    const melee = faction === 'roman' ? 'sword_t5' : 'axe_t5'
    // A shield and a bow cannot be carried together: the faction shield goes on, the bow waits in the pack.
    profile.equipment = { melee, shield: faction === 'roman' ? 'commander_shield_t5' : 'viking_berserker_shield_t5' }
    profile.meleeSelectionOrigin = 'custom'
  }
  if (choice.allMounts) {
    for (const id of PLAYER_MOUNT_IDS) ensureOwned(profile, id)
    // Ridden out on the faction's Heavy Cavalry mount; the rest wait in the pack (Tab → mounts).
    profile.selectedMountId = faction === 'roman' ? 'armored-horse' : 'snow-leopard'
  }
  if (choice.squad) {
    const product = resolvePersonalRecruitment(faction, quickStartRecruitmentChoice(faction, choice.squad))
    if (!product) throw new Error('Invalid quick-start squad')
    const members: CareerPersonalSquadMember[] = Array.from({ length: choice.squad.count }, (_, index) => ({
      id: `personal:coop-guest-${index + 1}`, type: product.type, characterFaction: faction, characterTier: product.characterTier,
      ...(product.heroArchetype ? { heroArchetype: product.heroArchetype } : {}), ...(product.visualAssetId ? { visualAssetId: product.visualAssetId } : {}),
      recruitmentRole: product.recruitmentRole, ...(product.heavyCavalry ? { heavyCavalry: true as const } : {}),
      originalHirePrice: 0, equipment: { ...product.equipment },
    }))
    // Each member's gear is its own copy on top of whatever the guest keeps in the pack.
    for (const member of members) for (const id of Object.values(member.equipment)) if (id) addCareerItem(profile, id, 1)
    profile.personalSquad = { members }
  }
  normalizeCareerInventory(profile)
  return profile
}

/** The choice this tab made, or null when it has not chosen (or the stored value is not a current choice). */
export function readCoopGuestQuickStart(storage: Pick<Storage, 'getItem'>): CoopGuestQuickStart | null {
  try { return parseCoopGuestQuickStart(JSON.parse(storage.getItem(COOP_GUEST_QUICK_START_KEY) ?? 'null')) } catch { return null }
}

/** Keeps the choice for this tab, starting a new character; false when the session refuses the write (the guest stays on the picker). */
export function writeCoopGuestQuickStart(storage: Pick<Storage, 'setItem' | 'removeItem'>, choice: CoopGuestQuickStart): boolean {
  const valid = parseCoopGuestQuickStart(choice)
  if (!valid) return false
  try {
    storage.setItem(COOP_GUEST_QUICK_START_KEY, JSON.stringify(valid))
    storage.removeItem(COOP_GUEST_SESSION_CAREER_KEY)
    return true
  } catch { return false }
}

/**
 * The tab's co-op character seen as a Career save: `CareerProfileStore` reads and writes it under its usual key,
 * and the bytes live in one session entry. Nothing else of the session is visible through it.
 */
export function coopGuestSessionCareerStorage(session: Storage): Storage {
  const own = (key: string): boolean => key === CAREER_STORAGE_KEY
  return {
    get length() { return session.getItem(COOP_GUEST_SESSION_CAREER_KEY) === null ? 0 : 1 },
    key: index => index === 0 && session.getItem(COOP_GUEST_SESSION_CAREER_KEY) !== null ? CAREER_STORAGE_KEY : null,
    getItem: key => own(key) ? session.getItem(COOP_GUEST_SESSION_CAREER_KEY) : null,
    setItem: (key, value) => { if (!own(key)) throw new Error('Only the co-op character is stored here'); session.setItem(COOP_GUEST_SESSION_CAREER_KEY, value) },
    removeItem: key => { if (own(key)) session.removeItem(COOP_GUEST_SESSION_CAREER_KEY) },
    clear: () => session.removeItem(COOP_GUEST_SESSION_CAREER_KEY),
  }
}

/**
 * The tab's co-op character: as last saved this tab (purchases, merit and skills carry across scenes), else built
 * from the choice and saved. Null without a choice. A character the session cannot keep still plays, unsaved.
 */
export function loadCoopGuestSessionCareer(session: Storage): CareerProfile | null {
  const choice = readCoopGuestQuickStart(session)
  if (!choice) return null
  const store = new CareerProfileStore(coopGuestSessionCareerStorage(session))
  const kept = store.loadChecked().profile
  if (kept?.faction === choice.faction) return kept
  const built = buildCoopGuestQuickStartProfile(choice)
  store.save(built)
  return built
}

const MOUNT_NAMES: Partial<Record<string, string>> = { 'armored-horse': '重甲戰馬', 'snow-leopard': '雪豹' }
const ROLE_NAMES: Record<PersonalRecruitmentRole, string> = { archer: '弓兵', swordsman: '劍兵', javelin: '標槍兵', axeman: '斧兵', spearman: '槍兵' }
const SQUAD_TIER_NAMES: Record<CharacterTier, string> = { 1: '新兵', 2: '士兵', 3: '老兵', 4: '隊長', 5: '統帥（最強）' }

/** Every civilization's strongest gear goes in the pack; only what is worn at the start follows the faction. */
function bestGearLine(roman: boolean): string {
  const ids = strongestItemIds()
  const tier = (id: string): number => (WEAPONS[id] ?? ARMORS[id])?.tier ?? 0
  const lower = ids.filter(id => tier(id) < 5).map(id => `T${tier(id)} ${(WEAPONS[id] ?? ARMORS[id])!.name.split(' ')[0]}`)
  return `不分文明，T5 武器與盾牌全部 ${ids.length - lower.length} 件${lower.length ? `，加上沒有 T5 的${lower.join('、')}` : ''}；先裝上${roman ? '帝國終誓與月桂聖壁' : '戰貓裂爪斧與戰貓怒嚎盾'}`
}

/** One line per part of the start, for the guest's roster card. */
export function describeCoopGuestQuickStart(choice: CoopGuestQuickStart): { label: string; value: string }[] {
  const roman = choice.faction === 'roman'
  const squad = choice.squad
  const kit = squad?.heavyCavalry ? resolvePersonalRecruitment(choice.faction, quickStartRecruitmentChoice(choice.faction, squad))?.equipment : undefined
  return [
    { label: '身分', value: `${roman ? '羅馬' : '維京'} · ${choice.maxLevel ? '指揮官 · 技能全滿' : '新兵 · 技能從頭練'}` },
    { label: '背包裝備', value: choice.bestGear ? bestGearLine(roman) : '沒有' },
    { label: '背包坐騎', value: choice.allMounts ? `全部 ${PLAYER_MOUNT_IDS.length} 種，騎著${roman ? '重甲戰馬' : '雪豹'}出發` : '沒有' },
    { label: '私兵', value: !squad ? '沒有'
      : `${squad.count} 名 T${squad.tier}${squad.tier === 5 ? '（最強）' : ''} ${squad.heavyCavalry ? `重騎兵（${kit?.mount ? MOUNT_NAMES[kit.mount] ?? '戰馬' : '戰馬'}・騎槍・盾）` : `${SQUAD_TIER_NAMES[squad.tier]}・${ROLE_NAMES[squad.role]}`}` },
  ]
}
