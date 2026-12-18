import type { CareerPersonalSquadMember } from '../career/CareerPersonalSquad'
import { normalizePersonalSkills, personalSkillXpNeeded, planPersonalSkillUpgrade, SHORT_SKILL_LABELS } from '../career/PersonalSquadSkills'
import { MAX_SKILL_LEVEL, SKILL_IDS, skillDamageMultiplier, skillHpBonus, skillPercentEffect, unarmedSkillDamageMultiplier, type SkillId } from '../rpg/SkillManager'
import { SKILL_ROWS } from '../ui/EquipmentUI'

/** Every full skill across the roster, and the merit to spend all of it ("全部升級"). */
export function personalSkillUpgradeTotals(members: readonly CareerPersonalSquadMember[]): { count: number; cost: number } {
  let count = 0, cost = 0
  for (const member of members) {
    const skills = normalizePersonalSkills(member.skills)
    for (const id of SKILL_IDS) {
      const plan = planPersonalSkillUpgrade(skills[id])
      if (plan.levels) { count++; cost += plan.cost }
    }
  }
  return { count, cost }
}

function memberSkillEffect(id: SkillId, level: number): string {
  if (id === 'blocking') return `破盾時少受 ${Math.round(skillPercentEffect(level) * 100)}%`
  if (id === 'armorBreak') return `格擋穿透 ${Math.round(skillPercentEffect(level) * 100)}%`
  return `傷害 ×${(id === 'unarmed' ? unarmedSkillDamageMultiplier(level) : skillDamageMultiplier(level)).toFixed(2)}`
}

export interface PersonalSkillRowsPorts {
  /** Upgrades wait for the whole squad at HR with no mission, like selling. */
  canUpgrade: boolean
  upgrade(skill?: SkillId): void
}

/** One member's seven skills in the Player's row layout, with HR's paid level-up beside each full bar. */
export function appendPersonalSkillRows(parent: HTMLElement, member: CareerPersonalSquadMember, ports: PersonalSkillRowsPorts): void {
  const skills = normalizePersonalSkills(member.skills)
  const hp = document.createElement('p'); hp.className = 'town-summary'
  hp.textContent = `技能加生命 +${skillHpBonus(skills)}。經驗滿了不會自動升級，要在這裡付軍功：升到第 n 級要 n×10 軍功。`
  parent.append(hp)
  for (const id of SKILL_IDS) {
    const { level, xp } = skills[id], needed = personalSkillXpNeeded(level)
    const plan = planPersonalSkillUpgrade(skills[id])
    const row = document.createElement('article'); row.className = 'town-product'
    const title = document.createElement('strong'); title.textContent = `${SKILL_ROWS[id].name}  Lv.${level}/${MAX_SKILL_LEVEL}`
    const detail = document.createElement('small')
    detail.textContent = (level >= MAX_SKILL_LEVEL ? '已練滿' : `經驗 ${Math.floor(xp).toLocaleString()} / ${needed.toLocaleString()}`)
      + ` · ${memberSkillEffect(id, level)}` + (plan.levels ? ' · 可升級' : '')
    const bar = document.createElement('progress'); bar.max = 1; bar.value = needed ? Math.min(1, xp / needed) : 1
    row.append(title, detail, bar)
    if (plan.levels) {
      const button = document.createElement('button'); button.className = 'town-button'
      button.textContent = plan.levels > 1 ? `升到 Lv.${plan.next.level}（${plan.cost.toLocaleString()} 軍功）` : `升級（${plan.cost.toLocaleString()} 軍功）`
      button.disabled = !ports.canUpgrade
      button.onclick = () => ports.upgrade(id)
      row.append(button)
    }
    parent.append(row)
  }
}

/** One line for a roster card: the strongest skill and how many full bars wait for HR. */
export function personalSkillSummary(member: Pick<CareerPersonalSquadMember, 'skills'>): string {
  const skills = normalizePersonalSkills(member.skills)
  // Ties keep SKILL_IDS order, so an untrained member reads the same every time.
  const best = SKILL_IDS.reduce((top, id) => skills[id].level > skills[top].level ? id : top, SKILL_IDS[0])
  const upgradeable = SKILL_IDS.filter(id => planPersonalSkillUpgrade(skills[id], 1).levels > 0).length
  const strongest = SKILL_IDS.every(id => skills[id].level === 1) ? '全部 Lv.1' : `最高 ${SHORT_SKILL_LABELS[best]} Lv.${skills[best].level}`
  return `技能等級 · ${strongest}${upgradeable ? ` · ${upgradeable} 項可升級` : ''}`
}

/**
 * Read-only version of the HR rows for the Tab roster card: level, XP bar and current effect.
 * Paying merit stays at HR, so the card only points there.
 */
export function appendPersonalSkillOverview(parent: HTMLElement, member: CareerPersonalSquadMember): void {
  const skills = normalizePersonalSkills(member.skills)
  const hp = document.createElement('p'); hp.className = 'inv-item-desc squad-skill-note'
  hp.textContent = `技能加生命 +${skillHpBonus(skills)}`
  parent.append(hp)
  let upgradeable = 0
  for (const id of SKILL_IDS) {
    const { level, xp } = skills[id], needed = personalSkillXpNeeded(level)
    const full = planPersonalSkillUpgrade(skills[id], 1).levels > 0
    if (full) upgradeable++
    const row = document.createElement('div'); row.className = 'squad-skill-row'; row.dataset.skill = id
    if (full) row.dataset.upgradeable = 'true'
    const name = document.createElement('span'); name.className = 'squad-skill-name'; name.textContent = SHORT_SKILL_LABELS[id]
    const lvl = document.createElement('span'); lvl.className = 'skill-level'; lvl.textContent = `Lv.${level}/${MAX_SKILL_LEVEL}`
    const bar = document.createElement('div'); bar.className = 'skill-xp-bar'
    const fill = document.createElement('div'); fill.className = 'skill-xp-fill'
    fill.style.width = needed ? `${Math.min(100, (xp / needed) * 100)}%` : '100%'
    bar.append(fill)
    const detail = document.createElement('span'); detail.className = 'skill-detail'
    detail.textContent = (level >= MAX_SKILL_LEVEL ? '已練滿' : `經驗 ${Math.floor(xp).toLocaleString()} / ${needed.toLocaleString()}`)
      + ` · ${memberSkillEffect(id, level)}` + (full ? ' · 可升級' : '')
    row.append(name, lvl, bar, detail)
    parent.append(row)
  }
  const where = document.createElement('p'); where.className = 'inv-item-desc squad-skill-note'
  where.textContent = upgradeable ? `有 ${upgradeable} 項經驗滿了。回人資中心按「技能」付軍功升級。` : '經驗滿了不會自動升級，要回人資中心付軍功。'
  parent.append(where)
}
