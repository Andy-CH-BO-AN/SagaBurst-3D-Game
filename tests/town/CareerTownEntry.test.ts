import { careerRankFixture } from '../helpers/careerRankFixture'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { acceptCaptainFrontline } from '../../src/career/CaptainBattleLaunch'
import { acceptCareerOutpostRelief } from '../../src/career/CareerOutpostMission'
import { createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { CAREER_STORAGE_KEY, CareerProfileStore } from '../../src/career/CareerProfileStore'
import { COMMANDER_FOUR_GATE_DEFENSE_ID } from '../../src/career/CommanderFourGateDefenseRoster'
import { enterCareerTown } from '../../src/town/CareerTownEntry'
import { shouldResumeCareerTown } from '../../src/career/CareerResumeRouting'
import { showCommanderRetirementEnding } from '../../src/town/TownRetirementUI'
import { TownScene } from '../../src/town/TownScene'
import { HorseAssetLoadError } from '../../src/world/HorseAssetRegistry'
import { MemoryStorage } from '../helpers/memoryStorage'
import { claimCareerMission } from '../../src/career/CareerProfile'
import { acceptHeavyFieldMission } from '../../src/career/HeavyFieldMission'
import { claimCareerFieldResult } from '../../src/career/CareerPrisonBreak'
import { CareerPrisonBreakScene } from '../../src/arena/CareerPrisonBreakScene'

vi.mock('../../src/town/TownScene', () => ({ TownScene: { create: vi.fn() } }))
vi.mock('../../src/town/TownUI', () => ({ installTownStyles: vi.fn() }))

interface FactionViewDouble {
  options: { initialFaction?: 'roman' | 'viking'; backLabel?: string; onStart(faction: 'roman' | 'viking'): Promise<void>; onBack(): void }
  mount: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn>; setBusy: ReturnType<typeof vi.fn>
  showError: ReturnType<typeof vi.fn>; setVisible: ReturnType<typeof vi.fn>; setCommittedFaction: ReturnType<typeof vi.fn>
}
const factionViews = vi.hoisted(() => [] as FactionViewDouble[])
vi.mock('../../src/town/FactionSelectionUI', () => ({ FactionSelectionUI: class {
  mount = vi.fn(); dispose = vi.fn(); setBusy = vi.fn(); showError = vi.fn(); setVisible = vi.fn(); setCommittedFaction = vi.fn()
  constructor(readonly options: FactionViewDouble['options']) { factionViews.push(this) }
} }))

interface EntryElement {
  textContent: string; style: Record<string, string>; children: EntryElement[]; tag: string; removed: boolean
  tabIndex?: number; hidden?: boolean; disabled?: boolean
  onanimationend: null | ((event: { target: EntryElement; animationName: string }) => void)
  onclick: null | (() => void); append(...children: EntryElement[]): void; remove: ReturnType<typeof vi.fn>
  replaceChildren(...children: EntryElement[]): void; querySelectorAll(selector: string): EntryElement[]
  focus: ReturnType<typeof vi.fn>; setAttribute(name: string, value: string): void
}
function element(tag = 'div'): EntryElement {
  const value: EntryElement = {
    textContent: '', style: {}, children: [], onclick: null, onanimationend: null, tag, removed: false,
    append(...children) { this.children.push(...children) },
    replaceChildren(...children) { this.children = children; this.removed = false },
    querySelectorAll(selector) { return this.children.flatMap(child => [...(child.tag === selector ? [child] : []), ...child.querySelectorAll(selector)]) },
    focus: vi.fn(), setAttribute: vi.fn(),
    remove: vi.fn(() => { value.removed = true }),
  }
  return value
}
function findText(root: EntryElement, text: string): EntryElement | undefined {
  if (root.removed) return undefined
  if (root.textContent === text) return root
  return root.children.map(child => findText(child, text)).find(Boolean)
}

function settledTownDefeatProfile(): CareerProfile {
  const profile = createCareerProfile('roman')
  profile.starterWeaponId = 'gladius_rusty'; Object.assign(profile.inventory!.quantities, Object.fromEntries(['gladius_rusty'].map(id => [id, 1]))); profile.ownedWeapons = ['gladius_rusty'];
  Object.assign(profile, careerRankFixture(profile.faction, 'veteran')); profile.totalMerit = 13426; profile.availableMerit = 2659
  profile.claimedBattleIds = ['completed-battle']
  profile.townEvent = { id: 'patrol-hostility', state: 'settled', result: 'player_defeated', penalty: 100 }
  profile.raceRecords = [{ sessionId: 'earlier-race', raceId: 'race-1', scheduleVersion: 3, result: 'win', legalFinish: true, playerSeconds: 75, merit: 100 }]
  profile.racePlayerState = {
    actorId: 'player', mountId: 'horse', position: { x: -120, y: .9, z: -50, yaw: 0 },
    mountPosition: { x: -120, y: 0, z: -50, yaw: 0 }, hp: 0, mountHp: 80,
    stamina: 34, mounted: false, dead: true, checkpoint: 5, finishSeconds: 75,
  }
  profile.playerAerialState = {
    sceneKey: 'town-home', position: { x: -120, y: 14, z: -50, yaw: 0 }, hp: 0, dead: true,
  }
  return profile
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); factionViews.length = 0 })

