import { describe, expect, it } from 'vitest'
import { commanderFourGateDefenseSlots } from '../../src/career/CommanderFourGateDefenseRoster'
import { fourGateGateEnemiesHalved, fourGateHallShouldCharge, fourGateSiegeVehicleDisabled, FOUR_GATE_DEFENDER_CHARGE } from '../../src/career/CommanderFourGateDefenderCharge'
import { FOUR_GATE_RESERVE, fourGateReserveBreached, fourGateReserveLeader, nextFourGateReservePhase } from '../../src/career/CommanderFourGateReserve'

describe('four-gate attacker reserve', () => {
  it('follows once its gate is breached and both gate squads are down, charges when hit, after its wait or near the door, and hands command down the succession line', () => {
    const closed = { gateState: 'closed' as const, dockedRampIds: [] }
    expect(fourGateReserveBreached(closed)).toBe(false)
    expect(fourGateReserveBreached({ ...closed, dockedRampIds: ['town-siege-ramp:north:left'] })).toBe(true)
    expect(fourGateReserveBreached({ ...closed, gateState: 'destroyed' })).toBe(true)

    const limit = FOUR_GATE_RESERVE.waitLimit
    const clear = { breached: true, wallCleared: true, groundCleared: true, underAttack: false, waitedSeconds: 10, leaderDoorDistance: 300 }
    expect(nextFourGateReservePhase('waiting', clear)).toBe('following')
    expect(nextFourGateReservePhase('waiting', { ...clear, leaderDoorDistance: null })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { ...clear, wallCleared: false })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { ...clear, groundCleared: false })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { ...clear, breached: false })).toBe('waiting')
    const holding = { ...clear, wallCleared: false }
    expect(nextFourGateReservePhase('waiting', { ...holding, waitedSeconds: null })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { ...holding, waitedSeconds: limit - 1 })).toBe('waiting')
    expect(nextFourGateReservePhase('waiting', { ...holding, waitedSeconds: limit })).toBe('charging')
    // Hit while it waits (or still marches up), it charges at once.
    expect(nextFourGateReservePhase('waiting', { ...holding, waitedSeconds: null, underAttack: true })).toBe('charging')
    expect(nextFourGateReservePhase('waiting', { ...clear, underAttack: true })).toBe('following')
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

  it('sends the defenders in once their vehicle is out, their gate is halved or the army is down to a handful', () => {
    expect(fourGateSiegeVehicleDisabled('PUSHING')).toBe(false)
    expect(fourGateSiegeVehicleDisabled('DOCKED')).toBe(false)
    expect(fourGateSiegeVehicleDisabled('ABANDONED')).toBe(true)
    expect(fourGateSiegeVehicleDisabled('DESTROYED')).toBe(true)
    expect(fourGateGateEnemiesHalved(200, 101)).toBe(false)
    expect(fourGateGateEnemiesHalved(200, 100)).toBe(true)
    expect(fourGateGateEnemiesHalved(0, 0)).toBe(false)
    const handful = FOUR_GATE_DEFENDER_CHARGE.hallEnemiesRemaining
    expect(fourGateHallShouldCharge(handful + 1)).toBe(false)
    expect(fourGateHallShouldCharge(handful)).toBe(true)
  })
})
