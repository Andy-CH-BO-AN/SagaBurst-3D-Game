import { describe, expect, it } from 'vitest'
import {
  selectTownCavalryReserve,
  type TownCavalryMissionSlot, type TownCavalryReserveResident
} from '../../src/town/TownCavalryReserve'
import type { TownActorSpec } from '../../src/town/TownRules'
import type { Mount } from '../../src/world/Mount'
import type { NPC } from '../../src/world/NPC'

function residents(count: number): TownCavalryReserveResident[] {
  // Selection consumes identity/readiness, not the whole city's placement.
  // Official roster/garrison geometry remains covered by TownResidentLayout.
  return Array.from({ length: count }, (_, index) => {
    const spec: TownActorSpec = { id: `cavalry-training:melee_cavalry:${index}`, role: 'melee_cavalry',
      duty: 'training', unitKind: 'sword_cavalry', tier: 2, mounted: true, training: true,
      index, x: 0, z: 0, assaultObjective: false }
    const npc = { combatantId: spec.id, dead: false, mount: null } as unknown as NPC
    const homeMount = { dead: false, disposed: false, riderNpc: null, riderPlayer: null } as unknown as Mount
    if (spec.mounted) npc.mount = homeMount
    return { spec, npc, homeMount }
  })
}
function ordinary(count: number, unitType: TownCavalryMissionSlot['unitType'] = 'sword_cavalry'): TownCavalryMissionSlot[] {
  return Array.from({ length: count }, () => ({ unitType }))
}

describe('Town cavalry reserve minimal shortage matrix', () => {

  it('leaves a missing slot rather than reusing the available actor or claiming an unavailable actor', () => {
    const candidates = residents(2)
    expect(selectTownCavalryReserve([candidates[0], candidates[0], candidates[1]], ordinary(2), new Set([candidates[1].spec.id])))
      .toEqual(['cavalry-training:melee_cavalry:0', undefined])
  })
})
