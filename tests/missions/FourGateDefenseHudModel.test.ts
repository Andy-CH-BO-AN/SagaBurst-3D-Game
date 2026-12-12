import { describe, expect, it } from 'vitest'
import { buildFourGateHudView, fourGateHudRampStatus, type FourGateHudSource } from '../../src/career/FourGateDefenseHudModel'

const gate = (id: 'north' | 'east' | 'south' | 'west', over: Partial<FourGateHudSource['gates'][number]> = {}): FourGateHudSource['gates'][number] =>
  ({ id, gateState: 'closed', gateHpRatio: .87, ramps: [undefined, undefined], ...over })
const source = (over: Partial<FourGateHudSource> = {}): FourGateHudSource => ({
  phase: 'ATTACKING', preparationRemaining: 0, survivalRemaining: 61, spectating: false, friendlyAlive: 300, enemyAlive: 100,
  enemyTotal: 800, heavyCavalryCharged: false,
  enemyGroups: [{ key: 'climbers', alive: 201, total: 400 }, { key: 'vanguard', alive: 100, total: 200 },
    { key: 'archers', alive: 190, total: 190 }, { key: 'heavy-cavalry', alive: 30, total: 30 },
    { key: 'eagles', alive: 20, total: 20 }],
  // Deliberately out of display order: the HUD must not follow input order.
  gates: [gate('west'), gate('south'), gate('north'), gate('east')], ...over,
})

describe('four-gate defense HUD view', () => {

  it('maps real siege ramp states; a ramp that has not arrived stays absent instead of destroyed', () => {
    expect([undefined, 'DEPLOYING', 'PUSHING', 'DOCKING', 'DOCKED', 'ABANDONED', 'DESTROYED'].map(s => fourGateHudRampStatus(s as never)))
      .toEqual(['absent', 'staged', 'staged', 'staged', 'docked', 'abandoned', 'destroyed'])
  })

  it('keeps fixed gate order, counts unspawned enemies as alive, and shows the surviving-time clock per phase', () => {
    const view = buildFourGateHudView(source())
    expect(view.gates.map(g => g.id)).toEqual(['north', 'east', 'south', 'west'])
    expect(view.gates[0]).toMatchObject({ percent: 87, status: 'damaged' })
    expect(view).toMatchObject({ clock: '01:01', label: '距守城勝利', friendly: 300, enemy: 100, friendlyPercent: 75 })
    expect(buildFourGateHudView(source({ phase: 'PREPARING', preparationRemaining: 150.2 }))).toMatchObject({ clock: '02:31', label: '備戰', hint: 'H 跳過準備' })
    expect(buildFourGateHudView(source({ phase: 'SPAWNING', enemyAlive: 440 }))).toMatchObject({ label: '敵軍抵達中', enemy: 440 })
    expect(buildFourGateHudView(source({ phase: 'DEPLOYING' })).label).toBe('部署中')
    expect(buildFourGateHudView(source({ spectating: true })).label).toContain('觀戰中')
  })

  it('shows each attacker group against the defenders\' charge it sets off', () => {
    const groups = buildFourGateHudView(source()).enemyGroups
    expect(groups.map(g => [g.key, g.count, g.threshold, g.triggered, g.note])).toEqual([
      ['climbers', '201/400', 50, false, '折半時城牆守軍衝鋒'],
      ['vanguard', '100/200', 50, true, '門後守軍已衝鋒'],
      ['archers', '190/190', undefined, false, ''],
      // 700 of 800 down: the loss share is shown capped at its 40% trigger.
      ['heavy-cavalry', '30/30', undefined, false, '傷亡 40%／40% 或城破'],
      // The eagle archers are not needed for victory.
      ['eagles', '20/20', undefined, false, '不計勝負'],
    ])
    expect(buildFourGateHudView(source({ enemyAlive: 720, heavyCavalryCharged: true })).enemyGroups[3]).toMatchObject({ note: '已衝鋒', triggered: true })
    expect(buildFourGateHudView(source({ enemyAlive: 720 })).enemyGroups[3].note).toBe('傷亡 10%／40% 或城破')
  })
})
