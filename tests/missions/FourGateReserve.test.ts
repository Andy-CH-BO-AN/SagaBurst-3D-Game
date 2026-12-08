import { describe, expect, it } from 'vitest'
import { commanderFourGateDefenseSlots } from '../../src/career/CommanderFourGateDefenseRoster'
import { FOUR_GATE_RESERVE, fourGateReserveBreached, fourGateReserveLeader, nextFourGateReservePhase } from '../../src/career/CommanderFourGateReserve'

describe('four-gate attacker reserve', () => {
  it('waits for its own breach, charges only near the door, and hands command down the succession line', () => {
    const closed = { gateState: 'closed' as const, dockedRampIds: [] }
    expect(fourGateReserveBreached(closed)).toBe(false)
    expect(fourGateReserveBreached({ ...closed, dockedRampIds: ['town-siege-ramp:north:left'] })).toBe(true)
    expect(fourGateReserveBreached({ ...closed, gateState: 'destroyed' })).toBe(true)

    expect(nextFourGateReservePhase('waiting', { breached: false, leaderDoorDistance: 300 })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { breached: true, leaderDoorDistance: null })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { breached: true, leaderDoorDistance: 300 })).toBe('following')
    const near = FOUR_GATE_RESERVE.chargeDistance
    expect(nextFourGateReservePhase('following', { breached: true, leaderDoorDistance: near + 1 })).toBe('following')
    expect(nextFourGateReservePhase('following', { breached: true, leaderDoorDistance: near - 1 })).toBe('charging')
    expect(nextFourGateReservePhase('charging', { breached: true, leaderDoorDistance: 300 })).toBe('charging')

    const company = commanderFourGateDefenseSlots('m').filter(slot => slot.role === 'reserve' && slot.gateId === 'west')
    const ids = company.map(slot => slot.actorId)
    expect(company[0]).toMatchObject({ reserveRole: 'captain', tier: 5 })
    const dead = new Set([ids[0]])
    expect(fourGateReserveLeader(ids, id => !dead.has(id))).toBe(company.find(slot => slot.reserveRole === 'assault')!.actorId)
    for (const id of ids) dead.add(id)
    expect(fourGateReserveLeader(ids, id => !dead.has(id))).toBeNull()
  })
})
