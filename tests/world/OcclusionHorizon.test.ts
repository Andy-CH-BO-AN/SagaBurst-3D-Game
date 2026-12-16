import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { OcclusionHorizon } from '../../src/world/OcclusionHorizon'

const box = (minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number) =>
  new Box3(new Vector3(minX, minY, minZ), new Vector3(maxX, maxY, maxZ))
const looking = (eye: Vector3, ...boxes: Box3[]) => {
  const horizon = new OcclusionHorizon()
  horizon.setBlockers(boxes)
  horizon.look(eye)
  return (x: number, y: number, z: number) => horizon.hides(new Vector3(x, y, z), 1, 2)
}

describe('OcclusionHorizon', () => {
  it('hides only bodies the wall covers completely, never one showing over, beside, in front of or under it', () => {
    const wall = box(-30, -1, 40, 30, 8, 42)
    const hidden = looking(new Vector3(0, 3, 0), wall)
    expect(hidden(0, 0, 60)).toBe(true)
    expect(hidden(0, 0, 30)).toBe(false)
    expect(hidden(0, 0, -60)).toBe(false)
    expect(hidden(0, 12, 60)).toBe(false)
    // Half of him is past the end of the wall.
    expect(hidden(45, 0, 60)).toBe(false)
    expect(looking(new Vector3(0, 30, 0), wall)(0, 0, 100)).toBe(false)
    expect(looking(new Vector3(0, 3, 0), box(-30, 4, 40, 30, 8, 42))(0, 0, 60)).toBe(false)
  })

  it('closes the seam between two pieces of one wall but keeps a doorway open, and forgets a wall that is gone', () => {
    const left = box(-30, -1, 40, 0, 8, 42), eye = new Vector3(0, 3, 0)
    expect(looking(eye, left, box(0, -1, 40, 30, 8, 42))(0, 0, 60)).toBe(true)
    expect(looking(eye, left, box(3, -1, 40, 30, 8, 42))(1.5, 0, 60)).toBe(false)
    const horizon = new OcclusionHorizon(), body = new Vector3(-15, 0, 60)
    horizon.setBlockers([left]); horizon.look(eye)
    expect(horizon.hides(body, 1, 2)).toBe(true)
    horizon.setBlockers([]); horizon.look(eye)
    expect(horizon.hides(body, 1, 2)).toBe(false)
  })
})
