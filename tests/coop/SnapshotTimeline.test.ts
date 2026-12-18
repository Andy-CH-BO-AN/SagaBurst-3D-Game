import { expect, it } from 'vitest'
import { FrameTrack, SnapshotClock } from '../../src/coop/SnapshotTimeline'

it('a soldier walking through irregular Worker snapshots moves evenly at the Worker pace, never standing still or stepping back', () => {
  const clock = new SnapshotClock()
  const track = new FrameTrack<{ x: number; z: number }>()
  // A crowded Worker step takes 70–130 ms of real time and sends one snapshot per 50 ms of host time (0.5x).
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  let host = 0, arrival = 0, last = Number.NaN
  const steps: number[] = []
  for (let frame = 0; frame < 400; frame++) {
    const now = frame * 16
    while (arrival <= now) {
      host += .05
      if (clock.receive(host, arrival)) track.push({ x: host * 4, z: 0 }, host)
      arrival += 70 + random() * 60
    }
    const span = track.bracket(clock.advance(.016, now), 10)!
    const x = span.from.x + (span.to.x - span.from.x) * span.t
    if (frame >= 100) steps.push(x - last)
    last = x
  }
  const mean = steps.reduce((a, b) => a + b, 0) / steps.length
  expect(clock.rate).toBeGreaterThan(.4)
  expect(clock.rate).toBeLessThan(.6)
  expect(mean).toBeCloseTo(4 * .016 * clock.rate, 2)
  expect(Math.min(...steps)).toBeGreaterThan(mean * .5)
  expect(Math.max(...steps)).toBeLessThan(mean * 1.5)
})

it('a teleport shows the new spot at once, and a host clock that starts over starts the mirrors over', () => {
  const track = new FrameTrack<{ x: number; z: number }>()
  track.push({ x: 0, z: 0 }, 1)
  track.push({ x: 40, z: 0 }, 1.05)
  expect(track.bracket(1.02, 10)).toMatchObject({ to: { x: 40 }, t: 0 })

  const clock = new SnapshotClock()
  clock.receive(30, 0)
  clock.receive(30.05, 50)
  clock.advance(.016, 60)
  expect(clock.receive(.05, 100)).toBe(true)
  expect(clock.latest).toBe(.05)
  expect(clock.shown).toBeLessThan(.05)
  track.push({ x: 1, z: 0 }, .05)
  expect(track.bracket(0, 10)).toMatchObject({ from: { x: 1 }, to: { x: 1 } })
})
