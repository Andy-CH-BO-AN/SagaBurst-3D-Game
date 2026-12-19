import { afterEach, describe, expect, it } from 'vitest'
import { DEATH_DESPAWN_DELAY_SECONDS, DeathFadeController, retainCorpsesWhile } from '../../src/world/DeathFade'

const releases: (() => void)[] = []
afterEach(() => { while (releases.length) releases.pop()!() })

describe('Corpse retention', () => {

  it("an older scene releasing its policy leaves the newer scene's retention in force", () => {
    const releaseOld = retainCorpsesWhile(() => true)
    releases.push(retainCorpsesWhile(() => true))
    releaseOld()
    const fade = new DeathFadeController(true), root = { visible: true }
    fade.start(root)
    fade.update(root, DEATH_DESPAWN_DELAY_SECONDS)
    expect(root.visible).toBe(true)
  })
})
