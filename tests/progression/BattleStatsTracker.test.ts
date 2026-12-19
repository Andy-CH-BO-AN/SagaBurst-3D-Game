import { personalSquadFixture } from '../helpers/personalSquadFixture'
import { careerRankFixture } from '../helpers/careerRankFixture'
import { describe, expect, it, onTestFinished } from 'vitest'
import { acceptCareerOutpost, careerOutpostCommandMeritPolicy, claimCareerOutpost } from '../../src/career/CareerOutpostMission'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { CareerProfileStore } from '../../src/career/CareerProfileStore'
import { BattleStatsTracker } from '../../src/combat/BattleStatsTracker'
import { CombatEventStream, type CombatActorRef, type CombatTargetRef } from '../../src/combat/CombatAttribution'
import { emptyPersonalContribution } from '../../src/combat/CommandMerit'
import type { Player } from '../../src/player/Player'
import type { NPC } from '../../src/world/NPC'
import { Faction } from '../../src/world/NPC'
import { MemoryStorage } from '../helpers/memoryStorage'

function playerSource(): CombatActorRef {
  return {
    actorId: 'player',
    actorType: 'player',
    allegiance: Faction.PLAYER,
    characterFaction: 'viking',
  }
}

function squadSource(squadId: 1 | 2 | 3 = 2): CombatActorRef {
  return {
    actorId: `npc-squad-${squadId}`,
    actorType: 'npc',
    allegiance: Faction.PLAYER,
    characterFaction: 'viking',
    presetId: 'viking_berserker',
    squadId,
  }
}

function enemySource(): CombatActorRef {
  return {
    actorId: 'enemy',
    actorType: 'npc',
    allegiance: Faction.ENEMY,
    characterFaction: 'roman',
    presetId: 'roman_heavy_infantry',
  }
}

function npcTarget(id: string, squadId?: 1 | 2 | 3): CombatTargetRef {
  return {
    targetId: id,
    targetType: 'npc',
    name: id,
    allegiance: squadId ? Faction.PLAYER : Faction.ENEMY,
    characterFaction: squadId ? 'viking' : 'roman',
    squadId,
  }
}

