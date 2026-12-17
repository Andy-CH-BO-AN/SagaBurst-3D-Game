import * as THREE from 'three'

/** A settled, walking, standing, or ranged-firing soldier on foot this far from the camera is drawn from a shared pose. */
export const FAR_CROWD_DISTANCE = 40
/** He keeps the shared pose until this close, so a body on the border does not flip every frame. */
export const FAR_CROWD_RETURN_DISTANCE = 36
/** Shared poses per second of a locomotion clip; far bodies are sampled at 4 Hz or less anyway. */
const POSES_PER_SECOND = 8
const MAX_POSES_PER_CLIP = 16
/** New poses recorded in one frame; the rest keep drawing themselves and record on a later sample. */
const CAPTURES_PER_FRAME = 24
const INITIAL_INSTANCES = 128
const INITIAL_ROWS = 64
const MAX_ROWS = 4096
/** Batched equipment proxies live on this layer (Lod2EquipmentBatcher's source layer). */
const BATCHED_LAYER_MASK = (1 << 31) >>> 0

interface BodyPart { readonly pool: BodyPool; readonly placed: THREE.Matrix4; readonly row: number }
interface GearPart { readonly proxy: THREE.Mesh; readonly placed: THREE.Matrix4 }

/** One soldier's drawn body and equipment at one moment of a clip, relative to his visual root. */
export interface FarCrowdPose {
  readonly owner: FarCrowd
  readonly bodies: readonly BodyPart[]
  readonly gear: readonly GearPart[]
}

/** What a soldier's animation exposes to the crowd. */
export interface FarCrowdAnimation {
  /** Scene-owned shared poses; assigned by the crowd itself. */
  crowd?: FarCrowd
  /** What is drawn on this body besides its pose; null keeps it out of the crowd. */
  crowdLook?: () => string | null
  /** The shared pose standing in for this body, if any. */
  readonly sharedPose: FarCrowdPose | null
  /** The pose just evaluated on this body is not shared yet. */
  missingPoseKey: string | null
}

export interface FarCrowdActor {
  readonly group: THREE.Object3D
  readonly farCrowdVisual?: THREE.Object3D
  readonly farCrowdAnimation?: FarCrowdAnimation | null
  /** Hides or returns the soldier's own meshes. */
  setFarCrowdDrawn?(drawn: boolean): void
}

/** Which shared pose of a looping clip `seconds` falls on. */
export function farCrowdPoseIndex(seconds: number, duration: number): number {
  const count = Math.max(1, Math.min(MAX_POSES_PER_CLIP, Math.ceil(duration * POSES_PER_SECOND)))
  return Math.min(count - 1, Math.floor(seconds / duration * count))
}

const visualWorld = new THREE.Matrix4()
const inverseVisual = new THREE.Matrix4()
const instance = new THREE.Matrix4()

/** Bone matrices of every shared pose for skeletons of one size, one texture row each. */
class PosePalette {
  readonly skeleton: { boneTexture: THREE.DataTexture; update(): void }
  private data: Float32Array<ArrayBuffer>
  private rows = INITIAL_ROWS
  private used = 0

  constructor(private readonly bones: number) {
    this.data = new Float32Array(bones * 16 * this.rows)
    this.skeleton = { boneTexture: this.texture(), update() {} }
  }

  private texture(): THREE.DataTexture {
    const texture = new THREE.DataTexture(this.data, this.bones * 4, this.rows, THREE.RGBAFormat, THREE.FloatType)
    texture.needsUpdate = true
    return texture
  }

  get full(): boolean { return this.used >= MAX_ROWS }

  add(matrices: Float32Array): number {
    if (this.used >= this.rows) {
      this.rows *= 2
      const data = new Float32Array(this.bones * 16 * this.rows)
      data.set(this.data)
      this.data = data
      this.skeleton.boneTexture.dispose()
      this.skeleton.boneTexture = this.texture()
    }
    this.data.set(matrices.subarray(0, this.bones * 16), this.used * this.bones * 16)
    this.skeleton.boneTexture.needsUpdate = true
    return this.used++
  }

