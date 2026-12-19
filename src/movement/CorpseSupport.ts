import * as THREE from 'three'
import { obstacleTopologyRevision } from '../world/ObstacleTopology'
import { getTerrainHeight } from '../world/Terrain'
import type { FallingRider } from './FallingRider'

/** Feet this close to the heightmap already rest on the terrain itself. */
const TERRAIN_REST_EPSILON = .05
const NO_VELOCITY = new THREE.Vector3()

/**
 * A resting corpse keeps its height until the obstacle topology beneath it
 * changes, such as a destroyed siege ramp or a removed walkway. A corpse above
 * the terrain then drops through the same `FallingRider` as a living body; one
 * that still lies on a surface lands again on the fall's first substep.
 */
export class CorpseSupportWatch {
  private obstacles: object | null = null
  private revision = 0

  /** Begins `fall` when the corpse may have lost support; returns whether it did. */
  check(feet: THREE.Vector3, obstacles: object, fall: Pick<FallingRider, 'active' | 'begin'>,
    groundHeight: (x: number, z: number) => number = getTerrainHeight): boolean {
    if (fall.active) return false
    const revision = obstacleTopologyRevision(obstacles)
    if (this.obstacles === obstacles && this.revision === revision) return false
    this.obstacles = obstacles
    this.revision = revision
    if (feet.y <= groundHeight(feet.x, feet.z) + TERRAIN_REST_EPSILON) return false
    fall.begin(feet, NO_VELOCITY)
    return true
  }

  /** A revived or restored actor re-checks its next corpse from scratch. */
  reset(): void { this.obstacles = null }
}
