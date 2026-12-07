import { describe, expect, it } from 'vitest'
import { CountdownCues, type CountdownCue, type CountdownPhase } from '../../src/audio/UiSounds'

describe('Countdown cues', () => {
  it('ticks only through the last three seconds, sounds the start once, and stays silent when a countdown is paused', () => {
    const cues = new CountdownCues()
    const heard: CountdownCue[] = []
    const frame = (phase: CountdownPhase, remaining: number): void => { const cue = cues.update(phase, remaining); if (cue) heard.push(cue) }
    for (let remaining = 10; remaining > 0; remaining -= 0.25) frame('counting', remaining)
    frame('started', 0)
    frame('started', 0)
    expect(heard).toEqual(['tick', 'tick', 'final', 'go'])

    heard.length = 0
    frame('counting', 2.5)
    frame('other', 2.5) // paused: no start horn
    frame('counting', 2.5) // resumed: the same second ticks again
    expect(heard).toEqual(['tick', 'tick'])
  })
})
