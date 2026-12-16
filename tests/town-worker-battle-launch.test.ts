import { describe, expect, it, vi } from 'vitest'
import { CAREER_STORAGE_KEY } from '../src/career/CareerProfileStore'
import { MemoryStorage } from '../src/save/GameStorage'
import { WORKER_BATTLE_LAUNCH_ID, buildWorkerBattlePeaceLocal, prepareWorkerBattleIfNeeded, shouldLaunchWorkerBattle } from '../src/town/worker/WorkerBattleLaunch'

describe('WorkerBattleLaunch routing and peace save copy', () => {
  it('enables worker simulation only for single-player four-gate missions and strips activeMission from the mirror save', () => {
    const base = {
      profile: { activeMission: { kind: 'commander-four-gate-defense' } } as unknown as Parameters<typeof shouldLaunchWorkerBattle>[0]['profile'],
      townEntry: true,
      search: '',
      hasCoopLink: false,
      hasGuestLaunch: false,
      hasWindowCoop: false,
      supportsWorker: true,
    }

    expect(shouldLaunchWorkerBattle(base)).toBe(true)
    expect(shouldLaunchWorkerBattle({ ...base, search: '?nolock' })).toBe(true)
    expect(shouldLaunchWorkerBattle({ ...base, search: '?noworkerbattle' })).toBe(false)
    expect(shouldLaunchWorkerBattle({ ...base, search: '?careerQa=commander-v' })).toBe(false)
    expect(shouldLaunchWorkerBattle({ ...base, townEntry: false })).toBe(false)
    expect(shouldLaunchWorkerBattle({ ...base, hasCoopLink: true })).toBe(false)
    expect(shouldLaunchWorkerBattle({ ...base, hasGuestLaunch: true })).toBe(false)
    expect(shouldLaunchWorkerBattle({ ...base, hasWindowCoop: true })).toBe(false)
    expect(shouldLaunchWorkerBattle({ ...base, supportsWorker: false })).toBe(false)
    expect(shouldLaunchWorkerBattle({ ...base, profile: { activeMission: undefined } })).toBe(false)
    expect(shouldLaunchWorkerBattle({ ...base, profile: { activeMission: { kind: 'bandit' } } as unknown as typeof base.profile })).toBe(false)

    const original = {
      [CAREER_STORAGE_KEY]: JSON.stringify({ version: 2, profile: { faction: 'roman', totalMerit: 1000, activeMission: { id: 'm1', kind: 'commander-four-gate-defense' } } }),
      other: 'keep',
    }
    const peace = buildWorkerBattlePeaceLocal(original)
    expect(JSON.parse(peace[CAREER_STORAGE_KEY])).toEqual({ version: 2, profile: { faction: 'roman', totalMerit: 1000 } })
    expect(JSON.parse(original[CAREER_STORAGE_KEY]).profile.activeMission).toBeDefined()
    expect(peace.other).toBe('keep')

    const corrupt = { [CAREER_STORAGE_KEY]: '{not-json' }
    expect(buildWorkerBattlePeaceLocal(corrupt)[CAREER_STORAGE_KEY]).toBe('{not-json')
  })

  it('drops only its own leftover launch when the battle runs without the worker', async () => {
    const launchKey = 'sagaburst_coop_guest_launch'
    const leftAfter = async (id: string): Promise<string | null> => {
      const session = new MemoryStorage({ [launchKey]: JSON.stringify({ id }), entry: '1' })
      vi.stubGlobal('localStorage', new MemoryStorage())
      vi.stubGlobal('sessionStorage', session)
      vi.stubGlobal('window', { location: { search: '?noworkerbattle' } })
      try {
        expect(await prepareWorkerBattleIfNeeded('entry')).toBe(false)
        expect(session.getItem('entry')).toBe('1')
        return session.getItem(launchKey)
      } finally { vi.unstubAllGlobals() }
    }
    expect(await leftAfter(WORKER_BATTLE_LAUNCH_ID)).toBeNull()
    expect(await leftAfter('a-real-room')).not.toBeNull()
  })
})
