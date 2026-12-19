import { careerRankFixture } from '../helpers/careerRankFixture'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeTownEquipment } from '../../src/career/CareerTownEquipment'
import { createCareerDuelMission } from '../../src/career/CareerDuelState'
import { acceptCareerOutpost } from '../../src/career/CareerOutpostMission'
import { recruitPersonalSquadMember } from '../../src/career/CareerPersonalSquad'
import { normalizePersonalSkills, personalSkillXpNeeded } from '../../src/career/PersonalSquadSkills'
import { SKILL_IDS } from '../../src/rpg/SkillManager'
import { createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { CareerProfileStore } from '../../src/career/CareerProfileStore'
import type { PersonalSquadState } from '../../src/town/TownPersonalSquadController'
import { purchaseTownEquipment } from '../../src/town/TownRules'
import { appendCommanderRetirementOption } from '../../src/town/TownRetirementUI'
import { areOrdinaryTownServicesPeaceful } from '../../src/career/CareerRetirement'
import { squadEquipmentUI, townEquipmentUI, type TownEquipmentMemberView, type TownEquipmentSquadView, type TownEquipmentUIBindings } from '../../src/town/TownSquadEquipmentUI'
import { type EquipmentSquadAdapter } from '../../src/ui/EquipmentUI'
import { MemoryStorage } from '../helpers/memoryStorage'

// DOM boundary only; profile, inventory and equipment changes use production code, with no actors.
class Element {
  className = ''; textContent = ''; value = ''; title = ''; disabled = false
  id = ''; type = ''; hidden = false; tabIndex = 0; inert = false
  classList = { add() {}, remove() {} }
  onkeydown: ((event: KeyboardEvent) => void) | null = null
  set innerHTML(_value: string) { this.children = [] }
  focus() {}
  dataset: Record<string, string> = {}
  style: Record<string, string> = {}
  attributes: Record<string, string> = {}
  children: Element[] = []
  options: { text: string; value: string }[] = []
  onchange: (() => void) | null = null
  onclick: (() => void) | null = null
  constructor(readonly tag: string) {}
  append(...children: Element[]) { this.children.push(...children) }
  appendChild(child: Element) { this.children.push(child) }
  getAttribute(name: string) { return this.attributes[name] ?? null }
  setAttribute(name: string, value: string) { this.attributes[name] = value }
  add(option: { text: string; value: string }) { this.options.push(option) }
  descendants(): Element[] { return this.children.flatMap(child => [child, ...child.descendants()]) }
}

function harness(type: 'captain' | 'ranger' = 'captain') {
  vi.stubGlobal('document', { createElement: (tag: string) => new Element(tag) })
  vi.stubGlobal('Option', class { constructor(readonly text: string, readonly value: string) {} })
  let profile: CareerProfile = { ...createCareerProfile('roman'), ...careerRankFixture('roman', 'captain'), rank: 'captain', totalMerit: 60000, availableMerit: 60000,
    duelHighestDefeatedTierByPreset: { roman_heavy_infantry: 3 } }
  const store = new CareerProfileStore(new MemoryStorage())
  const save = (next: CareerProfile) => { if (!store.save(next)) return false; profile = next; return true }
  expect(recruitPersonalSquadMember(profile, type, save).recruited).toBe(true)
  const purchase = purchaseTownEquipment(profile, type === 'ranger' ? 'paladin_mace_t4' : 'maki-ranger-bow-ranged')
  expect(purchase.purchased).toBe(true)
  expect(save(purchase.profile)).toBe(true)
  const state: { state: PersonalSquadState } = { state: 'RESERVE' }
  const adapter = squadEquipmentUI(() => profile, () => state.state, (id, slot, item) =>
    changeTownEquipment(() => profile, { townFaction: profile.faction, peaceful: true, personalState: state.state, safeActorIds: new Set(profile.personalSquad!.members.map(member => member.id)) }, id, slot, item, save).changed ? '裝備已更新。' : '換裝失敗。')
  let root: Element
  function render() {
    root = new Element('div')
    // The renderer needs only append; this cast is confined to the DOM boundary.
    adapter.render(root as unknown as HTMLElement, render)
    const nodes = root.descendants()
    return { notice: root.children[1].textContent, selects: nodes.filter(node => node.tag === 'select'), nodes }
  }
  return { render, adapter, state, store, read: () => profile, set: (next: CareerProfile) => { profile = next } }
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Town retirement service controls', () => {
  it('blocks every stale retirement dialog action when the saved phase enters final stand', () => {
    vi.stubGlobal('document', { createElement: (tag: string) => new Element(tag) })
    let profile: CareerProfile = { ...createCareerProfile('roman'), ...careerRankFixture('roman', 'commander'), rank: 'commander',
      careerMissionCompletionsByTier: { 5: 10 },
      completedCareerMissionTemplateIds: ['commander-four-gate-defense'] }
    const panels: Element[] = []
    const openPanel = vi.fn(() => {
      const panel = new Element('div'); panels.push(panel)
      return panel as unknown as HTMLDivElement
    })
    const start = vi.fn(() => true), leave = vi.fn(), root = new Element('div')
    appendCommanderRetirementOption(root as unknown as HTMLElement, profile, {
      available: () => areOrdinaryTownServicesPeaceful(profile), openPanel, start, leave,
    })
    const apply = root.children.find(node => node.tag === 'button')!
    expect(apply.disabled).toBe(false)
    apply.onclick!()
    const dialogueButtons = panels[0].children.filter(node => node.tag === 'button')
    dialogueButtons[0].onclick!()
    const confirmationButtons = panels[1].children.filter(node => node.tag === 'button')
    expect(openPanel).toHaveBeenCalledTimes(2)
    expect(confirmationButtons[0].disabled).toBe(false)

    // Keep each removed dialog's captured profile unchanged: only the live gate can
    // prevent its initial, nested, acceptance and leave callbacks after betrayal.
    profile = { ...profile, careerRetirement: {
      version: 1, phase: 'final-stand', acceptedAt: 1, combatElapsedSeconds: 0,
    } }
    expect(profile.townEvent).toBeUndefined()
    openPanel.mockClear()
    for (const button of [apply, ...dialogueButtons, ...confirmationButtons]) button.onclick!()
    expect(openPanel).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(leave).not.toHaveBeenCalled()
  })
})