  dispose(): void { this.skeleton.boneTexture.dispose() }
}

/** The source body material reading its bones from the instance's palette row. */
function crowdMaterial(source: THREE.Material): THREE.Material {
  const material = source.clone()
  material.name = `${source.name}|far-crowd`
  const sourceKey = source.customProgramCacheKey()
  const pars = THREE.ShaderChunk.skinning_pars_vertex
    .replace('uniform mat4 bindMatrix;', 'attribute float crowdRow;\nuniform mat4 bindMatrix;')
    .replace('int y = j / size;', 'int y = j / size + int( crowdRow + .5 );')
  material.onBeforeCompile = (shader, renderer) => {
    source.onBeforeCompile.call(material, shader, renderer)
    shader.vertexShader = shader.vertexShader.replace('#include <skinning_pars_vertex>', pars)
  }
  material.customProgramCacheKey = () => `${sourceKey}|far-crowd-v1`
  return material
}

/** Every drawn instance of one body mesh (geometry, material and morph shape), in any pose. */
class BodyPool {
  count = 0
  private capacity = INITIAL_INSTANCES
  private mesh: THREE.InstancedMesh
  private rows: THREE.InstancedBufferAttribute
  private readonly material: THREE.Material

  constructor(private readonly root: THREE.Object3D, private readonly source: THREE.SkinnedMesh, private readonly palette: PosePalette) {
    this.material = crowdMaterial(source.material as THREE.Material)
    this.rows = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity), 1)
    this.mesh = this.build()
  }

  private build(): THREE.InstancedMesh {
    const { source } = this
    // Shares every vertex buffer with the source; only the instance rows are its own.
    const geometry = new THREE.BufferGeometry()
    geometry.name = source.geometry.name
    geometry.setIndex(source.geometry.index)
    for (const [name, attribute] of Object.entries(source.geometry.attributes)) geometry.setAttribute(name, attribute)
    geometry.morphAttributes = source.geometry.morphAttributes
    geometry.morphTargetsRelative = source.geometry.morphTargetsRelative
    geometry.drawRange = { ...source.geometry.drawRange }
    this.rows = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity), 1)
    this.rows.setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute('crowdRow', this.rows)
    const mesh = new THREE.InstancedMesh(geometry, this.material, this.capacity)
    mesh.name = `far-crowd-${source.name}`
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.frustumCulled = false
    mesh.castShadow = false
    mesh.receiveShadow = source.receiveShadow
    mesh.renderOrder = source.renderOrder
    mesh.raycast = () => {}
    if (source.morphTargetInfluences) mesh.morphTargetInfluences = [...source.morphTargetInfluences]
    // The renderer skins any mesh that carries these; the palette stands in for a live skeleton.
    Object.assign(mesh, { isSkinnedMesh: true, skeleton: this.palette.skeleton,
      bindMatrix: source.bindMatrix.clone(), bindMatrixInverse: source.bindMatrixInverse.clone() })
    mesh.count = 0
    mesh.visible = false
    this.root.add(mesh)
    return mesh
  }

  private release(mesh: THREE.InstancedMesh): void {
    this.root.remove(mesh)
    // Disposing a geometry frees every buffer it lists: let go of the ones the source still draws with.
    const { geometry } = mesh
    geometry.setIndex(null)
    for (const name of Object.keys(geometry.attributes)) if (name !== 'crowdRow') geometry.deleteAttribute(name)
    geometry.morphAttributes = {}
    geometry.dispose()
    mesh.dispose()
  }

  push(world: THREE.Matrix4, row: number): void {
    if (this.count >= this.capacity) {
      const previous = this.mesh, rows = this.rows
      this.capacity *= 2
      this.mesh = this.build()
      this.mesh.instanceMatrix.array.set(previous.instanceMatrix.array)
      this.rows.array.set(rows.array)
      this.release(previous)
    }
    world.toArray(this.mesh.instanceMatrix.array, this.count * 16)
    this.rows.array[this.count++] = row
  }

  flush(): void {
    this.mesh.count = this.count
    this.mesh.visible = this.count > 0
    if (this.count === 0) return
    this.mesh.instanceMatrix.needsUpdate = true
    this.rows.needsUpdate = true
  }

  dispose(): void {
    this.release(this.mesh)
    this.material.dispose()
  }
}

