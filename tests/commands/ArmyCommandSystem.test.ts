import { careerRankFixture } from '../helpers/careerRankFixture'
import { describe, expect, it, vi } from 'vitest'
import type { ArmyHudRoster } from '../../src/battle/ArmyCommandHudRoster'
import type { SquadIdentity } from '../../src/battle/CommandTarget'
import type { OfficialCommandAuthority } from '../../src/career/CareerCommandAuthority'
import { careerCommandHudRoster } from '../../src/career/CareerCommandHudRoster'
import { emptyPersonalContribution } from '../../src/combat/CommandMerit'
import { Faction } from '../../src/world/NPC'
import { stageOfficialCommandOrder } from '../../src/career/CareerOfficialCommandOrder'
import { parseCommandActorCheckpoint } from '../../src/career/CareerCommandAuthority'
import { restoreCommandActor, snapshotCommandActor } from '../../src/career/CareerCommandActorCheckpoint'
import { ShieldState } from '../../src/combat/ShieldBlocking'
import type { PersonalActorCheckpoint } from '../../src/career/CareerPersonalSquadMission'
import { createCareerProfile } from '../../src/career/CareerProfile'

import { createArmyCommandHarness as controllerHarness, createRampartCommandActor, type CommandRecipientFixture } from '../helpers/armyCommandHarness'

