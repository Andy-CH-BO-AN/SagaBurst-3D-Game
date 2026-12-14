import { careerRankFixture } from '../helpers/careerRankFixture'
import { describe, expect, it } from 'vitest'
import { Box3, Vector3, type Object3D, type Scene } from 'three'
import { campaignInitialOrder } from '../../src/campaign/CampaignInitialOrder'
import { createDefaultDefensePlayerLoadout, type DefenseCampaignLaunchConfig } from '../../src/campaign/DefenseCampaignLaunch'
import { siegeRampDeckHeightAt, SIEGE_RAMP } from '../../src/campaign/MobileSiegeRampPolicy'
import { MobileSiegeRamp } from '../../src/campaign/MobileSiegeRamp'
import { MobileSiegeRampController, type MobileSiegeRampState } from '../../src/campaign/MobileSiegeRampController'
import { bodyAhead, createCrewDouble, createSiegeCarrier, crewAssignment, rampPlacement, type CrewDouble } from '../helpers/siegeRampCarrierHarness'
import { evacuateAbandonedRamp, fallFromDestroyedRamp } from '../../src/campaign/SiegeConvoy'
import type { SiegeRampAssignment } from '../../src/campaign/MobileSiegeRampPolicy'
import { allocateTownSiegeCrews, createTownSiegeCrewSlots } from '../../src/career/TownFourGateSiegePolicy'
import { getTerrainHeight, type ObstacleData } from '../../src/world/Terrain'
import { NPC, AIType, AIState } from '../../src/world/NPC'
import { CampaignBreachController, applyCampaignBreachOrders, restoreCampaignBreachCheckpoint, type CampaignGateController } from '../../src/campaign/CampaignGate'
import { snapshotCommandActor, restoreCommandActor } from '../../src/career/CareerCommandActorCheckpoint'
import { parseCommandActorCheckpoint } from '../../src/career/CareerCommandAuthority'
import { createRampartCommandActor } from '../helpers/armyCommandHarness'
import { initializeCareerReliefBattlefield } from '../../src/career/CareerOutpostRelief'
import { parseCareerOutpostCheckpoint } from '../../src/career/CareerOutpostMission'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { emptyPersonalContribution } from '../../src/combat/CommandMerit'
import { DAMAGEABLE_OBSTACLE_HP, DamageableObstacle } from '../../src/world/DamageableObstacle'
import { createCommanderFourGateDefenseRoster } from '../../src/career/CommanderFourGateDefenseRoster'
import { advanceCommanderInfantryEscort, COMMANDER_INFANTRY_ESCORT, commanderInfantryEscortAssignments, createCommanderInfantryEscort, parseCommanderInfantryEscort, type CommanderInfantryEscortRampFrame } from '../../src/career/CommanderInfantryEscort'
import type { MobileSiegeRampId, SiegeRampPlacement, TownSiegeRampId } from '../../src/campaign/MobileSiegeRampPolicy'

const noScene = {} as Scene
const asNpc = (actor: CrewDouble) => actor as unknown as NPC

/** Production facade over a replaced render side: the recorded events are everything the meshes would have been told. */
function createRampFacade<Id extends MobileSiegeRampId>(placement: SiegeRampPlacement<Id>, assignment: SiegeRampAssignment<Id>) {
  const renders: string[] = [], changes: { ramp: MobileSiegeRamp<Id>; state: MobileSiegeRampState }[] = []
  const root = { visible: true, parent: null, removeFromParent() {} } as unknown as Object3D
  const damageable = new DamageableObstacle({ kind: 'siege_ramp', maxHp: DAMAGEABLE_OBSTACLE_HP.siege_ramp, root })
  const ramp = new MobileSiegeRamp<Id>(noScene, assignment, placement, 'roman', [],
    (changed, state) => changes.push({ ramp: changed, state }),
    () => ({ root, damageable, syncGeometry() { renders.push('sync') }, hide() { renders.push('hide') }, dispose() { renders.push('dispose') } }))
  return { ramp, renders, changes }
}