/**
 * Draws far soldiers who only walk or stand as instances of a few shared poses. The first soldier of a
 * look (body, equipment, shield pose) to reach a moment of a clip is posed as usual and his drawn result
 * is recorded; everyone else of that look at that moment is placed from the record, with no mixer, bone
 * or scene-graph work of his own. Presentation only: movement, AI and combat never read it.
 */
export class FarCrowd {
  enabled = true
  private readonly poses = new Map<string, FarCrowdPose | null>()
  private readonly palettes = new Map<number, PosePalette>()
  private readonly pools = new Map<string, BodyPool>()
  private readonly root = new THREE.Group()
  private captures = 0

  constructor(scene: THREE.Scene) {
    this.root.name = 'far-crowd'
    scene.add(this.root)
  }

  /** Undefined: not recorded yet. Null: this look cannot be shared. */
  pose(key: string): FarCrowdPose | null | undefined { return this.enabled ? this.poses.get(key) : null }

  /** Before the scene's matrix walk: shared soldiers' own meshes leave the scene, returning ones come back. */
  select(actors: readonly FarCrowdActor[]): void {
    this.captures = 0
    for (const pool of this.pools.values()) pool.count = 0
    for (const actor of actors) {
      const animation = actor.farCrowdAnimation
      if (!animation) continue
      animation.crowd = this
      actor.setFarCrowdDrawn?.(this.enabled && animation.sharedPose?.owner === this)
    }
  }

  /** After the matrix walk: places one soldier. False when he draws himself. */
  place(actor: FarCrowdActor, gear: (proxy: THREE.Mesh, world: THREE.Matrix4) => void): boolean {
    const pose = actor.farCrowdAnimation?.sharedPose
    if (!this.enabled || !pose || pose.owner !== this) return false
    const visual = actor.farCrowdVisual!
    visual.updateMatrix()
    visualWorld.multiplyMatrices(actor.group.matrixWorld, visual.matrix)
    for (const { pool, placed, row } of pose.bodies) pool.push(instance.multiplyMatrices(visualWorld, placed), row)
    for (const { proxy, placed } of pose.gear) gear(proxy, instance.multiplyMatrices(visualWorld, placed))
    return true
  }

  /** Records the pose a far soldier has just been given, from exactly what he is about to draw. */
  record(actor: FarCrowdActor): void {
    const animation = actor.farCrowdAnimation, key = animation?.missingPoseKey
    if (!this.enabled || !key || this.captures >= CAPTURES_PER_FRAME) return
    animation.missingPoseKey = null
    if (this.poses.has(key)) return
    this.captures++
    this.poses.set(key, this.capture(actor.farCrowdVisual!))
  }

  private capture(visual: THREE.Object3D): FarCrowdPose | null {
    const drawn = collectShareable(visual)
    if (!drawn) return null
    const { skinned, proxies } = drawn
    inverseVisual.copy(visual.matrixWorld).invert()
    const rows = new Map<THREE.Skeleton, number>()
    const bodies: BodyPart[] = []
    for (const mesh of skinned) {
      const { skeleton } = mesh
      const palette = this.palette(skeleton.bones.length)
      let row = rows.get(skeleton)
      if (row === undefined) {
        if (palette.full) return null
        skeleton.update()
        rows.set(skeleton, row = palette.add(skeleton.boneMatrices))
      }
      const pool = this.bodyPool(mesh, palette)
      bodies.push({ pool, row, placed: new THREE.Matrix4().multiplyMatrices(inverseVisual, mesh.matrixWorld) })
    }
    const gear = proxies.map(proxy => ({ proxy, placed: new THREE.Matrix4().multiplyMatrices(inverseVisual, proxy.matrixWorld) }))
    return { owner: this, bodies, gear }
  }

