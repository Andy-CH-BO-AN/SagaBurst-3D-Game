import { commanderFourGateGroundResidents, commanderFourGateMissionSquads, commanderFourGateReserveRecruits,
  fourGateHallDefenderIds, FOUR_GATE_RESERVE_SQUAD, prepareFourGateGroundResident } from '../career/CommanderFourGateDefenseRoster'
import { planFourGateHallTestudo, planFourGateRearCavalry } from '../career/FourGateMuster'
import type { TownActorSpec } from './TownRules'
import type { TownWorld } from './TownWorld'

/** Prepare the official roster before its first NPC/mount is materialized. */
export function fourGateScenePopulation(missionId: string, population: readonly TownActorSpec[], world: TownWorld): TownActorSpec[] {
  const squads = commanderFourGateMissionSquads(missionId)
  const officialIds = new Set(squads.flatMap(squad => squad.actorIds))
  const reserve = squads.find(squad => squad.squadId === FOUR_GATE_RESERVE_SQUAD)!
  const floorY = world.civicFloorY('town-center')
  const plaza = planFourGateRearCavalry(world.faction, reserve.actorIds, world.obstacles)
  const hall = planFourGateHallTestudo(world.faction, fourGateHallDefenderIds(missionId), floorY)
  const reserveById = new Map(reserve.actorIds.map((id, index) => [id, plaza[index]]))
  const ground = commanderFourGateGroundResidents()
  const recruits = commanderFourGateReserveRecruits(missionId)
  const residents = population.filter(spec => officialIds.has(spec.id) || hall.posts.has(spec.id)
    || spec.duty === 'eagle_garrison' || spec.duty === 'watchtower_guard')
    .map(spec => {
      const mounted = reserveById.get(spec.id)
      if (mounted) return { ...spec, ...mounted, mounted: true, garrison: undefined }
      const post = hall.posts.get(spec.id)
      if (post) return { ...spec, ...post, mounted: false, garrison: undefined }
      const company = ground.get(spec.id)
      if (company) return prepareFourGateGroundResident(spec, company)
      return spec
    })
  for (const [index, id] of recruits.entries()) {
    residents.push({ id, index, ...reserveById.get(id)!, mounted: true, garrison: undefined,
      role: 'lancer_cavalry', unitKind: 'lancer', duty: 'gate_guard', tier: 3, training: false, assaultObjective: true })
  }
  return residents
}
