import { describe, expect, it } from 'vitest'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { CAREER_STORAGE_KEY, CareerProfileStore } from '../../src/career/CareerProfileStore'
import { COMMANDER_FOUR_GATE_DEFENSE_ID } from '../../src/career/CommanderFourGateDefenseRoster'
import { acceptCommanderMission, COMMANDER_DECAPITATION_ID, COMMANDER_SKY_RAID_ID } from '../../src/career/CommanderMissionCatalog'
import { MemoryStorage } from '../../src/save/GameStorage'
import { resolveTownScenePlan, townScenePresentation, workerTownMirror } from '../../src/town/TownScenePlan'
import { buildWorkerBattlePeaceLocal, resolveWorkerTownMissionKind } from '../../src/worker/WorkerBattleState'
import { careerRankFixture } from '../helpers/careerRankFixture'

/** The host's save at mission start, as the Worker launch reads it from localStorage. */
function hostSave(templateId: string) {
  const base = createCareerProfile('roman')
  Object.assign(base, careerRankFixture(base.faction, 'commander')); base.totalMerit = 20_000; base.availableMerit = 20_000
  const profile = acceptCommanderMission(base, templateId, `${templateId}-save`)!
  const storage = new MemoryStorage()
  new CareerProfileStore(storage).save(profile)
  return { profile, local: { [CAREER_STORAGE_KEY]: storage.getItem(CAREER_STORAGE_KEY)! } }
}

describe('Worker battle scene parity', () => {
  // The page builds its Town from the save with the mission stripped (#788 dock crenels and #796 gate
  // barricades went missing that way). Every scene choice a viewer sees has to come out the same on both pages.
  it.each([
    ['four-gate defense', COMMANDER_FOUR_GATE_DEFENSE_ID],
    ['sky raid', COMMANDER_SKY_RAID_ID],
    ['decapitation', COMMANDER_DECAPITATION_ID],
  ])('builds the same %s scene on the page as in the Worker', (_name, templateId) => {
    const host = hostSave(templateId)
    const kind = resolveWorkerTownMissionKind(host.profile)!
    const page = new CareerProfileStore(new MemoryStorage(buildWorkerBattlePeaceLocal(host.local))).loadChecked().profile!
    expect(page.activeMission).toBeUndefined()

    const worker = townScenePresentation(resolveTownScenePlan(host.profile, null))
    const mirror = townScenePresentation(resolveTownScenePlan(page, workerTownMirror(host.profile, kind)))
    expect(mirror).toEqual(worker)
  })
})
