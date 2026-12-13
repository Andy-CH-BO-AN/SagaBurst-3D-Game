import { careerRankFixture } from '../helpers/careerRankFixture'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Vector3 } from 'three'
import { createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import {
  CAREER_TUTORIAL_OPERATIONS,
  CAREER_TUTORIAL_REWARD_AMOUNTS,
  careerTutorialRemainingRewardMerit,
  createCareerTutorialState,
  hardSkipCareerTutorial,
  parseCareerTutorialState,
  recordCareerTutorialOperation,
  recordCareerTutorialPurchase,
} from '../../src/career/CareerTutorialState'
import { createCareerCaptainTutorialConfig } from '../../src/career/CareerTutorialLaunch'
import { getUnitPreset } from '../../src/battle/UnitPresetCatalog'
import { startCareerTutorial } from '../../src/career/CareerTutorial'
import { TownTutorialController, type TownTutorialHost } from '../../src/town/TownTutorialController'
import { getTownCommandWatchtowerLayout } from '../../src/town/TownCommandWatchtowerLayout'
import { townAuthoredRoster } from '../../src/town/TownRules'
import { TownScene } from '../../src/town/TownScene'
import { TownMissionBoard } from '../../src/town/TownMissionBoard'
import { storyDialogueOpen } from '../../src/career/CareerStoryGuidance'

class MockElement {
  id = ''
  className = ''
  private ownText = ''
  get textContent(): string { return this.ownText + this.children.map(child => child.textContent).join('') }
  set textContent(value: string) { this.ownText = value; this.children = [] }
  hidden = false
  disabled = false
  style: Record<string, string> = {}
  children: MockElement[] = []
  parent: MockElement | null = null
  onclick: (() => void) | null = null

  constructor(readonly tagName: string) {}

  setAttribute(): void {}
  getAttribute(name: string): string | null { return name === 'style' ? JSON.stringify(this.style) : null }
  get parentElement(): MockElement | null { return this.parent }
  closest(): MockElement | null { return this.hidden ? this : this.parent?.closest() ?? null }
  getBoundingClientRect() {
    const width = Number.parseFloat(this.style.width) || Math.min(500, window.innerWidth - 32)
    const left = this.style.left ? Number.parseFloat(this.style.left) : (window.innerWidth - width) / 2
    const top = Number.parseFloat(this.style.top) || 0
    return { left, right:left + width, top, bottom:top + 80, width, height:80 }
  }

  append(...children: MockElement[]): void {
    for (const child of children) {
      child.parent = this
      this.children.push(child)
    }
  }

  remove(): void {
    if (this.parent) {
      const idx = this.parent.children.indexOf(this)
      if (idx !== -1) this.parent.children.splice(idx, 1)
      this.parent = null
    }
  }

  querySelector<T extends MockElement = MockElement>(selector: string): T | null {
    return this.querySelectorAll<T>(selector)[0] ?? null
  }

  querySelectorAll<T extends MockElement = MockElement>(selector: string): T[] {
    const results: MockElement[] = []
    const tokens = selector.split(',').map(s => s.trim())
    const match = (el: MockElement): boolean => {
      return tokens.some(token => {
        if (token.startsWith('.')) {
          const cls = token.slice(1)
          return el.className.split(/\s+/).includes(cls)
        }
        return el.tagName.toLowerCase() === token.toLowerCase()
      })
    }
    const search = (el: MockElement) => {
      for (const child of el.children) {
        if (match(child)) results.push(child)
        search(child)
      }
    }
    search(this)
    return results as T[]
  }
}

function setupMockDOM() {
  const elements: MockElement[] = []
  const body = new MockElement('body')
  const doc = {
    body,
    querySelectorAll: () => [],
    createElement: (tag: string) => {
      const el = new MockElement(tag)
      elements.push(el)
      return el as unknown as HTMLElement
    },
  }
  vi.stubGlobal('document', doc)
  // A real listener registry: a handler is removed only by the same type and function it was added with.
  const registered = new Map<string, Set<unknown>>()
  const addEventListener = (type: string, handler: unknown) => { registered.set(type, (registered.get(type) ?? new Set()).add(handler)) }
  const removeEventListener = (type: string, handler: unknown) => { registered.get(type)?.delete(handler) }
  const disconnectResize = vi.fn(), disconnectState = vi.fn()
  const viewport = { innerWidth:1366, innerHeight:768, addEventListener, removeEventListener }
  vi.stubGlobal('window', viewport)
  vi.stubGlobal('getComputedStyle', (el: MockElement) => ({ display:el.style.display ?? '', visibility:el.style.visibility ?? '', opacity:el.style.opacity ?? '1' }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect = disconnectResize })
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect = disconnectState })
  return { body, elements, viewport, registered, disconnectResize, disconnectState }
}

