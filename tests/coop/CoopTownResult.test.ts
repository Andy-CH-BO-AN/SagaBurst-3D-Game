import { describe, expect, it } from 'vitest'
import { formatCoopTownResultNotice, parseCoopTownResult } from '../../src/coop/CoopTownResult'

describe('Co-op shared Town hostility result', () => {
  it('validates townResult messages and formats non-destructive guest notices without mutating saves', () => {
    const defeat = parseCoopTownResult({ id: 'host-event-0001', result: 'player_defeated' })!
    const won = parseCoopTownResult({ id: 'host-event-0002', result: 'town_defeated' })!
    expect(formatCoopTownResultNotice(defeat)).toContain('不會改寫你的單人存檔')
    expect(formatCoopTownResultNotice(won)).toContain('不會改寫你的單人存檔')

    expect(parseCoopTownResult({ id: 'x', result: 'player_defeated' })).toBeNull()
    expect(parseCoopTownResult({ id: 'host-event-0001', result: 'draw' })).toBeNull()
  })
})
