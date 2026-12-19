import { describe, expect, it } from 'vitest'
import { acceptArenaStoryTrial, createArenaTrialMission } from '../../src/career/CareerArenaTrials'
import { createActiveCareerMission } from '../../src/career/CareerMissionState'
import { claimCareerMission, clearCareerMission, cloneCareerProfile, createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { CareerProfileStore, parseCareerProfile } from '../../src/career/CareerProfileStore'
import { careerStoryPurchaseLine } from '../../src/career/CareerStoryEvents'
import { purchaseTownMount } from '../../src/town/TownRules'
import { MemoryStorage } from '../helpers/memoryStorage'

const stats = { damageDealt: 0, damageTaken: 0, kills: 0, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0, survived: true }
const rich = (): CareerProfile => { const p = createCareerProfile('roman'); p.totalMerit = p.availableMerit = 20000; return p }
/** A formal mission settled and its report closed, as the Sergeant's return does. */
function won(profile: CareerProfile, id: string, outcome: 'victory' | 'failure' = 'victory'): CareerProfile {
  const claim = claimCareerMission({ ...profile, activeMission: createActiveCareerMission('career-bandit-camp', 1, 2, 2, id) }, id, outcome, stats)
  return clearCareerMission(claim.profile, id)
}

describe('Career story events: triggers', () => {
  it('offers the Commander invitation only for the first real military-horse purchase', () => {
    const p = rich()
    expect(purchaseTownMount(createCareerProfile('roman'), 'horse').purchased).toBe(false)
    for (const other of ['corgi', 'armored-horse'] as const) expect(purchaseTownMount(p, other).profile.careerStory!.events).toEqual({})
    const first = purchaseTownMount(p, 'horse', 3).profile
    expect(first.careerStory!.events['commander-circuit-race']).toEqual({ status: 'pending' })
    expect(careerStoryPurchaseLine(p, first)).toContain('指揮官聽說你買了戰馬')
    const second = purchaseTownMount(first, 'horse').profile
    expect(careerStoryPurchaseLine(first, second)).toBeNull()
    // The event itself is the receipt: even with no horse and no tutorial record left, a sale and rebuy never reopens it.
    const resold = cloneCareerProfile(second)
    resold.careerStory!.events['commander-circuit-race'] = { status: 'settled' }
    resold.ownedMounts = []; resold.inventory = { version: 1, quantities: {} }; delete resold.selectedMountId; resold.tutorial!.purchases.horse = false
    expect(purchaseTownMount(resold, 'horse').profile.careerStory!.events['commander-circuit-race']).toEqual({ status: 'settled' })
  })

  it('offers the veteran invitation only on the first saved formal victory, not on defeats, trials or tutorial receipts', () => {
    const lost = won(createCareerProfile('roman'), 'lost', 'failure')
    expect(lost.tutorial!.settledMissionIds).toEqual(['lost'])
    expect(lost.careerStory!.events).toEqual({})
    const trial = createCareerProfile('roman')
    trial.activeMission = createArenaTrialMission(trial, 1, 'roman-colosseum', 'plain-trial')!
    expect(claimCareerMission(trial, 'plain-trial', 'victory', stats).profile.careerStory!.events).toEqual({})
    const first = won(lost, 'first')
    expect(first.careerStory!.events['veteran-squad-spar']).toEqual({ status: 'pending' })
    const settled = cloneCareerProfile(first)
    settled.careerStory!.events['veteran-squad-spar'] = { status: 'settled' }
    expect(won(settled, 'second').careerStory!.events['veteran-squad-spar']).toEqual({ status: 'settled' })
  })
})

describe('Career story events: saves', () => {

  it('restores pending, active and settled invitations, and returns an orphaned accepted one instead of consuming it', () => {
    const store = new CareerProfileStore(new MemoryStorage())
    const profile = won(createCareerProfile('roman'), 'win')
    expect(store.save(profile)).toBe(true)
    expect(store.load()!.careerStory!.events['veteran-squad-spar']).toEqual({ status: 'pending' })
    const accepted = acceptArenaStoryTrial(profile, 'roman-colosseum', 'spar-1')!
    expect(accepted.activeMission).toMatchObject({ id: 'spar-1', kind: 'arena-squad-trial', storyEventId: 'veteran-squad-spar' })
    expect(store.save(accepted)).toBe(true)
    expect(store.load()!.careerStory!.events['veteran-squad-spar']).toEqual({ status: 'active', sourceId: 'spar-1' })
    expect(store.load()!.activeMission!.storyEventId).toBe('veteran-squad-spar')
    const orphan = cloneCareerProfile(accepted); delete orphan.activeMission
    expect(parseCareerProfile(JSON.parse(JSON.stringify(orphan)))!.careerStory!.events['veteran-squad-spar']).toEqual({ status: 'pending' })
    const done = claimCareerMission(accepted, 'spar-1', 'victory', stats).profile
    expect(store.save(done)).toBe(true)
    expect(store.load()!.careerStory!.events['veteran-squad-spar']).toEqual({ status: 'settled', sourceId: 'spar-1', outcome: 'victory', merit: 1000 })
    // A tampered receipt rejects the profile instead of reopening an invitation.
    const forged = JSON.parse(JSON.stringify(done)); forged.careerStory.events['veteran-squad-spar'].merit = 99999
    expect(parseCareerProfile(forged)).toBeNull()
  })
})
