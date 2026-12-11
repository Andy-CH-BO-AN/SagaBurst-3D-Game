import { Vector3 } from 'three'
import type { MobileSiegeRampState } from '../campaign/MobileSiegeRampController'
import type { TownSiegeRampId } from '../campaign/MobileSiegeRampPolicy'
import type { NPC } from '../world/NPC'
import { getTerrainHeight, type WalkRampSurface } from '../world/Terrain'
import { commanderFourGateDefenseSlots } from './CommanderFourGateDefenseRoster'
import { townSiegeRampId } from './TownFourGateSiegePolicy'

/**
 * Mission-only ramp testudo of one siege vehicle: its sword and spear infantry, never Crew. It
 * marches as a testudo behind the vehicle's tail; these rows are only the fallback for a block
 * that could not form (or broke up).
 */
export const COMMANDER_INFANTRY_ESCORT = {
  columns: 6,
  columnSpacing: 1.4,
  lateralOffset: -.5,
  rowSpacing: 2,
  firstRowBehind: 6,
  /** Rear envelope the siege plans each vehicle's start around. */
  requiredRearClearance: 36,
  halfWidth: 4,
  bodyRadius: 1,
  /** The siege's escort corridor ends this far from the wall. */
  clearanceEndDistance: 50,
  /** Target must move this far before the navigation path is rebuilt. */
  retargetDistance: 1,
  /** A vehicle that has not advanced `progressDistance` for this long releases its testudo. */
  stallSeconds: 20,
  progressDistance: .5,
} as const

export interface CommanderInfantryEscortAssignment {
  actorId: string
  /** Fixed slot within the vehicle's testudo; deaths never close ranks. */
  slot: number
  rampId: TownSiegeRampId
}
export type CommanderInfantryEscortReleaseReason = 'ramp-docked' | 'ramp-destroyed' | 'ramp-abandoned'
  | 'no-pushers' | 'stalled' | 'group-dead'
export interface CommanderInfantryEscortActor {
  rampId: TownSiegeRampId
  slot: number
  mode: 'escort' | 'released'
}
export interface CommanderInfantryEscortGroup {
  lastProgressDistance: number
  stallSeconds: number
  releaseReason?: CommanderInfantryEscortReleaseReason
}
export interface CommanderInfantryEscortCheckpoint {
  version: 2
  actors: Record<string, CommanderInfantryEscortActor>
  groups: Record<TownSiegeRampId, CommanderInfantryEscortGroup>
}
export interface CommanderInfantryEscortActorFrame { dead: boolean }
export interface CommanderInfantryEscortRampFrame {
  state: MobileSiegeRampState
  distance: number
  alivePushers: number
}

/** Identity comes from the authored slot id, never from NPC array order or saved casualties. */
export function commanderInfantryEscortAssignments(missionId: string): CommanderInfantryEscortAssignment[] {
  return commanderFourGateDefenseSlots(missionId).filter(slot => slot.role === 'infantry').map(slot => ({
    actorId: slot.actorId, slot: slot.slot - 1, rampId: townSiegeRampId(slot.gateId, slot.side!, slot.lane ?? 0) }))
}

export function createCommanderInfantryEscort(missionId: string): CommanderInfantryEscortCheckpoint {
  const assignments = commanderInfantryEscortAssignments(missionId)
  return { version: 2,
    actors: Object.fromEntries(assignments.map(({ actorId, rampId, slot }) => [actorId, { rampId, slot, mode: 'escort' }])),
    groups: Object.fromEntries(assignments.map(({ rampId }) => [rampId, { lastProgressDistance: 0, stallSeconds: 0 }])) as CommanderInfantryEscortCheckpoint['groups'],
  }
}

export function isCommanderInfantryEscorting(checkpoint: CommanderInfantryEscortCheckpoint | undefined, actorId: string): boolean {
  return checkpoint?.actors[actorId]?.mode === 'escort'
}

