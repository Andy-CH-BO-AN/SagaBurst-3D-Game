import { SpatialGrid } from '../../src/world/SpatialGrid'
import type { Player } from '../../src/player/Player'
import { TownLayeredNavigation } from '../../src/navigation/TownLayeredNavigation'
import { describe, expect, it, onTestFinished } from 'vitest'

import { type TownSiegeAttackerRole } from '../../src/career/TownFourGateSiege'
import { AIType, NPC, Faction } from '../../src/world/NPC'
import { Box3, Vector3 } from 'three'
import { AvailableBreachEntrances } from '../../src/navigation/AvailableBreachEntrances'
import { TownGateBreachPolicy } from '../../src/career/TownGateBreachPolicy'
import { getTownRampartLayout, townRampartHeight } from '../../src/town/TownRamparts'
import { COMMANDER_FOUR_GATE_DEFENSE_ID, COMMANDER_FULL_SIEGE_ID, createCommanderFourGateHallTroops, createCommanderFourGateReserveRiders, fourGateReserveTrooperLoadout, commanderFourGateDefenderSlots, commanderFourGateDefenseSlots, commanderFourGateNativeSquadIds } from '../../src/career/CommanderFourGateDefenseRoster'
import { fourGateScenePopulation } from '../../src/town/FourGateScenePopulation'
import { commanderFourGateRearMuster, spawnCommanderGarrisonBody } from '../../src/career/CommanderFourGateDefenseController'
import { TOWN_PLAYABLE_WORLD_BOUND } from '../../src/town/TownBounds'
import { townRoster } from '../../src/town/TownRules'
import { TOWN_GATES } from '../../src/town/TownLayout'
import type { TownWorld } from '../../src/town/TownWorld'
import { planCommanderFourGateDefenseDeployment } from '../../src/career/CommanderFourGateDefenseDeployment'
import { getCommanderMissionDefinition, createCommanderMission } from '../../src/career/CommanderMissionCatalog'
import { parseActiveMission } from '../../src/career/ActiveMissionParser'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { careerRankFixture } from '../helpers/careerRankFixture'
import { fourGateNativeSpecs } from '../helpers/fourGateDefenseRuntime'

import { getTerrainHeight } from '../../src/world/Terrain'
import { SiegeConvoy } from '../../src/campaign/SiegeConvoy'
import { ActorDouble, asNpc, MountDouble, recordingActorFactory } from '../helpers/careerActorDoubles'
import { preparedTownSiege, townSiege } from '../helpers/townSiegeDoubles'
import { PursuitBlockList } from '../../src/navigation/PursuitBlockList'

const EMPTY_LAYOUT = { decks: [], ramps: [], corners: [], lengths: [], perimeter: 1, wallSpans: [] }

function fullSiegeMission(templateId: typeof COMMANDER_FULL_SIEGE_ID | typeof COMMANDER_FOUR_GATE_DEFENSE_ID = COMMANDER_FULL_SIEGE_ID) {
  const profile = createCareerProfile('roman')
  Object.assign(profile, careerRankFixture('roman', 'commander'), { totalMerit: 20_000, availableMerit: 20_000 })
  return createCommanderMission(profile, templateId, 'garrison')!
}

