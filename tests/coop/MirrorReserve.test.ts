import { describe, expect, it } from 'vitest'
import { MirrorReserve } from '../../src/coop/MirrorReserve'

interface Spawn { id: number; x: number }

/** Each body costs one tick of the clock, so `build(n)` builds at most n more. */
function reserve() {
  let clock = 0
  const placed: Array<{ id: number; x: number }> = [], disposed: number[] = []
  const bodies = new MirrorReserve<Spawn, { id: number; dispose(): void }>(
    ({ id }) => { clock++; return { id, dispose: () => { disposed.push(id) } } },
    (body, _announced, arrived) => { placed.push({ id: body.id, x: arrived.x }) },
    () => clock)
  return { bodies, placed, disposed, build: (count: number) => bodies.build(clock + count) }
}

describe('Announced guest bodies', () => {
  it('places arrivals, built or not, before building the bodies still waiting', () => {
    const { bodies, placed, build } = reserve()
    bodies.announce([1, 2, 3].map(id => ({ id, x: 0 })))
    expect(build(1)).toBe(false)
    expect(bodies.arrive({ id: 1, x: 10 })).toBe(true)
    expect(bodies.arrive({ id: 3, x: 30 })).toBe(true)
    expect(build(1)).toBe(false)
    expect(placed).toEqual([{ id: 1, x: 10 }, { id: 3, x: 30 }])
    // Never announced, or already placed: the caller owns it.
    expect(bodies.arrive({ id: 9, x: 0 })).toBe(false)
    expect(bodies.arrive({ id: 1, x: 0 })).toBe(false)
  })

  it('releases bodies that never arrived and shows none that was dropped', () => {
    const { bodies, placed, disposed, build } = reserve()
    bodies.announce([1, 2, 3].map(id => ({ id, x: 0 })))
    build(2)
    bodies.arrive({ id: 3, x: 0 })
    bodies.drop(3)
    bodies.drop(1)
    expect(build(5)).toBe(true)
    expect(disposed).toEqual([1])
    bodies.dispose()
    expect(disposed).toEqual([1, 2])
    expect(placed).toEqual([])
  })
})
