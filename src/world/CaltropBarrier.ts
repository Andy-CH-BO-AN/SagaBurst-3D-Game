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

/** Split one segment along X into equal, touching pieces so a destroyed piece opens a local hole. */
export function splitCaltropRect(rect: CaltropWorldRect, pieces = CALTROP_PIECES_PER_SEGMENT): CaltropWorldRect[] {
  const width = (rect.maxX - rect.minX) / pieces
  return Array.from({ length: pieces }, (_, i) => ({
    minX: rect.minX + width * i, maxX: i === pieces - 1 ? rect.maxX : rect.minX + width * (i + 1), minZ: rect.minZ, maxZ: rect.maxZ,
  }))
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
 * Scattered caltrop (chevaux-de-frise) segments with crossed-beam visuals. Each segment's box joins
 * the shared obstacle list, so A* and body collision route actors through the planned gaps.
 * With `destructible`, every segment is split into pieces owned by `ownerFaction`; hostile arrows or
 * melee break a piece open and the shared obstacle/hit-mesh lists drop it. Without it the segments
 * stay permanent (Town four-gate works keep their own siege contract).
 */
export function createCaltropBarrier(scene: THREE.Object3D, rects: readonly CaltropWorldRect[], obstacles: ObstacleData[],
  destructible?: { obstacleMeshes: THREE.Object3D[]; ownerFaction: CharacterFaction }): { root: THREE.Group; damageables: DamageableObstacle[] } {
  beamGeometry ??= new THREE.BoxGeometry(.16, BARRIER_HEIGHT * 1.25, .16)
  railGeometry ??= new THREE.BoxGeometry(1, .14, .14)
  material ??= new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: .9, metalness: 0 })
  const root = new THREE.Group(); root.name = 'veteran-caltrop-barrier'
  scene.add(root)
  const damageables: DamageableObstacle[] = []
  let pieceIndex = 0
  for (const segment of rects) for (const rect of destructible ? splitCaltropRect(segment) : [segment]) {
    const centerX = (rect.minX + rect.maxX) / 2, centerZ = (rect.minZ + rect.maxZ) / 2
    const ground = getTerrainHeight(centerX, centerZ)
    const piece = new THREE.Group(); piece.name = `veteran-caltrop-piece-${pieceIndex++}`
    const length = rect.maxX - rect.minX, count = Math.max(2, Math.round(length / 1.4))
    for (let i = 0; i < count; i++) {
      const x = rect.minX + length / count * (i + .5), y = getTerrainHeight(x, centerZ)
      for (const tilt of [Math.PI / 4, -Math.PI / 4]) {
        const beam = new THREE.Mesh(beamGeometry, material)
        beam.position.set(x, y + BARRIER_HEIGHT / 2, centerZ); beam.rotation.z = tilt; beam.castShadow = true
        piece.add(beam)
      }
    }
    const rail = new THREE.Mesh(railGeometry, material)
    rail.scale.x = length; rail.position.set(centerX, ground + BARRIER_HEIGHT * .55, centerZ); rail.castShadow = true
    piece.add(rail)
    root.add(piece)
    const box = new THREE.Box3(new THREE.Vector3(rect.minX, ground - 1, rect.minZ), new THREE.Vector3(rect.maxX, ground + BARRIER_HEIGHT, rect.maxZ))
    if (!destructible) { obstacles.push({ box, isBarricade: false }); continue }
    const damageable = new DamageableObstacle({ kind: 'chevaux_de_frise', maxHp: DAMAGEABLE_OBSTACLE_HP.chevaux_de_frise,
      root: piece, hitMeshes: [...piece.children], ownerFaction: destructible.ownerFaction })
    registerCaltropPiece(box, damageable, { obstacles, obstacleMeshes: destructible.obstacleMeshes })
    damageables.push(damageable)
  }
  return { root, damageables }
}
