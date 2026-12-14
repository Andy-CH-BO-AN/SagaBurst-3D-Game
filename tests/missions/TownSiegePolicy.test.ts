import { GATEHOUSE_SHELL, gatehouseLocal } from '../../src/town/TownGatehouse'
import { SpatialGrid } from '../../src/world/SpatialGrid'
import { COMMANDER_FULL_SIEGE_ID, commanderFourGateDefenderSlots, commanderFourGateDefenseSlots, createCommanderFourGateReserveRiders, createCommanderFourGateHallTroops, commanderFourGateCurtainArcherIds, commanderFourGateNorthReserveArcherIds, commanderFourGateHeroAssetIds, commanderFourGateMissionSquads, createCommanderFourGateDefenseRoster, fourGateHallCivilianLoadout, fourGateHallDefenderIds, fourGateHallHeavyLoadout, fourGateReserveOfficerShield, fourGateReserveTrooperLoadout } from '../../src/career/CommanderFourGateDefenseRoster'
import { TOWN_PLAYABLE_WORLD_BOUND } from '../../src/town/TownBounds'
import type { Player } from '../../src/player/Player'
import { TownLayeredNavigation } from '../../src/navigation/TownLayeredNavigation'
import { describe, expect, it, onTestFinished } from 'vitest'

import { type TownSiegeAttackerRole } from '../../src/career/TownFourGateSiege'
import { planCommanderFourGateDefenseDeployment } from '../../src/career/CommanderFourGateDefenseDeployment'
import { officialCommandIsPlayerControlled } from '../../src/career/CareerCommandAuthority'
import { planTownSiegeRamps, TOWN_SIEGE_MIN_WORLD_EDGE_INSET, townSiegeFrame } from '../../src/career/TownFourGateSiegePolicy'
import { isAutonomousTownGuard, isCommanderFourGateHallTrooper } from '../../src/town/TownNativeGuardIdentity'
import { AIType, NPC, Faction } from '../../src/world/NPC'
import { Box3, Vector3 } from 'three'
import { AvailableBreachEntrances } from '../../src/navigation/AvailableBreachEntrances'
import { TownGateBreachPolicy } from '../../src/career/TownGateBreachPolicy'
import { getCommanderMissionDefinition, createCommanderMission } from '../../src/career/CommanderMissionCatalog'
import { parseActiveMission } from '../../src/career/ActiveMissionParser'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { careerRankFixture } from '../helpers/careerRankFixture'
import { fourGateNativeSpecs } from '../helpers/fourGateDefenseRuntime'
import { TOWN_CENTER, TOWN_CENTER_FRAME, TOWN_CITY, TOWN_GATES } from '../../src/town/TownLayout'
import { FOUR_GATE_GROUND_FRONT } from '../../src/town/TownGateBarricades'
import { getTownRampartLayout, townRampartHeight } from '../../src/town/TownRamparts'
import { planFourGateHallTestudo, planFourGateRearCavalry } from '../../src/career/FourGateMuster'
import { architectureSpec } from '../../src/town/architecture/ArchitectureSpecs'
import { townMerchantLoadout } from '../../src/town/TownMerchantEquipment'

import { getTerrainHeight, getWalkRampHeight, type ObstacleData } from '../../src/world/Terrain'
import { SiegeConvoy } from '../../src/campaign/SiegeConvoy'
import { ActorDouble, asNpc, MountDouble } from '../helpers/careerActorDoubles'
import { preparedTownSiege, townSiege } from '../helpers/townSiegeDoubles'
import { PursuitBlockList } from '../../src/navigation/PursuitBlockList'

const EMPTY_LAYOUT = { decks: [], ramps: [], corners: [], lengths: [], perimeter: 1, wallSpans: [] }

function fullSiegeMission() {
  const profile = createCareerProfile('roman')
  Object.assign(profile, careerRankFixture('roman', 'commander'), { totalMerit: 20_000, availableMerit: 20_000 })
  return createCommanderMission(profile, COMMANDER_FULL_SIEGE_ID, 'garrison')!
}

function expandedDeployment() {
  const profile = createCareerProfile('roman')
  Object.assign(profile, careerRankFixture('roman', 'commander'), { totalMerit: 20_000, availableMerit: 20_000 })
  const mission = createCommanderMission(profile, 'commander-four-gate-defense', 'garrison')!
  const roster = fourGateNativeSpecs(mission), layout = getTownRampartLayout()
  return { mission, roster, layout, deployment: planCommanderFourGateDefenseDeployment(mission.id, roster, layout, []) }
}

