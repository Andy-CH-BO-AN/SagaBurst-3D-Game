import { personalSquadFixture } from '../helpers/personalSquadFixture'
import { careerRankFixture } from '../helpers/careerRankFixture'
import { describe, expect, it, vi } from 'vitest'
import { recruitPersonalSquadMember, recruitPersonalSquadMembers } from '../../src/career/CareerPersonalSquad'
import { cloneCareerProfile, createCareerProfile, type CareerRank } from '../../src/career/CareerProfile'
import { MemoryStorage } from '../helpers/memoryStorage'
import { CareerProfileStore, parseCareerProfile } from '../../src/career/CareerProfileStore'
import { careerItemAllocated, careerItemTotal } from '../../src/career/CareerInventory'
import { heavyCavalryRecruitmentChoice } from '../../src/career/CareerRecruitmentCatalog'
function profile(rank: CareerRank = 'captain') { return { ...createCareerProfile('roman'), ...careerRankFixture('roman', rank), rank, totalMerit: 60000, availableMerit: 60000 } }
describe('Personal Squad recruitment and durable identity', () => {
  it('shares the thirty-member cap across Soldier, Captain, Ranger and Commander without spending on member 31', () => {
    let current = profile('commander')
    const types = ['soldier', 'captain', 'ranger', 'commander'] as const
    current.personalSquad = personalSquadFixture(current, Array.from({ length: 30 }, (_, index) => ({
      id: 'personal:' + index, type: types[index % types.length],
    })))
    const save = vi.fn(() => true), old = cloneCareerProfile(current)
    expect(recruitPersonalSquadMember(current, 'commander', save)).toMatchObject({ recruited: false, reason: 'squad-full' })
    expect(current).toEqual(old); expect(save).not.toHaveBeenCalled()
  })
  it('hires a batch in one save that fills the squad, and refuses a batch that overflows it without spending', () => {
    let current = profile('captain')
    current.personalSquad = personalSquadFixture(current, Array.from({ length: 4 }, (_, index) => ({ id: 'personal:' + index, type: 'soldier' as const })))
    const before = cloneCareerProfile(current), save = vi.fn(() => true)
    expect(recruitPersonalSquadMembers(current, 'soldier', 27, save)).toMatchObject({ recruited: false, reason: 'squad-full' })
    expect(current).toEqual(before); expect(save).not.toHaveBeenCalled()
    let n = 0
    const result = recruitPersonalSquadMembers(current, 'soldier', 26, save, () => `personal:batch-${n++}`)
    expect(result).toMatchObject({ recruited: true, recruitedCount: 26 }); expect(save).toHaveBeenCalledTimes(1)
    current = result.profile
    const price = before.availableMerit - current.availableMerit
    expect(current.personalSquad!.members).toHaveLength(30)
    expect(price).toBe(26 * current.personalSquad!.members[29].originalHirePrice)
    expect(new Set(current.personalSquad!.members.map(member => member.id)).size).toBe(30)
  })
  it('stages commander roster, inventory and deduction atomically and preserves all on storage failure', () => {
    const type = 'commander', merit = 58000
    const current = profile('commander'), before = cloneCareerProfile(current), snapshots: unknown[] = []
    class FailedStorage extends MemoryStorage {
      override setItem(_key: string, value: string): void { snapshots.push(JSON.parse(value)); throw new Error('quota') }
    }
    const storage = new FailedStorage()
    const store = new CareerProfileStore(storage)
    const result = recruitPersonalSquadMember(current, type, next => store.save(next))
    expect(result).toMatchObject({ recruited: false, reason: 'save-failed' })
    expect(current).toEqual(before)
    expect(snapshots[0]).toMatchObject({ availableMerit: merit, personalSquad: { members: [{ type, characterTier: 5, heroArchetype: 'commander' }] }, inventory: { quantities: { gladius_standard: 1, scutum_t2: 1, horse: 1 } } })
    expect(recruitPersonalSquadMember(current, type, () => { throw Error('quota') }).recruited).toBe(false)
    expect(current).toEqual(before)
  })
  it('persists a T3 javelin recruit with its owned backup sword and catalog price despite forged UI grants', () => {
    const current = { ...profile(), ...careerRankFixture('viking', 'captain'), faction: 'viking' as const }, store = new CareerProfileStore(new MemoryStorage())
    const choice = { characterTier: 3 as const, recruitmentRole: 'javelin' as const, price: 1, maxHp: 9999, equipment: { melee: 'axe_t5', mount: 'black-cat' } }
    const result = recruitPersonalSquadMember(current, choice, next => store.save(next), () => 'personal:javelin')
    expect(result.recruited).toBe(true)
    const loaded = store.load()!
    expect(loaded).toMatchObject({ totalMerit: 60000, availableMerit: 59700, personalSquad: { members: [
      { id: 'personal:javelin', type: 'soldier', characterFaction: 'viking', characterTier: 3, recruitmentRole: 'javelin', originalHirePrice: 300,
        equipment: { melee: 'rusty_dagger', ranged: 'pilum_basic', shield: null, mount: null } },
    ] } })
    expect(careerItemTotal(loaded, 'rusty_dagger')).toBe(1); expect(careerItemAllocated(loaded, 'rusty_dagger')).toBe(1)
    expect(careerItemTotal(loaded, 'pilum_basic')).toBe(1); expect(careerItemAllocated(loaded, 'pilum_basic')).toBe(1)
    expect(careerItemTotal(loaded, 'axe_t5')).toBe(0); expect(careerItemTotal(loaded, 'black-cat')).toBe(0)
    const afterCareerFactionChange = parseCareerProfile({ ...loaded, ...careerRankFixture('roman', loaded.rank), faction: 'roman' })!
    expect(afterCareerFactionChange.personalSquad).toEqual(loaded.personalSquad)
    expect(afterCareerFactionChange.inventory).toEqual(loaded.inventory)
  })
  it('hires a T2 soldier as Heavy Cavalry with the lance, shield and armored mount, and a reload keeps it heavy; a heavy archer is refused', () => {
    const current = profile(), store = new CareerProfileStore(new MemoryStorage())
    const forged = { ...heavyCavalryRecruitmentChoice('roman', 2), recruitmentRole: 'archer' as const }
    expect(recruitPersonalSquadMember(current, forged, next => store.save(next)).reason).toBe('invalid-product')
    const result = recruitPersonalSquadMember(current, heavyCavalryRecruitmentChoice('roman', 2), next => store.save(next), () => 'personal:heavy')
    expect(result.recruited).toBe(true)
    const [member] = store.load()!.personalSquad!.members
    expect(member).toMatchObject({ id: 'personal:heavy', type: 'soldier', characterTier: 2, heavyCavalry: true, originalHirePrice: 200,
      equipment: { melee: 'steel_lance', ranged: null, shield: 'scutum_t2', mount: 'armored-horse' } })
    expect(member.heroArchetype).toBeUndefined()
  })
})
