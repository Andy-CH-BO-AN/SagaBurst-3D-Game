import { describe, expect, it } from 'vitest'
import { deathTurnYaw } from '../../src/combat/BodyReactions'

describe('BodyReactions', () => {
  it('死亡倒地：依死亡動作實際倒向轉身，讓身體倒向遠離擊殺者，並取最短轉角', () => {
    const target = { x: 0, z: 0 }
    // A clip that falls backward (-Z) for a body facing +Z, killed from the front: no turn.
    expect(deathTurnYaw(Math.PI, { x: 0, z: 5 }, target)).toBeCloseTo(0)
    // The same clip killed from behind must turn half around, or the body falls onto its killer.
    expect(Math.abs(deathTurnYaw(Math.PI, { x: 0, z: -5 }, target))).toBeCloseTo(Math.PI)
    // A forward-falling clip, killer on the body's left (+X): fall toward -X.
    expect(deathTurnYaw(0, { x: 5, z: 0 }, target)).toBeCloseTo(-Math.PI / 2)
    // Headings either side of ±π are 0.2 rad apart, not almost a full turn.
    expect(deathTurnYaw(Math.PI - 0.1, { x: 5 * Math.sin(0.1), z: 5 * Math.cos(0.1) }, target)).toBeCloseTo(0.2)
  })
})