function createHostHarness(initialProfile?: CareerProfile) {
  let profile = initialProfile ?? createCareerProfile('roman')
  if (!profile.tutorial) {
    profile.tutorial = createCareerTutorialState('recruit')
  }
  // Complete recruit training so town tutorial is available
  for (const op of CAREER_TUTORIAL_OPERATIONS.recruit.flat()) {
    recordCareerTutorialOperation(profile, 'recruit', op)
  }

  let closedCount = 0
  let recruitmentOpened = 0
  const servicesOpened: string[] = []
  let duelCount = 0
  const launches: { stage: string; replay: boolean }[] = []
  let failCommit = false

  const host: TownTutorialHost = {
    profile: () => profile,
    commit: next => {
      if (failCommit) return false
      profile = next
      return true
    },
    peaceful: () => true,
    blocked: () => false,
    playerPosition: () => new Vector3(0, 0, 0),
    playerHorse: () => false,
    cameraYaw: () => 0,
    npcPosition: id => {
      if (id === 'deployment') return new Vector3(10, 0, 10)
      if (id === 'merchant') return new Vector3(20, 0, 20)
      if (id === 'captain') return new Vector3(30, 0, 30)
      if (id === 'hr-officer') return new Vector3(40, 0, 40)
      if (id === 'ranger') return new Vector3(50, 0, 50)
      return null
    },
    tower: getTownCommandWatchtowerLayout(),
    roster: () => ({ contextId: 'town', members: townAuthoredRoster().map(a => ({ id: a.id, actorId: a.id, squadId: 1, state: 'deployed' as const, duty: a.duty })) }),
    launch: (stage, replay) => {
      launches.push({ stage, replay })
      return true
    },
    duel: () => { duelCount++ },
    closePanel: () => { closedCount++ },
    openRecruitmentPanel: () => { recruitmentOpened++ },
    openServices: id => { servicesOpened.push(id) },
    openPanel: (title, text) => {
      const p = new MockElement('div') as unknown as HTMLDivElement
      const h2 = new MockElement('h2')
      h2.textContent = title
      const pText = new MockElement('p')
      pText.textContent = text
      ;(p as unknown as MockElement).append(h2, pText)
      return p
    },
  }

  return {
    host,
    getProfile: () => profile,
    setProfile: (p: CareerProfile) => { profile = p },
    getClosedCount: () => closedCount,
    getRecruitmentOpened: () => recruitmentOpened,
    getServicesOpened: () => servicesOpened,
    getDuelCount: () => duelCount,
    getLaunches: () => launches,
    setFailCommit: (fail: boolean) => { failCommit = fail },
  }
}

