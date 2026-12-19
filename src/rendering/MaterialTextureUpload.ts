import * as THREE from 'three'

/**
 * Uploads every material texture under `root`, hidden objects included.
 *
 * `renderer.compile` builds programs but leaves texture uploads to the first
 * draw. Hidden LOD0 levels and LOD0-only equipment would otherwise upload their
 * (compressed) maps on the frame an actor first comes within LOD0 range.
 * Already uploaded textures are skipped through `uploaded`.
 */
export function uploadMaterialTextures(renderer: THREE.WebGLRenderer, root: THREE.Object3D, uploaded: Set<THREE.Texture>): void {
  root.traverse(object => {
    const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
    if (!material) return
    if (Array.isArray(material)) for (const entry of material) uploadMaterial(renderer, entry, uploaded)
    else uploadMaterial(renderer, material, uploaded)
  })
}

function uploadMaterial(renderer: THREE.WebGLRenderer, material: THREE.Material, uploaded: Set<THREE.Texture>): void {
  for (const value of Object.values(material)) {
    if (!(value instanceof THREE.Texture) || uploaded.has(value)) continue
    uploaded.add(value)
    // Render-target textures are owned by their target, and empty textures have nothing to upload.
    if ((value as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture || !value.image) continue
    renderer.initTexture(value)
  }
}
