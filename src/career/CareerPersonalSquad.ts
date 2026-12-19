import type { CharacterIdentity, CharacterTier, HeroArchetype } from '../combat/CharacterIdentity'
import { addCareerItem, normalizeCareerInventory, type PersonalEquipment } from './CareerInventory'
import { cloneCareerProfile, type CareerProfile } from './CareerProfile'
import { defaultPersonalRecruitmentChoice, resolvePersonalRecruitment, type PersonalHeroVariantAssetId, type PersonalRecruitmentChoice, type PersonalRecruitmentRole } from './CareerRecruitmentCatalog'
import { clonePersonalSkills, normalizePersonalSkills, planPersonalSkillUpgrade } from './PersonalSquadSkills'
import { SKILL_IDS, type SkillId, type SkillState } from '../rpg/SkillManager'

export const PERSONAL_SQUAD_LIMIT = 30
export type PersonalSquadMemberType = 'soldier' | 'captain' | 'ranger' | 'commander'
export interface CareerPersonalSquadMember {
  id: string; type: PersonalSquadMemberType; originalHirePrice: number; equipment: PersonalEquipment
  characterFaction: CharacterIdentity['characterFaction']
  characterTier: CharacterTier
  heroArchetype?: HeroArchetype
  recruitmentRole: PersonalRecruitmentRole
  /** Durable elite body (Centurion / Dragon Oathguard / Byzantine Cataphract / Ironblood Warlord); absent for the default classes. */
  visualAssetId?: PersonalHeroVariantAssetId
  /** Hired as Heavy Cavalry (`resolvePersonalRecruitment` heavy kit); fights as the faction's Heavy Cavalry while mounted. */
  heavyCavalry?: true
  /** The Player's seven combat skills (#630). Absent until the first settled XP; absent reads as all Lv.1. */
  skills?: SkillState
}
/** Live recruitment categories; prices and grants belong to the current catalog. */
export const PERSONAL_SQUAD_PRODUCTS = [
  { type: 'soldier', name: 'Sword / Axe Soldier' },
  { type: 'captain', name: 'T4 Captain' },
  { type: 'ranger', name: 'T4 Shadow Warden / Mounted Ranger' },
  { type: 'commander', name: 'T5 Commander' },
] as const
export function canRecruitPersonalSquad(profile: Pick<CareerProfile, 'rank'>, type?: PersonalSquadMemberType): boolean {
  return profile.rank === 'commander' || profile.rank === 'captain' && type !== 'commander'
}
export type RecruitmentFailure = 'rank-locked' | 'invalid-product' | 'insufficient-merit' | 'squad-full' | 'invalid-id' | 'save-failed'
export interface RecruitmentResult { profile: CareerProfile; recruited: boolean; recruitedCount: number; reason?: RecruitmentFailure }
/** Catalog-owned prices; ownership and currency are staged on a clone before one save. */
export function recruitPersonalSquadMember(current: CareerProfile, choice: PersonalRecruitmentChoice | PersonalSquadMemberType,
  save: (profile: CareerProfile) => boolean, createId: () => string = () => `personal:${crypto.randomUUID()}`): RecruitmentResult {
  return recruitPersonalSquadMembers(current, choice, 1, save, createId)
}
/** Hires `count` identical members as one transaction: either every hire and its full price are saved, or nothing changes. */
export function recruitPersonalSquadMembers(current: CareerProfile, choice: PersonalRecruitmentChoice | PersonalSquadMemberType, count: number,
  save: (profile: CareerProfile) => boolean, createId: () => string = () => `personal:${crypto.randomUUID()}`): RecruitmentResult {
  const fail = (reason: RecruitmentFailure): RecruitmentResult => ({ profile: current, recruited: false, recruitedCount: 0, reason })
  const input = typeof choice === 'string' && PERSONAL_SQUAD_PRODUCTS.some(item => item.type === choice)
    ? defaultPersonalRecruitmentChoice(choice, current.faction) : typeof choice === 'object' ? choice : undefined
  const product = input && resolvePersonalRecruitment(current.faction, input)
  if (!product || !Number.isSafeInteger(count) || count < 1) return fail('invalid-product')
  const type = product.type
  if (!canRecruitPersonalSquad(current, type)) return fail('rank-locked')
  const members = current.personalSquad?.members ?? []
  if (members.length + count > PERSONAL_SQUAD_LIMIT) return fail('squad-full')
  if (current.availableMerit < product.price * count) return fail('insufficient-merit')
  const ids = new Set(members.map(member => member.id)), hires: CareerPersonalSquadMember[] = []
  for (let i = 0; i < count; i++) {
    const id = createId()
    if (!/^personal:[A-Za-z0-9-]+$/.test(id) || ids.has(id)) return fail('invalid-id')
    ids.add(id)
    hires.push({ id, type, characterFaction: product.characterFaction, characterTier: product.characterTier,
      ...(product.heroArchetype ? { heroArchetype: product.heroArchetype } : {}), ...(product.visualAssetId ? { visualAssetId: product.visualAssetId } : {}), recruitmentRole: product.recruitmentRole,
      ...(product.heavyCavalry ? { heavyCavalry: true as const } : {}), originalHirePrice: product.price, equipment: { ...product.equipment } })
  }
  const next = cloneCareerProfile(current)
  normalizeCareerInventory(next)
  for (const hire of hires) for (const id of Object.values(hire.equipment)) if (id) addCareerItem(next, id, 1)
  next.availableMerit -= product.price * count
  next.personalSquad = { members: [...(next.personalSquad?.members ?? []), ...hires] }
  const key = `${next.faction}:hr-recruit-${type}`
  next.townDialogueSeen = [...new Set([...(next.townDialogueSeen ?? []), key])]
  try { if (!save(next)) return fail('save-failed') } catch { return fail('save-failed') }
  return { profile: next, recruited: true, recruitedCount: count }
}
export function parsePersonalSquad(value: unknown, _faction: CareerProfile['faction'] = 'roman'): { members: CareerPersonalSquadMember[] } | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || !Array.isArray((value as { members?: unknown }).members)) throw new Error('Invalid personal squad')
  const members = (value as { members: unknown[] }).members
  if (members.length > PERSONAL_SQUAD_LIMIT) throw new Error('Personal squad exceeds limit')
  const ids = new Set<string>()
  return { members: members.map(value => {
    const member = value as CareerPersonalSquadMember | null
    if (!member || typeof member.id !== 'string' || !/^personal:[A-Za-z0-9-]+$/.test(member.id)
      || ids.has(member.id) || !PERSONAL_SQUAD_PRODUCTS.some(item => item.type === member.type)) throw new Error('Invalid personal member')
    ids.add(member.id)
    const equipment = member.equipment
    if (equipment && (typeof equipment !== 'object' || Array.isArray(equipment))) throw new Error('Invalid equipment')
    const characterFaction = member.characterFaction
    if (characterFaction !== 'roman' && characterFaction !== 'viking') throw new Error('Invalid member faction')
    const { characterTier, heroArchetype, recruitmentRole } = member
    if (!characterTier || !recruitmentRole || !equipment
      || (['melee', 'ranged', 'shield', 'mount'] as const).some(slot => !Object.prototype.hasOwnProperty.call(equipment, slot)
        || equipment[slot] !== null && typeof equipment[slot] !== 'string')) throw new Error('Missing current recruitment identity')
    const visualAssetId = member.visualAssetId
    if (visualAssetId !== undefined && (member.characterTier === undefined || member.type !== 'commander' && member.type !== 'captain')) throw new Error('Invalid member hero variant')
    const heavyCavalry = member.heavyCavalry
    if (heavyCavalry !== undefined && heavyCavalry !== true) throw new Error('Invalid member heavy cavalry')
    const resolved = resolvePersonalRecruitment(characterFaction, { characterTier, heroArchetype, recruitmentRole,
      ...(visualAssetId ? { visualAssetId } : {}), ...(heavyCavalry ? { heavyCavalry } : {}) })
    if (!resolved || resolved.type !== member.type) throw new Error('Invalid member identity')
    const originalHirePrice = member.originalHirePrice
    if (originalHirePrice === undefined) throw new Error('Missing hire price')
    if (!Number.isSafeInteger(originalHirePrice) || originalHirePrice < 0) throw new Error('Invalid hire price')
    const skills = member.skills as unknown
    if (skills !== undefined && (!skills || typeof skills !== 'object' || Array.isArray(skills))) throw new Error('Invalid member skills')
    return { id: member.id, type: member.type, originalHirePrice, characterFaction, characterTier, ...(heroArchetype ? { heroArchetype } : {}), ...(visualAssetId ? { visualAssetId } : {}), recruitmentRole,
      ...(heavyCavalry ? { heavyCavalry } : {}), ...(skills ? { skills: normalizePersonalSkills(skills) } : {}),
      equipment: {
        melee: equipment.melee, ranged: equipment.ranged, shield: equipment.shield, mount: equipment.mount,
      } }
  }) }
}
export function personalSquadGreeting(profile: CareerProfile): string {
  switch (profile.rank) {
    case 'recruit': return '新兵？去兵營報到。\n這裡處理的是軍官自己的部隊，不是替你找同伴的地方。'
    case 'soldier': return '先學會跟著命令走，再來談帶人。\n等你真的有資格指揮自己的部隊，我們再談。'
    case 'veteran': return '你很能打，老兵。\n但能打，和能讓三十個人跟著你，是兩回事。\n等你晉升為隊長，再來找我。'
    case 'commander': return '指揮官，需要補充你的人嗎？'
    case 'captain': return profile.townDialogueSeen?.includes(`${profile.faction}:hr-unlocked`)
      ? '隊長，需要補充你的隊伍嗎？'
      : '隊長。你有資格建立自己的隨行隊伍了，最多三十人。\n他們不歸巡邏隊管，也不歸城防軍管，只聽你的命令。\n要用人時按 Q 叫他們「跟隨」；用完下令「收隊」，讓他們回這裡歇著，補人補給都找我。'
  }
}
export const PERSONAL_RECRUIT_DIALOGUE: Record<PersonalSquadMemberType, string> = {
  soldier: '人登記好了，歸你了。\n要用人時，按 Q 叫他們「跟隨」。',
  captain: '這不是普通士兵。\n他能獨立帶人，但現在，他聽你的命令。',
  ranger: '遊俠登記好了，裝備也領了。\n要用人時，按 Q 叫他們「跟隨」。',
  commander: '指揮官已經登記到你的隊伍。\n他有統率全軍的能力，現在由你下令。',
}

