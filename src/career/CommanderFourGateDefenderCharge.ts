import type { MobileSiegeRampState } from '../campaign/MobileSiegeRampController'

/**
 * Commander V defenders leave their formations and charge once holding no longer pays:
 * - a wall testudo, once the siege vehicle it faces can no longer dock;
 * - a gate's wall and ground squads, once that gate's attackers are down to half;
 * - the town-center company, once the whole attacking army is down to a handful;
 * - the plaza cavalry, once anyone reaches or kills one of them.
 * Every trigger only ever becomes true, so a reload re-derives the same charges from saved state.
 */
export const FOUR_GATE_DEFENDER_CHARGE = {
  /** A gate's defenders charge once its attackers (reserve included) are down to this share. */
  gateEnemyShare: .5,
  /** The town-center company charges once this few attackers remain in the whole army. */
  hallEnemiesRemaining: 50,
  /** A hostile on about the same level this close to a member is contact (m). */
  contactRadius: 10,
  contactHeight: 2.5,
} as const

/** A siege vehicle that is destroyed or abandoned by its crew will never dock. */
export function fourGateSiegeVehicleDisabled(state: MobileSiegeRampState | undefined): boolean {
  return state === 'DESTROYED' || state === 'ABANDONED'
}

export function fourGateGateEnemiesHalved(total: number, remaining: number): boolean {
  return total > 0 && remaining <= total * FOUR_GATE_DEFENDER_CHARGE.gateEnemyShare
}

export function fourGateHallShouldCharge(remainingEnemies: number): boolean {
  return remainingEnemies <= FOUR_GATE_DEFENDER_CHARGE.hallEnemiesRemaining
}
