import { describe, expect, it } from 'vitest'
import { commanderFourGateDefenseSlots } from '../../src/career/CommanderFourGateDefenseRoster'
import { FOUR_GATE_RESERVE, fourGateReserveBreached, fourGateReserveLeader, nextFourGateReservePhase } from '../../src/career/CommanderFourGateReserve'

describe('four-gate attacker reserve', () => {
  it('follows once its gate is breached and both gate squads are down, charges after its wait or near the door, and hands command down the succession line', () => {
    const closed = { gateState: 'closed' as const, dockedRampIds: [] }
    expect(fourGateReserveBreached(closed)).toBe(false)
    expect(fourGateReserveBreached({ ...closed, dockedRampIds: ['town-siege-ramp:north:left'] })).toBe(true)
    expect(fourGateReserveBreached({ ...closed, gateState: 'destroyed' })).toBe(true)

    const limit = FOUR_GATE_RESERVE.waitLimit
    const clear = { breached: true, wallCleared: true, groundCleared: true, waitedSeconds: 10, leaderDoorDistance: 300 }
    expect(nextFourGateReservePhase('waiting', clear)).toBe('following')
    expect(nextFourGateReservePhase('waiting', { ...clear, leaderDoorDistance: null })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { ...clear, wallCleared: false })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { ...clear, groundCleared: false })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { ...clear, breached: false })).toBe('waiting')
    const holding = { ...clear, wallCleared: false }
    expect(nextFourGateReservePhase('waiting', { ...holding, waitedSeconds: null })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { ...holding, waitedSeconds: limit - 1 })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { ...holding, waitedSeconds: limit })).toBe('charging')
    const near = FOUR_GATE_RESERVE.chargeDistance
    expect(nextFourGateReservePhase('following', { ...clear, leaderDoorDistance: near + 1 })).toBe('following')
    expect(nextFourGateReservePhase('following', { ...clear, leaderDoorDistance: near - 1 })).toBe('charging')
    expect(nextFourGateReservePhase('charging', clear)).toBe('charging')

    const company = commanderFourGateDefenseSlots('m').filter(slot => slot.role === 'reserve' && slot.gateId === 'west')
    const ids = company.map(slot => slot.actorId)
    expect(company[0]).toMatchObject({ reserveRole: 'captain', tier: 5 })
    const dead = new Set([ids[0]])
    expect(fourGateReserveLeader(ids, id => !dead.has(id))).toBe(company.find(slot => slot.reserveRole === 'assault')!.actorId)
    for (const id of ids) dead.add(id)
    expect(fourGateReserveLeader(ids, id => !dead.has(id))).toBeNull()
  })
})
