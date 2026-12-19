import { careerRankFixture } from '../helpers/careerRankFixture'
import { bulkCareerEquipment, changeTownEquipment, type TownEquipmentContext } from '../../src/career/CareerTownEquipment'
import { describe, expect, it, vi } from 'vitest'
import { availableCareerItem, careerItemAllocated, careerItemTotal, careerItemTotals, type PersonalEquipmentSlot } from '../../src/career/CareerInventory'
import { recruitPersonalSquadMember, sellPersonalSquadMember, sellPersonalSquadMembers, upgradePersonalSquadSkills, type PersonalSquadAuthority, type PersonalSquadMemberType } from '../../src/career/CareerPersonalSquad'
import { normalizePersonalSkills } from '../../src/career/PersonalSquadSkills'
import { cloneCareerProfile, createCareerProfile, purchaseCareerContent, type CareerPurchaseRequest, type CareerProfile, type CareerRank } from '../../src/career/CareerProfile'
import { CareerProfileStore, parseCareerProfile } from '../../src/career/CareerProfileStore'
import { TownEquipment } from '../../src/town/TownEquipment'
import { purchaseTownEquipment, purchaseTownMount, sellTownProduct } from '../../src/town/TownRules'
import { MemoryStorage } from '../helpers/memoryStorage'

function harness(rank: CareerRank = 'captain', faction: CareerProfile['faction'] = 'roman') {
  let profile: CareerProfile = { ...createCareerProfile(faction), ...careerRankFixture(faction, rank), rank, totalMerit: 60000, availableMerit: 60000 }
  const storage = new MemoryStorage()
  const store = new CareerProfileStore(storage)
  const authority: PersonalSquadAuthority = { state: 'RESERVE' }
  const context: TownEquipmentContext = { townFaction: faction, peaceful: true, personalState: 'RESERVE', safeActorIds: new Set() }
  const read = () => profile
  const save = (next: CareerProfile) => { if (!store.save(next)) return false; profile = next; return true }
  return { read, save, store, authority, context, fail: () => { storage.failWrites = true }, set: (next: CareerProfile) => { profile = next },
    hire(type: PersonalSquadMemberType = 'soldier') { const result = recruitPersonalSquadMember(profile, type, save); expect(result.recruited).toBe(true); const id = profile.personalSquad!.members.at(-1)!.id; context.safeActorIds = new Set([...context.safeActorIds, id]); return id },
    buy(id: string) { const result = ['horse', 'corgi', 'black-cat', 'snow-leopard', 'xongkoro'].includes(id) ? purchaseTownMount(profile, id) : purchaseTownEquipment(profile, id); expect(result.purchased).toBe(true); expect(save(result.profile)).toBe(true) },
    change(id: string, slot: PersonalEquipmentSlot, item: string | null) { return changeTownEquipment(read, { ...context, personalState: authority.state, safeActorIds: context.safeActorIds }, id, slot, item, save) },
    sell(id: string) { return sellPersonalSquadMember(read, authority, id, save) },
    sellMany(ids: string[]) { return sellPersonalSquadMembers(read, authority, ids, save) },
  }
}
function balanced(profile: CareerProfile) {
  for (const [id, count] of Object.entries(careerItemTotals(profile))) {
    expect(availableCareerItem(profile, id) + careerItemAllocated(profile, id)).toBe(count)
    expect(careerItemAllocated(profile, id)).toBeLessThanOrEqual(count)
  }
}
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class { async parseAsync() { return { scene: { traverse() {} } } } },
}))

