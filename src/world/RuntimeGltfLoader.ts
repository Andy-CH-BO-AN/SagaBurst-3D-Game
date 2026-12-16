import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { publicAssetUrl } from '../assets/publicAssetUrl'

/** The repository's single Basis transcoder (Three's bundled build), shipped beside the horse package. */
export const BASIS_TRANSCODER_PATH = 'models/mounts/v1/horse/basis/'

/** `primitive.extras` key written by tools/decimate-shield-lod2.mjs; GLTFLoader copies it to geometry.userData. */
export const AUTHORED_LOD2_EXTRA = 'sagaburstLod2'

let detectionRenderer: THREE.WebGLRenderer | undefined
let sharedKtx2: SharedKtx2Loader | undefined
let skipKtx2Textures = false

/** Undrawn simulation workers skip GPU KTX2 transcoding and return a 4x4 placeholder texture. */
export function setSkipKtx2Textures(skip: boolean): void {
  skipKtx2Textures = skip
}

/** Renderers created by scenes register here; transcode targets follow the first one's GPU formats. */
export function registerTextureRenderer(renderer: THREE.WebGLRenderer): void {
  detectionRenderer ??= renderer
}

/** Detects GPU formats on first KTX2 texture load, never on construction, so building a loader
 * (including in logic tests) needs no WebGL context. */
class SharedKtx2Loader extends KTX2Loader {
  private detected = false

  private ensureDetected(): void {
    if (this.detected) return
    let renderer = detectionRenderer, temporary = false
    if (!renderer) { renderer = new THREE.WebGLRenderer(); temporary = true }
    this.detectSupport(renderer)
    if (temporary) { renderer.dispose(); renderer.forceContextLoss() }
    this.detected = true
  }

  override load(...args: Parameters<KTX2Loader['load']>): ReturnType<KTX2Loader['load']> {
    if (skipKtx2Textures) {
      const placeholder = new THREE.CompressedTexture([{ data: new Uint8Array(16), width: 4, height: 4 }], 4, 4)
      args[1]?.(placeholder)
      return
    }
    this.ensureDetected()
    return super.load(...args)
  }
}

/** The shared KTX2 loader, also for external `.ktx2` maps (horse packages). */
export function sharedKtx2Loader(): KTX2Loader {
  return ktx2Loader()
}

function ktx2Loader(): SharedKtx2Loader {
  sharedKtx2 ??= new SharedKtx2Loader().setTranscoderPath(publicAssetUrl(BASIS_TRANSCODER_PATH)) as SharedKtx2Loader
  return sharedKtx2
}

/** GLTF loader for every published runtime GLB: KHR_texture_basisu (KTX2) and EXT_meshopt_compression. */
export function createRuntimeGltfLoader(manager?: THREE.LoadingManager): GLTFLoader {
  return new RuntimeGltfLoader(manager).setKTX2Loader(ktx2Loader()).setMeshoptDecoder(MeshoptDecoder)
}

class RuntimeGltfLoader extends GLTFLoader {
  override parse(...[data, path, onLoad, onError]: Parameters<GLTFLoader['parse']>): void {
    super.parse(data, path, gltf => {
      const finish = (): void => { releaseModelFile(gltf); onLoad(gltf) }
      const embedded = embeddedLod2Accessors(gltf)
      if (!embedded.length) { finish(); return }
      // The parser caches accessors, so `resolveAuthoredLod2` still finds these once the file is gone.
      Promise.all(embedded.map(index => gltf.parser.getDependency('accessor', index))).then(finish)
        .catch(error => { if (onError) onError(error); else console.error(error) })
    }, onError)
  }
}

/** Index lists that no mesh uses yet: GLTFLoader only reads the accessors its meshes point at. */
function embeddedLod2Accessors(gltf: GLTF): number[] {
  const meshes = (gltf.parser.json as { meshes?: { primitives: { extras?: Record<string, { indices?: unknown } | undefined> }[] }[] }).meshes ?? []
  return meshes.flatMap(mesh => mesh.primitives.map(primitive => primitive.extras?.[AUTHORED_LOD2_EXTRA]?.indices))
    .filter((index): index is number => typeof index === 'number')
}

/**
 * A loaded template keeps its parser (its texture list is read later), and the parser keeps the whole file
 * plus every slice cut from it. Meshes, clips and textures already own what they need by then.
 */
function releaseModelFile(gltf: GLTF): void {
  const { extensions, cache, json } = gltf.parser as unknown as {
    extensions: Record<string, { body?: ArrayBuffer | null } | undefined>
    cache: { remove(key: string): void }
    json: { buffers?: unknown[]; bufferViews?: unknown[] }
  }
  const binary = extensions.KHR_binary_glTF
  if (binary) binary.body = null
  json.buffers?.forEach((_, index) => cache.remove(`buffer:${index}`))
  json.bufferViews?.forEach((_, index) => cache.remove(`bufferView:${index}`))
}
