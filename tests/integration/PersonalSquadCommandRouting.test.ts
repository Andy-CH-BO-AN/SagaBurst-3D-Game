import { careerRankFixture } from '../helpers/careerRankFixture'
import { TownScene } from '../../src/town/TownScene'
import { commanderGateDefenseSlots } from '../../src/career/CommanderTownRoster'
import { createMissionCommandAuthority } from '../../src/career/CareerCommandAuthority'
import { createActiveCareerMission } from '../../src/career/CareerMissionState'
import type { CareerProfile } from '../../src/career/CareerProfile'
import type { ArmyCommandTarget } from '../../src/battle/CommandTarget'
import { describe, expect, it, vi } from 'vitest'
import { type PersonalSquadMission } from '../../src/career/CareerPersonalSquadMission'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { emptyPersonalContribution } from '../../src/combat/CommandMerit'
import { Faction } from '../../src/world/NPC'
import { createArmyCommandHarness as controllerHarness, type CommandRecipientFixture } from '../helpers/armyCommandHarness'
import { standbyHarness } from '../helpers/personalSquadRuntimeHarness'

/** Only command ports are installed; no TownScene/actor constructor runs. */
function nativeDismissFixture(saves = true) {
  const profile = createCareerProfile('roman')
  Object.assign(profile, careerRankFixture(profile.faction, 'commander'));
  const squads = commanderGateDefenseSlots()
  const mission = { ...createActiveCareerMission('legacy-defense', 0, 0, 0, 'ground-defense'), kind: 'commander-four-gate-defense' as const }
  mission.phase = 'ENGAGING'
  mission.officialSquad = createMissionCommandAuthority(mission.id, 'roman', 'commander', [], squads)
  mission.officialSquad.commandedSquadIds = [8]
  profile.activeMission = mission
  const actor = { combatantId: squads.find(squad => squad.squadId === 8)!.actorIds[0], dead: false,
    squadId: 8, faction: Faction.TOWN, combatOwnership: 'mission-official' }
  const returned = vi.fn(), commit = vi.fn((next: CareerProfile) => { if (saves) scene.profile = next; return saves })
  const scene = Object.assign(Object.create(TownScene.prototype) as {
    profile: CareerProfile
    issuePartyOrder(order: 'dismiss', target: ArmyCommandTarget): boolean
  }, { profile, commandActors: [] as typeof actor[], residents: [], world: { faction: 'roman' },
    commit, snapshotOfficialActor: () => ({ status: 'deployed', hp: 60 }),
    defense: { returnPlayerCommand: returned }, playMissionVoice: vi.fn(),
  })
  return { scene, actor, returned, commit, activate: () => Object.assign(scene, { commandActors: [actor] }) }
}

describe('Personal Squad command lifecycle routing', () => {

  it('does not let an empty legacy air-slot Dismiss revoke the current west ground squad', () => {
    const h = nativeDismissFixture()
    expect(h.scene.issuePartyOrder('dismiss', 'squad:8')).toBe(false)
    expect(h.scene.profile.activeMission!.officialSquad!.commandedSquadIds).toEqual([8])
    expect(h.commit).not.toHaveBeenCalled()
    expect(h.returned).not.toHaveBeenCalled()
  })

  it('hands a live west ground squad Dismiss back to its defense owner after the command save', () => {
    const h = nativeDismissFixture(); h.activate()
    expect(h.scene.issuePartyOrder('dismiss', 'squad:8')).toBe(true)
    expect(h.scene.profile.activeMission!.officialSquad!.commandedSquadIds).toEqual([])
    expect(h.commit).toHaveBeenCalledOnce()
    expect(h.returned).toHaveBeenCalledExactlyOnceWith(h.actor)
    expect(h.commit.mock.invocationCallOrder[0]).toBeLessThan(h.returned.mock.invocationCallOrder[0])
  })

  it('keeps personal ALL identity and preserves its command when Dismiss through either selection is rejected', () => {
    const personal = { faction: Faction.PLAYER, presetId: 'roman_sword_cavalry', squadId: 'personal', dead: false,
      tacticalOrder: 'defend', setTacticalOrder: vi.fn((order: string) => { personal.tacticalOrder = order }) }
    const issue = vi.fn(() => false)
    const { controller, input, ui } = controllerHarness([personal], null, null, null, 'roman', 'squad', true, { issue, enabled: () => true })
    const entries = ui.render.mock.lastCall![0]
    expect(entries.map(entry => entry.target)).toEqual(['squad:personal', 'all'])
    input.pressAll(); controller.update(); input.press('2'); controller.update()
    expect(personal.setTacticalOrder).toHaveBeenCalledExactlyOnceWith('charge')
    ui.showFeedback.mockClear()
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt === 0) input.press('9')
      else input.pressAll()
      controller.update(); input.press('6'); controller.update()
    }
    expect(issue).toHaveBeenCalledTimes(2)
    expect(personal.tacticalOrder).toBe('charge')
    expect(ui.showFeedback).not.toHaveBeenCalled()
    expect(controller.isSubmenuOpen).toBe(false)
    personal.tacticalOrder = 'defend'; ui.render.mockClear(); controller.update()
    expect(ui.render.mock.lastCall![0][0]).toMatchObject({ target: 'squad:personal', order: 'defend' })
  })

  it('deploys the current HR roster once through ALL → Follow and routes Dismiss only to its owner', () => {
    const mission: PersonalSquadMission = { squadId: 'personal', sceneKey: 'town-home', state: 'RESERVE',
      memberIds: ['personal:returned', 'personal:casualty'], contribution: emptyPersonalContribution(),
      members: { 'personal:returned': { status: 'exited' }, 'personal:casualty': { status: 'dead', hp: 0 } } }
    // Real runtime restored from the saved HR checkpoint; Follow only queues scheduler jobs here.
    const h = standbyHarness(['returned', 'casualty', 'new'].map(id => ({ id: `personal:${id}` })), { saved: mission })
    const runtime = h.runtime
    runtime.restoreMission(mission)
    const issue = vi.fn((order: string) => order === 'follow' ? runtime.follow() : runtime.dismiss()), npcs: CommandRecipientFixture[] = []
    const { controller, input } = controllerHarness(npcs, null, null, null, 'roman', 'squad', true, { issue, enabled: () => true })
    try {
      input.pressAll(); controller.update(); input.press('5'); controller.update()
      expect(issue).toHaveBeenLastCalledWith('follow')
      expect(runtime.hudPendingIds).toEqual(['personal:returned', 'personal:new'])
      expect(runtime.checkpoint()).toMatchObject({ memberIds: ['personal:returned', 'personal:casualty', 'personal:new'],
        members: { 'personal:casualty': { status: 'dead', hp: 0 } } })
      input.pressAll(); controller.update(); input.press('5'); controller.update()
      expect(h.scheduler.pending).toBe(2)
      const member = { faction: Faction.PLAYER, presetId: 'roman_sword_cavalry', squadId: 1, dead: false, setTacticalOrder: vi.fn() }
      npcs.push(member)
      input.pressAll(); controller.update(); input.press('6'); controller.update()
      expect(issue).toHaveBeenLastCalledWith('dismiss')
      expect(member.setTacticalOrder).not.toHaveBeenCalled()
      expect(h.scheduler.pending).toBe(0)
    } finally { runtime.cancelPendingSpawns() }
  })
})