describe('Shared Career quantity inventory and personal equipment', () => {
  it('lets a Recruit trade T5 shield and transfer its remaining copy without duplicating allocations', () => {
    const { shieldId, name } = { shieldId: 'commander_shield_t5', name: '月桂聖壁 Laurelguard Aegis' }
    const h = harness('recruit'), before = cloneCareerProfile(h.read())
    const result = purchaseTownEquipment(h.read(), 'axe_t5', 2)
    expect(result.purchased).toBe(true)
    expect(h.read()).toEqual(before)
    expect(h.save(result.profile)).toBe(true)
    expect(careerItemTotal(h.read(), shieldId)).toBe(0)
    const shields = purchaseTownEquipment(h.read(), shieldId, 2)
    expect(shields.purchased).toBe(true)
    expect(h.save(shields.profile)).toBe(true)
    const equipment = new TownEquipment(h.read, h.save)
    expect(equipment.inventoryStacks.find(stack => stack.item.id === 'axe_t5')).toMatchObject({ quantity: 2, item: { tier: 5 } })
    expect(equipment.inventoryStacks.find(stack => stack.item.id === shieldId)).toMatchObject({
      quantity: 2, item: { name, tier: 5 },
    })
    expect(equipment.canEquipWeapon('axe_t5')).toBe(true)
    expect(equipment.equipWeapon('axe_t5')).toBe(true)
    expect(equipment.equipWeapon(shieldId)).toBe(true)
    const loaded = h.store.load()!
    expect(loaded).toMatchObject({ rank: 'recruit', equipment: { melee: 'axe_t5', shield: shieldId } })
    expect(careerItemTotal(loaded, 'axe_t5')).toBe(2)
    expect(careerItemTotal(loaded, shieldId)).toBe(2)
    expect(careerItemAllocated(loaded, shieldId)).toBe(1)
    expect(availableCareerItem(loaded, shieldId)).toBe(1)
    const sold = sellTownProduct(loaded, shieldId)
    expect(sold.sold).toBe(true)
    expect(h.save(sold.profile)).toBe(true)
    const remaining = h.store.load()!
    expect(careerItemTotal(remaining, shieldId)).toBe(1)
    expect(remaining.equipment?.shield).toBe(shieldId)
    expect(sellTownProduct(remaining, shieldId)).toMatchObject({ sold: false, reason: 'allocated' })
    balanced(remaining)
    // Continue the same purchased-copy lifecycle with an eligible private soldier.
    // Appointment eligibility is covered by its own owner; no new shield is granted.
    h.set({ ...remaining, ...careerRankFixture((remaining).faction, 'captain'), rank: 'captain' })
    const member = h.hire('soldier')
    const equipped = new TownEquipment(h.read, h.save)
    equipped.unequipShield()
    expect(h.change(member, 'shield', shieldId).changed).toBe(true)
    const assigned = h.store.load()!
    expect(assigned.equipment?.shield).toBeNull()
    expect(assigned.personalSquad!.members.find(candidate => candidate.id === member)!.equipment!.shield).toBe(shieldId)
    expect(careerItemTotal(assigned, shieldId)).toBe(1)
    expect(careerItemAllocated(assigned, shieldId)).toBe(1)
    expect(availableCareerItem(assigned, shieldId)).toBe(0)
    expect(sellTownProduct(assigned, shieldId)).toMatchObject({ sold: false, reason: 'allocated' })
    balanced(assigned)
  })
  it('bulk-swaps shields for every safe member, archers included, without lowering a shield tier', () => {
    const h = harness('captain'), soldier = h.hire('soldier'), ranger = h.hire('ranger')
    h.buy('scutum_t3'); h.buy('scutum_t3')
    const result = bulkCareerEquipment(h.read, { ...h.context, safeActorIds: h.context.safeActorIds }, 'personal', 'shield', h.save)
    expect(result.changed).toBe(true); expect(new Set(result.changedActorIds)).toEqual(new Set([ranger, soldier]))
    const members = h.read().personalSquad!.members
    expect(members.map(member => member.equipment.shield)).toEqual(['scutum_t3', 'scutum_t3'])
    expect(members.find(member => member.id === ranger)!.equipment.ranged).toBeTruthy()
    expect(h.store.load()).toEqual(h.read()); balanced(h.read())
  })
  it('rejects forged/invalid shop receipts without changing inventory or merit', () => {
    const changes = [
      { id: 'unknown-mount' },
      { kind: 'weapon' as const },
      { cost: 0 },
      { requiredTier: 1 as const },
      { quantity: 0 },
    ]
    for (const change of changes) {
      const h = harness('recruit'), before = cloneCareerProfile(h.read())
      const receipt: CareerPurchaseRequest = { kind: 'mount', id: 'snow-leopard', requiredTier: 5, cost: 9000 }
      const result = purchaseCareerContent(h.read(), { ...receipt, ...change })
      expect(result.purchased).toBe(false)
      expect(result.spentMerit).toBe(0)
      expect(result.profile).toEqual(before)
      expect(h.read()).toEqual(before)
    }
  })
  it('preserves old/new weapons and existing shield allocations on failed saves', () => {
    const h = harness(), id = h.hire(); h.buy('heavy_lance'); h.buy('recurve_longbow'); const before = cloneCareerProfile(h.read()), disk = h.store.load()
    h.fail(); expect(h.change(id, 'melee', 'heavy_lance').reason).toBe('save-failed'); expect(h.change(id, 'ranged', 'recurve_longbow').reason).toBe('save-failed')
    expect(h.read()).toEqual(before); expect(h.store.load()).toEqual(disk)
  })
  it('rejects HR equipment changes outside a safe peaceful home-town context', () => {
    const h = harness(), id = h.hire(), before = cloneCareerProfile(h.read())
    h.context.townFaction = 'viking'
    expect(h.change(id, 'mount', null).reason).toBe('enemy-town')
    h.context.townFaction = 'roman'; h.context.peaceful = false
    expect(h.change(id, 'mount', null).reason).toBe('not-safe')
    h.context.peaceful = true; h.context.safeActorIds = new Set()
    expect(h.change(id, 'mount', null).reason).toBe('not-safe')
    expect(h.read()).toEqual(before)
  })
})
describe('Atomic HR release and refunds', () => {
  it('rolls back members, allocations and currency on failed single or bulk release and rejects stale members', () => {
    const h = harness(), id = h.hire('captain'), before = cloneCareerProfile(h.read()), disk = h.store.load()
    h.fail(); expect(h.sell(id).reason).toBe('save-failed'); expect(h.read()).toEqual(before); expect(h.store.load()).toEqual(disk)

    // Rejects stale member in bulk release
    const bulkH = harness(), ids = [bulkH.hire(), bulkH.hire('captain')], bulkBefore = cloneCareerProfile(bulkH.read())
    let saves = 0
    const save = (next: CareerProfile) => { saves++; return bulkH.save(next) }
    expect(sellPersonalSquadMembers(bulkH.read, bulkH.authority, [ids[0], 'personal:missing'], save).reason).toBe('missing-member')
    expect(saves).toBe(0); expect(bulkH.read()).toEqual(bulkBefore); expect(bulkH.store.load()).toEqual(bulkBefore)

    // Final bulk save rollback
    bulkH.fail(); expect(bulkH.sellMany(ids).reason).toBe('save-failed')
    expect(bulkH.read()).toEqual(bulkBefore); expect(bulkH.store.load()).toEqual(bulkBefore)
  })
})
describe('HR paid skill upgrades', () => {
  it('spends banked XP and n x 10 merit per level, keeps the excess through a save, and changes nothing when refused', () => {
    const h = harness(), id = h.hire()
    // Lv.1 -> 2 needs 100 XP and Lv.2 -> 3 needs 200: 350 XP chains two levels and keeps 50.
    const banked = cloneCareerProfile(h.read())
    banked.personalSquad!.members[0].skills = normalizePersonalSkills({ ranged: { level: 1, xp: 350 }, blocking: { level: 1, xp: 99 } })
    expect(h.save(banked)).toBe(true)
    const merit = h.read().availableMerit, before = cloneCareerProfile(h.read())
    expect(upgradePersonalSquadSkills(h.read, { state: 'ACTIVE' }, [{ memberId: id }], h.save).reason).toBe('not-reserve')
    expect(upgradePersonalSquadSkills(h.read, h.authority, [{ memberId: id, skill: 'blocking' }], h.save).reason).toBe('not-ready')
    h.set({ ...cloneCareerProfile(before), availableMerit: 49 })
    expect(upgradePersonalSquadSkills(h.read, h.authority, [{ memberId: id }], h.save).reason).toBe('insufficient-merit')
    h.set(before)
    expect(h.store.load()).toEqual(before)

    const result = upgradePersonalSquadSkills(h.read, h.authority, [{ memberId: id }], h.save)
    expect(result).toMatchObject({ upgraded: true, levels: 2, cost: 50 })
    const saved = h.store.load()!
    expect(saved.availableMerit).toBe(merit - 50)
    expect(saved.personalSquad!.members[0].skills).toMatchObject({ ranged: { level: 3, xp: 50 }, blocking: { level: 1, xp: 99 } })
  })
})

describe('Inventory migration and normalization', () => {
  it('rejects saves with duplicate weapon allocations or inconsistent hero identity', () => {
    const h = harness(); h.hire('ranger'); h.hire('ranger')
    const invalid = cloneCareerProfile(h.read()); invalid.inventory!.quantities.gladius_standard = 1
    expect(parseCareerProfile(invalid)).toBeNull()

    const badHero = cloneCareerProfile(h.read())
    badHero.personalSquad!.members[0].heroArchetype = 'captain'
    expect(parseCareerProfile(badHero)).toBeNull()
  })
})