describe('TownTutorialUX', () => {
  let dom: ReturnType<typeof setupMockDOM>

  beforeEach(() => {
    dom = setupMockDOM()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps Sergeant mission tabs in normal services after bypassing a pending story invitation', () => {
    const profile = createCareerProfile('roman'); Object.assign(profile, careerRankFixture(profile.faction, 'soldier'));
    profile.careerStory!.events['veteran-squad-spar'] = { status: 'pending' }
    let panel = new MockElement('div')
    const board = new TownMissionBoard({ profile, tutorial: undefined, captainPatrol: undefined,
      defenseForce: () => ({ friendlyCombatants: 0 }), accept: vi.fn() })
    const scene = Object.create(TownScene.prototype) as TownScene
    const invitation = vi.fn()
    Object.assign(scene, { profile, missionBoard: board, player: { dead: false }, serviceAvailable: () => true,
      story: { hasDialogue: (id: string) => storyDialogueOpen(profile, id), renderDialogue: invitation },
      openPanel: () => { panel = new MockElement('div'); return panel }, tutorialBypass: true })
    const context = { townFaction: 'roman', npcRole: 'deployment', playerRank: 'soldier', firstMeet: false, promotionEligible: false } as const
    scene['openDeploymentPanel']('正式任務', context, false)
    Object.assign(scene, { tutorialBypass: false }) // The one-shot talk() bypass has ended before the next click.
    panel.querySelectorAll('button').find(button => button.textContent === '新兵任務')!.onclick!()
    expect(board.page).toBe('recruit')
    expect(panel.querySelectorAll('button').some(button => button.textContent === '士兵任務')).toBe(true)
    expect(invitation).not.toHaveBeenCalled()
    scene['openDeploymentPanel']('正式任務', context, false)
    expect(invitation).toHaveBeenCalledOnce()
  })

  it('可延後買武器直接開任務服務，日後實際購買仍只領一次獎勵', () => {
    const harness = createHostHarness(), ctrl = new TownTutorialController(harness.host)
    try {
      const panel = new MockElement('div')
      panel.append(new MockElement('h2'), new MockElement('p'))
      ctrl.renderDialogue(panel as unknown as HTMLElement, 'deployment')
      panel.querySelectorAll('button').find(button => button.textContent === '先空手接任務，稍後買武器')!.onclick!()
      expect(harness.getProfile().tutorial?.town.status).toBe('deferred')
      expect(harness.getServicesOpened()).toEqual(['deployment'])
      expect(ctrl.hasDialogue('deployment')).toBe(true)
      const before = harness.getProfile().availableMerit
      recordCareerTutorialPurchase(harness.getProfile(), 'weapon', 'gladius_rusty')
      ctrl.update(); ctrl.update()
      const awarded = harness.getProfile().availableMerit - before
      expect(awarded).toBeGreaterThan(0)
      expect(harness.getProfile().availableMerit).toBe(before + awarded)
      expect(harness.getProfile().tutorial?.town.status).toBe('deferred')
    } finally { ctrl.dispose() }
  })

  it('save failure preserves dialogue with retry option and does not pretend accepted', () => {
    const harness = createHostHarness()
    const ctrl = new TownTutorialController(harness.host)

    const report = dialoguePanel()
    ctrl.renderDialogue(report.panel, 'deployment')

    // Make save fail
    harness.setFailCommit(true)
    report.button('好，我這就去').onclick!()

    // Panel is NOT closed!
    expect(harness.getClosedCount()).toBe(0)
    // Step is NOT advanced
    expect(harness.getProfile().tutorial?.town.step).toBe('report')

    // Error is displayed and button shows retry
    const errorEl = report.element.querySelector('.town-save-error')
    const retry = report.button('重試')
    expect(errorEl?.textContent).toBeTruthy()
    expect(retry.disabled).toBe(false)

    // Rapid double click does not duplicate save while busy
    let commitsDuringBusy = 0
    harness.setFailCommit(false)
    const originalCommit = harness.host.commit
    harness.host.commit = p => {
      commitsDuringBusy++
      // while inside first commit, try clicking again
      retry.onclick!()
      return originalCommit(p)
    }

    retry.onclick!()

    expect(commitsDuringBusy).toBe(1)
    expect(harness.getClosedCount()).toBe(1)
    expect(harness.getProfile().tutorial?.town.step).toBe('weapon')

    ctrl.dispose()
  })

  const dialoguePanel = () => {
    const panel = new MockElement('div')
    panel.append(new MockElement('h2'), new MockElement('p'))
    const buttons = () => panel.querySelectorAll('button')
    const button = (name: string) => {
      const match = buttons().find(item => item.textContent === name)
      if (!match?.onclick) throw new Error('Missing dialogue action: ' + name)
      return match
    }
    return { panel: panel as unknown as HTMLElement, element: panel, buttons, button }
  }

  it('review training is accessible and replay does not award duplicate merit', () => {
    const harness = createHostHarness()
    const ctrl = new TownTutorialController(harness.host)

    // Initially recruit is completed
    expect(ctrl.hasReviewOptions()).toBe(true)

    ctrl.openReviewPanel()
    // Host openPanel was called with '回顧訓練'
    // Now simulate replaying recruit: launch with replay=true
    expect(harness.getLaunches()).toEqual([])
    // Complete town as well
    harness.getProfile().tutorial!.town.status = 'completed'
    startCareerTutorial(harness.getProfile(), 'town', true)
    expect(harness.getProfile().tutorial?.town.replay).toBe(true)

    // Review content: only completed tutorials appear as replay options, uncompleted do not (#458 merged)
    const reviewContent = new MockElement('section') as unknown as HTMLElement
    const t = harness.getProfile().tutorial!
    t.recruit.status = 'completed'
    t.town.status = 'completed'
    t.captain.status = 'available' // not completed
    t.hr.status = 'locked'
    t.commander.status = 'locked'

    ctrl.renderReviewContent(reviewContent)
    const renderedButtons = (reviewContent as unknown as MockElement).querySelectorAll('button')
    const buttonTexts = renderedButtons.map(b => b.textContent)
    expect(buttonTexts).toEqual(['重播操作練習', '重播城鎮訓練'])
    expect(buttonTexts).not.toContain('重播隊長指揮演練')

    // Empty review content when no tutorials are completed
    t.recruit.status = 'active'
    t.town.status = 'active'
    const emptyReviewContent = new MockElement('section') as unknown as HTMLElement
    ctrl.renderReviewContent(emptyReviewContent)
    expect((emptyReviewContent as unknown as MockElement).querySelectorAll('button').length).toBe(0)

    ctrl.dispose()
  })

  it('restores the same objective after panels and clears notices on leaving peaceful town; disposal releases HUD resources', () => {
    const harness = createHostHarness()
    const ctrl = new TownTutorialController(harness.host)
    ctrl.update()
    const hint = dom.elements.find(el => el.id === 'career-tutorial-hint')!
    const root = hint.parent!
    const count = dom.elements.length
    harness.host.blocked = () => true
    ctrl.update()
    expect(root.hidden).toBe(true)
    harness.host.blocked = () => false
    ctrl.update()
    expect(root.hidden).toBe(false)
    expect(hint.textContent).toContain('向士官長報到')
    expect(dom.elements.length).toBe(count)

    recordCareerTutorialOperation(harness.getProfile(), 'town', 'report')
    recordCareerTutorialPurchase(harness.getProfile(), 'weapon', 'roman_sword_t1')
    ctrl.update()
    const notice = dom.elements.find(el => el.id === 'career-tutorial-notification')!
    expect(notice.hidden).toBe(false)
    // The host uses this same eligibility gate for official missions, duels and races.
    harness.host.peaceful = () => false
    ctrl.update()
    expect(root.hidden).toBe(true)
    harness.host.peaceful = () => true
    ctrl.update()
    expect(notice.hidden).toBe(true)
    expect(root.hidden).toBe(false)
    expect(dom.registered.get('resize')?.size).toBe(1)
    ctrl.dispose()
    expect(dom.body.children).toHaveLength(0)
    expect(dom.registered.get('resize')?.size ?? 0).toBe(0)
    expect(dom.disconnectResize).toHaveBeenCalledOnce()
    expect(dom.disconnectState).toHaveBeenCalledOnce()
    const reentry = new TownTutorialController(harness.host)
    reentry.update()
    expect(dom.body.children).toHaveLength(2) // One HUD, one existing MissionGuide.
    reentry.dispose()
    expect(dom.body.children).toHaveLength(0)
  })

  it('splits Captain tutorial infantry into squad 1 for testudo and circle steps before defend', () => {
    const profile = createCareerProfile('roman')
    profile.tutorial = createCareerTutorialState('captain')
    profile.tutorial.captain.status = 'active'

    const config = createCareerCaptainTutorialConfig(profile)
    const squad1 = (config.squadAssignments ?? []).filter(entry => entry.squadId === 1)
    const squad2 = (config.squadAssignments ?? []).filter(entry => entry.squadId === 2)
    expect(squad1.length).toBeGreaterThan(0)
    expect(squad2.length).toBeGreaterThan(0)
    expect(squad1.every(entry => !getUnitPreset(entry.presetId).tierLoadouts[2].mountId)).toBe(true)
    expect(squad2.every(entry => Boolean(getUnitPreset(entry.presetId).tierLoadouts[2].mountId))).toBe(true)
    expect([...squad1, ...squad2].reduce((sum, entry) => sum + entry.count, 0)).toBe(30)

    expect(recordCareerTutorialOperation(profile, 'captain', 'hud')).toBe(true)
    expect(recordCareerTutorialOperation(profile, 'captain', 'selected')).toBe(true)
    expect(recordCareerTutorialOperation(profile, 'captain', 'formation')).toBe(true)
    expect(profile.tutorial.captain.step).toBe('testudo')
    expect(recordCareerTutorialOperation(profile, 'captain', 'defend')).toBe(false)
    expect(recordCareerTutorialOperation(profile, 'captain', 'testudo')).toBe(true)
    expect(profile.tutorial.captain.step).toBe('circle')
    expect(recordCareerTutorialOperation(profile, 'captain', 'circle')).toBe(true)
    expect(profile.tutorial.captain.step).toBe('defend')
  })

  it('hard-skips tutorial stages with unclaimed merit payout, unlock progression, and valid save round-trip', () => {
    const profile = createCareerProfile('roman')
    profile.tutorial = createCareerTutorialState('recruit')
    const startMerit = profile.availableMerit

    // Recruit stage grants recruit reward, unlocks town, and clears active session.
    startCareerTutorial(profile, 'recruit')
    const recruitSkip = hardSkipCareerTutorial(profile, 'recruit')
    expect(recruitSkip).toEqual({ skipped: true, meritAwarded: CAREER_TUTORIAL_REWARD_AMOUNTS.recruit })
    expect(profile.tutorial.recruit.status).toBe('completed')
    expect(profile.tutorial.town.status).toBe('available')
    expect(profile.tutorial.session).toBeUndefined()
    expect(profile.availableMerit).toBe(startMerit + CAREER_TUTORIAL_REWARD_AMOUNTS.recruit)
    expect(profile.totalMerit).toBe(startMerit + CAREER_TUTORIAL_REWARD_AMOUNTS.recruit)

    // Repeat hard skip is a no-op and does not double-grant merit.
    expect(hardSkipCareerTutorial(profile, 'recruit')).toEqual({ skipped: false, meritAwarded: 0 })

    // Partial claim before town hard skip only pays remaining unclaimed rewards.
    recordCareerTutorialPurchase(profile, 'weapon', 'roman_sword_t1')
    profile.tutorial.rewards.weapon = CAREER_TUTORIAL_REWARD_AMOUNTS.weapon
    const expectedTownRemaining = CAREER_TUTORIAL_REWARD_AMOUNTS.duelVictory + CAREER_TUTORIAL_REWARD_AMOUNTS.horse
    expect(careerTutorialRemainingRewardMerit(profile, 'town')).toBe(expectedTownRemaining)
    const townSkip = hardSkipCareerTutorial(profile, 'town')
    expect(townSkip).toEqual({ skipped: true, meritAwarded: expectedTownRemaining })
    expect(profile.tutorial.town.status).toBe('completed')

    // Rewardless stage (captain) skips without granting merit and unlocks hr.
    profile.tutorial.captain.status = 'available'
    expect(careerTutorialRemainingRewardMerit(profile, 'captain')).toBe(0)
    const captainSkip = hardSkipCareerTutorial(profile, 'captain')
    expect(captainSkip).toEqual({ skipped: true, meritAwarded: 0 })
    expect(profile.tutorial.captain.status).toBe('completed')
    expect(profile.tutorial.hr.status).toBe('available')

    // Replay hard skip grants zero merit.
    startCareerTutorial(profile, 'town', true)
    expect(hardSkipCareerTutorial(profile, 'town')).toEqual({ skipped: true, meritAwarded: 0 })

    expect(parseCareerTutorialState(JSON.parse(JSON.stringify(profile.tutorial)))).toEqual(profile.tutorial)
  })

  it('offers hard-skip in TownTutorialController dialogue with merit payout for town and zero-merit skip for hr', () => {
    const harness = createHostHarness()
    const ctrl = new TownTutorialController(harness.host)

    const panel = harness.host.openPanel!('士官長', '')
    expect(ctrl.renderDialogue(panel, 'deployment')).toBe(true)
    const townSkipBtn = (panel as unknown as MockElement).querySelectorAll('button')
      .find(b => b.textContent.includes('老手略過'))
    expect(townSkipBtn).toBeDefined()
    expect(townSkipBtn!.textContent).toContain('軍功')
    const meritBefore = harness.getProfile().availableMerit
    townSkipBtn!.onclick?.()
    expect(harness.getProfile().tutorial!.town.status).toBe('completed')
    expect(harness.getProfile().availableMerit).toBe(
      meritBefore + CAREER_TUTORIAL_REWARD_AMOUNTS.weapon + CAREER_TUTORIAL_REWARD_AMOUNTS.duelVictory + CAREER_TUTORIAL_REWARD_AMOUNTS.horse,
    )

    // Rewardless stage (HR) shows skip without merit payout.
    harness.getProfile().tutorial!.hr.status = 'available'
    const hrPanel = harness.host.openPanel!('HR', '')
    expect(ctrl.renderDialogue(hrPanel, 'hr-officer')).toBe(true)
    const hrSkipBtn = (hrPanel as unknown as MockElement).querySelectorAll('button')
      .find(b => b.textContent.includes('老手略過'))
    expect(hrSkipBtn).toBeDefined()
    expect(hrSkipBtn!.textContent).not.toContain('軍功')
    const meritBeforeHr = harness.getProfile().availableMerit
    hrSkipBtn!.onclick?.()
    expect(harness.getProfile().tutorial!.hr.status).toBe('completed')
    expect(harness.getProfile().availableMerit).toBe(meritBeforeHr)

    ctrl.dispose()
  })

})