describe('Town squad equipment availability and mission guidance', () => {

  it('unlocks all Ranger slots after a mission and persists a purchased melee weapon through the real transaction', () => {
    const h = harness('ranger')
    h.set({ ...h.read(), activeMission: createCareerDuelMission(h.read(), 'roman_heavy_infantry', 4, 'opponent', 'referee', 'duel')! })
    h.render()
    const settled = { ...h.read() }; delete settled.activeMission; h.set(settled)
    const view = h.render()
    expect(view.selects.map(select => select.attributes['aria-label'].split(' ').at(-1))).toEqual(['melee', 'ranged', 'shield', 'mount'])
    expect(view.selects.every(select => !select.disabled)).toBe(true)
    const ranged = view.selects.find(select => select.attributes['aria-label'].endsWith(' ranged'))!
    const melee = view.selects.find(select => select.attributes['aria-label'].endsWith(' melee'))!
    expect(ranged.options.some(option => option.value === 'recurve_longbow')).toBe(true)
    melee.value = 'paladin_mace_t4'; melee.onchange!()
    expect(h.render().notice).toBe('裝備已更新。')
    expect(h.store.load()!.personalSquad!.members[0].equipment).toMatchObject({ melee: 'paladin_mace_t4', ranged: 'recurve_longbow', shield: null })
    h.set(acceptCareerOutpost(h.read(), 1, 'next-outpost')!)
    expect(h.render().notice).toContain('任務還沒結束')
  })

  it('opens a member skill levels from the Tab roster while refitting is locked and keeps it open across refreshes', () => {
    const h = harness()
    const member = h.read().personalSquad!.members[0]
    // One full One-Handed bar waiting for HR; everything else untrained.
    h.set({ ...h.read(), personalSquad: { ...h.read().personalSquad!, members: [{ ...member,
      skills: { ...normalizePersonalSkills(), oneHanded: { level: 12, xp: personalSkillXpNeeded(12) } } }] } })
    h.state.state = 'ACTIVE'
    const toggle = (view: ReturnType<typeof h.render>) => view.nodes.find(node => node.dataset.focusKey === `personal-skills:${member.id}`)!
    const collapsed = h.render()
    expect(collapsed.selects.every(select => select.disabled)).toBe(true)
    expect(toggle(collapsed).attributes['aria-expanded']).toBe('false')
    expect(toggle(collapsed).textContent).toContain('單手 Lv.12 · 1 項可升級')
    expect(collapsed.nodes.some(node => node.className === 'squad-skill-row')).toBe(false)

    toggle(collapsed).onclick!()
    const opened = h.render()
    expect(toggle(opened).attributes['aria-expanded']).toBe('true')
    const rows = opened.nodes.filter(node => node.className === 'squad-skill-row')
    expect(rows.map(row => row.dataset.skill)).toEqual([...SKILL_IDS])
    expect(rows.filter(row => row.dataset.upgradeable).map(row => row.dataset.skill)).toEqual(['oneHanded'])
  })
})

