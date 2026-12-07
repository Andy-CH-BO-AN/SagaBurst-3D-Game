import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SOUND_SAMPLES, spatialFor } from '../../src/audio/CombatSoundscape'

describe('Positional combat audio', () => {
  it('pans a blow toward the side of the screen it lands on and keeps recorded hits above their floor gain', () => {
    // Camera at the origin looking down +Z: screen right is world -X.
    const listener = { x: 0, z: 0, heading: 0 }
    expect(spatialFor(listener, -6, 0).pan).toBeGreaterThan(0.5)
    expect(spatialFor(listener, 6, 0).pan).toBeLessThan(-0.5)
    expect(Math.abs(spatialFor(listener, 0, 10).pan)).toBeLessThan(0.01)
    // Turned to face +X, the same blow at +X is dead ahead.
    expect(Math.abs(spatialFor({ ...listener, heading: Math.PI / 2 }, 6, 0).pan)).toBeLessThan(0.01)
    expect(spatialFor(listener, 0, 400, 0.02, 0.4).gain).toBe(0.4)
  })
})

describe('Recorded soundscape clips', () => {
  it('ships a file for every clip the soundscape asks for', () => {
    const missing = SOUND_SAMPLES.filter(id => !existsSync(new URL(`../../public/audio/sfx/${id}.wav`, import.meta.url)))
    expect(missing).toEqual([])
  })
})