/** Fallback rows behind the vehicle tail, relative to its inward heading. */
export function commanderInfantryEscortTarget(slot: number, rear: { x: number; z: number }, inward: { x: number; z: number }): { x: number; z: number; yaw: number } {
  const { columns, columnSpacing, lateralOffset, firstRowBehind, rowSpacing } = COMMANDER_INFANTRY_ESCORT
  const lateral = (slot % columns - (columns - 1) / 2) * columnSpacing + lateralOffset
  const behind = firstRowBehind + Math.floor(slot / columns) * rowSpacing
  return { x: rear.x - inward.x * behind + inward.z * lateral,
    z: rear.z - inward.z * behind - inward.x * lateral, yaw: Math.atan2(inward.x, inward.z) }
}

type InfantryEscortBody = Pick<NPC, 'dead' | 'missionMovement' | 'formationCommandId' | 'formationDestination'
  | 'assignFormationTarget' | 'refreshFormationTarget' | 'setTacticalOrder' | 'setMissionCombatTarget'>
interface InfantryEscortRamp {
  surface: Pick<WalkRampSurface, 'startX' | 'startZ' | 'dirX' | 'dirZ'>
  controller: { currentSpeed: number }
}

export function moveCommanderInfantryEscort(npc: InfantryEscortBody, ramp: InfantryEscortRamp, target: { x: number; z: number },
  commandId: number, arrivalOrder?: 'defend'): void {
  const current = npc.formationDestination
  if (current && npc.formationCommandId === commandId
    && Math.hypot(current.x - target.x, current.z - target.z) < COMMANDER_INFANTRY_ESCORT.retargetDistance) return
  const position = new Vector3(target.x, getTerrainHeight(target.x, target.z), target.z)
  const facing = new Vector3(ramp.surface.dirX, 0, ramp.surface.dirZ)
  const speed = Math.max(.1, ramp.controller.currentSpeed)
  if (!npc.refreshFormationTarget(commandId, position, facing, speed, arrivalOrder)) {
    npc.assignFormationTarget(commandId, position, facing, speed, arrivalOrder)
  }
}

const actorsByRampCache = new WeakMap<object, ReadonlyMap<TownSiegeRampId, readonly [string, CommanderInfantryEscortActor][]>>()
function actorsByRamp(actors: Record<string, CommanderInfantryEscortActor>): ReadonlyMap<TownSiegeRampId, readonly [string, CommanderInfantryEscortActor][]> {
  const cached = actorsByRampCache.get(actors)
  if (cached) return cached
  const byRamp = new Map<TownSiegeRampId, [string, CommanderInfantryEscortActor][]>()
  for (const entry of Object.entries(actors)) {
    let list = byRamp.get(entry[1].rampId)
    if (!list) byRamp.set(entry[1].rampId, list = [])
    list.push(entry)
  }
  actorsByRampCache.set(actors, byRamp)
  return byRamp
}

/** Pure and monotonic: the testudo stays with its vehicle until DOCKED (it climbs), or until the
 * vehicle can no longer deliver it (it makes for the gate). */