  private palette(bones: number): PosePalette {
    let palette = this.palettes.get(bones)
    if (!palette) this.palettes.set(bones, palette = new PosePalette(bones))
    return palette
  }

  private bodyPool(mesh: THREE.SkinnedMesh, palette: PosePalette): BodyPool {
    const poolKey = `${mesh.geometry.uuid}:${(mesh.material as THREE.Material).uuid}:${mesh.morphTargetInfluences?.join() ?? ''}`
    let pool = this.pools.get(poolKey)
    if (!pool) this.pools.set(poolKey, pool = new BodyPool(this.root, mesh, palette))
    return pool
  }

  /**
   * Loading screen only, with far soldiers showing their far level: builds the body pools their shared
   * poses would draw into and shows each with one instance, so the renderer compiles and uploads them
   * now instead of on the first gameplay frames. The next select() clears them.
   */
  warmPools(actors: readonly FarCrowdActor[]): void {
    if (!this.enabled) return
    for (const actor of actors) {
      if (!actor.farCrowdAnimation || !actor.farCrowdVisual) continue
      const drawn = collectShareable(actor.farCrowdVisual)
      if (!drawn) continue
      for (const mesh of drawn.skinned) {
        const pool = this.bodyPool(mesh, this.palette(mesh.skeleton.bones.length))
        // Row 0 of a fresh palette is all zeros: the warm instance collapses to nothing on screen.
        if (pool.count === 0) pool.push(mesh.matrixWorld, 0)
      }
    }
    this.flush()
  }

  /** Hides what warmPools showed. */
  endWarm(): void {
    for (const pool of this.pools.values()) pool.count = 0
    this.flush()
  }

  flush(): void { for (const pool of this.pools.values()) pool.flush() }

  dispose(): void {
    this.enabled = false
    for (const pool of this.pools.values()) pool.dispose()
    for (const palette of this.palettes.values()) palette.dispose()
    this.pools.clear(); this.palettes.clear(); this.poses.clear()
    this.root.removeFromParent()
  }
}

/** What a soldier draws, if all of it can be drawn from a shared pose: skinned bodies and batched gear. */
function collectShareable(visual: THREE.Object3D): { skinned: THREE.SkinnedMesh[]; proxies: THREE.Mesh[] } | null {
  const skinned: THREE.SkinnedMesh[] = [], proxies: THREE.Mesh[] = []
  const collect = (object: THREE.Object3D): boolean => object.children.every(child => {
    if (!child.visible) return true
    const mesh = child as THREE.SkinnedMesh
    if (mesh.isMesh) {
      if (Array.isArray(mesh.material)) return false
      if (mesh.isSkinnedMesh) {
        if (mesh.bindMode !== THREE.DetachedBindMode) return false
        skinned.push(mesh)
      } else if (mesh.layers.mask === BATCHED_LAYER_MASK) proxies.push(mesh)
      else return false
    } else if ((child as THREE.Sprite).isSprite || (child as THREE.Line).isLine || (child as THREE.Points).isPoints) return false
    return collect(child)
  })
  return collect(visual) && skinned.length > 0 ? { skinned, proxies } : null
}

const bodyLooks = new WeakMap<THREE.Object3D, string>()

/** The farthest body meshes of a humanoid root by resource: equal strings draw the same body. Null without levels. */
export function farBodyLook(body: THREE.Object3D): string | null {
  let look = bodyLooks.get(body)
  if (look === undefined) {
    const lod = body.children.find((child): child is THREE.LOD => child instanceof THREE.LOD)
    if (!lod) return null
    const parts: string[] = []
    lod.levels[lod.levels.length - 1]?.object.traverse(object => {
      const mesh = object as THREE.Mesh
      if (mesh.isMesh && !Array.isArray(mesh.material)) parts.push(`${mesh.geometry.id}:${mesh.material.id}:${mesh.visible ? 1 : 0}`)
    })
    bodyLooks.set(body, look = parts.join())
  }
  return look
}