describe('BattleStatsTracker', () => {
  it('keeps official and private contributions separate, sums merit once, and resumes both checkpoints', () => {
    const events = new CombatEventStream()
    const official = { ...squadSource(1), actorId: 'borrowed', allegiance: Faction.TOWN }
    const personal: CombatActorRef = { ...squadSource(1), actorId: 'personal:test', squadId: 'personal', ownership: 'player-personal' }
    const policy = {
      acceptsSource: (source: CombatActorRef) => source.actorId === personal.actorId,
      initialMemberIds: [personal.actorId],
      official: { acceptsSource: (source: CombatActorRef) => source.actorId === official.actorId, initialMemberIds: [official.actorId] },
    }
    const tracker = new BattleStatsTracker(events, true, undefined, {}, policy)
    onTestFinished(() => tracker.dispose())
    for (const [source, appliedDamage] of [[playerSource(), 3], [official, 7], [personal, 11]] as const) {
      events.emit({ type: 'damage_applied', source, target: npcTarget('enemy'), method: 'projectile', requestedDamage: 100, appliedDamage })
      events.emit({ type: 'actor_killed', source, target: npcTarget('enemy'), method: 'projectile' })
    }
    for (const [source, appliedDamage] of [[official, 4], [personal, 9]] as const) {
      events.emit({ type: 'damage_applied', source: enemySource(), target: { targetId: source.actorId, targetType: 'npc',
        name: source.actorId, allegiance: source.allegiance, characterFaction: source.characterFaction, squadId: source.squadId },
        method: 'melee', requestedDamage: 100, appliedDamage })
    }
    const player = { dead: false } as Player
    const actors = [{ combatantId: 'borrowed', dead: true, squadId: 1 },
      { combatantId: 'personal:test', dead: false, squadId: 'personal' }] as unknown as NPC[]
    const snapshot = tracker.snapshot(actors, player)
    expect(snapshot.player).toMatchObject({ damageDealt: 3, kills: 1 })
    expect(snapshot.meritPlayer).toMatchObject({ damageDealt: 21, kills: 3, damageTaken: 0 })
    expect(snapshot.squads).toEqual([
      expect.objectContaining({ squadId: 1, damageDealt: 7, damageTaken: 4, kills: 1, startingMembers: 1, casualties: 1 }),
      expect.objectContaining({ squadId: 'personal', damageDealt: 11, damageTaken: 9, kills: 1, startingMembers: 1, survivors: 1 }),
    ])
    const resumed = new BattleStatsTracker(new CombatEventStream(), true, undefined, tracker.checkpoint(),
      { ...policy, initialContribution: tracker.commandCheckpoint(),
        official: { ...policy.official, initialContribution: tracker.officialCommandCheckpoint() } })
    onTestFinished(() => resumed.dispose())
    // Highlights are battle-local review only and are not part of the resumable checkpoint.
    expect(resumed.snapshot(actors, player)).toEqual({ ...snapshot, highlights: undefined })
    tracker.freeze()
    events.emit({ type: 'actor_killed', source: official, target: npcTarget('late-enemy'), method: 'projectile' })
    expect(tracker.officialCommandCheckpoint()).toEqual({ ...emptyPersonalContribution(), damageDealt: 7, kills: 1, damageTaken: 4 })
  })

  it('gates all personal and official squad counters on accepted source and event while preserving valid events', () => {
    for (const kind of ['personal', 'official'] as const) {
      const events = new CombatEventStream()
      const source: CombatActorRef = { ...squadSource(1), actorId: kind,
        squadId: kind === 'personal' ? 'personal' : 1,
        ownership: kind === 'personal' ? 'player-personal' : 'mission-official' }
      const tracker = new BattleStatsTracker(events, true, undefined, {}, {
        acceptsSource: candidate => kind === 'personal' && candidate.actorId === source.actorId,
        acceptsEvent: event => event.target.targetId === 'accepted',
        initialMemberIds: kind === 'personal' ? [source.actorId] : [],
        official: { acceptsSource: candidate => kind === 'official' && candidate.actorId === source.actorId,
          initialMemberIds: kind === 'official' ? [source.actorId] : [] },
      })
      try {
        for (const [actorId, targetId] of [[source.actorId, 'accepted'], ['unaccepted-source', 'accepted'], [source.actorId, 'other-mission']]) {
          const captured = { ...source, actorId }, target = { ...npcTarget(targetId), structureKind: 'gate' as const }
          events.emit({ type: 'damage_applied', source: captured, target, method: 'melee', requestedDamage: 7, appliedDamage: 7 })
          events.emit({ type: 'actor_killed', source: captured, target, method: 'melee' })
          events.emit({ type: 'structure_damaged', source: captured, target: { ...target, targetType: 'structure' }, method: 'siege', requestedDamage: 11, appliedDamage: 11, hpRatio: .5 })
          events.emit({ type: 'structure_destroyed', source: captured, target: { ...target, targetType: 'structure' }, method: 'siege' })
        }
        expect(tracker.snapshot([], { dead: false } as Player).squads.find(squad => squad.squadId === source.squadId)).toMatchObject({
          damageDealt: 7, kills: 1, structureDamage: 11, structuresDestroyed: 1, gateBreaches: 1,
        })
      } finally {
        tracker.dispose()
      }
    }
  })
})

