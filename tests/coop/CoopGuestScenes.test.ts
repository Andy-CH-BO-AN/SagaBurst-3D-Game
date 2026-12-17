import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { CareerProfileStore } from '../../src/career/CareerProfileStore'
import { launchCoopGuestTown } from '../../src/coop/CoopGuestScenes'
import { TownScene } from '../../src/town/TownScene'
import { MemoryStorage } from '../helpers/memoryStorage'

vi.mock('../../src/town/TownScene', () => ({ TownScene: { create: vi.fn() } }))
// The worker is already simulating the four-gate siege; the page has only to draw it.
vi.mock('../../src/worker/WorkerBattleState', () => ({
  isWorkerBattleActive: () => true,
  getActiveWorkerSession: () => ({ townMissionKind: 'commander-four-gate-defense' }),
  preloadWorkerBattleHeroAssets: async () => {},
  waitForWorkerBattleReady: async () => {},
  setWorkerBattleProgressHandler: () => {},
  terminateWorkerBattle: vi.fn(),
}))

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('Worker siege guest Town entry', () => {
  it('keeps the loading screen up until the siege army is mirrored on the page', async () => {
    const overlay = { textContent: '', style: { cssText: '' }, setAttribute() {}, remove: vi.fn() }
    vi.stubGlobal('document', { createElement: () => overlay, body: { append() {} } })
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', new MemoryStorage())
    new CareerProfileStore().save(createCareerProfile('roman'))
    let mirrored!: () => void, waiting!: () => void
    const reachedMirrorWait = new Promise<void>(resolve => { waiting = resolve })
    const town = {
      startCoopGuest: vi.fn(), startCommandRelay: vi.fn(),
      waitForCoopMirror: vi.fn(() => { waiting(); return new Promise<void>(resolve => { mirrored = resolve }) }),
    }
    vi.mocked(TownScene.create).mockResolvedValue(town as never)

    const entry = launchCoopGuestTown({} as HTMLElement)
    await Promise.race([reachedMirrorWait, entry])
    expect(town.waitForCoopMirror).toHaveBeenCalled()
    // The page already joined the simulation, but nobody is on screen yet.
    expect(town.startCoopGuest).toHaveBeenCalled()
    expect(town.startCommandRelay).toHaveBeenCalled()
    expect(overlay.remove).not.toHaveBeenCalled()
    mirrored()
    await entry
    expect(overlay.remove).toHaveBeenCalledOnce()
  })
})
