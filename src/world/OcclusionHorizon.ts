import type { Box3, Vector3 } from 'three'

const BINS = 720
const BIN_ANGLE = Math.PI * 2 / BINS
const RING_SIZE = 6
const RINGS = 80
/** Occluders count slightly smaller than they are, so a body at the very edge stays visible. */
const EDGE_INSET = .15
const MIN_HEIGHT = 3
const MIN_WIDTH = 2
/** Two boxes of one wall may stand this far apart and still close the view between them. */
const SEAM = .06

interface Blocker { minX: number; maxX: number; minZ: number; maxZ: number; base: number; top: number }

/**
 * What solid, ground-standing boxes hide from one eye point. For every direction and distance ring it
 * keeps the steepest sight line the boxes in front still block, so asking about one body is a table
 * lookup. Every rounding goes toward "visible": a hidden answer means the whole body is covered.
 */
export class OcclusionHorizon {
  private blockers: Blocker[] = []
  /** Highest blocked slope per direction, for bodies beyond each distance ring. */
  private readonly slopes = new Float32Array(BINS * RINGS).fill(-Infinity)
  private eyeX = 0
  private eyeY = 0
  private eyeZ = 0

  /** Boxes must be opaque and reach the ground; rebuilt only when the buildings change. */
  setBlockers(boxes: Iterable<Box3>): void {
    const solid: Blocker[] = []
    for (const { min, max } of boxes) {
      if (max.y - min.y < MIN_HEIGHT || Math.max(max.x - min.x, max.z - min.z) < MIN_WIDTH) continue
      solid.push({ minX: min.x, maxX: max.x, minZ: min.z, maxZ: max.z, base: min.y, top: max.y })
    }
    // A body seen across the seam of two wall pieces is covered by neither alone.
    const joined: Blocker[] = []
    for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i], b = solid[j]
      const alongX = same(a.minZ, b.minZ) && same(a.maxZ, b.maxZ) && (same(a.maxX, b.minX) || same(b.maxX, a.minX))
      const alongZ = same(a.minX, b.minX) && same(a.maxX, b.maxX) && (same(a.maxZ, b.minZ) || same(b.maxZ, a.minZ))
      if (!alongX && !alongZ) continue
      joined.push({ minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minZ: Math.min(a.minZ, b.minZ), maxZ: Math.max(a.maxZ, b.maxZ),
        base: Math.max(a.base, b.base), top: Math.min(a.top, b.top) })
    }
    this.blockers = [...solid, ...joined]
  }

  look(eye: Vector3): void {
    this.eyeX = eye.x; this.eyeY = eye.y; this.eyeZ = eye.z
    this.slopes.fill(-Infinity)
    for (const blocker of this.blockers) this.cast(blocker)
    for (let bin = 0; bin < BINS; bin++) {
      const row = bin * RINGS
      for (let ring = 1; ring < RINGS; ring++) if (this.slopes[row + ring - 1] > this.slopes[row + ring]) this.slopes[row + ring] = this.slopes[row + ring - 1]
    }
  }

  /** Whether everything within `radius` of the body's axis, from the ground to `height`, is covered. */
  hides(position: Vector3, radius: number, height: number): boolean {
    const dx = position.x - this.eyeX, dz = position.z - this.eyeZ, distance = Math.hypot(dx, dz)
    const near = distance - radius
    const ring = Math.min(RINGS - 1, Math.floor(near / RING_SIZE))
    if (ring < 0) return false
    const rise = position.y + height - this.eyeY
    const slope = rise / (rise > 0 ? near : distance + radius)
    const angle = Math.atan2(dz, dx), spread = Math.asin(Math.min(1, radius / distance))
    const last = Math.floor((angle + spread) / BIN_ANGLE)
    for (let bin = Math.floor((angle - spread) / BIN_ANGLE); bin <= last; bin++) {
      if (this.slopes[wrap(bin) * RINGS + ring] < slope) return false
    }
    return true
  }

  private cast(blocker: Blocker): void {
    const x0 = blocker.minX + EDGE_INSET - this.eyeX, x1 = blocker.maxX - EDGE_INSET - this.eyeX
    const z0 = blocker.minZ + EDGE_INSET - this.eyeZ, z1 = blocker.maxZ - EDGE_INSET - this.eyeZ
    // Inside or over its footprint there is no "behind"; a raised bottom leaves a gap to look under.
    if (x0 <= 0 && x1 >= 0 && z0 <= 0 && z1 >= 0 || blocker.base > this.eyeY) return
    const far = Math.max(Math.hypot(x0, z0), Math.hypot(x0, z1), Math.hypot(x1, z0), Math.hypot(x1, z1))
    const ring = Math.ceil(far / RING_SIZE)
    if (ring >= RINGS) return
    const nearX = x0 > 0 ? x0 : x1 < 0 ? -x1 : 0, nearZ = z0 > 0 ? z0 : z1 < 0 ? -z1 : 0
    const rise = blocker.top - this.eyeY
    const slope = rise / (rise > 0 ? far : Math.max(.01, Math.hypot(nearX, nearZ)))
    const center = Math.atan2((z0 + z1) / 2, (x0 + x1) / 2)
    let low = 0, high = 0
    for (let corner = 0; corner < 4; corner++) {
      const offset = turn(Math.atan2(corner & 1 ? z1 : z0, corner & 2 ? x1 : x0) - center)
      if (offset < low) low = offset
      if (offset > high) high = offset
    }
    // Only directions the box covers from edge to edge.
    const last = Math.floor((center + high) / BIN_ANGLE) - 1
    for (let bin = Math.ceil((center + low) / BIN_ANGLE); bin <= last; bin++) {
      const at = wrap(bin) * RINGS + ring
      if (slope > this.slopes[at]) this.slopes[at] = slope
    }
  }
}

const same = (a: number, b: number): boolean => Math.abs(a - b) < SEAM
const wrap = (bin: number): number => ((bin % BINS) + BINS) % BINS
const turn = (angle: number): number => angle > Math.PI ? angle - Math.PI * 2 : angle < -Math.PI ? angle + Math.PI * 2 : angle
