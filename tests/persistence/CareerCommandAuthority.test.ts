import { personalSquadFixture } from '../helpers/personalSquadFixture'
import { careerRankFixture } from '../helpers/careerRankFixture'
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { OfficialCommandAuthority } from '../../src/career/CareerCommandAuthority'
import { createMissionCommandAuthority, officialMissionSourcePolicy, parseOfficialCommandAuthority, parseTownCommandSquad, townCommandIsPlayerControlled } from '../../src/career/CareerCommandAuthority'
import { careerCommandHudRoster } from '../../src/career/CareerCommandHudRoster'
import { createActiveCareerMission } from '../../src/career/CareerMissionState'
import { acceptCareerOutpost, acceptCareerOutpostRelief } from '../../src/career/CareerOutpostMission'
import { snapshotPersonalMission } from '../../src/career/CareerPersonalSquadMission'
import { cloneCareerProfile, createCareerProfile } from '../../src/career/CareerProfile'
import { CAREER_STORAGE_KEY, CareerProfileStore } from '../../src/career/CareerProfileStore'
import { isTownCommandRevokedByRetirement, revokeRetirementTownCommandClaims } from '../../src/career/CareerRetirementCommand'
import { civilianCommandRoster } from '../../src/career/CivilianCommandAuthority'
import type { CombatActorRef } from '../../src/combat/CombatAttribution'
import { emptyPersonalContribution } from '../../src/combat/CommandMerit'
import { MountArmor } from '../../src/combat/MountArmor'
import type { Player } from '../../src/player/Player'
import { CivilianCommandSquadController, type CivilianCommandResident } from '../../src/town/CivilianCommandSquadController'
import { townRoster } from '../../src/town/TownRules'
import { MountType } from '../../src/world/Mount'
import { Faction } from '../../src/world/NPC'
import { MemoryStorage } from '../helpers/memoryStorage'

describe('Saved official command membership', () => {

  it('fails closed on duplicate or invalid authoritative IDs rather than granting current soldiers', () => {
    const base = { type: 'mission-official', missionId: 'mission', townFaction: 'viking', squadId: 1,
      actorIds: ['accepted'], contribution: emptyPersonalContribution() }
    expect(parseOfficialCommandAuthority({ ...base, actorIds: ['accepted', 'accepted'] })).toBeUndefined()
    expect(parseOfficialCommandAuthority({ ...base, actorIds: [''] })).toBeUndefined()
    const policy = officialMissionSourcePolicy(parseOfficialCommandAuthority(base)!)
    const source: CombatActorRef = { actorId: 'accepted', actorType: 'npc', allegiance: Faction.TOWN,
      characterFaction: 'viking', squadId: 1 }
    expect(policy(source)).toBe(true)
    expect(policy({ ...source, actorId: 'new-replacement' })).toBe(false)
    expect(policy({ ...source, squadId: 'personal', ownership: 'player-personal' })).toBe(false)
    expect(policy({ ...source, actorType: 'player' })).toBe(false)
  })
})

function commanderAuthority(): OfficialCommandAuthority {
  return createMissionCommandAuthority('army-save', 'roman', 'commander', ['north'], [
    { squadId: 1, actorIds: ['north'] }, { squadId: 2, actorIds: ['south', 'pending'] },
  ])
}

