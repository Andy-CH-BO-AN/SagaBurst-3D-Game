import { TownWatchtowerNavigation } from '../../src/navigation/TownWatchtowerNavigation'
import { getTownCommandWatchtowerLayout } from '../../src/town/TownCommandWatchtowerLayout'
import { describe, expect, it } from 'vitest'
import { townAuthoredRoster } from '../../src/town/TownRules'
import { townDefenseThreatInRange, townDefenseThreatResponse } from '../../src/town/TownGarrison'
import { Vector3 } from 'three'



describe('Town patrol roster contracts', () => {
  it('permits stationary close defense outside home while bounding pursuit to the home sector', () => {
    // The station is the spec's own point: this case owns the leash policy, not garrison assignment.
    const spec = { ...townAuthoredRoster().find(spec => spec.duty === 'gate_guard')!, garrison: undefined }
    const npc = { isMounted: false, rangedWeaponId: undefined, combatPosition: new Vector3(spec.x, spec.y ?? 0, spec.z) }
    const near = npc.combatPosition.clone().add(new Vector3(10, 0, 0))
    expect(townDefenseThreatInRange(spec, npc, near, 20)).toBe(true)
    expect(townDefenseThreatResponse(spec, npc, near, 20)).toBe('pursue')
    expect(townDefenseThreatInRange(spec, npc, near.clone().add(new Vector3(20, 0, 0)), 20)).toBe(false)
    npc.combatPosition.add(new Vector3(22, 0, 0))
    expect(townDefenseThreatInRange(spec, npc, npc.combatPosition.clone().add(new Vector3(1, 0, 0)), 20)).toBe(true)
    expect(townDefenseThreatResponse(spec, npc, npc.combatPosition.clone().add(new Vector3(1, 0, 0)), 20)).toBe('defend')
    expect(townDefenseThreatResponse(spec, npc, npc.combatPosition.clone().add(new Vector3(9, 0, 0)), 20)).toBe('ignore')
  })
})

it('lets nearby military pursue a reachable tower target while preserving civilian and home-sector limits', () => {
  const tower = new TownWatchtowerNavigation(getTownCommandWatchtowerLayout())
  const template = townAuthoredRoster().find(spec => spec.unitKind && !spec.eagle)!
  const spec = { ...template, garrison: undefined, x: -21, y: tower.layout.groundY, z: -28 }
  const npc = { isMounted: false, rangedWeaponId: undefined, combatPosition: new Vector3(spec.x, spec.y, spec.z) }
  const target = new Vector3(-29, tower.layout.platformY, -41)
  expect(townDefenseThreatResponse(spec, npc, target, 20)).toBe('ignore')
  expect(townDefenseThreatResponse(spec, npc, target, 20, tower)).toBe('pursue')
  expect(townDefenseThreatResponse({ ...spec, role: 'civilian', unitKind: undefined }, npc, target, 20, tower)).toBe('ignore')
  expect(townDefenseThreatResponse({ ...spec, x: 60 }, npc, target, 20, tower)).toBe('ignore')
  // An airborne point above the structure is not proof of a reachable floor.
  expect(townDefenseThreatResponse(spec, npc, target.clone().add(new Vector3(0, 5, 0)), 20, tower)).toBe('ignore')
})
