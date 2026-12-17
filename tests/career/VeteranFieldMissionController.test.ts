import { describe, expect, it } from 'vitest'
import { resolveVeteranFieldMissionOutcome } from '../../src/career/BanditMissionController'

describe('Veteran field survival objective', () => {

  it('fails before the deadline only when the Player and all NPC allies are dead', () => {
    expect(resolveVeteranFieldMissionOutcome('veteran-tragedy-of-the-scouts', true, false, 100, 0, 119.9)).toBe('failure')
    expect(resolveVeteranFieldMissionOutcome('veteran-tragedy-of-the-scouts', false, false, 100, 0, 119.9)).toBeNull()
  })
})
