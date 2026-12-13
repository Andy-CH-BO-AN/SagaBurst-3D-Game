import type { MobileSiegeRampState } from '../campaign/MobileSiegeRampController'

/**
 * Commander V triggers. Defenders leave their formations and charge once holding no longer pays:
 * - the whole wall (testudos, archers, gate-tower rangers) once half the climbers are down;
 * - the barricade testudo and the ranged arc once half the gate testudos are down;
 * - the cavalry behind the town center once half the barricade testudo is down, once anyone reaches
 *   or strikes one of them, or once the enemy heavy cavalry charge;
 * - each town reserve archer (who shoots from his post until then) once his own arrows run out,
 *   and the rest of them together once 100 attackers remain;
 * - the town-center company once the whole attacking army is down to a handful.
 * The attackers' heavy cavalry charge once the army has lost 40%, once the gate is down, or once anyone strikes them.
 * Every trigger only ever becomes true, so a reload re-derives the same charges from saved state.
 */
export const FOUR_GATE_DEFENDER_CHARGE = {
  /** A group charges once the enemies it faces are down by this share. */
  halfDownShare: .5,
  /** The town-center company charges once this few attackers remain in the whole army. */
  hallEnemiesRemaining: 50,
  /** The town reserve archers charge once this few attackers remain in the whole army. */
  northReserveEnemiesRemaining: 100,
  /** The attackers' heavy cavalry charge once the army has lost this share. */
  heavyCavalryLossShare: .4,
  /** A hostile on about the same level this close to a member is contact (m). */
  contactRadius: 10,
  contactHeight: 2.5,
} as const

/** A siege vehicle that is destroyed or abandoned by its crew will never dock. */
export function fourGateSiegeVehicleDisabled(state: MobileSiegeRampState | undefined): boolean {
  return state === 'DESTROYED' || state === 'ABANDONED'
}

export function fourGateHalfDown(total: number, down: number): boolean {
  return total > 0 && down >= total * FOUR_GATE_DEFENDER_CHARGE.halfDownShare
}

export function fourGateHallShouldCharge(remainingEnemies: number): boolean {
  return remainingEnemies <= FOUR_GATE_DEFENDER_CHARGE.hallEnemiesRemaining
}

export function fourGateNorthReserveShouldCharge(remainingEnemies: number): boolean {
  return remainingEnemies <= FOUR_GATE_DEFENDER_CHARGE.northReserveEnemiesRemaining
}

/** A town reserve archer whose quiver is empty stops holding his post and charges on his own. */
export function fourGateReserveArcherOutOfArrows(archer: { readonly combatAmmo: number; readonly combatAmmoCapacity: number }): boolean {
  return archer.combatAmmoCapacity > 0 && archer.combatAmmo <= 0
}

export function fourGateHeavyCavalryShouldCharge(total: number, down: number): boolean {
  return total > 0 && down >= total * FOUR_GATE_DEFENDER_CHARGE.heavyCavalryLossShare
}