describe('Commander saved command grant', () => {

  it('round-trips exact peaceful claims until retirement revokes Town authority while preserving HR and resources', () => {
    const profile = createCareerProfile('roman')
    Object.assign(profile, careerRankFixture(profile.faction, 'commander')); profile.totalMerit = 20000
    profile.townCommandSquad = { type: 'town-command', townFaction: 'roman', squadId: 1,
      commandRank: 'commander', squads: [{ squadId: 1, actorIds: ['one', 'two'] }, { squadId: 2, actorIds: ['three'] }],
      actorIds: ['one', 'two', 'three'], commandedActorIds: ['two'], nativeReturnStates: { three: 'REFIT' },
      contribution: emptyPersonalContribution(), authorized: true, sceneKey: 'town-home', state: 'FOLLOWING',
      members: { one: { status: 'reserve' }, two: { status: 'deployed', hp: 17, ammo: 3, shieldImpact: 4,
        order: 'formation', formation: { commandId: 8, position: { x: 3, z: 4, yaw: 1 }, reached: false } },
      three: { status: 'deployed', hp: 9, mount: { hp: 5, mounted: false, position: { x: 7, z: 8, yaw: 2 } } } } }
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage)
    expect(store.save(profile)).toBe(true)
    const loaded = store.load()!.townCommandSquad!
    expect(loaded).toEqual(profile.townCommandSquad)
    expect(townCommandIsPlayerControlled(loaded, 'two')).toBe(true)
    expect(townCommandIsPlayerControlled(loaded, 'one')).toBe(false)
    expect(townCommandIsPlayerControlled(loaded, 'three')).toBe(false)
    const clone = cloneCareerProfile(store.load()!)
    clone.townCommandSquad!.commandedActorIds!.push('one')
    clone.townCommandSquad!.nativeReturnStates!.three = 'REJOIN_PATROL'
    expect(store.load()!.townCommandSquad).toEqual(profile.townCommandSquad)

    const retiring = cloneCareerProfile(profile)
    retiring.personalSquad = personalSquadFixture(retiring, [{ id: 'personal:retained', type: 'soldier' }])
    retiring.personalSquadRuntime = snapshotPersonalMission(retiring)!
    retiring.personalSquadRuntime.state = 'ACTIVE'
    retiring.personalSquadRuntime.members['personal:retained'] = { status: 'deployed', hp: 15, order: 'follow' }
    retiring.civilianCommandSquad = { type: 'civilian-command', squadId: 'civilians', townFaction: 'roman',
      sceneKey: 'town:roman', actorIds: ['merchant'], owners: { merchant: 'player' },
      members: { merchant: { status: 'deployed', hp: 19, order: 'follow' } } }
    retiring.careerRetirement = { version: 1, phase: 'departing', acceptedAt: 1, combatElapsedSeconds: 0 }
    const departing = cloneCareerProfile(retiring)
    revokeRetirementTownCommandClaims(retiring)
    expect(retiring).toEqual(departing)
    expect(isTownCommandRevokedByRetirement(retiring)).toBe(false)
    const hud = () => careerCommandHudRoster({ sceneKey: 'town:roman', faction: 'roman',
      careerRetirement: retiring.careerRetirement, official: retiring.townCommandSquad,
      civilians: retiring.civilianCommandSquad, personal: snapshotPersonalMission(retiring), actors: [] })
    expect(hud().members.map(member => member.id)).toEqual(['one', 'two', 'three', 'personal:retained', 'merchant'])

    retiring.careerRetirement.phase = 'mobilizing'
    // The phase gate excludes even still-stale command snapshots before reconciliation.
    expect(hud().members.map(member => member.id)).toEqual(['personal:retained'])
    revokeRetirementTownCommandClaims(retiring)
    expect(retiring.townCommandSquad).toMatchObject({ authorized: false, commandedActorIds: [], state: 'TRAINING' })
    expect(retiring.townCommandSquad!.commandedSquadIds).toBeUndefined()
    expect(parseTownCommandSquad(JSON.parse(JSON.stringify(retiring.townCommandSquad)))).toEqual(retiring.townCommandSquad)
    expect(townCommandIsPlayerControlled(retiring.townCommandSquad!, 'two')).toBe(false)
    expect(retiring.townCommandSquad!.nativeReturnStates).toBeUndefined()
    expect(retiring.townCommandSquad!.members!.two).toMatchObject({ hp: 17, ammo: 3, shieldImpact: 4, order: 'defend' })
    expect(retiring.townCommandSquad!.members!.two.formation).toBeUndefined()
    expect(retiring.townCommandSquad!.members!.three.mount).toEqual(departing.townCommandSquad!.members!.three.mount)
    expect(retiring.civilianCommandSquad!.owners).toEqual({ merchant: 'daily' })
    expect(retiring.civilianCommandSquad!.members.merchant.hp).toBe(19)
    expect(retiring.personalSquad).toEqual(departing.personalSquad)
    expect(retiring.personalSquadRuntime).toEqual(departing.personalSquadRuntime)
    retiring.townCommandSquad!.members!.two.formation = {
      commandId: -4800, position: { x: 3, z: 4, yaw: 1 }, reached: false, arrivalOrder: 'defend',
    }
    retiring.civilianCommandSquad!.members.merchant.formation = {
      commandId: -4809, position: { x: 6, z: 7, yaw: 1 }, reached: false, arrivalOrder: 'defend',
    }
    const revoked = cloneCareerProfile(retiring)
    revokeRetirementTownCommandClaims(retiring)
    expect(retiring).toEqual(revoked)
    retiring.careerRetirement.phase = 'final-stand'
    expect(isTownCommandRevokedByRetirement(retiring)).toBe(true)
    retiring.careerRetirement.phase = 'completed'; retiring.careerRetirement.outcome = 'escaped'
    expect(isTownCommandRevokedByRetirement(retiring)).toBe(true)
  })

  it('round-trips explicit squads, ownership, casualties, formations and resource checkpoints through CareerProfileStore', () => {
    const profile = createCareerProfile('roman')
    Object.assign(profile, careerRankFixture(profile.faction, 'commander')); profile.totalMerit = 20000
    profile.activeMission = createActiveCareerMission('captain-cavalry-command', 0, 1, 0, 'army-save')
    profile.activeMission.friendlyActorIds = ['north', 'south']
    profile.activeMission.reinforcementActorIds = ['pending']
    const authority = commanderAuthority()
    authority.commandedSquadIds = [2]
    authority.contribution = { ...emptyPersonalContribution(), damageDealt: 45, kills: 2 }
    authority.squads![1].contribution = { ...emptyPersonalContribution(), damageDealt: 45, kills: 2 }
    authority.members = {
      north: { status: 'dead', hp: 0, mount: { hp: 0, mounted: false, position: { x: 3, z: 4, yaw: 1 } } },
      south: { status: 'deployed', hp: 17, ammo: 3, shieldImpact: 4, order: 'formation',
        formation: { commandId: 9, position: { x: 5, z: 6, yaw: 1 }, reached: false, arrivalOrder: 'defend' } },
      pending: { status: 'reserve' },
    }
    profile.activeMission.officialSquad = authority
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage)
    expect(store.save(profile)).toBe(true)
    expect(JSON.parse(storage.getItem(CAREER_STORAGE_KEY)!).activeMission.officialSquad).toEqual(authority)
    expect(store.load()!.activeMission!.officialSquad).toEqual(authority)
    const loaded = store.load()!
    const copy = cloneCareerProfile(loaded)
    copy.activeMission!.targetActorIds.push('not-saved-target')
    copy.activeMission!.friendlyActorIds.push('not-saved-friendly')
    copy.activeMission!.officialSquad!.squads![1].actorIds.push('not-saved')
    copy.activeMission!.officialSquad!.commandedSquadIds!.push(1)
    copy.activeMission!.officialSquad!.members!.south.formation!.position.x = 99
    copy.activeMission!.officialSquad!.squads![1].contribution!.damageDealt = 999
    expect(loaded.activeMission!.targetActorIds).toEqual(['army-save:bandit:0'])
    expect(loaded.activeMission!.friendlyActorIds).toEqual(['north', 'south'])
    expect(loaded.activeMission!.officialSquad).toEqual(authority)
    expect(store.load()!.activeMission!.officialSquad).toEqual(authority)
  })

  it('accepts ten 50-member data groups (custom-battle limit) and rejects a 51st member in one group', () => {
    const squads = Array.from({ length: 10 }, (_, i) => ({ squadId: i + 1, actorIds: Array.from({ length: 50 }, (_, j) => `${i}:${j}`) }))
    const raw = { ...commanderAuthority(), squads, actorIds: squads.flatMap(squad => squad.actorIds) }
    expect(parseOfficialCommandAuthority(raw)?.actorIds).toHaveLength(500)
    squads[0].actorIds.push(squads[1].actorIds.pop()!)
    expect(parseOfficialCommandAuthority(raw)).toBeUndefined()
  })

})

