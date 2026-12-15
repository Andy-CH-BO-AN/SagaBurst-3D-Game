import { describe, expect, it } from 'vitest'
import { Box3, Vector3 } from 'three'
import { TownMissionCombat } from '../../src/town/TownMissionCombat'
import type { NPC } from '../../src/world/NPC'
import { Faction } from '../../src/combat/CombatFaction'
import type { ObstacleData } from '../../src/world/Terrain'

type Inputs = ConstructorParameters<typeof TownMissionCombat>
/** Grid entries only read liveness and position; no actor or scene is built. */
const body = (x: number, dead = false) => ({ dead, combatPosition: new Vector3(x, 0, 0) }) as unknown as NPC

describe('Town runtime combat roster', () => {
  it('lets hostile actors acquire every living co-op partner through the shared warfare roster and grid', () => {
    const squadMember = body(4), partner = body(10), second = body(20)
    let partnerBody: NPC = partner
    const combat = new TownMissionCombat({
      field: { fieldNpcs: [], ambientBandits: [] }, defense: { fieldNpcs: [] },
      duel: { fieldNpcs: [], isParkedResident: () => false },
    } as unknown as Inputs[0], {
      residents: [], personalSquad: () => ({ actors: [squadMember] }), coopPartners: () => [partnerBody, second],
    } as unknown as Inputs[1])
    combat['prepareOutskirtsFrame'](1 / 60)
    expect(combat.runtimeParticipants).toEqual([squadMember, partner, second])
    expect(combat.runtimeGrid.getNearby(partner.combatPosition, 1)).toEqual([partner])
    // A fallen partner leaves the roster on the next frame; the other stays.
    partnerBody = body(10, true)
    combat['prepareOutskirtsFrame'](1 / 60)
    expect(combat.runtimeParticipants).toEqual([squadMember, second])
    expect(combat.runtimeGrid.getNearby(partner.combatPosition, 1)).toEqual([])
  })

  it('separates overlapping combat actors without pushing them into adjacent solid obstacles', () => {
    const skirt: ObstacleData = { box: new Box3(new Vector3(-2.5, 0, -0.25), new Vector3(2.5, 9, 0)), isBarricade: true }
    const obstacles = [skirt]
    const combat = new TownMissionCombat({
      field: { fieldNpcs: [], ambientBandits: [] }, defense: { fieldNpcs: [] },
      duel: { fieldNpcs: [], isParkedResident: () => false },
    } as unknown as Inputs[0], {
      residents: [], obstacles,
    } as unknown as Inputs[1])

    const a = { dead: false, isFalling: false, isMounted: false, siegeTransport: null, combatPosition: new Vector3(0, 0, 0.55) } as unknown as NPC
    const b = { dead: false, isFalling: false, isMounted: false, siegeTransport: null, combatPosition: new Vector3(0.2, 0, 0.55) } as unknown as NPC
    const resolve = combat as unknown as { resolveCombatActorCollisions(actors: readonly NPC[]): void }
    resolve.resolveCombatActorCollisions([a, b])

    expect(a.combatPosition.distanceTo(b.combatPosition)).toBeGreaterThanOrEqual(1 - 1e-6)
    expect(a.combatPosition.z).toBeGreaterThanOrEqual(0.5 - 1e-6)
    expect(b.combatPosition.z).toBeGreaterThanOrEqual(0.5 - 1e-6)
  })
})