describe('Siege deployment and shared rule ownership', () => {

  it('fields the south gate\'s companies at all four gates in the full siege, and parses it only under its own template', () => {
    const mission = fullSiegeMission()
    const catalog = getCommanderMissionDefinition(COMMANDER_FULL_SIEGE_ID)!
    expect([catalog.enemyCombatants, mission.targetActorIds.length, catalog.friendlyCombatants]).toEqual([3680, 3680, 2311])
    // Squads 1-8 hold the four gates two by two; the plaza cavalry are 8 officers, 24 T4 riders and 168 lancers.
    expect(mission.officialSquad!.squads!.map(s => s.actorIds.length)).toEqual(Array(9).fill(200))
    const composition = (missionId: string) => {
      const byGate = new Map<string, string[]>()
      for (const slot of commanderFourGateDefenseSlots(missionId)) byGate.set(slot.gateId, [...byGate.get(slot.gateId) ?? [], `${slot.role}:${slot.tier}`])
      for (const slot of commanderFourGateDefenderSlots(missionId)) byGate.get(slot.gateId)!.push(`${slot.post}:${slot.role}:${slot.tier}:${slot.gateSquad}`)
      return [...byGate].map(([gateId, seats]) => `${gateId}=${seats.sort().join()}`)
    }
    const south = composition('garrison')[0].slice('south='.length)
    expect(composition(mission.id).sort()).toEqual(['east', 'north', 'south', 'west'].map(gateId => `${gateId}=${south}`))
    const saved = JSON.parse(JSON.stringify(mission))
    expect(parseActiveMission(saved, 'roman', 'commander')?.id).toBe(mission.id)
    // The layout follows the id, so a single-gate template may never carry a full-siege id.
    expect(parseActiveMission({ ...saved, templateId: 'commander-four-gate-defense' }, 'roman', 'commander')).toBeUndefined()
  })

  it('musters every full-siege archer and heavy rider inside the world, at the gates nearer the border too', () => {
    // The Town sits off-centre: the east gate has 50m less room before the world edge than the south gate.
    const outside = commanderFourGateDefenseSlots(fullSiegeMission().id).filter(slot => slot.role === 'archer' || slot.role === 'heavy-cavalry')
      .filter(slot => { const p = commanderFourGateRearMuster(slot); return Math.max(Math.abs(p.x), Math.abs(p.z)) > TOWN_PLAYABLE_WORLD_BOUND - 2 })
      .map(slot => `${slot.gateId}:${slot.role}:${slot.slot}`)
    expect(outside).toEqual([])
  })

  it('starts each four-gate mission from the Town scene it really has: every native squad member is a resident there', () => {
    const world = { faction: 'roman', obstacles: [], civicFloorY: () => 0 } as unknown as TownWorld
    // The commander, the HR officer and the eagle trainer are the world's service residents, added beside the roster.
    const service = new Set(['commander', 'hr-officer', 'eagle-trainer'])
    const missing = ([COMMANDER_FOUR_GATE_DEFENSE_ID, COMMANDER_FULL_SIEGE_ID] as const).flatMap(templateId => {
      const mission = fullSiegeMission(templateId)
      const scene = new Set(fourGateScenePopulation(mission.id, townRoster(), world).map(spec => spec.id))
      return commanderFourGateNativeSquadIds(mission.id, mission.friendlyActorIds).filter(id => !scene.has(id) && !service.has(id))
    })
    expect(missing).toEqual([])
  })

  it('stations every full-siege defender: four 200/200 gate sectors, the 100-strong hall testudo and the 200 plaza riders', () => {
    const mission = fullSiegeMission()
    // One house between the south gateway and its ranged arc: the posts it hides move further back.
    const house = { box: new Box3(new Vector3(-12, -5, 60), new Vector3(12, 12, 68)), isBarricade: false }
    const deployment = planCommanderFourGateDefenseDeployment(mission.id, fourGateNativeSpecs(mission), getTownRampartLayout(), [house])
    expect(deployment.sectors.map(s => `${s.gateId}:${s.wallActorIds.length}/${s.cavalryActorIds.length}`))
      .toEqual(['north:200/200', 'south:200/200', 'east:200/200', 'west:200/200'])
    expect([deployment.docks.size, deployment.hall.actorIds.length, deployment.stations.size]).toEqual([16, 100, 2300])
    expect(mission.friendlyActorIds.every(id => deployment.stations.has(id))).toBe(true)
    // The 200 reserve archers: 50 behind each gate, every one facing its own gate.
    const archers = deployment.northReserveArcherIds.map(id => deployment.stations.get(id)!)
    expect(TOWN_GATES.map((gate, g) => archers.slice(g * 50, g * 50 + 50).filter(post => Math.hypot(post.x - gate.x, post.z - gate.z) < 100
      && Math.abs(Math.atan2(Math.sin(post.yaw - Math.atan2(gate.x - post.x, gate.z - post.z)), Math.cos(post.yaw - Math.atan2(gate.x - post.x, gate.z - post.z)))) < .4).length))
      .toEqual([50, 50, 50, 50])
    // The 200 plaza riders: four compact companies of 50 under the walls, one per gate, no horse on top of another post.
    const stations = [...deployment.stations.values()], riders = stations.filter(post => post.kind === 'reserve')
    const companies = TOWN_GATES.map((_, g) => riders.filter((__, i) => i % 4 === g))
    const centres = companies.map(posts => ({ x: posts.reduce((t, p) => t + p.x, 0) / posts.length, z: posts.reduce((t, p) => t + p.z, 0) / posts.length }))
    expect(companies.map((posts, g) => posts.filter(p => Math.hypot(p.x - TOWN_GATES[g].x, p.z - TOWN_GATES[g].z) < 160
      && Math.hypot(p.x - centres[g].x, p.z - centres[g].z) < 25).length)).toEqual([50, 50, 50, 50])
    expect(centres.every((a, i) => centres.every((b, j) => i === j || Math.hypot(a.x - b.x, a.z - b.z) > 60))).toBe(true)
    // No other post except the hall testudo within 1.5m of a horse (the wall walk above them is a separate level).
    // Posts are bucketed in 1.5m cells, so every post that close is in a rider's own or a neighbouring cell.
    const cells = new Map<string, Array<typeof riders[number]>>()
    for (const post of stations) if (post.kind !== 'hall') {
      const key = `${Math.floor(post.x / 1.5)},${Math.floor(post.z / 1.5)}`
      cells.set(key, [...cells.get(key) ?? [], post])
    }
    const crowded = riders.filter(r => [-1, 0, 1].some(dx => [-1, 0, 1].some(dz => (cells.get(`${Math.floor(r.x / 1.5) + dx},${Math.floor(r.z / 1.5) + dz}`) ?? [])
      .some(p => p !== r && Math.abs(p.y - r.y) < 2 && Math.hypot(p.x - r.x, p.z - r.z) < 1.5))))
    expect(crowded).toEqual([])
    // Every south arc post sees the gateway past the house.
    const arc = [...deployment.seats.values()].filter(seat => seat.gateId === 'south' && (seat.post === 'arc-front' || seat.post === 'arc-rear'))
    const hidden = arc.map(seat => deployment.stations.get(seat.actorId)!).filter(post => Array.from({ length: 200 }, (_, i) => i / 200)
      .some(t => { const x = post.x * (1 - t), z = post.z + (94 - post.z) * t; return x > -12 && x < 12 && z > 60 && z < 68 }))
    expect([arc.length > 0, hidden.length]).toEqual([true, 0])
  })

  it('builds the full siege\'s 24 plaza riders in the saddle at their posts, the foot garrison on foot, and mounts the plaza lancers like the riders', () => {
    const mission = fullSiegeMission(), factory = recordingActorFactory(), post = { x: 80, y: 1, z: -100, yaw: .7 }
    const riders = createCommanderFourGateReserveRiders(mission.id, 'roman'), [foot] = createCommanderFourGateHallTroops(mission.id, 'roman')
    const bodies = [...riders, foot].map(spec => spawnCommanderGarrisonBody(factory, spec, post, () => {}))
    expect(riders).toHaveLength(24)
    expect(bodies.filter(({ npc, mount }) => mount && npc.mount === mount && mount.group.position.x === 80 && mount.group.rotation.y === .7).length).toBe(24)
    expect([bodies[24].mount, bodies[24].npc.mount ?? null]).toEqual([undefined, null])
    // The plaza's T3 lancers ride the heavy riders' mount in the full siege; the single-gate siege keeps their horse.
    const single = fullSiegeMission(COMMANDER_FOUR_GATE_DEFENSE_ID).id
    expect((['roman', 'viking'] as const).map(faction => [fourGateReserveTrooperLoadout(faction, mission.id).mountId,
      createCommanderFourGateReserveRiders(mission.id, faction)[0].loadout!.mountId, fourGateReserveTrooperLoadout(faction, single).mountId]))
      .toEqual([['armored-horse', 'armored-horse', 'horse'], ['snow-leopard', 'snow-leopard', 'horse']])
  })

  it('routes a mounted reserve rider through the hall aisle before resuming the player order', () => {
    const nav = new TownLayeredNavigation(EMPTY_LAYOUT)
    const step = new Vector3(), goal = new Vector3(22, 0, 10), bay = new Vector3(8, 1, -8)
    const exit = new Vector3(0, 0, 14)
    nav.setMountedMuster({ minX: -10, maxX: 10, minZ: -15, maxZ: 1 }, exit, ['reserve'])
    expect(nav.resolveMoveTarget(bay, goal, step, null, true, null, 'reserve')).toEqual({ ground: true })
    expect(step.toArray()).toEqual([0, 1, -8])
    expect(nav.resolveMoveTarget(step.clone(), goal, step, null, true, null, 'reserve')).toEqual({ ground: true })
    expect(step.toArray()).toEqual(exit.toArray())
    expect(nav.resolveMoveTarget(exit, goal, step, null, true, null, 'reserve')).toBeNull()
    expect(nav.resolveMoveTarget(bay, goal, step, null, true, null, 'other')).toBeNull()
  })

  it('releases wall defenders and gate cavalry on ramp dock or gate destruction without event replay', () => {
    const events: string[] = []
    const policy = new TownGateBreachPolicy(event => { events.push(`${event.gateId}:${event.kind}`); return [`${event.gateId}:1`] })
    policy.ramp('east', 'town-siege-ramp:east:left', true); policy.ramp('east', 'town-siege-ramp:east:left', true)
    expect(events).toEqual(['east:wall'])
    expect(policy.gates.get('east')).toMatchObject({ dockedRampIds: ['town-siege-ramp:east:left'], cavalryEventHandled: false })
    expect(policy.gates.get('north')?.wallEventHandled).toBe(false)

    policy.gate('north', 'destroyed'); policy.gate('north', 'destroyed')
    expect(events).toEqual(['east:wall', 'north:cavalry'])
    expect(policy.gates.get('north')?.cavalryEventHandled).toBe(true)
  })

  it('keeps an actual sector dispatch inside its roster and preserves HR, follow, formation and explicit player orders', () => {
    const ids = ['east:auto', 'east:personal', 'east:follow', 'east:formation', 'east:player']
    const actors = new Map([...ids, 'north:auto'].map(id => [id, Object.assign(new ActorDouble(id), { tacticalOrder: 'defend' as NPC['tacticalOrder'], missionCombatTarget: null })]))
    actors.get('east:personal')!.combatOwnership = 'player-personal'
    actors.get('east:follow')!.assignFollowTarget(null, 0)
    actors.get('east:formation')!.assignFormationTarget(7, new Vector3())
    // Real prepared siege; its east gate falling is the breach event that releases the east cavalry sector.
    const h = preparedTownSiege({ sectors: [{ gateId: 'east', wallActorIds: [], cavalryActorIds: ids }] })
    onTestFinished(() => h.siege.dispose())
    for (const actor of actors.values()) h.siege.register(asNpc(actor))
    h.siege.notifyPlayerOrder(asNpc(actors.get('east:player')!))
    h.world.gates.get('east')!.destroy()
    expect([...actors.values()].filter(actor => actor.tacticalOrder === 'charge').map(actor => actor.combatantId)).toEqual(['east:auto'])
    expect([...actors.values()].filter(actor => actor.missionCombatTarget === undefined).map(actor => actor.combatantId)).toEqual(['east:auto'])
    expect(actors.get('east:follow')!.tacticalOrder).toBe('follow')
    expect(actors.get('east:formation')!.tacticalOrder).toBe('formation')
    expect(actors.get('north:auto')!.tacticalOrder).toBe('defend')
    expect(h.siege.policy.gates.get('east')!.cavalryEventHandled).toBe(true)
  })
  it('lets the mission break up a sector\'s blocks before its breach orders, so their soldiers answer the breach', () => {
    const held = Object.assign(new ActorDouble('east:testudo'), { tacticalOrder: 'defend' as NPC['tacticalOrder'], missionCombatTarget: null })
    held.assignFormationTarget(-9000, new Vector3())
    const broken: string[] = []
    const h = preparedTownSiege({ sectors: [{ gateId: 'east', wallActorIds: [], cavalryActorIds: [held.combatantId] }],
      beforeBreach: event => { broken.push(`${event.gateId}:${event.kind}`); held.setTacticalOrder('defend') } })
    onTestFinished(() => h.siege.dispose())
    h.siege.register(asNpc(held))
    h.world.gates.get('east')!.destroy()
    expect(broken).toEqual(['east:cavalry'])
    expect([held.tacticalOrder, held.missionCombatTarget]).toEqual(['charge', undefined])
  })
  it('admits only rostered ground attackers to convoy detours and returns gate movement when vehicle front clears', () => {
    const convoy = new SiegeConvoy()
    onTestFinished(() => convoy.dispose())
    const roles = new Map<string, TownSiegeAttackerRole>()
    const unit = (id: string) => new ActorDouble(id, { faction: Faction.ENEMY, characterFaction: 'viking' })
    const npc = unit('north:attacker'), defender = unit('north:defender'), ambient = unit('ambient')
    const personal = Object.assign(unit('personal'), { combatOwnership: 'player-personal' as const })
    const h = preparedTownSiege({ sectors: [{ gateId: 'north', wallActorIds: [defender.combatantId], cavalryActorIds: [], attackerActorIds: [npc.combatantId] }],
      actors: () => [npc, defender, ambient, personal].map(asNpc), attackerRole: actor => roles.get(actor.combatantId) ?? 'siege-infantry' })
    onTestFinished(() => h.siege.dispose())
    h.siege.register(asNpc(npc)); h.siege.register(asNpc(defender))
    // Every body stands on the north-left vehicle's lane, just behind its moving front.
    const ramp = h.ramps.get('town-siege-ramp:north:left')!, dx = ramp.placement.dirX ?? 0, dz = ramp.placement.dirZ
    const lane = new Vector3(ramp.position.x - dx * 5, 0, ramp.position.z - dz * 5)
    for (const actor of [npc, defender, ambient, personal]) actor.group.position.copy(lane)
    const detour = () => npc.siegeBypassTarget && Math.hypot(npc.siegeBypassTarget.x - lane.x, npc.siegeBypassTarget.z - lane.z)
    h.siege.update(.1)
    expect(detour()).toBeCloseTo(6.5)
    expect([defender.siegeBypassTarget, ambient.siegeBypassTarget, personal.siegeBypassTarget]).toEqual([null, null, null])
    npc.mount = Object.assign(new MountDouble('xongkoro'), { isFlyingMount: true })
    h.siege.update(.1); expect(npc.siegeBypassTarget).toBeNull()
    h.siege.update(.1); expect(npc.siegeBypassTarget).toBeNull()
    npc.mount = null
    h.siege.update(.1); expect(detour()).toBeCloseTo(6.5)
    roles.set(npc.combatantId, 'air')
    h.siege.update(.1); expect(npc.siegeBypassTarget).toBeNull()

    // Mounted attacker clears vehicle front
    const detourRamp = { position: new Vector3(), placement: { dirX: 0, dirZ: 1 }, controller: { state: 'PUSHING' },
      surface: { startX: 0, startZ: -30, halfWidth: 2.5 } }
    // Narrow data adapter for the convoy owner alone; no actor or vehicle constructors.
    const detours = convoy as unknown as { update(actor: { combatPosition: Vector3; isMounted: boolean; siegeBypassTarget: Vector3 | null }, ramps: readonly typeof detourRamp[]): void }
    const mountedNpc = { combatPosition: new Vector3(0, 0, 2), isMounted: true, siegeBypassTarget: null as Vector3 | null }
    detours.update(mountedNpc, [detourRamp])
    expect(mountedNpc.siegeBypassTarget).toBeNull()
    mountedNpc.combatPosition.z = -5
    detours.update(mountedNpc, [detourRamp])
    expect(mountedNpc.siegeBypassTarget).toEqual(new Vector3(6.5, 0, -5))
    mountedNpc.combatPosition.set(6.5, 0, 1.49)
    detours.update(mountedNpc, [detourRamp])
    expect(mountedNpc.siegeBypassTarget).not.toBeNull()
    mountedNpc.combatPosition.z = 1.5
    detours.update(mountedNpc, [detourRamp])
    expect(mountedNpc.siegeBypassTarget).toBeNull()

  })
})

