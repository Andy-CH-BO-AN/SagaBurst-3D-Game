import { describe, expect, it } from 'vitest'
import { packFourGateSave, unpackFourGateSave } from '../../src/career/FourGateSaveEncoding'

describe('four-gate save encoding', () => {
  it('stores a soldier repeated in the siege and the official squad as its differences and reads it back exactly', () => {
    const actor = (i: number) => ({ status: 'deployed', hp: 100 - i % 7, position: { x: i * 1.234567, y: 10, z: -i * 2.345678, yaw: .3 },
      ...(i % 5 ? {} : { mount: { hp: 90, mounted: true } }) })
    // Six soldiers cover every record shape: plain, mounted, moved, a field set to undefined and a base field missing.
    const actors = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`a${i}`, actor(i)]))
    const siegeActors = Object.fromEntries(Object.entries(actors).map(([id, record], i) => [id,
      // A record that moved, one whose field became undefined, and one whose base field is missing on it.
      i === 1 ? { ...structuredClone(record), position: { x: 0, y: 0, z: 0, yaw: 0 }, order: 'attack' }
        : i === 2 ? { ...structuredClone(record), hp: undefined, order: 'defend' }
          : i === 3 ? { status: 'dead', order: 'defend' }
            : { ...structuredClone(record), order: 'defend', entranceId: null, breachCompleted: false }]))
    const members = Object.fromEntries(Object.entries(actors).slice(2).map(([id, record]) => [id, { ...structuredClone(record), commandId: 'c1' }]))
    const profile = { faction: 'roman', activeMission: { id: 'm', officialSquad: { commandRank: 'commander', members },
      fourGateDefense: { phase: 'ATTACKING', actors, siege: { version: 1, actors: siegeActors, ramps: [] } } } }
    const before = JSON.stringify(profile)

    const packed = JSON.stringify(packFourGateSave(profile))
    expect(JSON.stringify(profile)).toBe(before)
    expect(packed.length).toBeLessThan(before.length * .8)
    // What reading the stored bytes answers is the profile as JSON would have kept it.
    expect(unpackFourGateSave(JSON.parse(packed))).toStrictEqual(JSON.parse(before))
    // A save written before the encoding, or one with no four-gate battle, reads as it always did.
    expect(unpackFourGateSave(JSON.parse(before))).toStrictEqual(JSON.parse(before))
    expect(packFourGateSave({ faction: 'roman' })).toStrictEqual({ faction: 'roman' })
  })
})