/** Only the DOM boundary and domain callbacks are doubles; these cases own UI routing, not allocation rules. */
function townUIHarness(personal: EquipmentSquadAdapter = { render: vi.fn() }) {
  vi.stubGlobal('document', { createElement: (tag: string) => new Element(tag), getElementById: () => null })
  vi.stubGlobal('Option', class { constructor(readonly text: string, readonly value: string) {} })
  const civilian: TownEquipmentMemberView = { id: 'civilian-1', name: 'Civilian', tier: 1,
    equipment: { melee: { id: 'gladius', label: 'Gladius', tier: 1 }, ranged: { id: null, label: 'None' },
      shield: { id: null, label: 'None' }, mount: { id: null, label: 'None' } } }
  const names = ['北門步兵隊', '北門騎兵／指揮隊', '南門步兵隊', '南門騎兵隊', '東門步兵隊', '東門騎兵隊', '西門與機動部隊', '城鎮巨鷹巡邏隊']
  const squads: TownEquipmentSquadView[] = names.map((name, index) => ({ id: (index + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8,
    name, total: index === 7 ? 5 : 30, alive: 1, refittable: 1, members: [{ ...civilian, id: `soldier-${index + 1}`, name: 'Soldier' }] }))
  squads.push({ id: 'personal', name: 'HR 私兵', total: 1, alive: 1, refittable: 1, members: [] },
    { id: 'civilian', name: '平民／商人', total: 21, alive: 21, refittable: 21, members: [civilian,
      { ...civilian, id: 'merchant', name: 'Merchant', tier: 4, lockedSlots: ['melee', 'ranged', 'shield'],
        fixedEquipment: ['T5 Sword', 'T5 Axe', 'T4 Shield'],
        equipment: { ...civilian.equipment, melee: { id: 'sword_t5', label: 'T5 Sword', tier: 5 },
          shield: { id: 'paladin_shield_t4', label: 'T4 Shield', tier: 4 } } }] })
  const view = { allowed: true, reason: '', squads }
  const change = vi.fn(() => '裝備已保存。'), bulk = vi.fn(() => '已達最佳分配，保持原裝備。')
  const bindings: TownEquipmentUIBindings = {
    read: () => view, personal,
    options: () => [{ id: null, label: 'None' }, { id: 'paladin_sword_t4', label: 'T4 Sword · 可用 1' }], change, bulk,
  }
  const adapter = townEquipmentUI(bindings)
  let root = new Element('div')
  function render() { root = new Element('div'); adapter.render(root as unknown as HTMLElement, render); return root }
  function select(id: string) { render().descendants().find(node => node.dataset.squadId === id)!.onclick!(); return root }
  return { adapter, bindings, view, change, bulk, render, select, root: () => root }
}

describe('Town-wide equipment panels', () => {
  it('blocks locked access, no-inventory actions, and stale controls when unavailable', () => {
    const h = townUIHarness(), root = h.render(), stale = root.descendants().find(node => node.dataset.bulkCategory === 'sword')!
    h.view.allowed = false; h.view.reason = '需正式升任 Commander。'
    stale.onclick!()
    expect(h.bulk).not.toHaveBeenCalled()
    expect(h.adapter.access()).toEqual({ allowed: false, reason: '需正式升任 Commander。' })
    expect(h.render().children[0].textContent).toBe('需正式升任 Commander。')
    h.view.allowed = true; h.view.squads[0].refittable = 0; h.view.squads[0].reason = '正式戰鬥中，無法整補。'
    const locked = h.render().descendants().filter(node => node.tag === 'select' || node.dataset.bulkCategory)
    expect(locked.every(node => node.disabled && node.title === '正式戰鬥中，無法整補。')).toBe(true)

    // No-inventory reasons and unavailable actors
    h.view.squads[0].refittable = 1; h.view.squads[0].reason = undefined
    h.bindings.bulkAvailability = () => ({ enabled: false, reason: '無適用庫存。' })
    const buttons = h.render().descendants().filter(node => node.dataset.bulkCategory)
    expect(buttons.map(node => node.dataset.bulkCategory)).toEqual(expect.arrayContaining(['bow', 'sword', 'axe', 'spear', 'mount']))
    expect(buttons.every(node => node.disabled && node.title === '無適用庫存。')).toBe(true)
    const select = h.render().descendants().find(node => node.tag === 'select')!
    h.view.squads[0].members[0].reason = '死亡動畫中，無法整補。'
    select.value = 'paladin_sword_t4'; select.onchange!()
    expect(h.change).not.toHaveBeenCalled()
    expect(h.root().descendants().some(node => node.textContent === '死亡動畫中，無法整補。')).toBe(true)
  })
})
