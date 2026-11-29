import { describe,expect,it } from 'vitest'
import { type CombatEvent } from '../../src/combat/CombatAttribution'
import { resolveActivePlayerSkillProgressionAward, resolveSkillProgressionAward } from '../../src/rpg/CombatSkillProgression'
import { SkillManager } from '../../src/rpg/SkillManager'
import { applyTownSkillXp, type TownSkillXpPorts } from '../../src/town/TownSkillProgression'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { WEAPONS } from '../../src/rpg/WeaponDatabase'

function damageEvent(
  method: 'melee' | 'projectile' | 'mount-impact' | 'fall',
  targetType: 'npc' | 'mount' | 'structure',
  appliedDamage: number,
  weaponId?: string,
): CombatEvent {
  return {
    type: 'damage_applied',
    source: {
      actorId: 'player',
      actorType: 'player',
      allegiance: 'PLAYER' as never,
      characterFaction: 'roman',
    },
    target: {
      targetId: targetType === 'mount' ? 'mount:test' : targetType === 'structure' ? 'structure:test' : 'npc:test',
      targetType,
      name: 'target',
    },
    method,
    weaponId,
    requestedDamage: appliedDamage,
    appliedDamage,
  }
}

/** The real skills and profile; only the scene's save scheduling and player effects are recorded. */
function townSkillPorts() {
  const skills = new SkillManager(), live = { profile: createCareerProfile('roman') }
  const record = { eligible: true, dirty: false, scheduled: 0, flushed: 0, levelUps: [] as number[] }
  const ports: TownSkillXpPorts = {
    canAward: () => record.eligible, profile: () => live.profile, publishProfile: next => { live.profile = next },
    skillState: () => skills.skillState, addXp: (skill, xp) => skills.addXp(skill, xp), syncPlayerLevels() {},
    markDirty: () => { record.dirty = true }, flushNow: () => { record.flushed++ },
    scheduleFlush: () => { record.scheduled++ }, onLevelUp: levels => { record.levelUps.push(levels) },
  }
  return { ports, record, skills, live }
}

describe('Career skill progression', () => {
  it('applies a player unarmed XP award to the live skills and Town profile: lazy save, gates, then an immediate level-up flush', () => {
    const { ports, record, skills, live } = townSkillPorts()
    const event = damageEvent('melee', 'npc', 5, 'unarmed')
    applyTownSkillXp(resolveActivePlayerSkillProgressionAward(event, { dead: false, spectatorOnly: false, observer: false }, WEAPONS.viking_axe_t3, true)!, ports)
    expect(skills.skillState.unarmed).toEqual({ level: 1, xp: 10 })
    expect(skills.skillState.oneHanded.xp).toBe(0); expect(skills.skillState.twoHanded.xp).toBe(0)
    expect(live.profile.skills!.unarmed.xp).toBe(10)
    expect(record).toMatchObject({ dirty: true, scheduled: 1, flushed: 0, levelUps: [] })
    // A dead, spectating or observing player, and the duel tutorial, earn nothing further.
    record.eligible = false
    applyTownSkillXp({ skill: 'unarmed', xp: 10 }, ports)
    record.eligible = true; live.profile.activeMission = { duelTutorialCareerId: 'career' } as never
    applyTownSkillXp({ skill: 'unarmed', xp: 10 }, ports)
    expect(skills.skillState.unarmed.xp).toBe(10); expect(record.scheduled).toBe(1)
    // A level-up saves at once instead of lazily and reports the levels gained.
    delete live.profile.activeMission
    applyTownSkillXp({ skill: 'unarmed', xp: skills.getXpNeeded(1) }, ports)
    expect(skills.skillState.unarmed.level).toBe(2); expect(live.profile.skills!.unarmed.level).toBe(2)
    expect(record).toMatchObject({ scheduled: 1, flushed: 1, levelUps: [1] })
  })

  it('routes sword and axe damage into the correct melee skill', () => {
    expect(resolveSkillProgressionAward(
      damageEvent('melee', 'npc', 25, WEAPONS.steel_sword.id),
      WEAPONS.steel_sword,
      false,
    )).toEqual({ skill: 'oneHanded', xp: 25 })

    expect(resolveSkillProgressionAward(
      damageEvent('melee', 'npc', 40, WEAPONS.viking_axe_t2.id),
      WEAPONS.viking_axe_t2,
      false,
    )).toEqual({ skill: 'twoHanded', xp: 40 })

    expect(resolveSkillProgressionAward(
      damageEvent('melee', 'npc', 40, WEAPONS.viking_axe_t2.id),
      WEAPONS.viking_axe_t2,
      true,
    )).toEqual({ skill: 'oneHanded', xp: 40 })
  })

  it('trains Armor Break only from Impact the player spends on NPC shields and mount barding', () => {
    const blocked = (actorType: 'player' | 'npc', targetType: 'npc' | 'mount' | 'player', blockedImpact: number): CombatEvent => ({
      type: 'hit_blocked', method: 'melee', weaponId: WEAPONS.steel_sword.id, blockedImpact,
      source: { actorId: actorType, actorType, allegiance: 'PLAYER' as never, characterFaction: 'roman' },
      target: { targetId: `${targetType}:test`, targetType, name: 'target' },
    })
    expect(resolveSkillProgressionAward(blocked('player', 'npc', 15))).toEqual({ skill: 'armorBreak', xp: 300 })
    expect(resolveSkillProgressionAward(blocked('player', 'mount', 40))).toEqual({ skill: 'armorBreak', xp: 800 })
    // An NPC hitting a shield, or the player's own shield being hit, never trains the player's Armor Break.
    expect(resolveSkillProgressionAward(blocked('npc', 'npc', 15))).toBeNull()
    expect(resolveSkillProgressionAward(blocked('npc', 'player', 15))).toBeNull()

    const manager = new SkillManager()
    manager.addXp('armorBreak', 100)
    expect(manager.skillState.armorBreak).toEqual({ level: 2, xp: 0 })
    expect(manager.getMaxHpBonus()).toBe(2)
  })

})
