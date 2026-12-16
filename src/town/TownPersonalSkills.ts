import type { CareerPersonalSquadMember } from '../career/CareerPersonalSquad'
import { normalizePersonalSkills, personalSkillXpNeeded, planPersonalSkillUpgrade } from '../career/PersonalSquadSkills'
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
