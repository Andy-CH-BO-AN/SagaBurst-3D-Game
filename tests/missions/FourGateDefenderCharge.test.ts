import { describe, expect, it } from 'vitest'
import { fourGateGateHeavyCavalryShouldCharge, fourGateGatePlazaShouldCharge, fourGateGateReserveShouldCharge, fourGateGateTallies, fourGateHalfDown } from '../../src/career/CommanderFourGateDefenderCharge'
import { commanderFourGateAttackedGates, commanderFourGateDefenseSlots } from '../../src/career/CommanderFourGateDefenseRoster'
import { fourGateHeavyCavalryChargedAt } from '../../src/career/CommanderFourGateDefenseState'
import { COMMANDER_FULL_SIEGE_ID } from '../../src/career/CommanderFullSiegeId'
import type { TownGateId } from '../../src/town/TownLayout'

/** What a gate's own battle sets off, read the way the defense controller reads it each charge tick. */
function gateCharges(dead: ReadonlySet<string>, chargedState: Parameters<typeof fourGateHeavyCavalryChargedAt>[0]) {
  const gates = commanderFourGateAttackedGates(COMMANDER_FULL_SIEGE_ID)
  const tallies = fourGateGateTallies(commanderFourGateDefenseSlots(COMMANDER_FULL_SIEGE_ID), dead)
  return Object.fromEntries(gates.map(gateId => {
    const tally = tallies.get(gateId)!
    return [gateId, {
      wall: fourGateHalfDown(tally.climbers, tally.climbersDown),
      gate: fourGateHalfDown(tally.gate, tally.gateDown),
      heavyCavalry: fourGateGateHeavyCavalryShouldCharge(tally, false, false),
      reserve: fourGateGateReserveShouldCharge(tally, gates.length),
      plaza: fourGateGatePlazaShouldCharge(false, 10, 0, fourGateHeavyCavalryChargedAt(chargedState, gateId)),
    }]
  })) as Record<TownGateId, Record<'wall' | 'gate' | 'heavyCavalry' | 'reserve' | 'plaza', boolean>>
}

const quiet = { wall: false, gate: false, heavyCavalry: false, reserve: false, plaza: false }

describe('four-gate defender charges', () => {
  it('lets the north gate\'s losses charge only the north gate\'s defenders and heavy cavalry', () => {
    // All but 20 of the north gate's attackers are down; the other three gates have lost no one.
    const north = commanderFourGateDefenseSlots(COMMANDER_FULL_SIEGE_ID).filter(slot => slot.gateId === 'north')
    const dead = new Set(north.slice(20).map(slot => slot.actorId))
    const charges = gateCharges(dead, undefined)
    expect(charges.north).toEqual({ wall: true, gate: true, heavyCavalry: true, reserve: true, plaza: false })
    expect([charges.east, charges.south, charges.west]).toEqual([quiet, quiet, quiet])
  })

  it('sends a gate\'s plaza cavalry only after that gate\'s own heavy cavalry charged', () => {
    const charges = gateCharges(new Set(), { heavyCavalryCharged: true, heavyCavalryChargedGates: ['east'] })
    expect(charges.east.plaza).toBe(true)
    expect([charges.north.plaza, charges.south.plaza, charges.west.plaza]).toEqual([false, false, false])
  })
})