describe('Town load failure recovery', () => {
  it('leaves an unreadable four-gate battle from the career entry and keeps the enlistment', async () => {
    const local = new MemoryStorage(), body = element()
    vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', new MemoryStorage())
    vi.stubGlobal('document', { body, createElement: (tag: string) => element(tag) })
    vi.stubGlobal('location', { search: '?nolock' }); vi.stubGlobal('window', {})
    const store = new CareerProfileStore(local)
    const profile = createCareerProfile('roman')
    profile.totalMerit = 200; profile.availableMerit = 40
    expect(store.save(profile)).toBe(true)
    const rejected = { ...store.load()!, activeMission: { kind: 'commander-four-gate-defense', templateId: COMMANDER_FOUR_GATE_DEFENSE_ID, id: 'stuck-gate' } }
    const bytes = JSON.stringify(rejected)
    local.setItem(CAREER_STORAGE_KEY, bytes)
    expect(store.loadChecked().profile).toBeNull()
    expect(store.save(profile)).toBe(false)
    expect(local.getItem(CAREER_STORAGE_KEY)).toBe(bytes)
    vi.mocked(TownScene.create).mockResolvedValue({ start: vi.fn() } as unknown as TownScene)
    enterCareerTown(element() as unknown as HTMLElement, vi.fn(), vi.fn())
    const leaveMission = findText(body, '離開任務')
    expect(leaveMission).toBeDefined()
    expect(findText(body, '返回主選單')).toBeDefined()
    leaveMission!.onclick!()
    await Promise.resolve()
    expect(local.getItem(CAREER_STORAGE_KEY)).not.toBe(bytes)
    const resumed = store.load()!
    expect(resumed.activeMission).toBeUndefined()
    expect(resumed.totalMerit).toBe(200)
    expect(resumed.availableMerit).toBe(40)
    const started = vi.mocked(TownScene.create).mock.calls[0][1]
    expect(started.activeMission).toBeUndefined()
    expect(started.totalMerit).toBe(200)
  })

  it('does not offer to leave a mission when the career bytes themselves are unreadable', () => {
    const local = new MemoryStorage(), body = element()
    vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', new MemoryStorage())
    vi.stubGlobal('document', { body, createElement: (tag: string) => element(tag) })
    vi.stubGlobal('location', { search: '?nolock' }); vi.stubGlobal('window', {})
    const store = new CareerProfileStore(local)
    const bytes = JSON.stringify({ ...createCareerProfile('roman'), version: 1 })
    local.setItem(CAREER_STORAGE_KEY, bytes)
    enterCareerTown(element() as unknown as HTMLElement, vi.fn(), vi.fn())
    expect(findText(body, '離開任務')).toBeUndefined()
    expect(findText(body, '返回主選單')).toBeDefined()
    expect(store.abandonRejectedFourGateMission()).toBeNull()
    expect(local.getItem(CAREER_STORAGE_KEY)).toBe(bytes)
  })

  it('shows a retryable horse-load error without recovering the mission or altering its saved state, and retries only once', async () => {
    const local = new MemoryStorage(), body = element()
    vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', new MemoryStorage())
    vi.stubGlobal('document', { body, createElement: (tag: string) => element(tag) })
    vi.stubGlobal('location', { search: '?nolock' }); vi.stubGlobal('window', {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const profile = acceptCareerOutpostRelief({ ...createCareerProfile('roman'), ...careerRankFixture('roman', 'captain'), rank: 'captain', totalMerit: 20000,
      completedOutpostStages: [1, 2, 3], starterWeaponId: 'gladius_rusty', inventory: { version: 1 as const, quantities: Object.fromEntries(['gladius_rusty', 'horse'].map(id => [id, 1])) }, ownedWeapons: ['gladius_rusty'], ownedMounts: ['horse'] }, 'horse-retry')!
    const store = new CareerProfileStore(local); expect(store.save(profile)).toBe(true)
    const saved = local.getItem(CAREER_STORAGE_KEY), start = vi.fn(), recover = vi.fn()
    vi.mocked(TownScene.create).mockRejectedValueOnce(new HorseAssetLoadError('重甲戰馬載入逾時（30 秒），請重試。'))
      .mockResolvedValue({ start } as unknown as TownScene)
    enterCareerTown(element() as unknown as HTMLElement, vi.fn(), vi.fn(), recover)
    await Promise.resolve()
    expect(start).not.toHaveBeenCalled(); expect(recover).not.toHaveBeenCalled()
    expect(local.getItem(CAREER_STORAGE_KEY)).toBe(saved)
    expect(body.children.some(child => child.textContent.includes('重甲戰馬載入逾時'))).toBe(true)
    const retry = findText(body, '重試載入城鎮')!
    expect(retry).toBeDefined()
    retry.onclick!(); retry.onclick!()
    await Promise.resolve()
    expect(TownScene.create).toHaveBeenCalledTimes(2)
    expect(start).toHaveBeenCalledTimes(1)
    expect(local.getItem(CAREER_STORAGE_KEY)).toBe(saved)
  })

  it('retries a failed tutorial launch with the same chosen Career and session while rejecting duplicate starts', async () => {
    const local = new MemoryStorage(), body = element()
    vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', new MemoryStorage())
    vi.stubGlobal('document', { body, createElement: (tag: string) => element(tag) })
    vi.stubGlobal('location', { search: '?nolock' }); vi.stubGlobal('window', {})
    let finishLaunch = () => {}
    const training = vi.fn<(context: { careerId: string; sessionId: string; stage: string }) => Promise<void>>()
      .mockRejectedValueOnce(new Error('asset unavailable'))
      .mockImplementationOnce(() => new Promise<void>(resolve => { finishLaunch = resolve }))
    enterCareerTown(element() as unknown as HTMLElement, vi.fn(), vi.fn(), undefined, training)
    const view = factionViews[0], store = new CareerProfileStore(local)
    expect(local.getItem(CAREER_STORAGE_KEY)).toBeNull()
    expect(training).not.toHaveBeenCalled()
    await view.options.onStart('viking')
    const first = store.loadChecked().profile!
    expect(first).toMatchObject({ faction: 'viking', rank: 'recruit', ownedWeapons: [], equipment: {}, inventory: { quantities: {} } })
    expect(first.starterWeaponId).toBeUndefined()
    expect(view.showError).toHaveBeenCalledWith(expect.stringContaining('角色存好了'))
    expect(view.showError).not.toHaveBeenCalledWith(expect.stringContaining('asset unavailable'))
    expect(view.setVisible).toHaveBeenLastCalledWith(true)
    expect(view.dispose).not.toHaveBeenCalled()
    const retry = view.options.onStart('roman')
    try {
      await view.options.onStart('roman')
      expect(training).toHaveBeenCalledTimes(2)
      const [[failedContext], [retryContext]] = training.mock.calls
      expect(retryContext).toEqual(failedContext)
      expect(store.loadChecked().profile!.tutorial?.careerId).toBe(first.tutorial!.careerId)
      expect(store.loadChecked().profile!.faction).toBe('viking')
    } finally { finishLaunch(); await retry }
    expect(view.dispose).toHaveBeenCalledOnce()
    const saved = local.getItem(CAREER_STORAGE_KEY)
    await view.options.onStart('roman')
    expect(training).toHaveBeenCalledTimes(2)
    expect(local.getItem(CAREER_STORAGE_KEY)).toBe(saved)
  })

  it('saves death-return checkpoint cleanup before rebuilding town and retries without altering the settled battle', async () => {
    const local = new MemoryStorage(), body = element()
    vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', new MemoryStorage())
    vi.stubGlobal('document', { body, createElement: () => element() })
    vi.stubGlobal('location', { search: '?nolock' }); vi.stubGlobal('window', {})
    const store = new CareerProfileStore(local)
    expect(store.save(settledTownDefeatProfile())).toBe(true)
    const original = store.load()!, serialized = local.getItem(CAREER_STORAGE_KEY)
    // The battle mission was interrupted by town hostility; no race is currently active.
    expect(original.activeMission).toBeUndefined()
    expect(original.activeRace).toBeUndefined()
    const savedAtCreation: (CareerProfile | null)[] = [], start = vi.fn()
    vi.mocked(TownScene.create).mockImplementation(async () => {
      savedAtCreation.push(store.load())
      return { start } as unknown as TownScene
    })
    enterCareerTown(element() as unknown as HTMLElement, vi.fn(), vi.fn())
    await Promise.resolve()
    const [, , , restart] = vi.mocked(TownScene.create).mock.calls[0]
    local.failWrites = true
    restart(original, 'death-return')
    await Promise.resolve()
    expect(start).toHaveBeenCalledOnce()
    expect(savedAtCreation).toHaveLength(1)
    expect(local.getItem(CAREER_STORAGE_KEY)).toBe(serialized)
    const retry = body.children.flatMap(child => child.children).find(child => child.textContent === '再試一次')
    expect(retry).toBeDefined()
    local.failWrites = false
    retry!.onclick!()
    await Promise.resolve()
    const expected = { ...original, playerAerialState: undefined, racePlayerState: undefined }
    expect(start).toHaveBeenCalledTimes(2)
    expect(savedAtCreation[1]).toEqual(expected)
    const [, rebuiltProfile] = vi.mocked(TownScene.create).mock.calls[1]
    expect(rebuiltProfile).toEqual(expected)
    expect(store.load()).toEqual(expected)
    expect(original.racePlayerState).toMatchObject({ hp: 0, dead: true })
    expect(original.playerAerialState).toMatchObject({ hp: 0, dead: true })
  })
})

describe('Captain battlefield Career entry routing', () => {
  it('重整被俘存檔保留逃脫說明，保存失敗可重試，成功後直接部署且不重發軍功', async () => {
    const local = new MemoryStorage(), body = element()
    vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', new MemoryStorage())
    vi.stubGlobal('document', { body, createElement: (tag: string) => element(tag) })
    vi.stubGlobal('location', { search: '?nolock' }); vi.stubGlobal('window', {})
    const accepted = acceptHeavyFieldMission({ ...createCareerProfile('roman'), ...careerRankFixture('roman', 'soldier'), rank: 'soldier', totalMerit: 300, availableMerit: 300 }, 'soldier-iron-encounter', 'capture-reload')!
    const stats = { damageDealt: 20, damageTaken: 100, kills: 0, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0, survived: false }
    const captured = claimCareerFieldResult(accepted, accepted.activeMission!.id, 'failure', stats, stats, 'viking').profile
    const store = new CareerProfileStore(local); expect(store.save(captured)).toBe(true)
    const saved = store.load()!, start = vi.fn()
    const create = vi.spyOn(CareerPrisonBreakScene, 'create').mockResolvedValue({ start, dispose: vi.fn() } as unknown as CareerPrisonBreakScene)
    enterCareerTown(element() as unknown as HTMLElement, vi.fn(), vi.fn())
    const briefing = body.children.find(child => child.children.some(item => item.textContent.includes('你被俘虜了')))!
    expect(briefing.children[0].textContent).toContain('武器已被沒收')
    expect(briefing.children[0].textContent).toContain('擊倒 10 名看守')
    expect(briefing.children[0].textContent).toContain('存活隊友穿過出口')
    expect(briefing.children[0].textContent).toContain(`原戰役軍功：${saved.activeMission!.result!.merit.total}`)
    const begin = findText(body, '開始越獄')!
    local.failWrites = true; begin.onclick!()
    expect(store.load()).toEqual(saved); expect(create).not.toHaveBeenCalled()
    expect(briefing.children[0].textContent).toContain('請重試')
    local.failWrites = false; begin.onclick!(); await Promise.resolve()
    expect(store.load()!.activeMission!.prisonBreak!.stage).toBe('escape')
    expect(store.load()!.totalMerit).toBe(saved.totalMerit)
    expect(create).toHaveBeenCalledOnce(); expect(start).toHaveBeenCalledOnce()
  })
  it('saves completed battlefield resident recovery before rebuilding town and retries a refused write', async () => {
    const local = new MemoryStorage(), body = element()
    vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', new MemoryStorage())
    vi.stubGlobal('document', { body, createElement: () => element() })
    vi.stubGlobal('location', { search: '?nolock' }); vi.stubGlobal('window', {})
    const fresh = { ...createCareerProfile('roman'), ...careerRankFixture('roman', 'commander' as const), rank: 'commander' as const, totalMerit: 20000,
      starterWeaponId: 'gladius_rusty', inventory: { version: 1 as const, quantities: Object.fromEntries(['gladius_rusty'].map(id => [id, 1])) }, ownedWeapons: ['gladius_rusty'] }
    const accepted = acceptCaptainFrontline(fresh, 'completed-return')!
    const profile = claimCareerMission(accepted, accepted.activeMission!.id, 'victory', {
      damageDealt: 0, damageTaken: 0, kills: 0, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0, survived: true,
    }).profile
    profile.civilianCommandSquad = { type: 'civilian-command', squadId: 'civilians', townFaction: 'roman', sceneKey: 'town:roman',
      actorIds: ['merchant'], owners: { merchant: 'player' }, members: { merchant: { status: 'dead', hp: 0 } } }
    const store = new CareerProfileStore(local); expect(store.save(profile)).toBe(true)
    const merit = profile.totalMerit
    vi.mocked(TownScene.create).mockImplementation(async (_container, restored) => {
      expect(store.load()?.activeMission).toBeUndefined()
      expect(restored.civilianCommandSquad?.actorIds).toHaveLength(21)
      expect(restored.civilianCommandSquad?.members.merchant).toMatchObject({ status: 'deployed', order: 'attack' })
      expect(restored.civilianCommandSquad?.members.merchant.hp).toBeUndefined() // New actor owns full default resources.
      return { start: vi.fn() } as unknown as TownScene
    })
    local.failWrites = true
    enterCareerTown(element() as unknown as HTMLElement, vi.fn(), vi.fn())
    await Promise.resolve()
    expect(TownScene.create).not.toHaveBeenCalled()
    expect(store.load()?.civilianCommandSquad?.members.merchant).toMatchObject({ status: 'dead', hp: 0 })
    local.failWrites = false
    body.children[0].children.find(child => child.textContent === '重試返回小鎮')!.onclick!()
    await Promise.resolve()
    expect(TownScene.create).toHaveBeenCalledOnce()
    const returned = store.load()!
    expect(returned.totalMerit).toBe(merit)
    expect(returned.civilianCommandSquad?.owners.merchant).toBe('daily')
  })
})

describe('Retirement ending lifecycle', () => {
  it('reopens on the ending once, right after a worker final battle saved it, and on the main menu after that', () => {
    const profile = createCareerProfile('roman')
    profile.careerRetirement = { version: 1, phase: 'completed', acceptedAt: 1, combatElapsedSeconds: 300, outcome: 'escaped' }
    // The worker page always leaves with the Town flag set; only the ending flag may route into Career.
    expect(shouldResumeCareerTown(profile, true, true)).toBe(true)
    expect(shouldResumeCareerTown(profile, true, false)).toBe(false)
  })

  it('disposes replaced and departed overlays and rejects callbacks retained by detached buttons', () => {
    const body = element(), home = vi.fn(), newCareer = vi.fn()
    vi.stubGlobal('document', { body, createElement: (tag: string) => element(tag) })
    const profile = createCareerProfile('roman')
    profile.careerRetirement = { version: 1, phase: 'completed', acceptedAt: 1, combatElapsedSeconds: 0, outcome: 'escaped' }
    const show = () => showCommanderRetirementEnding(profile, { home, newCareer })
    const closeFirst = show()
    expect(findText(body, '帶旗離城')).not.toBeNull()
    const firstHome = findText(body, '返回主選單')!
    const staleHome = firstHome.onclick!
    const closeSecond = show()
    expect(body.children.filter(child => !child.removed)).toHaveLength(1)
    expect(firstHome.onclick).toBeNull()
    closeFirst(); staleHome()
    expect(home).not.toHaveBeenCalled()
    findText(body, '返回主選單')!.onclick!()
    expect(home).toHaveBeenCalledOnce()
    expect(body.children.filter(child => !child.removed)).toHaveLength(0)
    closeSecond()
    const closeThird = show()
    findText(body, '開啟新生涯')!.onclick!()
    findText(body, '取消')!.onclick!()
    expect(body.children.filter(child => !child.removed)).toHaveLength(1)
    expect(newCareer).not.toHaveBeenCalled()
    closeThird(); closeThird()
    expect(body.children.filter(child => !child.removed)).toHaveLength(0)
    expect(home).toHaveBeenCalledOnce()
  })
})
