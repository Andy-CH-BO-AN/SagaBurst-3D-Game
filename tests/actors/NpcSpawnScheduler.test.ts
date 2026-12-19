import { describe, expect, it, vi } from 'vitest'
import { NpcSpawnScheduler, trackNpcSpawn } from '../../src/world/NpcSpawnScheduler'

describe('shared render-frame NPC budget', () => {

  it('enqueues pure jobs, deduplicates actor identity, spends one frame budget per RAF timestamp', () => {
    const scheduler = new NpcSpawnScheduler(0), create = vi.fn(), batch = scheduler.batch()
    expect(batch.enqueue('a', create)).toBe(true)
    expect(batch.enqueue('a', create)).toBe(false)
    batch.enqueue('b', create); batch.seal()
    expect(create).not.toHaveBeenCalled()
    scheduler.tick(16); scheduler.tick(16); scheduler.tick(16)
    expect(create).toHaveBeenCalledTimes(1)
    expect(batch.actors.get('a')).toBe('spawned'); expect(batch.pending).toBe(1)
    scheduler.tick(32)
    expect(create).toHaveBeenCalledTimes(2); expect(batch.ready).toBe(true)
    expect(batch.enqueue('c', create)).toBe(false)
    // A frame keeps going until its budget is spent (always at least one actor); loading frames spend longer.
    let clock = 0
    const timed = new NpcSpawnScheduler(6, 24, () => clock), cost = vi.fn(() => { clock += 2.5 }), many = timed.batch()
    for (let i = 0; i < 20; i++) many.enqueue(`m${i}`, cost)
    many.seal()
    timed.tick(16); expect(cost).toHaveBeenCalledTimes(3)
    timed.tick(16); expect(cost).toHaveBeenCalledTimes(3)
    timed.tick(32, 24); expect(cost).toHaveBeenCalledTimes(13)
    const slow = new NpcSpawnScheduler(6, 24, () => clock), heavy = vi.fn(() => { clock += 50 }), one = slow.batch()
    one.enqueue('a', heavy); one.enqueue('b', heavy); one.seal()
    slow.tick(16); expect(heavy).toHaveBeenCalledOnce()
  })

  it('cancels old owners without readiness, and rolls back a failed NPC and mount before another owner runs next frame', async () => {
    const scheduler = new NpcSpawnScheduler(), create = vi.fn()
    const old = scheduler.batch(), next = scheduler.batch()
    old.enqueue('old', create); old.seal(); old.cancel()
    next.enqueue('next', create); next.seal()
    scheduler.tick(16)
    expect(create).toHaveBeenCalledOnce(); expect(old.status).toBe('cancelled')
    expect(old.pending).toBe(0); expect(old.ready).toBe(false); expect(next.ready).toBe(true)
    await expect(scheduler.wait(old)).rejects.toThrow('cancelled')

    const cleanup = vi.fn(), error = new Error('binding failed')
    const npc = { dispose: vi.fn() }, mount = { dispose: vi.fn() }, bad = scheduler.batch(cleanup), good = scheduler.batch()
    bad.enqueue('broken-rider', () => { trackNpcSpawn(npc); trackNpcSpawn(mount); throw error })
    const skipped = vi.fn(); bad.enqueue('never', skipped); bad.seal()
    const survivor = vi.fn(); good.enqueue('other', survivor); good.seal()
    scheduler.tick(32); scheduler.tick(32)
    expect(npc.dispose).toHaveBeenCalledOnce(); expect(mount.dispose).toHaveBeenCalledOnce()
    expect(cleanup).toHaveBeenCalledOnce(); expect(bad.status).toBe('failed'); expect(bad.pending).toBe(0)
    expect(skipped).not.toHaveBeenCalled(); expect(survivor).not.toHaveBeenCalled()
    await expect(scheduler.wait(bad)).rejects.toBe(error)
    scheduler.tick(48); expect(survivor).toHaveBeenCalledOnce()
  })

  it('drives real loading RAFs, reports completed counts and does not double-consume the handoff frame', async () => {
    const scheduler = new NpcSpawnScheduler(0, 0), callbacks: FrameRequestCallback[] = [], calls = vi.fn(), progress = vi.fn()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { callbacks.push(cb); return callbacks.length })
    try {
      const batch = scheduler.batch(); batch.enqueue('a', calls); batch.enqueue('b', calls); batch.seal()
      const loaded = scheduler.wait(batch, progress)
      expect(calls).not.toHaveBeenCalled()
      callbacks.shift()!(16); await Promise.resolve()
      expect(progress).toHaveBeenLastCalledWith(1, 2)
      callbacks.shift()!(32); await loaded
      expect(progress).toHaveBeenLastCalledWith(2, 2)
      const gameplay = scheduler.batch(); gameplay.enqueue('c', calls); gameplay.seal()
      scheduler.tick(32); expect(calls).toHaveBeenCalledTimes(2)
      scheduler.tick(48); expect(calls).toHaveBeenCalledTimes(3)
    } finally { vi.unstubAllGlobals() }
  })
})