describe('Siege deployment and shared rule ownership', () => {

  it('stations every reserved south-gate identity at its post: dock testudos, towers, archer line, barricade, arc, rear cavalry', () => {
    const { mission, layout, deployment } = expandedDeployment()
    const official = mission.officialSquad!.squads!
    const autonomous = mission.fourGateDefense!.autonomousActorIds!
    const catalog = getCommanderMissionDefinition(mission.templateId)!
    const stationed = new Set(deployment.stations.keys())
    expect(catalog.friendlyCombatants).toBe(new Set([...stationed, ...autonomous]).size + 1)
    const uncommanded = new Set(autonomous)
    expect([...stationed].filter(id => !uncommanded.has(id)).sort()).toEqual([...mission.friendlyActorIds].sort())
    // One attacked gate: every gate squad is its sector, wall squads 1-4 and ground squads 5-8.
    expect(deployment.sectors).toEqual([{ gateId: 'south',
      wallActorIds: official.filter(s => s.squadId <= 4).flatMap(s => s.actorIds),
      cavalryActorIds: official.filter(s => s.squadId > 4 && s.squadId <= 8).flatMap(s => s.actorIds) }])
    const gate = TOWN_GATES.find(g => g.id === 'south')!, frame = townSiegeFrame('south')
    const along = (point: { x: number; z: number }) => (point.x - frame.gate.x) * frame.tangent.x + (point.z - frame.gate.z) * frame.tangent.z
    const onWall = (id: string) => {
      const station = deployment.stations.get(id)!, house = layout.gatehouses!.find(house => house.gate.id === 'south')!
      return station.kind === 'wall' && (townRampartHeight(layout, station.x, station.z) ?? getWalkRampHeight(house.deck, station.x, station.z)) !== null
    }
    // Each vehicle's dock is held by its own 25-strong testudo.
    expect([...deployment.wallTestudos.keys()].sort()).toEqual([...deployment.docks.keys()].sort())
    for (const ids of deployment.wallTestudos.values()) expect(ids.length === 25 && ids.every(onWall)).toBe(true)
    const post = (kind: string) => [...deployment.seats.values()].filter(seat => seat.post === kind).map(seat => seat.actorId)
    const tower = (id: string) => { const station = deployment.stations.get(id)!; return 'tower' in station && station.tower === true }
    expect(post('tower').every(tower)).toBe(true)
    // The archer line (squad archers and the uncommanded curtain) spreads along both flanks, off the docks and gatehouse.
    const curtain = commanderFourGateCurtainArcherIds(mission.id)
    expect(curtain.every(id => uncommanded.has(id) && isAutonomousTownGuard(id) && !officialCommandIsPlayerControlled(mission.officialSquad!, id))).toBe(true)
    const archers = [...post('wall-archer'), ...curtain]
    const docks = [...deployment.docks.values()].map(along)
    // The four vehicles spread along the wall, two either side, instead of bunching by the gate.
    for (const side of [-1, 1]) {
      const out = docks.filter(d => d * side > 0).map(d => Math.abs(d)).sort((a, b) => a - b)
      expect(out.length === 2 && out[0] >= 30 && out[1] - out[0] >= 30).toBe(true)
    }
    // Aggregate checks: one expectation per rule keeps this leaf inside the per-case budget.
    expect(archers.filter(id => {
      const station = deployment.stations.get(id)!
      return !onWall(id) || tower(id) || Math.abs(gatehouseLocal(gate, station).x) <= GATEHOUSE_SHELL.footOuter + .5
        || docks.some(center => Math.abs(along(station) - center) < 4.4)
    })).toEqual([])
    const line = archers.map(id => deployment.stations.get(id)!)
    expect(line.some(station => along(station) > 0) && line.some(station => along(station) < 0)).toBe(true)
    let closest = Infinity
    for (let i = 0; i < line.length; i++) for (let j = i + 1; j < line.length; j++) {
      closest = Math.min(closest, Math.hypot(line[i].x - line[j].x, line[i].z - line[j].z))
    }
    expect(closest).toBeGreaterThanOrEqual(2.29)
    // The 50 reserve archers stand on the ground in three groups inside the town (15/20/15), outside every squad, facing the gate.
    const townReserve = commanderFourGateNorthReserveArcherIds(mission.id).map(id => deployment.stations.get(id)!)
    const groups = [{ x: -44.75, z: 4.75 }, { x: 13, z: -17 }, { x: 80, z: -6 }]
    const nearest = townReserve.map(st => groups.findIndex(g => Math.hypot(st.x - g.x, st.z - g.z) < 14))
    expect(commanderFourGateNorthReserveArcherIds(mission.id).every(id => uncommanded.has(id) && isAutonomousTownGuard(id))).toBe(true)
    expect([0, 1, 2].map(g => nearest.filter(n => n === g).length)).toEqual([15, 20, 15])
    expect(townReserve.every(st => st.kind === 'town' && townRampartHeight(layout, st.x, st.z) === null
      && Math.abs(st.yaw - Math.atan2(gate.x - st.x, gate.z - st.z)) < 1e-6)).toBe(true)
    // Behind the gate: the barricade testudo's spears cover the portal; the ranged arc stands 50m+ back, facing the gate.
    const depth = (id: string) => gatehouseLocal(gate, deployment.stations.get(id)!)
    expect(post('barricade').every(id => deployment.stations.get(id)!.kind === 'cavalry' && -depth(id).z >= FOUR_GATE_GROUND_FRONT - .001)).toBe(true)
    const front = post('barricade').filter(id => deployment.seats.get(id)!.role === 'spear').map(depth)
      .filter(point => point.z >= -FOUR_GATE_GROUND_FRONT - 3)
    for (const lane of [-6.8, -3.1, 0, 3.1, 6.8]) expect(front.some(point => Math.abs(point.x - lane) < 1.2)).toBe(true)
    expect([...post('arc-front'), ...post('arc-rear')].filter(id => {
      const station = deployment.stations.get(id)!
      const facing = Math.atan2(gate.x - station.x, gate.z - station.z)
      return Math.hypot(station.x - gate.x, station.z - gate.z) < 49.9 || station.z >= gate.z
        || Math.abs(Math.atan2(Math.sin(station.yaw - facing), Math.cos(station.yaw - facing))) > 1e-6
    })).toEqual([])
    // The cavalry wait behind the town center; the hall company stays uncommanded.
    const reserve = official.find(s => s.squadId === 10)!
    expect(reserve.actorIds.every(id => deployment.stations.get(id)?.kind === 'reserve' && deployment.stations.get(id)!.z < TOWN_CENTER_FRAME.minZ)).toBe(true)
    expect(reserve.actorIds.some(id => id === 'merchant' || id.startsWith('civilian-'))).toBe(false)
    const hall = fourGateHallDefenderIds(mission.id), commanded = new Set(official.flatMap(squad => squad.actorIds))
    expect(hall.every(id => !commanded.has(id) && deployment.stations.get(id)?.kind === 'hall'
      && !officialCommandIsPlayerControlled(mission.officialSquad!, id))).toBe(true)
    expect(hall.filter(isCommanderFourGateHallTrooper).every(isAutonomousTownGuard)).toBe(true)
  })

  it('lists every hero body the south-gate troops wear, heavy cavalry included, for the Town preload', () => {
    const ids = new Set(commanderFourGateHeroAssetIds('preload'))
    for (const faction of ['roman', 'viking'] as const) {
      const roster = createCommanderFourGateDefenseRoster('preload', faction)
      expect(roster.heavyCavalry.some(spec => spec.visualAssetId)).toBe(true)
      expect(roster.all.filter(spec => spec.visualAssetId && !ids.has(spec.visualAssetId))).toEqual([])
      // The full siege copies these companies to every gate; its 24 plaza T4 riders and 79 hall troopers wear no new body.
      const extra = [...createCommanderFourGateReserveRiders('commander-full-siege-preload', faction),
        ...createCommanderFourGateHallTroops('commander-full-siege-preload', faction)]
      expect(extra.length === 24 + 79 && extra.every(spec => !spec.visualAssetId || ids.has(spec.visualAssetId))).toBe(true)
    }
  })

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

  it('stations every full-siege defender: four 200/200 gate sectors, the 100-strong hall testudo and the 200 plaza riders', () => {
    const mission = fullSiegeMission()
    const deployment = planCommanderFourGateDefenseDeployment(mission.id, fourGateNativeSpecs(mission), getTownRampartLayout(), [])
    expect(deployment.sectors.map(s => `${s.gateId}:${s.wallActorIds.length}/${s.cavalryActorIds.length}`))
      .toEqual(['north:200/200', 'south:200/200', 'east:200/200', 'west:200/200'])
    expect([deployment.docks.size, deployment.hall.actorIds.length, deployment.stations.size]).toEqual([16, 100, 2300])
    expect(mission.friendlyActorIds.every(id => deployment.stations.has(id))).toBe(true)
  })

  it('starts every gate\'s vehicles equally far out, even at the off-centre east gate', () => {
    const depth = (gateId: string, x: number, z: number) => {
      const gate = TOWN_GATES.find(g => g.id === gateId)!
      return (x - gate.x) * Math.sin(gate.yaw) + (z - gate.z) * Math.cos(gate.yaw)
    }
    const ramps = planTownSiegeRamps(getTownRampartLayout(), [], () => false, 'world-edge')
    expect(ramps).toHaveLength(8)
    // Vehicle rears line up; a longer terrain ramp only moves its own deck nearer the wall.
    const rearDepths = ramps.map(r => depth(r.gateId, r.start.x, r.start.z) + r.surface.length)
    // The east gate is 35-50 m nearer the border; it spends its spare edge reserve, keeping the minimum.
    expect(Math.max(...rearDepths) - Math.min(...rearDepths)).toBeLessThanOrEqual(TOWN_SIEGE_MIN_WORLD_EDGE_INSET)
    expect(ramps.every(r => Math.max(Math.abs(r.clearance.min.x), Math.abs(r.clearance.max.x)) <= TOWN_PLAYABLE_WORLD_BOUND - TOWN_SIEGE_MIN_WORLD_EDGE_INSET)).toBe(true)
  })


  it('equips plaza lancers alike, and keeps the merchant’s weapons when civilians add a T4 bow', () => {
    for (const faction of ['roman', 'viking'] as const) {
      const lancer = fourGateReserveTrooperLoadout(faction)
      const civilian = fourGateHallCivilianLoadout(faction)
      const kit = { meleeWeaponId: 'spear_t4',
        shieldId: faction === 'roman' ? 'centurion_aquila_shield_t4' : 'viking_dragonward_shield_t4' }
      expect(lancer).toMatchObject({ ...kit, mountId: 'horse' })
      expect(civilian).toMatchObject({ ...kit, mountId: null, rangedWeaponId: 'maki-ranger-bow-ranged' })
      expect(townMerchantLoadout()).toMatchObject({ mountId: null, meleeWeaponId: 'sword_t5',
        secondaryMeleeWeaponId: 'axe_t5', shieldId: 'byzantine_eagle_shield_t5', rangedWeaponId: null })
      const hallShield = faction === 'roman' ? 'centurion_aquila_shield_t4' : 'viking_dragonward_shield_t4'
      expect(fourGateHallHeavyLoadout(faction, 'sword').loadout).toMatchObject({ shieldId: hallShield, mountId: null })
      expect(fourGateHallHeavyLoadout(faction, 'spear').loadout).toMatchObject({ shieldId: hallShield, mountId: null })
      expect(fourGateReserveOfficerShield(faction === 'roman' ? 'centurion' : 'dragon-oathguard')).toBe(hallShield)
      expect(fourGateReserveOfficerShield(faction === 'roman' ? 'praetorian' : 'varangian')).toBeUndefined()
    }
  })

  it('finds a cavalry block clear of colliders behind the hall and a door-facing hall block for both civic halls', () => {
    for (const faction of ['roman', 'viking'] as const) {
      const reserve = commanderFourGateMissionSquads(`muster-${faction}`).find(squad => squad.squadId === 10)!.actorIds
      // A wall across the nearest rows behind the hall pushes the block further north.
      const blocker = { box: new Box3(new Vector3(-110, -5, -60), new Vector3(150, 20, -45)) } as ObstacleData
      const rear = planFourGateRearCavalry(faction, reserve, [blocker])
      expect(rear).toHaveLength(reserve.length)
      expect(rear.every(post => post.z < -60 - 1 && post.z > TOWN_CITY.minZ)).toBe(true)
      const interior = architectureSpec(faction, 'town-center').interior!
      const hall = planFourGateHallTestudo(faction, fourGateHallDefenderIds(`muster-${faction}`), 1)
      let front = -Infinity
      for (const post of hall.posts.values()) {
        const localX = post.x - TOWN_CENTER.x, localZ = post.z - TOWN_CENTER.z
        front = Math.max(front, localZ)
        expect(localX).toBeGreaterThan(interior.minX)
        expect(localX).toBeLessThan(interior.maxX)
        expect(localZ).toBeGreaterThan(interior.minZ)
        expect(localZ).toBeLessThan(interior.maxZ)
      }
      // The block stands in the hall, not packed into the doorway.
      const mid = (interior.minZ + interior.maxZ) / 2
      const centerZ = hall.center.z - TOWN_CENTER.z
      expect(Math.abs(centerZ - mid)).toBeLessThan(Math.abs(centerZ - interior.maxZ))
      expect(front).toBeLessThan(interior.maxZ - 3)
    }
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
    combatTargetPriority: undefined as NPC['combatTargetPriority'], assignedSiegeObstacle: null as unknown,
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
  const acquire = () => NPC.prototype['_findTarget'].call(actor as unknown as NPC, { dead: true, targetable: false } as Player, [], grid)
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
})
