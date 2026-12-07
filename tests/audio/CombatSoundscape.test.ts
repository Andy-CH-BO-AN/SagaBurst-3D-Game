import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SOUND_SAMPLES, createSpatialPanner, spatialFor } from '../../src/audio/CombatSoundscape'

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

  it('places a blow behind the camera behind the HRTF head, leaving distance to the gain', () => {
    const param = () => ({ value: 0, setTargetAtTime(v: number) { this.value = v } })
    const panner = { panningModel: 'equalpower', rolloffFactor: 1, positionX: param(), positionY: param(), positionZ: param() }
    const ctx = { createPanner: () => panner } as unknown as BaseAudioContext
    const listener = { x: 0, z: 0, heading: 0 }
    const behind = spatialFor(listener, 0, -10)
    expect(Math.abs(behind.pan)).toBeLessThan(0.01)
    createSpatialPanner(ctx, behind)
    expect(panner.panningModel).toBe('HRTF')
    expect(panner.rolloffFactor).toBe(0)
    // The default AudioListener faces -Z, so behind is +Z; ahead would be -Z.
    expect(panner.positionZ.value).toBeCloseTo(1)
    const handle = createSpatialPanner(ctx, spatialFor(listener, -6, 0))!
    expect(panner.positionX.value).toBeCloseTo(1)
    handle.aim(spatialFor(listener, 0, 10), 0)
    expect(panner.positionZ.value).toBeCloseTo(-1)
  })
})

describe('Recorded soundscape clips', () => {
  it('ships a file for every clip the soundscape asks for', () => {
    const missing = SOUND_SAMPLES.filter(id => !existsSync(new URL(`../../public/audio/sfx/${id}.wav`, import.meta.url)))
    expect(missing).toEqual([])
  })
})
