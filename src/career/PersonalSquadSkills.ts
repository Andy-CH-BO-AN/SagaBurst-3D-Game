import type { CombatEvent } from '../combat/CombatAttribution'
import { SHIELD_CONFIG } from '../combat/ShieldImpact'
import { isSkillProgressionTarget, resolveCombatSkill } from '../rpg/CombatSkillProgression'
import { MAX_SKILL_LEVEL, SKILL_IDS, type SkillData, type SkillId, type SkillState, type SkillStateInput } from '../rpg/SkillManager'
import { WEAPONS } from '../rpg/WeaponDatabase'
import type { CareerPersonalSquadMember } from './CareerPersonalSquad'

/**
 * Private-squad combat skills (#630). Members earn XP with the Player's formulas, but a full bar
 * never levels on its own: HR spends merit to level a skill, and excess XP is kept for the next level.
 */

/** One battle's not-yet-credited XP per member; settled once with the mission claim. */
export type PersonalSkillXp = Partial<Record<SkillId, number>>
export type PersonalSquadSkillXp = Record<string, PersonalSkillXp>

/** XP from Lv.1 to Lv.50; anything above it can never be spent. */
const MAX_BANKED_XP = (MAX_SKILL_LEVEL - 1) * MAX_SKILL_LEVEL * 50

export function personalSkillXpNeeded(level: number): number {
  return level >= MAX_SKILL_LEVEL ? 0 : level * 100
}

/** Merit HR charges to raise a skill to `level` (n × 10). */
export function personalSkillUpgradeCost(level: number): number {
  return level * 10
}

function xpToMax(level: number): number {
  return MAX_BANKED_XP - (level - 1) * level * 50
}

function normalizePersonalSkillData(value?: Partial<SkillData>): SkillData {
  const raw = value?.level
  const level = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(1, Math.min(MAX_SKILL_LEVEL, Math.floor(raw))) : 1
  if (level >= MAX_SKILL_LEVEL) return { level, xp: 0 }
  const xp = typeof value?.xp === 'number' && Number.isFinite(value.xp) ? Math.max(0, value.xp) : 0
  return { level, xp: Math.min(xp, xpToMax(level)) }
}

/** Unlike the Player's state, a member's bar may exceed the next level until HR is paid. */
export function normalizePersonalSkills(state?: SkillStateInput | null): SkillState {
  return Object.fromEntries(SKILL_IDS.map(id => [id, normalizePersonalSkillData(state?.[id])])) as unknown as SkillState
}

export function clonePersonalSkills(state: SkillState): SkillState {
  return Object.fromEntries(SKILL_IDS.map(id => [id, { ...state[id] }])) as unknown as SkillState
}

/** Levels and merit to spend the bar as far as it goes, optionally limited to one level. */
export function planPersonalSkillUpgrade(data: SkillData, maxLevels = MAX_SKILL_LEVEL): { levels: number; cost: number; next: SkillData } {
  let { level, xp } = data, levels = 0, cost = 0
  while (levels < maxLevels && level < MAX_SKILL_LEVEL && xp >= personalSkillXpNeeded(level)) {
    xp -= personalSkillXpNeeded(level)
    level++; levels++; cost += personalSkillUpgradeCost(level)
  }
  return { levels, cost, next: level >= MAX_SKILL_LEVEL ? { level, xp: 0 } : { level, xp } }
}

/** Skills whose bar is full: HR marks them "可升級". */
export function upgradeablePersonalSkills(member: Pick<CareerPersonalSquadMember, 'skills'>): SkillId[] {
  const skills = normalizePersonalSkills(member.skills)
  return SKILL_IDS.filter(id => planPersonalSkillUpgrade(skills[id], 1).levels > 0)
}

