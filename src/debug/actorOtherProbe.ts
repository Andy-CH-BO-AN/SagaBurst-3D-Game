/**
 * DEV-only switch for actorOther's town-travel and town-peace timers.
 *
 * TownMissionCombat sets this for the profiled actorUpdate span and clears it
 * before any later work. It stays null in production and whenever
 * TownDevProfiler is disabled, so NPC.updateTownTravel / updateTownPeace do
 * not call performance.now(). Battlefield Game._loop never sets it:
 * that updateTownTravel is npcUpdate, not town actorOther.
 */
import type { ActorOtherPartMs, ActorRuntimePartMs } from './profilerAccounting'

export let actorOtherProbe: ActorOtherPartMs | null = null
/** Set only around actor.update inside a profiled updateRuntimeActor call. */
export let actorRuntimeProbe: ActorRuntimePartMs | null = null

export function setActorRuntimeProbe(next: ActorRuntimePartMs | null): void {
  actorRuntimeProbe = next
}

export function setActorOtherProbe(next: ActorOtherPartMs | null): void {
  actorOtherProbe = next
}

export function chargeTownPeace(probe: ActorOtherPartMs, startedAt: number): void {
  probe.townPeaceMs += performance.now() - startedAt
}

/** Travel wall time with nested updateTownPeace removed, so the two segments do not overlap. */
export function chargeTownTravel(probe: ActorOtherPartMs, startedAt: number, peaceBefore: number): void {
  probe.townTravelMs += (performance.now() - startedAt) - (probe.townPeaceMs - peaceBefore)
}