export interface PersonalSquadAuthority { readonly state: 'RESERVE' | 'DEPLOYING' | 'ACTIVE' | 'RETURNING' }
export type PersonalManagementFailure = 'rank-locked' | 'not-reserve' | 'missing-member' | 'invalid-item' | 'no-available-item' | 'last-weapon' | 'save-failed'
export function personalMemberRefund(profile: CareerProfile, member: CareerPersonalSquadMember): number {
  const price = member.originalHirePrice
  return Math.floor(price * (profile.rank === 'commander' ? .9 : profile.rank === 'captain' ? .8 : 0))
}
export function sellPersonalSquadMember(read: () => CareerProfile, authority: PersonalSquadAuthority, memberId: string,
  save: (profile: CareerProfile) => boolean) {
  const current = read()
  const fail = (reason: PersonalManagementFailure) => ({ sold: false, profile: current, refund: 0, reason })
  if (!canRecruitPersonalSquad(current)) return fail('rank-locked')
  if (authority.state !== 'RESERVE' || current.activeMission || current.activeOutpostMission) return fail('not-reserve')
  const member = current.personalSquad?.members.find(member => member.id === memberId)
  if (!member) return fail('missing-member')
  if (!member.equipment.melee && !member.equipment.ranged) return fail('last-weapon')
  const next = cloneCareerProfile(current)
  normalizeCareerInventory(next)
  const refund = personalMemberRefund(current, member)
  const equipment = next.personalSquad!.members.find(member => member.id === memberId)!.equipment!
  next.personalSquad!.members = next.personalSquad!.members.filter(member => member.id !== memberId)
  for (const id of Object.values(equipment)) if (id) addCareerItem(next, id, -1)
  next.availableMerit += refund
  try { if (!save(next)) return fail('save-failed') } catch { return fail('save-failed') }
  return { sold: true, profile: next, refund, reason: undefined }
}