describe('Regular Outpost official merit settlement', () => {
  it('merges two accepted official squads and HR once, preserves source boundaries, and resumes their saved contributions', () => {
    const current = { ...createCareerProfile('viking'), ...careerRankFixture('viking', 'commander'), rank: 'commander' as const, totalMerit: 20000 }
    current.personalSquad = personalSquadFixture(current, [{ id: 'personal:outpost', type: 'soldier' }])
    const profile = acceptCareerOutpost(current, 1, 'outpost-merit')!
    const mission = profile.activeOutpostMission!, official = mission.officialSquad!
    const first: CombatActorRef = { ...squadSource(1), actorId: official.squads![0].actorIds[0], ownership: 'mission-official' }
    const second: CombatActorRef = { ...squadSource(2), actorId: official.squads![1].actorIds[0], ownership: 'mission-official' }
    const personal: CombatActorRef = { ...squadSource(1), actorId: 'personal:outpost', squadId: 'personal', ownership: 'player-personal' }
    mission.personalSquad!.members[personal.actorId].status = 'deployed'
    let active = false
    const events = new CombatEventStream()
    const tracker = new BattleStatsTracker(events, false, undefined, {}, careerOutpostCommandMeritPolicy(mission, () => mission,
      event => active && event.target.allegiance === Faction.ENEMY && event.target.targetId.startsWith('outpost-merit:attackers:')))
    onTestFinished(() => tracker.dispose())
    const hit = (source: CombatActorRef, damage: number, target = npcTarget('outpost-merit:attackers:0')) =>
      events.emit({ type: 'damage_applied', source, target, method: 'melee', requestedDamage: damage, appliedDamage: damage })
    hit(first, 999)
    active = true
    for (const [source, damage] of [[first, 20], [second, 40], [personal, 10]] as const) {
      hit(source, damage)
      events.emit({ type: 'actor_killed', source, target: npcTarget('outpost-merit:attackers:0'), method: 'melee' })
    }
    const rejected: CombatActorRef[] = [
      { ...first, actorId: 'outpost-merit:attackers:0' }, { ...first, squadId: 2 },
      { ...first, ownership: 'player-personal' }, { ...first, ownership: 'town-command' },
      { ...first, allegiance: Faction.ENEMY },
    ]
    for (const source of rejected) hit(source, 999)
    hit(first, 999, npcTarget('next-mission:attackers:0'))
    const snapshot = tracker.snapshot([], { dead: false } as Player)
    expect(snapshot.meritPlayer).toMatchObject({ damageDealt: 70, kills: 3 })
    expect(snapshot.player).toMatchObject({ damageDealt: 0, kills: 0 })
    expect(tracker.officialCommandCheckpoint()).toMatchObject({ damageDealt: 60, kills: 2 })
    expect(tracker.commandCheckpoint()).toMatchObject({ damageDealt: 10, kills: 1 })
    expect(snapshot.squads.find(squad => squad.squadId === 1)).toMatchObject({ damageDealt: 20, kills: 1 })
    expect(snapshot.squads.find(squad => squad.squadId === 2)).toMatchObject({ damageDealt: 40, kills: 1 })
    expect(snapshot.squads.find(squad => squad.squadId === 'personal')).toMatchObject({ damageDealt: 10, kills: 1 })
    for (const saved of tracker.officialSquadCheckpoints()) {
      expect(saved.contribution).toMatchObject({ damageDealt: saved.squadId === 1 ? 20 : saved.squadId === 2 ? 40 : 0,
        kills: saved.squadId === 1 || saved.squadId === 2 ? 1 : 0 })
    }
    official.contribution = tracker.officialCommandCheckpoint()
    for (const saved of tracker.officialSquadCheckpoints()) official.squads!.find(squad => squad.squadId === saved.squadId)!.contribution = saved.contribution
    mission.personalSquad!.contribution = tracker.commandCheckpoint()
    const store = new CareerProfileStore(new MemoryStorage())
    expect(store.save(profile)).toBe(true)
    const restored = store.load()!
    const resumed = new BattleStatsTracker(new CombatEventStream(), false, undefined, {}, careerOutpostCommandMeritPolicy(restored.activeOutpostMission!))
    onTestFinished(() => resumed.dispose())
    expect(resumed.snapshot([], { dead: false } as Player)).toEqual(snapshot)
    const claim = claimCareerOutpost(restored, mission.id, 'victory', resumed.snapshot([], { dead: false } as Player))
    expect(claim.meritAwarded).toBe(127)
    expect(claim.meritBreakdown).toMatchObject({ characterDamage: 3, kills: 24, victory: 80, survival: 20 })
    expect(store.save(claim.profile)).toBe(true)
    const duplicate = claimCareerOutpost(store.load()!, mission.id, 'victory', snapshot)
    expect(duplicate.alreadyClaimed).toBe(true)
    expect(duplicate.meritAwarded).toBe(0)
  })
})

