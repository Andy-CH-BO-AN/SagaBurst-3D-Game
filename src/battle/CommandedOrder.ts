import type { TacticalOrder } from './TacticalOrder'

/** The part of a soldier an owner needs to hand him a Player's order. */
export interface CommandedOrderTarget {
  setTacticalOrder(order: TacticalOrder): void
  endChargeInAttack?(): void
}

/**
 * Applies an order the Player gave, also when an owner re-applies or restores it from a save:
 * a Player's Charge always ends in Attack, not only on the frame it was first issued.
 */
export function applyCommandedOrder(npc: CommandedOrderTarget, order: TacticalOrder): void {
  npc.setTacticalOrder(order)
  if (order === 'charge') npc.endChargeInAttack?.()
}
