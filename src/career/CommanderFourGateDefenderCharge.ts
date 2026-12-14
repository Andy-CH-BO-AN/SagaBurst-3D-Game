import type { MobileSiegeRampState } from '../campaign/MobileSiegeRampController'
import type { TownGateId } from '../town/TownLayout'

/**
 * Commander V triggers. Defenders leave their formations and charge once holding no longer pays. Each gate
 * is its own battle: every trigger below except the town-center company's reads only that gate's attackers
 * and defenders, so one gate's charge never sets off another's.
 * - the gate's wall (testudos, archers, gate-tower rangers) once half its climbers are down;
 * - its barricade testudo and ranged arc once half its gate testudos are down;
 * - its plaza cavalry (behind the town center in the single-gate siege, one company beside each gate in the
 *   full siege) once half its barricade testudo is down, once anyone reaches or strikes one of them, or once
 *   that gate's enemy heavy cavalry charge;
 * - each town reserve archer (who shoots from his post until then) once his own arrows run out, and the rest
 *   of the gate's block together once its gate's share of 100 attackers remain;
 * - the town-center company once the whole attacking army is down to a handful.
 * A gate's attacking heavy cavalry charge once that gate's attackers have lost 40%, once that gate is down,
 * or once anyone strikes them.
 * Every trigger only ever becomes true, so a reload re-derives the same charges from saved state.
 */
export const FOUR_GATE_DEFENDER_CHARGE = {
  /** A group charges once the enemies it faces are down by this share. */
  halfDownShare: .5,
  /** The town-center company charges once this few attackers remain in the whole army. */
  hallEnemiesRemaining: 50,
  /** The town reserve archers charge once this few attackers remain, shared out evenly between the attacked gates. */
  northReserveEnemiesRemaining: 100,
  /** A gate's heavy cavalry charge once that gate's attackers have lost this share. */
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

/** One gate's attackers, counted by the groups its defenders' charges answer to. */
export interface FourGateGateTally {
  total: number
  down: number
  /** Vehicle crews, ramp assault teams and ramp testudos. */
  climbers: number
  climbersDown: number
  /** The gate testudos. */
  gate: number
  gateDown: number
}

/** Each attacked gate's attackers, from the roster's own gate assignment (unspawned attackers count as standing). */
export function fourGateGateTallies(slots: readonly { readonly actorId: string; readonly gateId: TownGateId; readonly role: string }[],
  dead: ReadonlySet<string>): Map<TownGateId, FourGateGateTally> {
  const tallies = new Map<TownGateId, FourGateGateTally>()
  for (const slot of slots) {
    const down = dead.has(slot.actorId) ? 1 : 0
    let tally = tallies.get(slot.gateId)
    if (!tally) tallies.set(slot.gateId, tally = { total: 0, down: 0, climbers: 0, climbersDown: 0, gate: 0, gateDown: 0 })
    tally.total++; tally.down += down
    if (slot.role === 'pusher' || slot.role === 'assault' || slot.role === 'infantry') { tally.climbers++; tally.climbersDown += down }
    else if (slot.role === 'vanguard') { tally.gate++; tally.gateDown += down }
  }
  return tallies
}

/** A gate's town reserve archer block goes after the last of that gate's attackers. */
export function fourGateGateReserveShouldCharge(tally: FourGateGateTally, attackedGates: number): boolean {
  return tally.total > 0 && tally.total - tally.down <= FOUR_GATE_DEFENDER_CHARGE.northReserveEnemiesRemaining / Math.max(1, attackedGates)
}

/** A gate's plaza cavalry ride out once that gate's barricade is half down, they are reached or struck, or that gate's heavy cavalry charged. */
export function fourGateGatePlazaShouldCharge(hit: boolean, barricadeTotal: number, barricadeDown: number, heavyCavalryCharged: boolean): boolean {
  return hit || heavyCavalryCharged || fourGateHalfDown(barricadeTotal, barricadeDown)
}

/** A town reserve archer whose quiver is empty stops holding his post and charges on his own. */
export function fourGateReserveArcherOutOfArrows(archer: { readonly combatAmmo: number; readonly combatAmmoCapacity: number }): boolean {
  return archer.combatAmmoCapacity > 0 && archer.combatAmmo <= 0
}

/** A gate's heavy cavalry charge once that gate's attackers have lost 40%, that gate is down, or they are struck. */
export function fourGateGateHeavyCavalryShouldCharge(tally: FourGateGateTally, gateBroken: boolean, struck: boolean): boolean {
  return struck || gateBroken || tally.total > 0 && tally.down >= tally.total * FOUR_GATE_DEFENDER_CHARGE.heavyCavalryLossShare
}