describe('shared siege crew and vehicle lifecycle', () => {
  it('releases native defenders once on any Outpost breach and reloads without redispatching orders', () => {
    const guard = createRampartCommandActor('guard'), ordinary = createRampartCommandActor('ordinary')
    guard.activateOutpostRampartGarrison()
    ordinary.setTacticalOrder('defend')
    const dead = createRampartCommandActor('dead'), passenger = createRampartCommandActor('passenger')
    const personal = createRampartCommandActor('personal')
    for (const actor of [dead, passenger, personal]) actor.activateOutpostRampartGarrison()
    Object.assign(dead, { state: AIState.DEAD }); passenger.siegeTransport = 'siege-ramp-left'
    personal.combatOwnership = 'player-personal'
    const melee = createRampartCommandActor('attacker-melee', 'viking', AIType.MELEE)
    const ranged = createRampartCommandActor('attacker-ranged', 'viking')
    const controller = new CampaignBreachController()
    let dispatches = 0, result: ReturnType<typeof applyCampaignBreachOrders> | undefined
    controller.onBreach(() => { dispatches++; result = applyCampaignBreachOrders([guard, ordinary, dead, passenger, personal, melee, ranged], 'viking') })
    expect(guard.tacticalOrder).toBe('defend')
    expect(guard.holdsRampartPosition).toBe(true)
    expect(controller.trigger()).toBe(true)
    expect(result).toEqual({ attackerChargeCount: 1, attackerAttackCount: 1, defenderAttackCount: 2 })
    expect(guard.tacticalOrder).toBe('attack')
    expect(guard.isOutpostRampartGarrisonActive).toBe(false)
    expect(guard.holdsRampartPosition).toBe(false)
    expect(ordinary.tacticalOrder).toBe('attack')
    expect(melee.tacticalOrder).toBe('charge'); expect(ranged.tacticalOrder).toBe('attack')
    for (const actor of [dead, passenger, personal]) {
      expect(actor.tacticalOrder).toBe('defend')
      expect(actor.isOutpostRampartGarrisonActive).toBe(true)
    }
    const checkpoint = parseCommandActorCheckpoint(JSON.parse(JSON.stringify(snapshotCommandActor(guard))))!
    expect(checkpoint.order).toBe('attack'); expect(checkpoint.outpostRampartGarrison).toBeUndefined()
    guard.setTacticalOrder('defend') // Later player intent is not overwritten by another entrance.
    expect(controller.trigger()).toBe(false)
    expect(guard.tacticalOrder).toBe('defend'); expect(dispatches).toBe(1)
    const restoredBreach = new CampaignBreachController()
    restoredBreach.onBreach(() => { dispatches++ })
    restoreCampaignBreachCheckpoint(restoredBreach, { breached: true }, { state: 'closed', hp: 100 })
    // Physical gate/palisade/docked-ramp restoration all observe the same saved latch.
    expect(restoredBreach.trigger()).toBe(false)
    expect(dispatches).toBe(1)
    const restoredGuard = createRampartCommandActor('guard')
    restoredGuard.activateOutpostRampartGarrison()
    restoreCommandActor(restoredGuard, checkpoint)
    expect(restoredGuard.tacticalOrder).toBe('attack')
    expect(restoredGuard.isOutpostRampartGarrisonActive).toBe(false)
    expect(restoredGuard.holdsRampartPosition).toBe(false)
    restoredGuard.setTacticalOrder('defend')
    const legacyPosition = { hp: 80, x: 0, z: -120, yaw: 0 }
    const saved = parseCareerOutpostCheckpoint({
      runtime: { phase: 'assault', activePhase: 'assault', deploymentRemainingSeconds: 0, assaultElapsedSeconds: 10,
        reinforcementRemainingSeconds: 0, reinforcementTriggered: false, battleFinished: false },
      actors: {
        'legacy-melee': legacyPosition,
        'legacy-ranged': { ...legacyPosition, checkpoint: { status: 'deployed', hp: 80 } },
        'saved-defend': { ...legacyPosition, checkpoint: { status: 'deployed', hp: 80, order: 'defend' } },
        'saved-formation': { ...legacyPosition, checkpoint: { status: 'deployed', hp: 80,
          formation: { commandId: 91, position: { x: 8, z: -110, yaw: 1 }, reached: false } } },
        controlled: { ...legacyPosition, checkpoint: { status: 'deployed', hp: 80, order: 'attack' } },
      },
      player: { hp: 100, stamina: 100, dead: false, x: 0, z: 100, yaw: 0 },
      playerStats: { damageDealt: 0, damageTaken: 0, kills: 0, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0 },
      wave: null, waveIndex: 0, attackersStarted: true, reinforcementsSpawned: false,
      gate: { state: 'destroyed', hp: 0 },
    })!
    expect(saved).toBeDefined()
    expect(saved.actors['legacy-melee'].checkpoint).toBeUndefined()
    expect(saved.actors['legacy-ranged'].checkpoint?.order).toBeUndefined()
    expect(saved.actors['saved-formation'].checkpoint?.order).toBeUndefined()
    const attacker = (combatantId: string) => ({ combatantId, characterFaction: 'viking' as const, squadId: undefined })
    const profile = createCareerProfile('roman')
    Object.assign(profile, careerRankFixture(profile.faction, 'commander'));
    profile.activeOutpostMission = { id: 'relief', kind: 'outpost-relief', stageId: 3, acceptedAt: 0, battle: saved,
      officialSquad: { type: 'mission-official', missionId: 'relief', townFaction: 'roman', squadId: 1,
        commandRank: 'commander', actorIds: ['controlled'], commandedSquadIds: [1],
        squads: [{ squadId: 1, actorIds: ['controlled'] }], contribution: emptyPersonalContribution(),
        members: { controlled: { status: 'deployed', hp: 80, order: 'defend' } } } }
    const campaign: DefenseCampaignLaunchConfig = { type: 'defense', defenderFaction: 'roman', stageId: 3,
      defenderArmy: {}, playerLoadout: createDefaultDefensePlayerLoadout('roman'),
      careerMissionKind: 'outpost-relief', careerMissionId: 'relief' }
    // Game's per-actor restore applies this decision: the fallback order, then the breach orders again
    // only for restored Relief attackers with no saved intent, never for a player-owned official.
    const initial = (id: string, faction: 'roman' | 'viking' = 'viking') =>
      campaignInitialOrder({ ...attacker(id), characterFaction: faction }, campaign, profile)
    expect(initial('legacy-melee')).toEqual({ outpostOwner: false, order: 'defend', breachOrders: true })
    expect(initial('legacy-ranged')).toEqual({ outpostOwner: false, order: 'defend', breachOrders: true })
    expect(initial('saved-defend').breachOrders).toBe(false)
    expect(initial('saved-formation').breachOrders).toBe(false)
    expect(initial('controlled', 'roman')).toEqual({ outpostOwner: true, order: 'defend', breachOrders: false })
    expect(initial('guard', 'roman')).toEqual({ outpostOwner: true, order: 'defend', breachOrders: true })
    // A restored breach is not replayed by the Relief battlefield either.
    restoreCampaignBreachCheckpoint(restoredBreach, saved.outpostSiege, saved.gate)
    const reliefGate = { attackerFaction: 'viking', damageable: { destroy: () => restoredBreach.trigger() } }
    initializeCareerReliefBattlefield(reliefGate as unknown as CampaignGateController, [restoredGuard], restoredBreach)
    expect(restoredGuard.tacticalOrder).toBe('defend')
    expect(restoredBreach.trigger()).toBe(false)
    expect(dispatches).toBe(1)
  })

  it('abandons a fully deployed carrier after immobile simulation seconds, resetting observation across checkpoint restore', () => {
    const assignment = crewAssignment('siege-ramp-left')
    const placement = rampPlacement({ id: assignment.id, start: new Vector3(0, 8, 26), travel: 100, length: 20, dirZ: 1 })
    const { carrier, states } = createSiegeCarrier({ placement, assignment })
    carrier.controller.observeMovement(20, 0, 0, 0, 0)
    expect(carrier.controller.state).toBe('DEPLOYING')
    for (const id of [...assignment.pusherIds, ...assignment.assaultIds]) carrier.register(createCrewDouble(id, 0, 8, 24))
    // A bystander wedged against the front keeps the real swept gate closed.
    const blocker = bodyAhead(carrier.position, 0, 1, .3)
    expect(carrier.canMove(.1, [], [blocker])).toBe(false)
    for (let frame = 0; frame < 99; frame++) carrier.update(.1, [], [blocker])
    expect(carrier.controller.state).toBe('PUSHING')
    carrier.update(.1, [], [blocker])
    expect(carrier.controller.state).toBe('ABANDONED')
    expect(carrier.controller.currentSpeed).toBe(0)
    expect(states).toEqual(['PUSHING', 'ABANDONED'])

    // Checkpoint restore resets unfinished observation
    const controller2 = new MobileSiegeRampController(assignment, 100)
    for (const combatantId of [...assignment.pusherIds, ...assignment.assaultIds]) controller2.register({ combatantId, dead: false })
    controller2.advance(.1, false)
    controller2.observeMovement(9, 30, 20, 30, 20)
    controller2.restore({ state: 'PUSHING', distance: 12, dockingProgress: 0 })
    controller2.observeMovement(9, 42, 20, 42, 20)
    expect(controller2.state).toBe('PUSHING')
    controller2.observeMovement(1, 42, 20, 42, 20)
    expect(controller2.state).toBe('ABANDONED')
  })

  it('repairs only a living assigned passenger saved inside the hull before binding the restored platform', () => {
    const assignment = crewAssignment('siege-ramp-left')
    const placement = rampPlacement({ id: assignment.id, start: new Vector3(0, 8, 26), travel: 70, length: 20, dirZ: 1 })
    // The facade runs for real over a replaced render side: no scene, mesh or geometry exists.
    const { ramp, renders, changes } = createRampFacade(placement, assignment)
    expect(renders).toEqual(['sync'])
    ramp.restore({ assignment, stagingZ: 26, position: { x: 0, y: 8, z: 26 }, hp: DAMAGEABLE_OBSTACLE_HP.siege_ramp, state: 'PUSHING', distance: 12, dockingProgress: 0 })
    expect(renders).toEqual(['sync', 'sync'])
    const actors = [
      createCrewDouble('a0', 1, 0, 19.8),
      createCrewDouble('a1', -1, 8, 24),
      createCrewDouble('p0', -1, 0, -1.6),
      createCrewDouble('a2', 0, 0, 22),
      createCrewDouble('a3', 2.6, 0, 23),
    ]
    actors[3].dead = true
    const savedPositions = actors.map(actor => actor.position.clone())
    for (const actor of actors) ramp.register(asNpc(actor))
    expect(actors[0].position.toArray()).toEqual([-1, 8, 25])
    expect(actors.slice(1, 4).map(actor => actor.position)).toEqual(savedPositions.slice(1, 4))
    expect(actors[4].position.toArray()).toEqual([1, 8, 23.5])
    expect(ramp.platform.size).toBe(3)
    expect(actors.every(actor => actor.hp === 73 && actor.tacticalOrder === 'defend')).toBe(true)
    expect(actors[3].siegeTransport).toBeNull()
    ramp.platform.moveTo(new Vector3(0, 8, 27))
    expect(actors[0].position.toArray()).toEqual([-1, 8, 26])
    expect(actors[1].position.toArray()).toEqual([-1, 8, 25])

    // End of life reaches the render side once and is not repeated by disposal.
    ramp.damageable.takeDamage(DAMAGEABLE_OBSTACLE_HP.siege_ramp)
    expect(changes.map(change => change.state)).toEqual(['DESTROYED'])
    expect(changes[0].ramp).toBe(ramp)
    expect(renders).toEqual(['sync', 'sync', 'hide'])
    expect([actors[0], actors[1], actors[4]].map(actor => actor.falls.length)).toEqual([1, 1, 1])
    ramp.dispose(); ramp.dispose()
    expect(renders).toEqual(['sync', 'sync', 'hide', 'dispose'])
  })

  it('releases surviving crew down the rear lane without withdrawing them and restores abandonment without rebinding', () => {
    const assignment = crewAssignment('siege-ramp-left')
    const placement = rampPlacement({ id: assignment.id, start: new Vector3(0, 10, 30), travel: 70, length: 24, dirZ: 1 })
    const makeCrew = () => [...assignment.pusherIds, ...assignment.assaultIds].map((combatantId, index) => {
      const actor = index < 4 ? createCrewDouble(combatantId, index % 2 ? 1 : -1, getTerrainHeight(0, -3), -3)
        : createCrewDouble(combatantId, index % 2 ? 1 : -1, 10, 26)
      actor.dead = index === 9; actor.siegeTransport = assignment.id; actor.siegeTransportSpeed = 2
      return actor
    })
    const crew = makeCrew()
    const abandoned = createSiegeCarrier({ placement, assignment, onChanged: (state, carrier) => {
      if (state === 'ABANDONED') for (const npc of crew) evacuateAbandonedRamp(npc, carrier)
    } })
    const { carrier } = abandoned
    for (const npc of crew) carrier.register(npc)
    expect(carrier.platform.size).toBe(5)
    expect(crew.slice(0, 4).every(npc => npc.siegeRampPassenger === false)).toBe(true)
    expect(crew.slice(4, 9).every(npc => npc.siegeRampPassenger === true)).toBe(true)
    const blocker = bodyAhead(carrier.position, 0, 1, .3)
    expect(carrier.canMove(.1, [], [blocker])).toBe(false)
    for (let frame = 0; frame < 100; frame++) carrier.update(.1, [], [blocker])
    expect(abandoned.states).toEqual(['PUSHING', 'ABANDONED'])
    expect(carrier.platform.size).toBe(0)
    expect(carrier.obstacles.every(obstacle => obstacle.navigationPassable === false)).toBe(true)
    expect(carrier.controller.alivePushers).toBe(4)
    expect(crew.every(npc => npc.siegeTransport === null && npc.siegeTransportSpeed === 0 && !npc.siegeRampPassenger && npc.tacticalOrder === 'defend')).toBe(true)
    expect(crew.filter(npc => npc.dead)).toHaveLength(1)
    expect(crew.slice(0, 4).every(npc => npc.siegeEvacuation === null)).toBe(true)
    const surface = carrier.surface
    for (const npc of crew.slice(4, 9)) {
      const target = npc.siegeEvacuation!
      expect(target.z).toBeLessThan(0)
      expect(Math.abs(target.x)).toBeLessThan(surface.halfWidth)
      expect(target.y).toBe(getTerrainHeight(target.x, target.z))
    }
    expect(crew[9].siegeEvacuation).toBeNull()
    carrier.controller.advance(20); carrier.controller.observeMovement(20, 0, 0, 0, 0)
    expect(abandoned.states).toEqual(['PUSHING', 'ABANDONED'])

    const restoredCrew = makeCrew()
    const restored = createSiegeCarrier({ placement, assignment, onChanged: () => { throw new Error('Abandonment replayed') } })
    restored.carrier.restore({ assignment, stagingZ: 30, position: { x: 0, y: 10, z: 30 },
      hp: DAMAGEABLE_OBSTACLE_HP.siege_ramp, state: 'ABANDONED', distance: 0, dockingProgress: 0 })
    expect(restored.carrier.obstacles.every(obstacle => obstacle.navigationPassable === false)).toBe(true)
    const savedPositions = restoredCrew.map(npc => npc.position.clone())
    // Registration stops at the terminal-state gate: nothing is bound or moved.
    for (const npc of restoredCrew) restored.carrier.register(npc)
    expect(restored.carrier.platform.size).toBe(0)
    expect(restored.carrier.controller.advance(20)).toBe(0)
    restored.carrier.controller.observeMovement(20, 0, 0, 0, 0)
    expect(restored.carrier.controller.state).toBe('ABANDONED')
    expect(restoredCrew.map(npc => npc.position)).toEqual(savedPositions)
    // Conservative numeric side/front skirts leave only the actual rear walk
    // lane open. Exercise the production foot collider without an actor/model.
    const hull = { box: new Box3(new Vector3(-2.5, -10, 0), new Vector3(2.5, 10, 30)),
      walkSurface: surface, solidBelow: -10, isBarricade: true, navigationPassable: true }
    const obstacles: ObstacleData[] = [hull,
      { box: new Box3(new Vector3(-2.7, -10, 0), new Vector3(-2.5, 10.9, 30)), isBarricade: true },
      { box: new Box3(new Vector3(2.5, -10, 0), new Vector3(2.7, 10.9, 30)), isBarricade: true },
      { box: new Box3(new Vector3(-2.5, -10, 29.9), new Vector3(2.5, 9.75, 30.1)), isBarricade: true },
    ]
    interface FootFrame { group: { position: Vector3; rotation: { x: number } }; velY: number; onGround: boolean; playableWorldBound: number }
    const foot = NPC.prototype as unknown as { _updateFootPhysics(this: FootFrame, previous: Vector3, dt: number, obstacles: ObstacleData[]): void }
    const previous = new Vector3(), direction = new Vector3()
    for (const npc of crew.slice(4, 9)) {
      const target = npc.siegeEvacuation!
      const frame: FootFrame = { group: { position: npc.position, rotation: { x: 0 } }, velY: 0, onGround: true, playableWorldBound: 300 }
      for (let step = 0; step < 180 && npc.position.distanceTo(target) > .3; step++) {
        previous.copy(npc.position)
        direction.copy(target).sub(npc.position).setY(0).normalize()
        npc.position.addScaledVector(direction, .2)
        foot._updateFootPhysics.call(frame, previous, .1, obstacles)
      }
      expect(npc.position.distanceTo(target)).toBeLessThan(.3)
      expect(npc.position.y).toBeCloseTo(getTerrainHeight(npc.position.x, npc.position.z))
      npc.siegeEvacuation = null
      evacuateAbandonedRamp(npc, { assignment, surface })
      expect(npc.siegeEvacuation).toBeNull()
    }
  })

  it('releases each ramp testudo once, only on its own vehicle docking or failing, and keeps the others marching', () => {
    const assignments = commanderInfantryEscortAssignments('escort'), initial = createCommanderInfantryEscort('escort')
    const roster = createCommanderFourGateDefenseRoster('escort', 'roman')
    expect(new Set(assignments.map(a => a.actorId))).toEqual(new Set(roster.infantry.map(actor => actor.actorId)))
    const actors = new Map(assignments.map(a => [a.actorId, { dead: false }]))
    const ramps = new Map<TownSiegeRampId, CommanderInfantryEscortRampFrame>(
      [...new Set(assignments.map(a => a.rampId))].map(id => [id, { state: 'PUSHING', distance: 0, alivePushers: 4 }]))
    const waiting = advanceCommanderInfantryEscort(initial, COMMANDER_INFANTRY_ESCORT.stallSeconds - .25, actors, ramps)
    expect(waiting.releasedActorIds).toEqual([])
    ramps.get('town-siege-ramp:south:left')!.state = 'DOCKED'
    ramps.get('town-siege-ramp:south:left-outer')!.state = 'DESTROYED'
    ramps.get('town-siege-ramp:south:right')!.alivePushers = 0
    const advanced = advanceCommanderInfantryEscort(waiting.checkpoint, .25, actors, ramps)
    const expected = { 'town-siege-ramp:south:left': 'ramp-docked', 'town-siege-ramp:south:left-outer': 'ramp-destroyed',
      'town-siege-ramp:south:right': 'no-pushers', 'town-siege-ramp:south:right-outer': 'stalled' }
    expect(Object.fromEntries(Object.entries(advanced.checkpoint.groups).filter(([, g]) => g.releaseReason)
      .map(([id, g]) => [id, g.releaseReason]))).toEqual(expected)
    expect(new Set(advanced.releasedActorIds)).toEqual(new Set(assignments.map(a => a.actorId)))
    expect(advanceCommanderInfantryEscort(advanced.checkpoint, 1, actors, ramps).releasedActorIds).toEqual([])
    expect(parseCommanderInfantryEscort(structuredClone(advanced.checkpoint), 'escort')).toEqual(advanced.checkpoint)
  })

  it('reduces native speed with each lost pusher and never replaces a withdrawn/dead crew member', () => {
    const assignment = allocateTownSiegeCrews(createTownSiegeCrewSlots('roman'))[0], controller = new MobileSiegeRampController(assignment, 100)
    const crew = [...assignment.pusherIds, ...assignment.assaultIds].map(combatantId => ({ combatantId, dead: false }))
    for (const actor of crew) controller.register(actor)
    expect(controller.advance(.1, false)).toBe(0)
    expect(controller.advance(.1)).toBeCloseTo(SIEGE_RAMP.speed * .1)
    for (let lost = 1; lost <= 4; lost++) {
      if (lost === 2) controller.withdraw(crew[lost - 1].combatantId)
      else crew[lost - 1].dead = true
      expect(controller.advance(.1)).toBeCloseTo(SIEGE_RAMP.speed * .1 * (4 - lost) / 4)
    }
    expect(controller.state).toBe('ABANDONED')
    expect(() => controller.register({ combatantId: 'unassigned', dead: false })).toThrow()
    expect(controller.advance(10)).toBe(0)
  })

  it('restores a destroyed carrier as hidden and collision-free without replaying transitions', () => {
    const assignment = crewAssignment('siege-ramp-left')
    const placement = rampPlacement({ id: assignment.id, start: new Vector3(0, 10, -15), travel: 40, length: 20, dirZ: 1 })
    const neighbor: ObstacleData = { box: new Box3(), isBarricade: true }
    const { carrier, shared, states, render, damageable, root } = createSiegeCarrier({ placement, assignment, neighbors: [neighbor],
      onChanged: state => { throw new Error(`restore replayed ${state}`) } })
    expect(shared).toEqual([neighbor, ...carrier.obstacles])
    const saved = { assignment, stagingZ: -40, position: { x: 0, y: 10, z: -15 }, hp: 0,
      state: 'DESTROYED' as const, distance: 25, dockingProgress: 0 }
    carrier.restore(saved); carrier.restore(saved)
    expect(root.visible).toBe(false); expect(root.removals).toBe(1)
    expect(damageable.destroyed).toBe(true); expect(damageable.currentHp).toBe(0)
    expect(shared).toEqual([neighbor])
    expect(carrier.position).toEqual(new Vector3(0, 10, -15)); expect(carrier.controller.state).toBe('DESTROYED')
    carrier.controller.observeMovement(20, 0, 0, 0, 0); expect(carrier.controller.state).toBe('DESTROYED')
    expect(states).toEqual([]); expect(render.hides).toBe(0)
  })

  it('mirrors a host carrier at its reported distance, walks its docked bridge and removes it once the host destroys it', () => {
    const assignment = crewAssignment('siege-ramp-left')
    const placement = rampPlacement({ id: assignment.id, start: new Vector3(0, 10, -15), travel: 40, length: 20, dirZ: 1 })
    const neighbor: ObstacleData = { box: new Box3(), isBarricade: true }
    const { carrier, shared, states, render, damageable } = createSiegeCarrier({ placement, assignment, neighbors: [neighbor] })
    // No crew is registered on a co-op guest: the host's distance alone places the vehicle.
    carrier.mirror({ state: 'PUSHING', distance: 12, dockingProgress: 0, hp: 400 })
    expect(carrier.position.x).toBe(0); expect(carrier.position.z).toBe(-3)
    expect(carrier.position.y).toBeCloseTo(siegeRampDeckHeightAt(placement, 0, -3), 6)
    expect(carrier.surface.startZ).toBeCloseTo(placement.surface.startZ - 28, 6)
    expect(damageable.currentHp).toBe(400); expect(carrier.bridgeSurface.mounted).toBe(false)
    carrier.mirror({ state: 'DOCKED', distance: 40, dockingProgress: 1, hp: 400 })
    expect(carrier.position.z).toBe(25); expect(carrier.bridgeSurface.mounted).toBe(true)
    expect(shared).toEqual([neighbor, ...carrier.obstacles])
    carrier.mirror({ state: 'DESTROYED', distance: 40, dockingProgress: 1, hp: 0 })
    expect(damageable.destroyed).toBe(true); expect(render.hides).toBe(1); expect(shared).toEqual([neighbor])
    carrier.mirror({ state: 'PUSHING', distance: 5, dockingProgress: 0, hp: 400 })
    expect(carrier.position.z).toBe(25); expect(states).toEqual(['DESTROYED'])
  })

  it('keeps visible corpses supported on a moving deck and drops retained corpses when destroyed', () => {
    const assignment = crewAssignment('siege-ramp-left')
    const placement = rampPlacement({ id: assignment.id, start: new Vector3(0, 8, 26), travel: 40, length: 20, dirZ: 1 })
    const { carrier, damageable } = createSiegeCarrier({ placement, assignment })
    const crew = [...assignment.pusherIds, ...assignment.assaultIds].map((id, i) =>
      createCrewDouble(id, i % 2 ? 1 : -1, i < 4 ? getTerrainHeight(0, 0) : 8, i < 4 ? 0 : 24))
    for (const npc of crew) carrier.register(npc)
    const retainedPassenger = crew[4]
    const hiddenPassenger = crew[5]
    retainedPassenger.dead = true
    hiddenPassenger.dead = true
    hiddenPassenger.group.visible = false
    const startZ = retainedPassenger.position.z
    carrier.update(.5, [], [])
    expect(retainedPassenger.position.z).toBeGreaterThan(startZ)
    expect(hiddenPassenger.position.z).toBe(startZ)

    damageable.takeDamage(DAMAGEABLE_OBSTACLE_HP.siege_ramp)
    expect(retainedPassenger.falls).toHaveLength(1)
    expect(hiddenPassenger.falls).toHaveLength(0)

    const onWalkway = createCrewDouble('walkway-corpse', 0, carrier.surface.startY, carrier.surface.startZ)
    onWalkway.dead = true
    onWalkway.siegeEvacuation = new Vector3(0, 0, -5)
    const hiddenWalkway = createCrewDouble('hidden-corpse', 0, carrier.surface.startY, carrier.surface.startZ)
    hiddenWalkway.dead = true
    hiddenWalkway.group.visible = false
    fallFromDestroyedRamp(onWalkway, carrier as unknown as MobileSiegeRamp)
    fallFromDestroyedRamp(hiddenWalkway, carrier as unknown as MobileSiegeRamp)
    expect(onWalkway.falls).toHaveLength(1)
    expect(onWalkway.siegeEvacuation).toBeNull()
    expect(hiddenWalkway.falls).toHaveLength(0)
  })

})
