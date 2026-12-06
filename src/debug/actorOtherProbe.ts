/**
 * DEV-only switch for actorOther's town-travel and town-peace timers.
 *
 * TownMissionCombat sets this for the profiled actorUpdate span and clears it
 * before any later work. It stays null in production and whenever
 * TownDevProfiler is disabled, so NPC.updateTownTravel / updateTownPeace do
 * not call performance.now(). Battlefield Game._loop never sets it:
 * that updateTownTravel is npcUpdate, not town actorOther.
 */
import type { NpcSubphaseCollector } from './NpcSubphaseProfiler'
import type { ActorOtherPartMs, ActorRuntimePartMs } from './profilerAccounting'

export let actorOtherProbe: ActorOtherPartMs | null = null
/**
 * Set only around a profiled actor.update: the four-gate mission loop call
 * (with a collector) and updateRuntimeActor (collector null).
 */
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

/**
 * Wall time since the probe's mark, minus collector time recorded in between.
 * The result is time no named actor subphase or deadUpdate already owns.
 */
function uncoveredSince(markMs: number, markCoveredMs: number, collector: NpcSubphaseCollector | null): number {
  return (performance.now() - markMs) - ((collector?.coveredMs ?? 0) - markCoveredMs)
}

/** Start one profiled actor.update. Pair with endRuntimeUpdate in a finally. */
export function beginRuntimeUpdate(probe: ActorOtherPartMs, collector: NpcSubphaseCollector | null): void {
  probe.updateMarkMs = performance.now()
  probe.updateMarkCoveredMs = collector?.coveredMs ?? 0
  actorRuntimeProbe = probe.runtime ?? null
}

export function endRuntimeUpdate(probe: ActorOtherPartMs, collector: NpcSubphaseCollector | null): void {
  actorRuntimeProbe = null
  probe.runtimeUpdateMs = (probe.runtimeUpdateMs ?? 0)
    + uncoveredSince(probe.updateMarkMs ?? 0, probe.updateMarkCoveredMs ?? 0, collector)
}

export function markRuntime(probe: ActorRuntimePartMs, collector: NpcSubphaseCollector | null): void {
  probe.markMs = performance.now()
  probe.markCoveredMs = collector?.coveredMs ?? 0
}

export type ActorRuntimeRegion = 'exclusiveMs' | 'equipmentMs' | 'targetMs' | 'formationMs' | 'stateMs' | 'physicsMs'

/** Charge the uncovered time since markRuntime to one NPC.update region. */
export function chargeRuntime(probe: ActorRuntimePartMs, region: ActorRuntimeRegion, collector: NpcSubphaseCollector | null): void {
  probe[region] += uncoveredSince(probe.markMs ?? 0, probe.markCoveredMs ?? 0, collector)
}

export type ActorRuntimeStateBranch = 'stateRecoveryMs' | 'stateIdleMs' | 'stateAlertMs' | 'stateChaseMs' | 'stateAttackMs'

/** Charge the state region once to stateMs and to the branch that ran, so the branches partition stateMs. */
export function chargeRuntimeState(probe: ActorRuntimePartMs, branch: ActorRuntimeStateBranch, collector: NpcSubphaseCollector | null): void {
  const elapsed = uncoveredSince(probe.markMs ?? 0, probe.markCoveredMs ?? 0, collector)
  probe.stateMs += elapsed
  probe[branch] = (probe[branch] ?? 0) + elapsed
}

/** Nested span inside a state branch (its own start mark), minus collector time inside it. */
export function chargeRuntimeSpan(
  probe: ActorRuntimePartMs,
  key: 'chaseNavMs' | 'hitCallbackMs' | 'fireCallbackMs' | 'attackSiegeNavMs' | 'attackSightMs' | 'switchMeleeMs'
    | 'attackPreMs' | 'attackRangedPostMs' | 'attackMeleeHitMs' | 'attackObstacleDamageMs',
  startMs: number,
  startCoveredMs: number,
  collector: NpcSubphaseCollector | null,
): void {
  probe[key] = (probe[key] ?? 0) + uncoveredSince(startMs, startCoveredMs, collector)
}

/** Loop-level block in the mission actor loop (prep or armOuterSiegeTier), minus collector time inside it. */
export function chargeLoopBlock(
  probe: ActorOtherPartMs,
  key: 'loopPrepMs' | 'armTierMs',
  markMs: number,
  markCoveredMs: number,
  collector: NpcSubphaseCollector | null,
): void {
  probe[key] = (probe[key] ?? 0) + uncoveredSince(markMs, markCoveredMs, collector)
}
