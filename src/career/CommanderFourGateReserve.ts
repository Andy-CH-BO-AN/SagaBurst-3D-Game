import type { CampaignGateState } from '../campaign/CampaignGate'
import { TOWN_GATES, type TownGateId } from '../town/TownLayout'

/**
 * Commander V attacker reserve: one company per gate that stays out of the wall fight.
 * It closes on its gate in a testudo behind the rest of the army, waits there, and once
 * that gate is breached its captain leads it (Follow me) to the town center and charges.
 */
export type FourGateReserveRole = 'captain' | 'assault' | 'spear' | 'melee' | 'archer'
/** waiting: testudo march and hold before the gate. following: column behind the captain. charging: handed to the siege AI. */
export type FourGateReservePhase = 'waiting' | 'following' | 'charging'
export type FourGateReserves = Record<TownGateId, FourGateReservePhase>

/** One gate's company, in command-succession order: the T5 captain, then the T4 assault infantry. */
export const FOUR_GATE_RESERVE_COMPANY = [
  { role: 'captain', count: 1, tier: 5 },
  { role: 'assault', count: 8, tier: 4 },
  { role: 'spear', count: 15, tier: 3 },
  { role: 'melee', count: 8, tier: 3 },
  { role: 'archer', count: 8, tier: 3 },
] as const satisfies readonly { role: FourGateReserveRole; count: number; tier: 3 | 4 | 5 }[]
export const FOUR_GATE_RESERVE_SIZE = FOUR_GATE_RESERVE_COMPANY.reduce((sum, company) => sum + company.count, 0)

export const FOUR_GATE_RESERVE = {
  /** The testudo's leader point stops this far outside its gate (m), behind the vanguard's 8m. */
  gateStandoff: 30,
  /** March pace while no siege vehicle of the gate is moving (m/s). */
  marchSpeed: 1.5,
  /**
   * The column charges once its leader is this close to the town-center door (m): the edge of the
   * plaza, where its guard meets the column, so the company does not stall short of the hand-off.
   */
  chargeDistance: 30,
  /** A hostile this close to the leader stops the march; the leader fights where he stands (m). */
  contactRadius: 10,
  /** …counting only hostiles on about the leader's own level, never archers on the wall above (m). */
  contactHeight: 2.5,
  /** The march resumes after this long without any contact (s). */
  quietSeconds: 2,
  /** A member farther than this from his own follow slot is straggling (m). */
  straggleDistance: 12,
  /** The leader waits while more than this share of the living column straggles… */
  straggleHalt: .25,
  /** …and moves on again once it is down to this share. */
  straggleResume: .1,
} as const

export function createFourGateReserves(): FourGateReserves {
  return Object.fromEntries(TOWN_GATES.map(gate => [gate.id, 'waiting'])) as FourGateReserves
}

/** Every gate must be present with a known phase; nothing leaves `waiting` before the attack starts. */
export function parseFourGateReserves(value: unknown, attackStarted: boolean): FourGateReserves | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (Object.keys(raw).length !== TOWN_GATES.length) return undefined
  const reserves = createFourGateReserves()
  for (const gate of TOWN_GATES) {
    const phase = raw[gate.id]
    if (phase !== 'waiting' && phase !== 'following' && phase !== 'charging') return undefined
    if (!attackStarted && phase !== 'waiting') return undefined
    reserves[gate.id] = phase
  }
  return reserves
}

/** The first living member in succession order leads; null once the whole company is dead. */
export function fourGateReserveLeader(orderedIds: readonly string[], alive: (actorId: string) => boolean): string | null {
  for (const id of orderedIds) if (alive(id)) return id
  return null
}

/** A gate is breached once it stands open or broken, or a siege bridge is docked on its wall. */
export function fourGateReserveBreached(gate: { gateState: CampaignGateState; dockedRampIds: readonly string[] }): boolean {
  return gate.gateState !== 'closed' || gate.dockedRampIds.length > 0
}

/** Phases only advance. A dead company keeps its phase; there is nobody left to move. */
export function nextFourGateReservePhase(phase: FourGateReservePhase,
  input: { breached: boolean; leaderDoorDistance: number | null }): FourGateReservePhase {
  if (phase === 'waiting') return input.breached && input.leaderDoorDistance !== null ? 'following' : phase
  if (phase === 'following') return input.leaderDoorDistance !== null && input.leaderDoorDistance <= FOUR_GATE_RESERVE.chargeDistance
    ? 'charging' : phase
  return phase
}
