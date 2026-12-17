import { describe, expect, it } from 'vitest'
import { showsEntryLockOverlay } from '../../src/worker/WorkerBattleEntry'

describe('Battlefield entry lock screen', () => {
  it('opens a worker battle straight onto the field instead of the click-to-enter screen', () => {
    const unlocked = { noLock: false, modelStudio: false, locked: false }
    // The page reloaded into the worker battle, so the mission's click can no longer lock the mouse.
    expect(showsEntryLockOverlay({ ...unlocked, workerBattle: true })).toBe(false)
    expect(showsEntryLockOverlay({ ...unlocked, workerBattle: false })).toBe(true)
  })
})
