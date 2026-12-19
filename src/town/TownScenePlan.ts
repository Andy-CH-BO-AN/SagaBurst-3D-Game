import { resolveCareerTownSceneContext, type CareerTownSceneContext } from '../career/CareerFieldSceneContext'
import type { CareerProfile } from '../career/CareerProfile'
import type { WorkerTownMissionKind } from '../worker/WorkerBattleState'
import type { CharacterFaction } from '../world/CharacterVisuals'
import type { SkyPreset } from '../world/Sky'
import { townSkyPreset } from './TownSky'

/**
 * What the Worker launch records for its page about the battle it simulates. The page builds its Town from a
 * save without the mission, so every scene choice the mission would make has to come from here instead.
 */
export interface TownWorkerMirror {
  readonly missionId: string | null
  readonly townMissionKind?: WorkerTownMissionKind
  readonly townWorldFaction?: CharacterFaction
}

/** The scene a Town builds before any mission controller runs: world, structures and the heroes it must preload. */
export interface TownScenePlan {
  readonly context: CareerTownSceneContext
  /** Weather look, kept for the whole mission. */
  readonly sky: SkyPreset
  /** Four-gate dock passages: docked siege bridges cut the crenels and rail away. */
  readonly siegeDockPassages: boolean
  /** Four-gate gate barricades, broken by the simulation through the co-op `barricade:<index>` keys. */
  readonly gateBarricades: boolean
  /** Decapitation fields the former Town commander, whose body must be resident before it is mirrored. */
  readonly formerCommanderHero: boolean
  /** Four-gate siege mission whose hero bodies (crews, cavalry, garrison) must be resident first. */
  readonly siegeHeroMissionId: string | null
  /** Simulation only: wider navigation footprints round the Viking hall's timber posts for mounted defenders. */
  readonly fourGateNavigation: boolean
}

/** The Worker's page shows the battle the Worker runs; any other page (single player, LAN) has no mirror. */
export function resolveTownScenePlan(
  profile: Pick<CareerProfile, 'faction' | 'activeMission' | 'careerMissionCompletions'>,
  worker: TownWorkerMirror | null,
  /** DEV `?sky=` pin. */
  skyQuery: string | null = null,
): TownScenePlan {
  const mission = profile.activeMission
  const kind = mission?.kind ?? worker?.townMissionKind
  const fourGate = kind === 'commander-four-gate-defense'
  const base = resolveCareerTownSceneContext(profile)
  // A Sky Raid or Decapitation page keeps the opposing enemy town, which its stripped save no longer names.
  const worldFaction = worker?.townWorldFaction
  const context = worldFaction && worldFaction !== base.worldFaction ? { ...base, worldFaction, residentFaction: worldFaction } : base
  const missionId = mission?.id ?? worker?.missionId ?? null
  return {
    context,
    sky: townSkyPreset({ worldFaction: context.worldFaction, missionId, missionCompletions: profile.careerMissionCompletions, query: skyQuery }),
    siegeDockPassages: fourGate,
    gateBarricades: fourGate,
    formerCommanderHero: kind === 'commander-decapitation',
    siegeHeroMissionId: fourGate ? missionId : null,
    fourGateNavigation: mission?.kind === 'commander-four-gate-defense',
  }
}

/** Everything in the plan a viewer can see. Both pages of a Worker battle must agree on all of it. */
export function townScenePresentation(plan: TownScenePlan): Omit<TownScenePlan, 'fourGateNavigation'> {
  return {
    context: plan.context,
    sky: plan.sky,
    siegeDockPassages: plan.siegeDockPassages,
    gateBarricades: plan.gateBarricades,
    formerCommanderHero: plan.formerCommanderHero,
    siegeHeroMissionId: plan.siegeHeroMissionId,
  }
}

/** What the Worker launch records for its page, from the save the Worker itself simulates. */
export function workerTownMirror(
  profile: Pick<CareerProfile, 'faction' | 'activeMission'>,
  townMissionKind: WorkerTownMissionKind,
): TownWorkerMirror {
  return {
    missionId: profile.activeMission?.id ?? null,
    townMissionKind,
    townWorldFaction: resolveCareerTownSceneContext(profile).worldFaction,
  }
}
