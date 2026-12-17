import { describe, expect, it, vi } from 'vitest'
import { createEmptyBattleConfig, type BattleConfig } from '../src/battle/BattleConfig'
import { createDefaultDefensePlayerLoadout, type DefenseCampaignLaunchConfig } from '../src/campaign/DefenseCampaignLaunch'
import { CAREER_STORAGE_KEY } from '../src/career/CareerProfileStore'
import { MemoryStorage } from '../src/save/GameStorage'
import {
  WORKER_BATTLE_LAUNCH_ID,
  buildWorkerBattlePeaceLocal,
  countBattleConfigUnits,
  countDefenseCampaignUnits,
  prepareWorkerBattleIfNeeded,
  shouldLaunchGameWorkerBattle,
  shouldLaunchWorkerBattle,
} from '../src/town/worker/WorkerBattleLaunch'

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

  it('routes Custom Battle and Defense Campaign to GameBattleWorker only at >= 300 single-player units', () => {
    const customConfig = (vikingCount: number, romanCount: number, spectator = false): BattleConfig => {
      const cfg = createEmptyBattleConfig()
      cfg.spectator = spectator
      cfg.viking.viking_berserker = { 1: vikingCount, 2: 0, 3: 0, 4: 0, 5: 0 }
      cfg.roman.roman_heavy_infantry = { 1: romanCount, 2: 0, 3: 0, 4: 0, 5: 0 }
      return cfg
    }
    const campaignConfig = (stageId: DefenseCampaignLaunchConfig['stageId'], defenders: number): DefenseCampaignLaunchConfig => ({
      type: 'defense',
      defenderFaction: 'roman',
      stageId,
      defenderArmy: { roman_heavy_infantry: { 1: defenders, 2: 0, 3: 0 } },
      playerLoadout: createDefaultDefensePlayerLoadout('roman'),
    })
    const base = {
      search: '',
      hasCoopLink: false,
      hasGuestLaunch: false,
      hasWindowCoop: false,
      supportsWorker: true,
    }

    // 299 total (149 + 149 + 1 player) stays single-player; 300 total (150 + 149 + 1 player) enters worker.
    expect(countBattleConfigUnits(customConfig(149, 149))).toBe(299)
    expect(countBattleConfigUnits(customConfig(150, 149))).toBe(300)
    expect(shouldLaunchGameWorkerBattle({ ...base, battleConfig: customConfig(149, 149) })).toBe(false)
    expect(shouldLaunchGameWorkerBattle({ ...base, battleConfig: customConfig(150, 149) })).toBe(true)
    // Spectator omits the player combatant: 150 + 149 = 299 stays single-player, 150 + 150 = 300 enters worker.
    expect(shouldLaunchGameWorkerBattle({ ...base, battleConfig: customConfig(150, 149, true) })).toBe(false)
    expect(shouldLaunchGameWorkerBattle({ ...base, battleConfig: customConfig(150, 150, true) })).toBe(true)

    // Defense Campaign: Stage 6 with 90 defenders = 90 + 150 + 2 + 50 + 1 = 293 (< 300); Stage 7 with 90 defenders = 303 (>= 300).
    expect(countDefenseCampaignUnits(campaignConfig(6, 90))).toBe(293)
    expect(countDefenseCampaignUnits(campaignConfig(7, 90))).toBe(303)
    expect(shouldLaunchGameWorkerBattle({ ...base, campaignConfig: campaignConfig(6, 90) })).toBe(false)
    expect(shouldLaunchGameWorkerBattle({ ...base, campaignConfig: campaignConfig(7, 90) })).toBe(true)

    // Opt-out, co-op, training, and Career standalone missions stay off the Custom/Campaign worker gate.
    expect(shouldLaunchGameWorkerBattle({ ...base, search: '?noworkerbattle', battleConfig: customConfig(150, 150) })).toBe(false)
    expect(shouldLaunchGameWorkerBattle({ ...base, hasCoopLink: true, battleConfig: customConfig(150, 150) })).toBe(false)
    expect(shouldLaunchGameWorkerBattle({ ...base, trainingGround: true, battleConfig: customConfig(150, 150) })).toBe(false)
    expect(shouldLaunchGameWorkerBattle({
      ...base,
      battleConfig: { ...customConfig(150, 150), careerFelineMissionId: 'm-feline' },
    })).toBe(false)
    expect(shouldLaunchGameWorkerBattle({
      ...base,
      campaignConfig: { ...campaignConfig(9, 90), careerMissionId: 'm-outpost' },
    })).toBe(false)
  })
})
