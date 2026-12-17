import { afterEach, describe, expect, it, vi } from 'vitest'
import { CareerSkillSaveScheduler } from '../../src/career/CareerSkillSaveScheduler'

function setup() {
  vi.useFakeTimers()
  const state = { saves: 0, notices: 0, accept: true }
  const scheduler = new CareerSkillSaveScheduler({
    save: () => { state.saves++; return state.accept },
    onSaveFailed: () => { state.notices++ },
  })
  return { state, scheduler }
}

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

describe('CareerSkillSaveScheduler', () => {

  it('flush cancels the pending timer and saves once; a rejected save reports, stays dirty, and retries', () => {
    const { state, scheduler } = setup()
    scheduler.markDirty(); scheduler.schedule()
    vi.advanceTimersByTime(599)
    expect(scheduler.flush()).toBe(true)
    scheduler.markDirty() // new XP after the flush: the stale 600ms timer must not save it
    vi.advanceTimersByTime(5000)
    expect(state.saves).toBe(1)
    expect(scheduler.flush()).toBe(true)
    expect(state.saves).toBe(2)

    state.accept = false
    scheduler.markDirty()
    expect(scheduler.flush()).toBe(false)
    expect(state).toMatchObject({ saves: 3, notices: 1 })
    expect(scheduler.dirty).toBe(true)
    state.accept = true
    expect(scheduler.flush()).toBe(true)
    expect(state).toMatchObject({ saves: 4, notices: 1 })
    expect(scheduler.flush()).toBe(true) // nothing dirty: no further write
    expect(state.saves).toBe(4)
  })
})