describe('Town four-gate defense combat', () => {
  it('lets the attackers and the siege see a living co-op guest in battle', () => {
    const guest = { dead: false, faction: Faction.PLAYER, combatPosition: new Vector3(3, 0, 0) } as unknown as NPC
    let attackerHostiles: NPC[] = [], siegeNearby: NPC[] = []
    const attacker = {
      dead: false, faction: Faction.ENEMY, combatantId: 1, combatPosition: new Vector3(0, 0, 0), group: { position: new Vector3(0, 0, 0) },
      update: (...args: unknown[]) => { attackerHostiles = (args[11] as { getNearby(p: Vector3, r: number): NPC[] }).getNearby(new Vector3(0, 0, 0), 10) },
    } as unknown as NPC
    const combat = new TownMissionCombat({
      field: { fieldNpcs: [], ambientBandits: [], veteranEnemySquads: [] },
      defense: {
        active: { kind: 'commander-four-gate-defense', targetActorIds: [1] }, combatEnabled: true, phase: 'ATTACKING',
        fieldNpcs: [attacker], waitingEnemies: [], enemyMounts: [], garrisonMounts: [], updateFlow: () => {}, updateCivilianOrder: () => {},
        peersFor: () => [], updateSiege: (_dt: number, grid: { getNearby(p: Vector3, r: number): NPC[] }) => { siegeNearby = grid.getNearby(new Vector3(0, 0, 0), 10) },
      },
      duel: { fieldNpcs: [], isParkedResident: () => false },
    } as unknown as Inputs[0], {
      residents: [], obstacles: [], cameraPosition: new Vector3(0, 0, 0), coopPartners: () => [guest],
      player: () => ({ dead: true, combatPosition: new Vector3(100, 0, 100) }),
      navigation: { resumePathSearches: () => {} }, updateCommandCue: () => {}, careerMounts: { update: () => {} },
    } as unknown as Inputs[1])
    combat['updateDefense'](1 / 60, 0, 0)
    expect(siegeNearby).toContain(guest)
    expect(attackerHostiles).toEqual([guest])
  })

  it('steps off-camera soldiers in saved-up time without losing any, at once on entering view, and never with a co-op partner', () => {
    const battle = (partners: NPC[]) => {
      let visible = false
      const soldier = (escort: boolean) => {
        const steps: number[] = []
        let saved = 0
        const run = (dt: number) => { steps.push(dt) }
        const npc = {
          dead: false, faction: Faction.ENEMY, combatantId: escort ? 2 : 1, combatPosition: new Vector3(100, 0, 0), group: { position: new Vector3(100, 0, 0) },
          takeOffscreenSiegeStep: (dt: number, _distance: number, inFrustum: boolean) => {
            saved += dt
            if (!inFrustum && saved < .15) return null
            const step = saved
            saved = 0
            return step
          },
          canTierOuterSiegeStep: () => false, canSkipHeldStationaryFrame: () => false, armOuterSiegeTier: () => {}, canArmOuterSiegeTier: false, update: run, updateTownTravel: run,
        } as unknown as NPC
        return { npc, steps }
      }
      const fighter = soldier(false), escort = soldier(true), fieldNpcs = [fighter.npc, escort.npc]
      const combat = new TownMissionCombat({
        field: { fieldNpcs: [], ambientBandits: [], veteranEnemySquads: [] },
        defense: {
          active: { kind: 'commander-four-gate-defense', targetActorIds: [] }, combatEnabled: true, phase: 'ATTACKING', isEscorting: (npc: NPC) => npc === escort.npc,
          fieldNpcs, waitingEnemies: [], enemyMounts: [], garrisonMounts: [], updateFlow: () => {}, updateCivilianOrder: () => {}, peersFor: () => [],
        },
        duel: { fieldNpcs: [], isParkedResident: () => false },
      } as unknown as Inputs[0], {
        residents: [], obstacles: [], cameraPosition: new Vector3(0, 0, 0), coopPartners: () => partners, isInFrustum: () => visible,
        player: () => ({ dead: true, combatPosition: new Vector3(-100, 0, 100) }),
        navigation: { resumePathSearches: () => {} }, updateCommandCue: () => {}, careerMounts: { update: () => {} },
      } as unknown as Inputs[1])
      const frames = (count: number) => { for (let i = 0; i < count; i++) combat['updateDefense'](.02, 0, 0) }
      return { all: [fighter, escort], frames, show: () => { visible = true } }
    }
    const solo = battle([])
    solo.frames(20)
    for (const { steps } of solo.all) expect(steps.length).toBeLessThan(5)
    solo.show(); solo.frames(1)
    for (const { steps } of solo.all) expect(steps.reduce((sum, step) => sum + step, 0)).toBeCloseTo(21 * .02)
    const coop = battle([body(50)])
    coop.frames(20)
    for (const { steps } of coop.all) expect(steps).toHaveLength(20)
  })

  it('runs four-gate soldiers at full rate next to a co-op partner, however far they are from the host camera', () => {
    const runs: string[] = []
    // The host's own skip rule: off this camera past 42 m, or past 64 m anywhere.
    const far = (distance: number, inFrustum: boolean) => (!inFrustum && distance > 42) || distance > 64
    const soldier = {
      dead: false, faction: Faction.ENEMY, combatantId: 1, combatPosition: new Vector3(100, 0, 0), group: { position: new Vector3(100, 0, 0) },
      takeOffscreenSiegeStep: (dt: number) => dt, canSkipHeldStationaryFrame: far, canTierOuterSiegeStep: far,
      stepHeldStationaryFrame: () => { runs.push('coast') }, stepTieredOuterSiege: () => { runs.push('coast') },
      armOuterSiegeTier: () => {}, canArmOuterSiegeTier: false, update: () => { runs.push('full') },
    } as unknown as NPC
    let partners: NPC[] = []
    const combat = new TownMissionCombat({
      field: { fieldNpcs: [], ambientBandits: [], veteranEnemySquads: [] },
      defense: {
        active: { kind: 'commander-four-gate-defense', targetActorIds: [] }, combatEnabled: true, phase: 'ATTACKING', isEscorting: () => false,
        fieldNpcs: [soldier], waitingEnemies: [], enemyMounts: [], garrisonMounts: [], updateFlow: () => {}, updateCivilianOrder: () => {}, peersFor: () => [],
      },
      duel: { fieldNpcs: [], isParkedResident: () => false },
    } as unknown as Inputs[0], {
      residents: [], obstacles: [], cameraPosition: new Vector3(0, 0, 0), coopPartners: () => partners, isInFrustum: () => false,
      player: () => ({ dead: true, combatPosition: new Vector3(-100, 0, 100) }),
      navigation: { resumePathSearches: () => {} }, updateCommandCue: () => {}, careerMounts: { update: () => {} },
    } as unknown as Inputs[1])
    const fullRuns = (frames: number) => {
      runs.length = 0
      for (let i = 0; i < frames; i++) combat['updateDefense'](.02, 0, 0)
      return runs.filter(run => run === 'full').length
    }
    // A partner far from the soldier too: the host still saves the work.
    partners = [body(400)]
    expect(fullRuns(12)).toBeLessThan(6)
    // A partner standing beside the soldier sees every frame of it.
    partners = [body(90)]
    expect(fullRuns(12)).toBe(12)
  })
})