const finitePositive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/** The member's own hit on an NPC body or mount, or its own shield absorbing a non-member's hit. */
export function resolvePersonalSkillAward(event: CombatEvent, memberIds: ReadonlySet<string>): { memberId: string; skill: SkillId; xp: number } | null {
  const sourceMember = event.source.actorType === 'npc' && memberIds.has(event.source.actorId)
  if (event.type === 'hit_blocked') {
    const xp = event.blockedImpact * SHIELD_CONFIG.xpPerBlockedImpact
    if (!finitePositive(xp)) return null
    if (sourceMember && isSkillProgressionTarget(event.target.targetType)) return { memberId: event.source.actorId, skill: 'armorBreak', xp }
    if (!sourceMember && event.target.targetType === 'npc' && memberIds.has(event.target.targetId)) return { memberId: event.target.targetId, skill: 'blocking', xp }
    return null
  }
  if (event.type !== 'damage_applied' || !sourceMember || !isSkillProgressionTarget(event.target.targetType)) return null
  if (!finitePositive(event.appliedDamage)) return null
  const memberId = event.source.actorId
  const xongkoro = event.method === 'melee' && event.attackSource === 'xongkoro'
  if (event.method === 'melee' && !xongkoro && (event.weaponId === undefined || event.weaponId === 'unarmed' || !WEAPONS[event.weaponId])) {
    return { memberId, skill: 'unarmed', xp: event.appliedDamage * 2 }
  }
  const skill = xongkoro ? 'mountedImpact'
    : resolveCombatSkill(event.method, event.weaponId ? WEAPONS[event.weaponId] : null, event.source.hasShield === true)
  return skill ? { memberId, skill, xp: event.appliedDamage } : null
}

export function addPersonalSkillXp(pending: PersonalSquadSkillXp, memberId: string, skill: SkillId, xp: number): void {
  if (!finitePositive(xp)) return
  const member = pending[memberId] ??= {}
  member[skill] = (member[skill] ?? 0) + xp
}

export function clonePersonalSquadSkillXp(value: PersonalSquadSkillXp): PersonalSquadSkillXp {
  return Object.fromEntries(Object.entries(value).map(([id, xp]) => [id, { ...xp }]))
}

/** Only this mission's members and known skills survive a save round trip; anything else is dropped. */
export function parsePersonalSquadSkillXp(value: unknown, memberIds: readonly string[]): PersonalSquadSkillXp | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const ids = new Set(memberIds), parsed: PersonalSquadSkillXp = {}
  for (const [memberId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!ids.has(memberId) || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    for (const [skill, xp] of Object.entries(raw as Record<string, unknown>)) {
      if (SKILL_IDS.includes(skill as SkillId)) addPersonalSkillXp(parsed, memberId, skill as SkillId, xp as number)
    }
  }
  return parsed
}

/** Settle a battle's pending XP into the owned roster; the caller's claim guard makes this run once. */
export function creditPersonalSquadSkillXp(members: CareerPersonalSquadMember[] | undefined, pending: PersonalSquadSkillXp | undefined): void {
  if (!members || !pending) return
  for (const member of members) {
    const earned = pending[member.id]
    if (!earned) continue
    const skills = normalizePersonalSkills(member.skills)
    for (const id of SKILL_IDS) {
      const xp = earned[id]
      if (finitePositive(xp) && skills[id].level < MAX_SKILL_LEVEL) skills[id] = normalizePersonalSkillData({ level: skills[id].level, xp: skills[id].xp + xp })
    }
    member.skills = skills
  }
}

export const SHORT_SKILL_LABELS: Readonly<Record<SkillId, string>> = {
  unarmed: '徒手', oneHanded: '單手', twoHanded: '雙手', ranged: '遠程', mountedImpact: '騎馬衝撞', blocking: '格擋', armorBreak: '破甲',
}

/** Result-screen line: how many members trained and the XP per skill, or '' when nobody earned any. */
export function formatPersonalSkillXp(pending: PersonalSquadSkillXp | undefined): string {
  if (!pending) return ''
  const totals = new Map<SkillId, number>()
  let members = 0
  for (const earned of Object.values(pending)) {
    let trained = false
    for (const id of SKILL_IDS) {
      const xp = earned[id]
      if (!finitePositive(xp)) continue
      totals.set(id, (totals.get(id) ?? 0) + xp); trained = true
    }
    if (trained) members++
  }
  if (!members) return ''
  return [`${members} 名私兵`, ...SKILL_IDS.filter(id => totals.has(id))
    .map(id => `${SHORT_SKILL_LABELS[id]} +${Math.floor(totals.get(id)!).toLocaleString()}`)].join(' · ')
}