function acceptedOutpost(kind: 'outpost-defense' | 'outpost-relief') {
  const current = { ...createCareerProfile('roman'), ...careerRankFixture('roman', 'commander' as const), rank: 'commander' as const, totalMerit: 20000,
    completedOutpostStages: [1, 2, 3] as const, inventory: { version: 1 as const, quantities: Object.fromEntries(['horse' as const].map(id => [id, 1])) }, ownedMounts: ['horse' as const] }
  const profile = { ...current, completedOutpostStages: [...current.completedOutpostStages] }
  return (kind === 'outpost-relief' ? acceptCareerOutpostRelief(profile, 'outpost-store')
    : acceptCareerOutpost(profile, 1, 'outpost-store'))!
}

describe('Outpost Commander storage boundary', () => {

  it('keeps native Outpost AI ownership when a command checkpoint write fails', () => {
    const profile = acceptedOutpost('outpost-defense')
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage)
    expect(store.save(profile)).toBe(true)
    const next = cloneCareerProfile(profile)
    next.activeOutpostMission!.officialSquad!.commandedSquadIds = [4]
    storage.failWrites = true
    expect(store.save(next)).toBe(false)
    expect(profile.activeOutpostMission!.officialSquad!.commandedSquadIds).toEqual([])
    expect(store.load()!.activeOutpostMission!.officialSquad!.commandedSquadIds).toEqual([])
  })
})

