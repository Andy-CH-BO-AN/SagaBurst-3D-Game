import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { CorpseSupportWatch } from '../../src/movement/CorpseSupport'
import { FallingRider } from '../../src/movement/FallingRider'
import { removeObstacleData, type ObstacleData } from '../../src/world/Terrain'

const ground = () => 0

function siegeDeck(y: number): ObstacleData {
  return {
    isBarricade: false,
    box: new THREE.Box3(new THREE.Vector3(-2, y - .35, 0), new THREE.Vector3(2, y, 10)),
    walkSurface: { startX: 0, startZ: 0, startY: y, topY: y, dirX: 0, dirZ: 1, length: 10, landing: 0, halfWidth: 2, mounted: true },
  }
}

/** One corpse frame: re-check support, then advance any fall it started. */
function settle(watch: CorpseSupportWatch, fall: FallingRider, feet: THREE.Vector3, obstacles: ObstacleData[]): void {
  watch.check(feet, obstacles, fall, ground)
  for (let i = 0; i < 30 && fall.active; i++) fall.update(feet, .1, obstacles, 500, ground)
}

describe('corpse support', () => {
  it('keeps a corpse on a standing deck and drops it to the terrain once the deck is removed', () => {
    const deck = siegeDeck(8), obstacles = [deck]
    const watch = new CorpseSupportWatch(), fall = new FallingRider({ radius: 1, height: 1 })
    const feet = new THREE.Vector3(0, 8, 5)

    settle(watch, fall, feet, obstacles)
    expect(feet.toArray()).toEqual([0, 8, 5])
    expect(fall.active).toBe(false)

    removeObstacleData(obstacles, deck)
    settle(watch, fall, feet, obstacles)
    expect(feet.toArray()).toEqual([0, 0, 5])
    expect(watch.check(feet, obstacles, fall, ground)).toBe(false)
  })
})