describe('Army command roster, dispatch and submenu', () => {
  it('saves player Attack before releasing Outpost duty and restores the same mobile order', () => {
    const actor = createRampartCommandActor('outpost:guard')
    actor.combatOwnership = 'mission-official'
    actor.activateOutpostRampartGarrison('attack')
    expect(actor.holdsRampartPosition).toBe(true) // Internal mission Attack still permits explicit duty.
    actor.setTacticalOrder('defend')
    const profile = { ...createCareerProfile('roman'), ...careerRankFixture('roman', 'commander' as const), rank: 'commander' as const }
    profile.activeOutpostMission = { id: 'outpost', kind: 'outpost-defense', stageId: 1, acceptedAt: 0,
      officialSquad: { type: 'mission-official', missionId: 'outpost', townFaction: 'roman', squadId: 1,
        commandRank: 'commander', actorIds: [actor.combatantId], commandedSquadIds: [],
        squads: [{ squadId: 1, actorIds: [actor.combatantId] }], contribution: emptyPersonalContribution() } }
    let saved: ReturnType<typeof stageOfficialCommandOrder>, allowSave = false
    const h = controllerHarness([actor], null, null, null, 'roman', 'squad', true, undefined, {
      accepts: () => true, enabled: () => true,
      beforeIssue: (order, _target, participants) => {
        const next = stageOfficialCommandOrder(profile, participants, order)
        if (!allowSave || !next) return false
        saved = next
        return true
      },
    })
    const attack = () => { h.input.press('1'); h.controller.update(); h.input.press('1'); h.controller.update() }
    attack()
    expect(actor.tacticalOrder).toBe('defend')
    expect(actor.isOutpostRampartGarrisonActive).toBe(true)
    expect(actor.holdsRampartPosition).toBe(true)
    allowSave = true; attack()
    expect(actor.tacticalOrder).toBe('attack')
    expect(actor.isOutpostRampartGarrisonActive).toBe(false)
    expect(actor.holdsRampartPosition).toBe(false)
    const checkpoint = saved!.activeOutpostMission!.officialSquad!.members![actor.combatantId]
    expect(checkpoint.order).toBe('attack')
    expect(checkpoint.outpostRampartGarrison).toBeUndefined()
    expect(snapshotCommandActor(actor)).toEqual(checkpoint)
    const restored = createRampartCommandActor(actor.combatantId)
    restored.activateOutpostRampartGarrison()
    restoreCommandActor(restored, parseCommandActorCheckpoint(JSON.parse(JSON.stringify(checkpoint)))!)
    expect(restored.tacticalOrder).toBe('attack')
    expect(restored.isOutpostRampartGarrisonActive).toBe(false)
    expect(restored.holdsRampartPosition).toBe(false)
    expect(h.ui.render.mock.lastCall![0].find(row => row.target === 'squad:1')?.order).toBe('attack')
  })

  it('commits a direct ALL order before mutations and excludes dead, returning and unowned records', () => {
    const events: string[] = []
    const record = (id: string, squadId: SquadIdentity, dead = false) => ({ combatantId: id, squadId, dead,
      faction: Faction.TOWN, setTacticalOrder: vi.fn(() => { events.push(id) }) })
    const actors = [record('north', 1), record('east', 2), record('private', 'personal'), record('resident', 'civilians'),
      record('fallen', 2, true), record('returning', 2), record('bystander', 'civilians')]
    let saved = false
    const beforeIssue = vi.fn(() => { events.push('save'); return saved })
    const onIssued = vi.fn()
    const h = controllerHarness(actors, null, null, null, 'roman', 'squad', true, undefined,
      { accepts: npc => !['returning', 'bystander'].includes(npc.combatantId), enabled: () => true, beforeIssue }, undefined, onIssued)
    const onAccepted = vi.fn()
    h.controller.onAccepted = onAccepted
    h.input.pressAll(); h.controller.update(); h.input.press('3'); h.controller.update()
    expect(events).toEqual(['save'])
    expect(onIssued).not.toHaveBeenCalled()
    expect(onAccepted).not.toHaveBeenCalled()
    for (const actor of actors) expect(actor.setTacticalOrder).not.toHaveBeenCalled()
    expect(h.ui.render.mock.lastCall![0].find(entry => entry.target === 'all')?.order).toBe('attack')
    saved = true; events.length = 0
    h.input.pressAll(); h.controller.update(); h.input.press('3'); h.controller.update()
    expect(beforeIssue).toHaveBeenLastCalledWith('defend', 'all', actors.slice(0, 4))
    expect(events).toEqual(['save', 'north', 'east', 'private', 'resident'])
    for (const actor of actors.slice(4)) expect(actor.setTacticalOrder).not.toHaveBeenCalled()
    expect(onIssued).toHaveBeenCalledWith('defend', 'all')
    expect(onAccepted).toHaveBeenCalledExactlyOnceWith({ order: 'defend', target: 'all', participantCount: 4 })
  })

  it('closes a pending command when the Player dies and removes revoked command membership', () => {
    const actor = { combatantId: 'official', faction: Faction.TOWN, squadId: 1, setTacticalOrder: vi.fn() }
    let alive = true, authorized = true
    const h = controllerHarness([actor], null, null, null, 'viking', 'squad', true, undefined,
      { accepts: () => authorized, enabled: () => alive })
    h.input.press('1'); h.controller.update()
    alive = false; h.input.press('2'); h.controller.update()
    expect(actor.setTacticalOrder).not.toHaveBeenCalled()
    expect(h.controller.isSubmenuOpen).toBe(false)
    alive = true; authorized = false; h.controller.update()
    expect(h.ui.render.mock.calls.at(-1)![0].map(entry => entry.target)).toEqual(['all'])
  })

  it('recounts the army between scheduled counts only once the player opens a group', () => {
    const members = [{ id: 'a:0', squadId: 1 as const, state: 'deployed' as const }, { id: 'a:1', squadId: 1 as const, state: 'deployed' as const }]
    const roster = vi.fn((): ArmyHudRoster => ({ contextId: 'a', members }))
    const h = controllerHarness([], null, null, null, 'roman', 'squad', true, undefined, { accepts: () => true, enabled: () => true }, roster)
    roster.mockClear()
    h.controller.update(false)
    expect(roster).not.toHaveBeenCalled()
    members.length = 0
    h.input.press('1'); h.controller.update(false)
    expect(h.controller.isSubmenuOpen).toBe(false)
    expect(h.ui.render.mock.lastCall![0].map(entry => entry.target)).toEqual(['all'])
  })

  it('clears command selection and drops old authority across new missions, town free-roam and scene changes', () => {
    const actors: CommandRecipientFixture[] = Array.from({ length: 3 }, (_, index) => ({
      combatantId: `a:${index}`, faction: Faction.TOWN, squadId: 1, dead: false, setTacticalOrder: vi.fn(),
    }))
    const official = (missionId: string, size: number): OfficialCommandAuthority => ({
      type: 'mission-official', missionId, townFaction: 'roman', squadId: 1,
      actorIds: Array.from({ length: size }, (_, index) => `${missionId}:${index}`),
      contribution: emptyPersonalContribution(),
      members: Object.fromEntries(Array.from({ length: size }, (_, index) => [
        `${missionId}:${index}`, { status: missionId === 'a' && index >= 3 ? 'dead' : 'reserve' },
      ])),
    })
    let current = official('a', 29)
    const provider = () => careerCommandHudRoster({
      sceneKey: 'town:roman', faction: 'roman', missionId: current.missionId,
      official: current, officialPending: false, actors: actors as Array<{ combatantId: string; dead: boolean }>,
    })
    const h = controllerHarness(actors, null, null, null, 'roman', 'squad', true, undefined,
      { accepts: npc => current.actorIds.includes(npc.combatantId), enabled: () => true }, provider)

    // Select squad 1
    h.input.press('1'); h.controller.update()
    expect(h.controller.selected).not.toBeNull()

    // Switching to mission 'b' clears selection and changes authority
    current = official('b', 20); actors.length = 0
    h.controller.update()
    expect(h.controller.selected).toBeNull()

    // Switching scene to town free-roam does not reuse old battle squad authority
    let scene = 'eagle:battle', missionId = 'battle', town = false
    const sceneActors: CommandRecipientFixture[] = [{ combatantId: 'battle:1', squadId: 1, faction: Faction.TOWN, dead: false }]
    const sceneSource = () => careerCommandHudRoster({
      sceneKey: scene, faction: 'viking', ...(town ? {} : { missionId }),
      official: town ? {
        type: 'town-command', squadId: 1, townFaction: 'viking', actorIds: ['town:1'], contribution: emptyPersonalContribution(),
      } : {
        type: 'mission-official', missionId, squadId: 1, townFaction: 'viking',
        actorIds: ['battle:1'], contribution: emptyPersonalContribution(),
      }, actors: sceneActors as Array<{ combatantId: string; dead: boolean }>,
    })
    const hScene = controllerHarness(sceneActors, null, null, null, 'viking', 'squad', true, undefined,
      { accepts: npc => town ? npc.combatantId === 'town:1' : npc.combatantId === 'battle:1', enabled: () => true }, sceneSource)
    hScene.input.press('1'); hScene.controller.update()
    expect(hScene.controller.selected).not.toBeNull()
    town = false; missionId = 'next'; scene = 'outpost:next'; sceneActors.length = 0
    hScene.controller.update()
    expect(hScene.controller.selected).toBeNull()
  })
})

describe('Career command shield durability while the shield model loads', () => {
  const shieldId = 'viking_dragonward_shield_t4'
  /** An actor that was given its shield but whose GLB has not arrived: nothing is held yet, so the shield max is 0. */
  const loadingActor = () => {
    const npc = createRampartCommandActor('shield:loading', 'viking')
    Object.assign(npc, { selectedShieldId: shieldId, heldShieldId: null, shield: new ShieldState(), refitCombat: () => {} })
    return npc
  }
  const checkpoint = (shieldImpact: number) => ({ status: 'deployed', hp: 80, shieldImpact, order: 'follow' }) as PersonalActorCheckpoint

  it('keeps a saved read-path durability (17 or 0 of 48) for the requested shield, then applies it when the model arrives', () => {
    for (const saved of [17, 0]) {
      const npc = loadingActor()
      restoreCommandActor(npc, checkpoint(saved))
      expect(snapshotCommandActor(npc).shieldImpact).toBe(saved)
      npc.shield.equip(shieldId)
      expect(npc.shield.shieldImpactRemaining).toBe(saved)
    }
  })
})