/** Checkpoint/controller owners use plain resource records and narrow lifecycle boundaries. */
interface ResidentResource {
  combatantId: string; faction: Faction; townCategory: 'civilian'; hostileToPlayer: boolean
  dead: boolean; hp: number; maxHp: number; combatAmmo: number; combatAmmoCapacity: number
  tacticalOrder: 'attack' | 'defend' | 'follow'; mount: MountResource | null
  group: { position: Vector3; rotation: { y: number } }; combatPosition: Vector3
  shield: { shieldImpactRemaining: number; shieldImpactMax: number }
  restoreCombatHealth(hp: number): void; restoreCombatAmmo(ammo: number): void
  refitCombat(): void; mountVehicle(mount: MountResource): void; dismountFromMount(): void
  setTacticalOrder(order: 'attack' | 'defend' | 'follow'): void
  releaseOutpostRampartGarrison(): void; setCommandSquad(): void; setCommandAllegiance(faction: Faction): void
  disarmTownCivilian(): void; setTownPeaceful(): void
  armTownCivilian(): void; setMissionCombatTarget(): void; assignSiegeObstacle(): void; assignFollowTarget(): void
}
interface MountResource {
  dead: boolean; currentHp: number; maxHp: number; disposed: boolean; isAirborne: boolean
  riderNpc: ResidentResource | null; riderPlayer: null
  group: { position: Vector3; rotation: { y: number } }
  armor: MountArmor; readonly armorImpactMax: number; readonly armorImpactRemaining: number
  restoreArmor(value?: number): void
  restoreForTown(x: number, z: number, yaw: number): void; takeDamage(): void
}
function residentRecovery(actorId: string, npcDead: boolean, mountDead: boolean,
  placement: Pick<ConstructorParameters<typeof CivilianCommandSquadController>[4], 'canPlaceMountedCivilian'> = {},
  mountType: MountType = MountType.HORSE) {
  const events: string[] = []
  const mount: MountResource = { dead: mountDead, currentHp: mountDead ? 0 : 17, maxHp: 200, disposed: false,
    isAirborne: false, riderNpc: null, riderPlayer: null, group: { position: new Vector3(3, 0, 4), rotation: { y: 1 } },
    armor: new MountArmor(mountType),
    get armorImpactMax() { return this.armor.max },
    get armorImpactRemaining() { return this.armor.remaining },
    restoreArmor(value) { this.armor.restore(value) },
    restoreForTown() { events.push('restore-mount'); this.dead = false; this.currentHp = this.maxHp; this.armor.reset(); this.riderNpc = null },
    takeDamage() { this.dead = true; this.currentHp = 0 },
  }
  const roster = townRoster()
  const records = civilianCommandRoster(roster).map(id => {
    const position = new Vector3(3, 0, 4)
    const npc: ResidentResource = { combatantId: id, faction: Faction.TOWN, townCategory: 'civilian', hostileToPlayer: false,
      dead: id === actorId && npcDead, hp: id === actorId && npcDead ? 0 : 13, maxHp: 40,
      combatAmmo: 0, combatAmmoCapacity: 0, tacticalOrder: 'attack', mount: null,
      group: { position, rotation: { y: 1 } }, combatPosition: position,
      shield: { shieldImpactRemaining: 0, shieldImpactMax: 0 },
      restoreCombatHealth(hp) { if (hp <= 0) { this.dead = true; this.hp = 0; this.dismountFromMount() } else if (!this.dead) this.hp = hp },
      restoreCombatAmmo(ammo) { this.combatAmmo = ammo },
      refitCombat() { events.push('refit-npc'); this.dead = false; this.hp = this.maxHp },
      mountVehicle(value) { events.push('mount'); this.mount = value; value.riderNpc = this },
      dismountFromMount() { if (this.mount) this.mount.riderNpc = null; this.mount = null },
      setTacticalOrder(order) { this.tacticalOrder = order },
      releaseOutpostRampartGarrison() {}, setCommandSquad() {}, setCommandAllegiance(faction) { this.faction = faction }, disarmTownCivilian() {}, setTownPeaceful() {},
      armTownCivilian() {}, setMissionCombatTarget() {}, assignSiegeObstacle() {}, assignFollowTarget() { this.tacticalOrder = 'follow' },
    }
    return { spec: roster.find(spec => spec.id === id)!, npc, ...(id === actorId ? { homeMount: mount } : {}) }
  })
  const actor = records.find(record => record.spec.id === actorId)!.npc
  // One adapter into the production borrowing boundary; no NPC/Mount/3D construction.
  const residents = records as unknown as CivilianCommandResident[]
  let profile: import('../../src/career/CareerProfile').CareerProfile = { ...createCareerProfile('roman'), ...careerRankFixture('roman', 'commander'), rank: 'commander', totalMerit: 20000 }
  let permitSave = true
  const controller = () => new CivilianCommandSquadController(residents, () => ({ dead: false }) as Player,
    () => profile, next => { events.push('save'); if (!permitSave) return false; profile = next; return true },
    { sceneKey: 'town:roman', townFaction: 'roman', refitSceneKey: 'town-home', canRefit: () => true, ...placement })
  const owner = controller(); expect(owner.synchronize()).toBe(true); events.length = 0
  return { actor, mount, residents, owner, controller, events, read: () => profile,
    allowSave: (allow: boolean) => { permitSave = allow } }
}

