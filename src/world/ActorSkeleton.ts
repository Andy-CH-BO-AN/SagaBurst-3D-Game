import * as THREE from 'three'

const composed = new THREE.Matrix4()

/**
 * A bone or empty node for a body that exists thousands of times. Three's own spend about 1.8 KB each, mostly
 * on fields only drawn objects use, and a full siege holds over half a million per heap. This keeps the
 * transform and hierarchy; the Euler and the local matrix exist only once someone asks for them, and
 * drawing-only fields are shared by all of them.
 *
 * It stays a `THREE.Bone`, `Group` or `Object3D` to `instanceof`, animation, skinning and scene traversal.
 * `.clone()` yields a plain one.
 */
class ActorNode {
  name: string
  parent: THREE.Object3D | null = null
  children: THREE.Object3D[] = []
  position: THREE.Vector3
  quaternion: THREE.Quaternion
  scale: THREE.Vector3
  matrixWorld: THREE.Matrix4
  matrixWorldNeedsUpdate = false
  visible: boolean
  userData: Record<string, unknown>
  private euler: THREE.Euler | null = null
  private local: THREE.Matrix4 | null = null

  constructor(source: THREE.Object3D) {
    const { position: p, quaternion: q, scale: s } = source
    this.name = source.name
    this.position = new THREE.Vector3(p.x, p.y, p.z)
    this.quaternion = new THREE.Quaternion(q.x, q.y, q.z, q.w)
    this.scale = new THREE.Vector3(s.x, s.y, s.z)
    this.matrixWorld = new THREE.Matrix4().copy(source.matrixWorld)
    this.visible = source.visible
    this.userData = { ...source.userData }
  }

  /** Read afresh from the quaternion every time, so it is never stale; writing it still turns the node. */
  get rotation(): THREE.Euler {
    if (!this.euler) {
      const euler = this.euler = new THREE.Euler()
      euler._onChange(() => { this.quaternion.setFromEuler(euler, false) })
    }
    return this.euler.setFromQuaternion(this.quaternion, undefined, false)
  }

  get matrix(): THREE.Matrix4 {
    return this.local ??= new THREE.Matrix4().compose(this.position, this.quaternion, this.scale)
  }

  updateMatrix(): void {
    this.local?.compose(this.position, this.quaternion, this.scale)
    this.matrixWorldNeedsUpdate = true
  }

  private placeInWorld(): void {
    const node = this as unknown as THREE.Object3D
    let local = this.local
    if (!local) local = node.matrixAutoUpdate ? composed.compose(this.position, this.quaternion, this.scale) : this.matrix
    if (this.parent) this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, local)
    else this.matrixWorld.copy(local)
  }

  updateMatrixWorld(force?: boolean): void {
    const node = this as unknown as THREE.Object3D
    if (node.matrixAutoUpdate) this.updateMatrix()
    if (this.matrixWorldNeedsUpdate || force) {
      if (node.matrixWorldAutoUpdate) this.placeInWorld()
      this.matrixWorldNeedsUpdate = false
      force = true
    }
    const children = this.children
    for (let i = 0, l = children.length; i < l; i++) children[i].updateMatrixWorld(force)
  }

  updateWorldMatrix(updateParents: boolean, updateChildren: boolean): void {
    const node = this as unknown as THREE.Object3D
    if (updateParents) this.parent?.updateWorldMatrix(true, false)
    if (node.matrixAutoUpdate) this.updateMatrix()
    if (node.matrixWorldAutoUpdate) this.placeInWorld()
    if (updateChildren) for (let i = 0, l = this.children.length; i < l; i++) this.children[i].updateWorldMatrix(false, true)
  }
}

const SHARED_FIELDS = {
  isObject3D: true, id: -1, uuid: 'actor-node',
  up: THREE.Object3D.DEFAULT_UP, modelViewMatrix: new THREE.Matrix4(), normalMatrix: new THREE.Matrix3(), layers: new THREE.Layers(),
  matrixAutoUpdate: true, matrixWorldAutoUpdate: true, castShadow: false, receiveShadow: false, frustumCulled: true, renderOrder: 0, animations: [],
}

function compactNode<T extends THREE.Object3D>(Plain: new () => T, marks: Record<string, unknown>): new (source: T) => T {
  const Compact = class extends ActorNode {}
  const inherited: PropertyDescriptorMap = { ...Object.getOwnPropertyDescriptors(ActorNode.prototype) }
  for (const [key, value] of Object.entries({ ...SHARED_FIELDS, ...marks, constructor: Plain })) inherited[key] = { value, writable: true, configurable: true, enumerable: false }
  Object.defineProperties(Compact.prototype, inherited)
  Object.setPrototypeOf(Compact.prototype, Plain.prototype as object)
  return Compact as unknown as new (source: T) => T
}

const CompactBone = compactNode(THREE.Bone, { isBone: true, type: 'Bone', isActorBone: true })
const CompactGroup = compactNode(THREE.Group, { isGroup: true, type: 'Group' })
const CompactObject = compactNode(THREE.Object3D, { type: 'Object3D' })

export const isActorBone = (object: THREE.Object3D): boolean => (object as { isActorBone?: boolean }).isActorBone === true

function copyNode(node: THREE.Object3D): THREE.Object3D {
  if (node.constructor === THREE.Bone) return new CompactBone(node as THREE.Bone)
  if (node.constructor === THREE.Group) return new CompactGroup(node as THREE.Group)
  return node.constructor === THREE.Object3D ? new CompactObject(node) : node.clone(false)
}

/** SkeletonUtils.clone for a body kept in large numbers: the same model and skeletons, with compact nodes. */
export function cloneActorModel<T extends THREE.Object3D>(source: T): T {
  const copies = new Map<THREE.Object3D, THREE.Object3D>()
  const skins: [THREE.SkinnedMesh, THREE.SkinnedMesh][] = []
  const copy = (node: THREE.Object3D): THREE.Object3D => {
    const clone = copyNode(node)
    copies.set(node, clone)
    if ((node as THREE.SkinnedMesh).isSkinnedMesh) skins.push([node as THREE.SkinnedMesh, clone as THREE.SkinnedMesh])
    for (const child of node.children) clone.add(copy(child))
    return clone
  }
  const root = copy(source)
  for (const [from, to] of skins) {
    const skeleton = from.skeleton.clone()
    skeleton.bones = from.skeleton.bones.map(bone => copies.get(bone) as THREE.Bone)
    to.bind(skeleton, to.bindMatrix.copy(from.bindMatrix))
  }
  return root as T
}

const parsedTracks = new Map<string, ReturnType<typeof THREE.PropertyBinding.parseTrackName>>()
const parseTrackName = THREE.PropertyBinding.parseTrackName

/** Every body binds the same few hundred track names, and Three keeps a parsed copy of each in every binding. */
export function shareParsedTrackNames(): void {
  THREE.PropertyBinding.parseTrackName = name => {
    let parsed = parsedTracks.get(name)
    if (!parsed) parsedTracks.set(name, parsed = parseTrackName(name))
    return parsed
  }
}
