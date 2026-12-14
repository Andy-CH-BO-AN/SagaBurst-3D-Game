import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SOUND_SAMPLES } from '../../src/audio/CombatSoundscape'

describe('Recorded soundscape clips', () => {
  it('ships a file for every clip the soundscape asks for', () => {
    const missing = SOUND_SAMPLES.filter(id => !existsSync(new URL(`../../public/audio/sfx/${id}.wav`, import.meta.url)))
    expect(missing).toEqual([])
  })
})