export type PersonalSkillUpgradeFailure = Exclude<PersonalManagementFailure, 'invalid-item' | 'no-available-item' | 'last-weapon'> | 'not-ready' | 'insufficient-merit'
export interface PersonalSkillUpgradeRequest { memberId: string; skill?: SkillId }
/**
 * HR spends merit to turn banked XP into levels: reaching Lv.n costs n × 10, and levels chain while the bar allows.
 * `skill` absent upgrades every full skill of that member; several requests stage before one save ("全部升級").
 */
export function upgradePersonalSquadSkills(read: () => CareerProfile, authority: PersonalSquadAuthority,
  requests: readonly PersonalSkillUpgradeRequest[], save: (profile: CareerProfile) => boolean) {
  const current = read()
  const fail = (reason: PersonalSkillUpgradeFailure) => ({ upgraded: false, profile: current, levels: 0, cost: 0, reason })
  if (!canRecruitPersonalSquad(current)) return fail('rank-locked')
  if (authority.state !== 'RESERVE' || current.activeMission || current.activeOutpostMission) return fail('not-reserve')
  const next = cloneCareerProfile(current)
  let levels = 0, cost = 0
  for (const request of requests) {
    const member = next.personalSquad?.members.find(member => member.id === request.memberId)
    if (!member) return fail('missing-member')
    const skills = clonePersonalSkills(normalizePersonalSkills(member.skills))
    for (const id of request.skill ? [request.skill] : SKILL_IDS) {
      const plan = planPersonalSkillUpgrade(skills[id])
      skills[id] = plan.next; levels += plan.levels; cost += plan.cost
    }
    member.skills = skills
  }
  if (!levels) return fail('not-ready')
  if (next.availableMerit < cost) return { ...fail('insufficient-merit'), cost }
  next.availableMerit -= cost
  try { if (!save(next)) return fail('save-failed') } catch { return fail('save-failed') }
  return { upgraded: true, profile: next, levels, cost, reason: undefined }
}

/** Reuse member-sale rules, staging the whole selection before one persistent save. */
export function sellPersonalSquadMembers(read: () => CareerProfile, authority: PersonalSquadAuthority, memberIds: readonly string[],
  save: (profile: CareerProfile) => boolean) {
  const current = read(), ids = [...new Set(memberIds)]
  const fail = (reason: PersonalManagementFailure) => ({ sold: false, profile: current, soldCount: 0, refund: 0, reason })
  if (!ids.length) return fail('missing-member')
  let staged = current, refund = 0
  for (const id of ids) {
    const result = sellPersonalSquadMember(() => staged, authority, id, next => { staged = next; return true })
    if (!result.sold) return fail(result.reason!)
    refund += result.refund
  }
  try { if (!save(staged)) return fail('save-failed') } catch { return fail('save-failed') }
  return { sold: true, profile: staged, soldCount: ids.length, refund, reason: undefined }
}
