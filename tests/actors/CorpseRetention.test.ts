import { afterEach, describe, expect, it } from 'vitest'
import { DEATH_DESPAWN_DELAY_SECONDS, DeathFadeController, retainCorpsesWhile } from '../../src/world/DeathFade'

const releases: (() => void)[] = []
afterEach(() => { while (releases.length) releases.pop()!() })

describe('Corpse retention', () => {
  it('keeps a settled NPC corpse on the field while the battle retains it, then hides it when the battle ends', () => {
    let battle = true
    releases.push(retainCorpsesWhile(() => battle))
    const npc = new DeathFadeController(true), npcRoot = { visible: true }
    const player = new DeathFadeController(), playerRoot = { visible: true }
    npc.start(npcRoot); player.start(playerRoot)

    // Settles after the death clip: presentation complete (the animator stops) but still drawn.
    expect(npc.update(npcRoot, DEATH_DESPAWN_DELAY_SECONDS)).toBe(true)
    expect(npcRoot.visible).toBe(true)
    // Only retainable actors stay; the player's body keeps its old despawn.
    player.update(playerRoot, DEATH_DESPAWN_DELAY_SECONDS)
    expect(playerRoot.visible).toBe(false)

    expect(npc.update(npcRoot, 60)).toBe(true)
    expect(npcRoot.visible).toBe(true)
    battle = false
    expect(npc.update(npcRoot, 1 / 60)).toBe(true)
    expect(npcRoot.visible).toBe(false)

    // Respawn shows the actor again.
    npc.reset(npcRoot)
    expect(npcRoot.visible).toBe(true)
    expect(npc.completed).toBe(false)
  })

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
