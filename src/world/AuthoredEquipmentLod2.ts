import * as THREE from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { equipmentLod2Proxy, equipmentShadowUntil } from './EquipmentVisualLODController'

/** `primitive.extras` key written by tools/decimate-shield-lod2.mjs; GLTFLoader copies it to geometry.userData. */
const EXTRA_KEY = 'sagaburstLod2'
const lod2ByGeometry = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()

/**
 * Resolves the far-view (LOD2) index lists embedded in a loaded GLB. Each becomes a shared geometry
 * that reuses the template's own vertex attributes, so clones keep their materials and textures.
 */
export async function resolveAuthoredLod2(gltf: GLTF): Promise<void> {
  const parser = (gltf as Partial<GLTF>).parser
  if (!parser || !gltf.scene) return
  const jobs: Promise<void>[] = []
  gltf.scene.traverse(object => {
    const geometry = (object as THREE.Mesh).isMesh ? (object as THREE.Mesh).geometry : undefined
    const record = geometry?.userData?.[EXTRA_KEY] as { indices?: unknown } | undefined
    if (!geometry || typeof record?.indices !== 'number' || lod2ByGeometry.has(geometry)) return
    jobs.push(parser.getDependency('accessor', record.indices).then((index: THREE.BufferAttribute) => {
      if (lod2ByGeometry.has(geometry)) return
      const lod2 = new THREE.BufferGeometry()
      for (const [name, attribute] of Object.entries(geometry.attributes)) lod2.setAttribute(name, attribute)
      lod2.setIndex(index)
      if (!geometry.boundingSphere) geometry.computeBoundingSphere()
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      lod2.boundingSphere = geometry.boundingSphere!.clone()
      lod2.boundingBox = geometry.boundingBox!.clone()
      lod2.name = `${geometry.name || 'equipment'}:lod2`
      lod2ByGeometry.set(geometry, lod2)
    }))
  })
  await Promise.all(jobs)
}

const relative = new THREE.Matrix4()

/**
 * Adds one LOD2-only proxy per authored far-view geometry found under `model`, placed in `pivot`
 * space with the part's own material. Returns how many were added (0 = caller keeps its fallback).
 */
export function addAuthoredLod2Proxies(model: THREE.Object3D, pivot: THREE.Object3D): number {
  const proxies: THREE.Mesh[] = []
  model.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh || Array.isArray(mesh.material)) return
    const lod2 = lod2ByGeometry.get(mesh.geometry)
    if (!lod2) return
    relative.identity()
    for (let node: THREE.Object3D | null = mesh; node && node !== pivot; node = node.parent) {
      node.updateMatrix()
      relative.premultiply(node.matrix)
    }
    const proxy = equipmentLod2Proxy(equipmentShadowUntil(new THREE.Mesh(lod2, mesh.material), -1))
    proxy.name = `${mesh.name || 'equipment'}-lod2`
    relative.decompose(proxy.position, proxy.quaternion, proxy.scale)
    proxies.push(proxy)
  })
  for (const proxy of proxies) pivot.add(proxy)
  return proxies.length
}
