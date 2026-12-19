import * as THREE from 'three'
import type { CharacterFaction } from './CharacterVisuals'
import { DamageableObstacle, DAMAGEABLE_OBSTACLE_HP } from './DamageableObstacle'
import { getTerrainHeight, removeObstacleData, type ObstacleData } from './Terrain'

const BARRIER_HEIGHT = 1.9
/** Each laid-out caltrop segment breaks into this many independently destructible pieces. */
export const CALTROP_PIECES_PER_SEGMENT = 3
let beamGeometry: THREE.BoxGeometry | undefined
let railGeometry: THREE.BoxGeometry | undefined
let material: THREE.MeshStandardMaterial | undefined

export interface CaltropWorldRect { minX: number; maxX: number; minZ: number; maxZ: number }

/** Split one segment along its long axis into equal, touching pieces so a destroyed piece opens a local hole. */
export function splitCaltropRect(rect: CaltropWorldRect, pieces = CALTROP_PIECES_PER_SEGMENT): CaltropWorldRect[] {
  const alongZ = rect.maxZ - rect.minZ > rect.maxX - rect.minX
  const [start, end] = alongZ ? [rect.minZ, rect.maxZ] : [rect.minX, rect.maxX], width = (end - start) / pieces
  return Array.from({ length: pieces }, (_, i) => {
    const min = start + width * i, max = i === pieces - 1 ? end : start + width * (i + 1)
    return alongZ ? { ...rect, minZ: min, maxZ: max } : { ...rect, minX: min, maxX: max }
  })
}

/**
 * Join a destructible piece to the shared collision/navigation and hit-mesh lists. Destruction
 * removes exactly this piece's obstacle (bumping the topology revision so A* reroutes through the
 * new opening) and its hit meshes; shared geometry/material stay alive for the other pieces.
 */
export function registerCaltropPiece(box: THREE.Box3, damageable: DamageableObstacle,
  collections: { obstacles: ObstacleData[]; obstacleMeshes: THREE.Object3D[] }): ObstacleData {
  const obstacle: ObstacleData = { box, isBarricade: false, damageable }
  collections.obstacles.push(obstacle)
  collections.obstacleMeshes.push(...damageable.hitMeshes)
  damageable.onDestroyed(() => {
    removeObstacleData(collections.obstacles, obstacle)
    for (const mesh of damageable.hitMeshes) {
      const index = collections.obstacleMeshes.indexOf(mesh)
      if (index >= 0) collections.obstacleMeshes.splice(index, 1)
    }
  })
  return obstacle
}

/**
 * Scattered caltrop (chevaux-de-frise) segments with crossed-beam visuals laid along each rect's long
 * axis. Each box joins the shared obstacle list, so A* and body collision route actors through the
 * planned gaps. With `destructible`, every segment becomes `pieces` independently destructible pieces
 * owned by `ownerFaction`; hostile arrows or melee break a piece open and the shared obstacle (and
 * optional hit-mesh) lists drop it. Without it the segments stay permanent.
 */
export function createCaltropBarrier(scene: THREE.Object3D, rects: readonly CaltropWorldRect[], obstacles: ObstacleData[],
  destructible?: { ownerFaction: CharacterFaction; obstacleMeshes?: THREE.Object3D[]; pieces?: number }): { root: THREE.Group; damageables: DamageableObstacle[] } {
  beamGeometry ??= new THREE.BoxGeometry(.16, BARRIER_HEIGHT * 1.25, .16)
  railGeometry ??= new THREE.BoxGeometry(1, .14, .14)
  material ??= new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: .9, metalness: 0 })
  const root = new THREE.Group(); root.name = 'caltrop-barrier'
  scene.add(root)
  const damageables: DamageableObstacle[] = []
  let pieceIndex = 0
  for (const segment of rects) for (const rect of destructible ? splitCaltropRect(segment, destructible.pieces) : [segment]) {
    const centerX = (rect.minX + rect.maxX) / 2, centerZ = (rect.minZ + rect.maxZ) / 2
    const ground = getTerrainHeight(centerX, centerZ)
    const alongZ = rect.maxZ - rect.minZ > rect.maxX - rect.minX
    const piece = new THREE.Group(); piece.name = `caltrop-piece-${pieceIndex++}`
    const length = alongZ ? rect.maxZ - rect.minZ : rect.maxX - rect.minX, count = Math.max(2, Math.round(length / 1.4))
    const start = alongZ ? rect.minZ : rect.minX
    for (let i = 0; i < count; i++) {
      const along = start + length / count * (i + .5)
      const x = alongZ ? centerX : along, z = alongZ ? along : centerZ, y = getTerrainHeight(x, z)
      for (const tilt of [Math.PI / 4, -Math.PI / 4]) {
        const beam = new THREE.Mesh(beamGeometry, material)
        // Beams cross in the barrier's own vertical plane, facing the approach.
        beam.position.set(x, y + BARRIER_HEIGHT / 2, z); if (alongZ) beam.rotation.x = tilt; else beam.rotation.z = tilt; beam.castShadow = true
        piece.add(beam)
      }
    }
    const rail = new THREE.Mesh(railGeometry, material)
    rail.scale.x = length; if (alongZ) rail.rotation.y = Math.PI / 2
    rail.position.set(centerX, ground + BARRIER_HEIGHT * .55, centerZ); rail.castShadow = true
    piece.add(rail)
    root.add(piece)
    const box = new THREE.Box3(new THREE.Vector3(rect.minX, ground - 1, rect.minZ), new THREE.Vector3(rect.maxX, ground + BARRIER_HEIGHT, rect.maxZ))
    if (!destructible) { obstacles.push({ box, isBarricade: false }); continue }
    const damageable = new DamageableObstacle({ kind: 'chevaux_de_frise', maxHp: DAMAGEABLE_OBSTACLE_HP.chevaux_de_frise,
      root: piece, hitMeshes: [...piece.children], ownerFaction: destructible.ownerFaction })
    registerCaltropPiece(box, damageable, { obstacles, obstacleMeshes: destructible.obstacleMeshes ?? [] })
    damageables.push(damageable)
  }
  return { root, damageables }
}