export function advanceCommanderInfantryEscort(checkpoint: CommanderInfantryEscortCheckpoint, dt: number,
  actors: ReadonlyMap<string, CommanderInfantryEscortActorFrame>, ramps: ReadonlyMap<TownSiegeRampId, CommanderInfantryEscortRampFrame>): {
    checkpoint: CommanderInfantryEscortCheckpoint; releasedActorIds: string[]
  } {
  if (!Number.isFinite(dt) || dt < 0) return { checkpoint, releasedActorIds: [] }
  let next = checkpoint
  const releasedActorIds: string[] = []
  const byRamp = actorsByRamp(checkpoint.actors)
  const { stallSeconds: stallLimit, progressDistance } = COMMANDER_INFANTRY_ESCORT
  for (const [id, group] of Object.entries(checkpoint.groups) as [TownSiegeRampId, CommanderInfantryEscortGroup][]) {
    if (group.releaseReason) continue
    const members = byRamp.get(id) ?? []
    const ramp = ramps.get(id)
    let reason: CommanderInfantryEscortReleaseReason | undefined
    if (members.every(([actorId]) => actors.get(actorId)?.dead === true)) reason = 'group-dead'
    else if (ramp?.state === 'DOCKED') reason = 'ramp-docked'
    else if (ramp?.state === 'DESTROYED') reason = 'ramp-destroyed'
    else if (ramp?.state === 'ABANDONED') reason = 'ramp-abandoned'
    else if (ramp?.alivePushers === 0) reason = 'no-pushers'

    let lastProgressDistance = group.lastProgressDistance, stallSeconds = group.stallSeconds
    if (!reason && ramp) {
      if (ramp.distance - lastProgressDistance >= progressDistance) {
        lastProgressDistance = ramp.distance; stallSeconds = 0
      } else {
        stallSeconds = Math.min(stallLimit, stallSeconds + dt)
        if (stallLimit - stallSeconds < 1e-9) stallSeconds = stallLimit
      }
      if (stallSeconds >= stallLimit) reason = 'stalled'
    }
    if (!reason && lastProgressDistance === group.lastProgressDistance && stallSeconds === group.stallSeconds) continue
    if (next === checkpoint) next = { version: 2, actors: { ...checkpoint.actors }, groups: { ...checkpoint.groups } }
    next.groups[id] = { lastProgressDistance, stallSeconds, ...(reason ? { releaseReason: reason } : {}) }
    if (!reason) continue
    for (const [actorId, actor] of members) {
      if (actor.mode === 'released') continue
      next.actors[actorId] = { ...actor, mode: 'released' }
      releasedActorIds.push(actorId)
    }
  }
  return { checkpoint: next, releasedActorIds }
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown, maximum: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum
const reasons: readonly CommanderInfantryEscortReleaseReason[] = ['ramp-docked', 'ramp-destroyed', 'ramp-abandoned', 'no-pushers', 'stalled', 'group-dead']

/** Exactly the authored actors and vehicles, bounded progress, and immutable authored ownership. */
export function parseCommanderInfantryEscort(value: unknown, missionId: string): CommanderInfantryEscortCheckpoint | undefined {
  if (!record(value) || value.version !== 2 || Object.keys(value).length !== 3 || !record(value.actors) || !record(value.groups)
    || !/^[A-Za-z0-9:_-]{1,200}$/.test(missionId) || ['__proto__', 'prototype', 'constructor'].includes(missionId)) return undefined
  const result = createCommanderInfantryEscort(missionId)
  if (Object.keys(value.actors).length !== Object.keys(result.actors).length
    || Object.keys(value.groups).length !== Object.keys(result.groups).length) return undefined
  for (const [id, expected] of Object.entries(result.actors)) {
    const actor = value.actors[id]
    if (!Object.prototype.hasOwnProperty.call(value.actors, id) || !record(actor) || Object.keys(actor).length !== 3
      || actor.rampId !== expected.rampId || actor.slot !== expected.slot
      || actor.mode !== 'escort' && actor.mode !== 'released') return undefined
    result.actors[id] = { ...expected, mode: actor.mode }
  }
  const { stallSeconds: stallLimit } = COMMANDER_INFANTRY_ESCORT
  for (const id of Object.keys(result.groups) as TownSiegeRampId[]) {
    const group = value.groups[id]
    if (!Object.prototype.hasOwnProperty.call(value.groups, id) || !record(group)
      || Object.keys(group).some(key => !['lastProgressDistance', 'stallSeconds', 'releaseReason'].includes(key))
      || !finite(group.lastProgressDistance, 700) || !finite(group.stallSeconds, stallLimit)
      || group.releaseReason !== undefined && !reasons.includes(group.releaseReason as CommanderInfantryEscortReleaseReason)) return undefined
    const members = Object.values(result.actors).filter(actor => actor.rampId === id)
    const released = group.releaseReason !== undefined
    if (members.some(actor => (actor.mode === 'released') !== released)
      || !released && group.stallSeconds >= stallLimit
      || group.releaseReason === 'stalled' && group.stallSeconds !== stallLimit) return undefined
    result.groups[id] = { lastProgressDistance: group.lastProgressDistance, stallSeconds: group.stallSeconds,
      ...(released ? { releaseReason: group.releaseReason as CommanderInfantryEscortReleaseReason } : {}) }
  }
  return result
}