it('四門騎兵先攔截本區城外敵人，清除後恢復攻門，突破後先追擊地面其他區域，最後才上牆', () => {
  const entries = new AvailableBreachEntrances(), town = new TownLayeredNavigation(getTownRampartLayout(), () => true)
  const actor = {
    combatantId: 'east:rider', dead: false, siegeTransport: null, tacticalOrder: 'charge', hasFormationTarget: false,
    campaignBreachCompleted: false, campaignEntranceId: null as string | null, characterFaction: 'viking',
    aiType: AIType.MELEE, combatPosition: new Vector3(180, 0, 62), isMounted: true, mount: { isFlyingMount: false },
    combatTargetPriority: undefined as NPC['combatTargetPriority'], combatTargetPriorityReach: undefined as NPC['combatTargetPriorityReach'], assignedSiegeObstacle: null as unknown,
    faction: Faction.ENEMY, targetsPlayer: false, missionCombatTarget: undefined,
    isTownRampartGarrisonActive: false, holdsRampartPosition: false, hasActiveRangedWeapon: false,
    hasSiegeObstacle: true, _pursuitTargetAllowed: NPC.prototype['_pursuitTargetAllowed'], pursuitBlockedTargets: new PursuitBlockList<NPC>(),
    priorityCombatTarget: null as unknown, get hasTacticalCombatPriority() {
      return Object.getOwnPropertyDescriptor(NPC.prototype, 'hasTacticalCombatPriority')!.get!.call(this)
    }, _isAttackableObstacle: NPC.prototype['_isAttackableObstacle'],
    assignSiegeObstacle(target: unknown) { this.assignedSiegeObstacle = target }, setTacticalOrder() {},
  }
  let role: TownSiegeAttackerRole = 'gate-infantry'
  const roles = { attackerRole: (): TownSiegeAttackerRole => role }
  let connected = true
  const { siege, world } = townSiege({ sectors: [{ gateId: 'east', wallActorIds: [], cavalryActorIds: [], attackerActorIds: [actor.combatantId] }],
    ...roles, navigation: { townNav: town, areConnected: () => connected, sync: () => false } })
  const eastGate = world.gates.get('east')!
  const route = () => siege.resumeExternalMovement(actor as unknown as NPC)
  const target = (x: number, y: number, z: number) => ({ combatPosition: new Vector3(x, y, z), dead: false, faction: Faction.PLAYER }) as NPC
  const ground = target(186, getTerrainHeight(186, 62), 62), wall = target(148, townRampartHeight(town.layout, 148, 62)!, 62), remote = target(-180, 0, 30)
  // A docked same-gate ramp must not replace the closed-gate task.
  entries.set({ id: 'east:ramp', gateId: 'east', type: 'siege-ramp', position: wall.combatPosition,
    approach: ground.combatPosition, exit: wall.combatPosition, walkable: true, mounted: true, faction: null, connectionId: 'east' })
  town.siegeEntrances.set(entries.entries.get('east:ramp')!)
  // Gate infantry (Commander V's gate testudos) hack at the closed gate too, rather than taking the ramp.
  route()
  expect([actor.campaignEntranceId, actor.assignedSiegeObstacle]).toEqual([null, eastGate.siegeObstacle])
  role = 'gate-cavalry'; actor.assignedSiegeObstacle = null
  route()
  expect(actor.campaignEntranceId).toBeNull()
  expect(actor.assignedSiegeObstacle).toBe(eastGate.siegeObstacle)
  expect(actor.combatTargetPriority!(ground)).toBe(0)
  expect(actor.combatTargetPriority!(wall)).toBeNull()
  expect(actor.combatTargetPriority!(remote)).toBeNull()
  const hasObstacle = () => Object.getOwnPropertyDescriptor(NPC.prototype, 'hasSiegeObstacle')!.get!.call(actor)
  actor.priorityCombatTarget = ground
  expect(hasObstacle()).toBe(false)
  const grid = new SpatialGrid<NPC>(20)
  grid.insert(wall); grid.insert(remote); grid.insert(ground)
  const acquire = (from: SpatialGrid<NPC> | null = grid, everyone: NPC[] = []) =>
    NPC.prototype['_findTarget'].call(actor as unknown as NPC, { dead: true, targetable: false } as Player, everyone, from)
  expect(acquire()?.npc).toBe(ground)
  Object.assign(ground, { dead: true })
  expect(acquire()).toBeNull()
  expect(hasObstacle()).toBe(true)
  eastGate.destroy()
  route()
  // Through the gate first: from the ground, the wall comes after every ground defender, however remote.
  expect(actor.combatTargetPriority!(wall)).toBe(3)
  expect(actor.combatTargetPriority!(remote)).toBe(2)
  expect(acquire()?.npc).toBe(remote)
  Object.assign(remote, { dead: true })
  expect(acquire()?.npc).toBe(wall)
  actor.combatPosition.copy(wall.combatPosition)
  expect(actor.combatTargetPriority!(wall)).toBe(0)
  // A target walking down to the ground must remain interceptable. The ground
  // component beneath a wall cannot decide whether its docked descent is legal.
  Object.assign(ground, { dead: false })
  connected = false
  expect(actor.combatTargetPriority!(ground)).toBe(0)

  // The bounded search must pick exactly what ranking the whole army picks: gate closed or
  // breached, from the ground or the wall, with defenders moving between two searches.
  let seed = 7
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const placeAt = (p: Vector3) => {
    p.set(random() < .5 ? 100 + random() * 120 : random() * 400 - 200, 0, random() < .5 ? random() * 80 : random() * 360 - 180)
    const deck = townRampartHeight(town.layout, p.x, p.z)
    p.y = deck !== null && random() < .5 ? deck : getTerrainHeight(p.x, p.z)
  }
  const army = Array.from({ length: 24 }, () => target(0, 0, 0))
  const choices = { close: 0, far: 0, none: 0 }
  for (const state of ['closed', 'destroyed'] as const) {
    Object.defineProperty(eastGate, 'state', { configurable: true, value: state })
    for (let round = 0; round < 120; round++) {
      connected = random() < .5
      placeAt(actor.combatPosition)
      for (const npc of army) if (round === 0 || random() < .4) placeAt(npc.combatPosition)
      const live = army.slice(0, 1 + Math.floor(random() * army.length)), armyGrid = new SpatialGrid<NPC>(8)
      for (const npc of live) armyGrid.insert(npc)
      const expected = acquire(null, live)?.npc
      expect(acquire(armyGrid)?.npc).toBe(expected)
      if (!expected) choices.none++
      else if (expected.combatPosition.distanceTo(actor.combatPosition) <= 64) choices.close++
      else choices.far++
    }
  }
  expect(Math.min(choices.close, choices.far, choices.none)).toBeGreaterThan(5)
})