describe('Civilian and merchant borrowed mount checkpoints', () => {
  it('refits civilian and merchant onto allocated horses with position validation', () => {
    // Dead civilian refits onto surviving horse
    const h1 = residentRecovery('civilian-0', true, false)
    expect(h1.owner.checkpoint()!.members['civilian-0'].mount).toMatchObject({ hp: 17, mounted: false })
    expect(h1.owner.refit()).toBe(true)
    expect(h1.events[0]).toBe('save')
    expect(h1.actor).toMatchObject({ dead: false, hp: 40 })
    expect(h1.actor.mount).toBe(h1.mount); expect(h1.mount.riderNpc).toBe(h1.actor)
    expect(h1.mount.currentHp).toBe(200)

    // Revives dead horse at validated living civilian position
    const h2 = residentRecovery('civilian-0', false, true, { canPlaceMountedCivilian: point => point.x === 18 && point.z === -30 })
    h2.actor.combatPosition.set(18, 0, -30)
    expect(h2.owner.refit()).toBe(true)
    expect(h2.actor.mount).toBe(h2.mount)
    expect(h2.actor.combatPosition).toMatchObject({ x: 18, z: -30 })
    expect(h2.mount.group.position).toMatchObject({ x: 18, z: -30 })

    // Merchant and horse recovery boundary
    const h3 = residentRecovery('merchant', true, true)
    expect(h3.owner.refit()).toBe(true)
    expect(h3.events.filter(event => event === 'restore-mount')).toHaveLength(1)
    expect(h3.actor.mount).toBe(h3.mount)
    expect(h3.mount).toMatchObject({ dead: false, currentHp: 200 })
  })

  it('fails refit safely on storage failure or when horse is ridden by another resident', () => {
    const h1 = residentRecovery('civilian-0', true, true), before = cloneCareerProfile(h1.read())
    h1.allowSave(false)
    expect(h1.owner.refit()).toBe(false)
    expect(h1.actor).toMatchObject({ dead: true, hp: 0, mount: null })
    expect(h1.mount).toMatchObject({ dead: true, currentHp: 0, riderNpc: null })
    expect(h1.read()).toEqual(before)

    const h2 = residentRecovery('civilian-0', true, false)
    const foreign = { ...h2.actor, combatantId: 'foreign' }
    h2.mount.riderNpc = foreign
    expect(h2.owner.refit()).toBe(false)
    expect(h2.mount.riderNpc).toBe(foreign)
    expect(h2.actor.dead).toBe(true)
  })
})