describe('Private squad skill XP settlement', () => {
  it('banks member skill XP the merit filter rejects, survives the save, and credits it once without levelling', () => {
    const current = { ...createCareerProfile('viking'), ...careerRankFixture('viking', 'captain'), rank: 'captain' as const, totalMerit: 20000 }
    current.personalSquad = personalSquadFixture(current, [{ id: 'personal:trainee', type: 'soldier' }])
    const profile = acceptCareerOutpost(current, 1, 'outpost-skill')!
    const mission = profile.activeOutpostMission!
    const member: CombatActorRef = { ...squadSource(1), actorId: 'personal:trainee', squadId: 'personal', ownership: 'player-personal', hasShield: true }
    mission.personalSquad!.members[member.actorId].status = 'deployed'
    const events = new CombatEventStream()
    // The mission stat and merit filters accept nothing: hits and blocks still train the member.
    const tracker = new BattleStatsTracker(events, false, () => false, {}, careerOutpostCommandMeritPolicy(mission, () => mission, () => false))
    onTestFinished(() => tracker.dispose())
    events.emit({ type: 'damage_applied', source: member, target: npcTarget('outpost-skill:attackers:0'), method: 'melee', weaponId: 'steel_sword', requestedDamage: 150, appliedDamage: 150 })
    events.emit({ type: 'hit_blocked', source: enemySource(), target: { ...npcTarget(member.actorId, 1), squadId: 'personal' }, method: 'melee', blockedImpact: 2 })
    events.emit({ type: 'damage_applied', source: member, target: { ...npcTarget('wall'), targetType: 'structure' }, method: 'melee', weaponId: 'steel_sword', requestedDamage: 999, appliedDamage: 999 })
    expect(tracker.commandCheckpoint()).toMatchObject({ damageDealt: 0 })

    mission.personalSquad!.contribution = tracker.commandCheckpoint()
    const store = new CareerProfileStore(new MemoryStorage())
    expect(store.save(profile)).toBe(true)
    const restored = store.load()!
    const resumed = new BattleStatsTracker(new CombatEventStream(), false, undefined, {}, careerOutpostCommandMeritPolicy(restored.activeOutpostMission!))
    onTestFinished(() => resumed.dispose())
    const claim = claimCareerOutpost(restored, mission.id, 'defeat', resumed.snapshot([], { dead: false } as Player))
    const skills = claim.profile.personalSquad!.members[0].skills!
    // A full bar waits for HR: 150 one-handed XP stays at Lv.1, and 2 blocked impact is 40 Blocking XP.
    expect(skills.oneHanded).toEqual({ level: 1, xp: 150 })
    expect(skills.blocking).toEqual({ level: 1, xp: 40 })
    expect(skills.twoHanded).toEqual({ level: 1, xp: 0 })
    expect(store.save(claim.profile)).toBe(true)
    const duplicate = claimCareerOutpost(store.load()!, mission.id, 'defeat', resumed.snapshot([], { dead: false } as Player))
    expect(duplicate.alreadyClaimed).toBe(true)
    expect(duplicate.profile.personalSquad!.members[0].skills!.oneHanded).toEqual({ level: 1, xp: 150 })
  })
})
