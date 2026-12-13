import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { publicAssetUrl } from '../assets/publicAssetUrl'
import { XONGKORO, XONGKORO_VISUAL } from '../movement/XongkoroConfig'
import { WingbeatPhaseTracker } from '../audio/WingbeatPhase'
import { loadXongkoroRenderBounds, xongkoroMeshLocalSphere, type XongkoroRenderBounds, type XongkoroBoundsDiagnostics } from './XongkoroRenderBounds'
import { bindBattlefieldAllegianceRim, type AllegianceRimAttitude } from '../rendering/AllegianceRimLight'
import { buildEagleGroundPose, captureEaglePose, eagleFootVertices, EAGLE_GROUND_BONES, type EagleBonePose } from './XongkoroGroundPose'

const BASE = publicAssetUrl('models/mounts/v2/xongkoro')
const SOCKETS = ['socket_rider_standing', 'socket_attack_head', 'socket_attack_claw_left', 'socket_attack_claw_right'] as const
const LOD_DISTANCES = XONGKORO_VISUAL.lodDistances
const WING_BONES = ['L', 'R'].flatMap(side => ['01', '02', '03', '04', '05', '06'].map(part => `BN_Wing_${side}_${part}`))

export interface XongkoroVisualState {
  flying: boolean
  sprinting: boolean
  attackWeight: number
  dead: boolean
  /** Origin height above the terrain/support plane supplied by the caller; omitted means full flap. */
  groundClearance?: number
}

/** Source-derived eagle. Shared render resources; private skeleton, mixer and pose state. */
export class XongkoroVisual {
  private static template: GLTF | null = null
  private static loading: Promise<void> | null = null
  private static renderBounds: XongkoroRenderBounds | null = null
  static renderBoundsDiagnostics: XongkoroBoundsDiagnostics = { enabled: false, reason: 'not loaded', loadMilliseconds: 0, verificationMilliseconds: 0 }
  static get ready(): boolean { return this.template !== null }

  static preload(): Promise<void> {
    this.loading ??= this.load().catch(error => { this.loading = null; throw error })
    return this.loading
  }

  private static async load(): Promise<void> {
    const response = await fetch(`${BASE}/manifest.json`, { cache: 'no-cache' })
    if (!response.ok) throw new Error(`Cannot load xongkoro manifest (${response.status})`)
    const manifest = await response.json()
    if (manifest.id !== 'xongkoro' || manifest.status !== 'ready' || manifest.forward !== '+Z'
      || manifest.bodyLengthMeters !== 10 || !manifest.source?.license || manifest.file !== 'xongkoro.glb') {
      throw new Error('xongkoro source, scale or asset contract is invalid')
    }
    const assetResponse = await fetch(`${BASE}/${manifest.file}`)
    if (!assetResponse.ok) throw new Error(`Cannot load xongkoro model (${assetResponse.status})`)
    const asset = await assetResponse.arrayBuffer()
    const boundsLoading = loadXongkoroRenderBounds(manifest.renderBounds === 'render-bounds.json' ? `${BASE}/render-bounds.json` : null, asset, manifest.renderBoundsSha256)
    const template = await new GLTFLoader().parseAsync(asset, `${BASE}/`)
    for (const name of [...SOCKETS, ...[0, 1, 2].map(index => `eagle_body_lod${index}`), 'Bip01_Neck', 'Bip01_Head', ...EAGLE_GROUND_BONES, ...WING_BONES]) {
      if (!template.scene.getObjectByName(name)) throw new Error(`xongkoro is missing ${name}`)
    }
    if (!(template.scene.getObjectByName('eagle_body_lod0') instanceof THREE.SkinnedMesh)
      || template.scene.getObjectByName('socket_rider_standing')?.parent?.name !== 'Bip01_Spine1'
      || !template.animations.some(clip => clip.name === 'fly')) throw new Error('xongkoro rig or flight animation is invalid')
    eagleFootVertices(template.scene.getObjectByName('eagle_body_lod0') as THREE.SkinnedMesh)
    template.scene.traverse(object => {
      if (object instanceof THREE.Mesh) { object.castShadow = true; object.receiveShadow = true; object.frustumCulled = false }
    })
    const loadedBounds = await boundsLoading
    const meshes: THREE.Mesh[] = []
    template.scene.traverse(object => { if (object instanceof THREE.Mesh) meshes.push(object) })
    const inventoryMatches = loadedBounds.bounds !== null && meshes.length === loadedBounds.bounds.meshes.length
      && loadedBounds.bounds.meshes.every(envelope => meshes.some(mesh => mesh.name === envelope.name && mesh instanceof THREE.SkinnedMesh
        && mesh.bindMode === THREE.AttachedBindMode && mesh.geometry.getAttribute('position').count === envelope.vertices
        && (mesh.geometry.index?.count ?? 0) === envelope.triangles * 3))
    this.renderBounds = inventoryMatches ? loadedBounds.bounds : null
    this.renderBoundsDiagnostics = loadedBounds.diagnostics
    if (loadedBounds.bounds && !inventoryMatches) {
      this.renderBoundsDiagnostics = { ...loadedBounds.diagnostics, enabled: false, reason: 'render mesh inventory changed' }
      console.warn('[xongkoro] conservative render culling disabled: render mesh inventory changed')
    }
    this.template = template
  }

  readonly root: THREE.Group
  readonly lod = new THREE.LOD()
  readonly standingSocket: THREE.Object3D
  readonly torsoSocket: THREE.Object3D
  readonly headAttackSocket: THREE.Object3D
  readonly leftClawAttackSocket: THREE.Object3D
  readonly rightClawAttackSocket: THREE.Object3D
  readonly skeleton: THREE.Skeleton
  readonly mixer: THREE.AnimationMixer
  private readonly flight: THREE.AnimationAction
  private readonly neck: THREE.Object3D
  private readonly head: THREE.Object3D
  private readonly thighs: THREE.Object3D[]
  private readonly saved: EagleBonePose[]
  private readonly groundPose: EagleBonePose[]
  private readonly wingReference: EagleBonePose[]
  private readonly body: THREE.SkinnedMesh
  private readonly footVertices: number[]
  private readonly inverseRoot = new THREE.Matrix4()
  private groundWeight = 0
  private flapWeight = 1
  private readonly wingbeatPhase = new WingbeatPhaseTracker()
  private flapping = false
  get wingbeatSequence(): number { return this.wingbeatPhase.sequence }
  get isFlapping(): boolean { return this.flapping }
  private posed = false
  private heldPose: 'grounded' | 'dead' | null = null
  private disposed = false
  private allegianceRimSync: (() => void) | null = null
  private readonly worldPosition = new THREE.Vector3()
  private readonly offset = new THREE.Vector3()
  private readonly rootRotation = new THREE.Quaternion()
  private readonly worldRotation = new THREE.Quaternion()
  private readonly inverseParent = new THREE.Quaternion()
  private readonly rotation = new THREE.Quaternion()
  private readonly axis = new THREE.Vector3()

  constructor() {
    const template = XongkoroVisual.template
    if (!template) throw new Error('xongkoro assets were not preloaded')
    this.root = cloneSkeleton(template.scene) as THREE.Group
    this.root.name = 'xongkoro-mount-v2'
    const body = this.root.getObjectByName('eagle_body_lod0') as THREE.SkinnedMesh
    this.body = body
    this.skeleton = body.skeleton
    this.root.updateMatrixWorld(true)
    for (const [index, distance] of LOD_DISTANCES.entries()) {
      const mesh = this.root.getObjectByName(`eagle_body_lod${index}`) as THREE.SkinnedMesh
      if (mesh.skeleton !== this.skeleton) mesh.bind(this.skeleton, mesh.bindMatrix)
      // Safe fallback until a verified envelope is assigned after LOD attachment.
      mesh.frustumCulled = false
      this.lod.attach(mesh)
      this.lod.addLevel(mesh, distance, .1)
      mesh.visible = index === 0
    }
    this.lod.name = 'xongkoro-lod'
    this.root.add(this.lod)
    this.root.updateMatrixWorld(true)
    for (const envelope of XongkoroVisual.renderBounds?.meshes ?? []) {
      const mesh = this.root.getObjectByName(envelope.name) as THREE.SkinnedMesh
      // r167 Frustum.intersectsObject reads SkinnedMesh.boundingSphere and
      // transforms it by mesh.matrixWorld for each main/shadow camera. Attached
      // skinning uses inverse(mesh.matrixWorld), so convert the root envelope
      // after attach; geometry and its bind-pose bounds remain shared/untouched.
      const rootToMesh = new THREE.Matrix4().copy(mesh.matrixWorld).invert().multiply(this.root.matrixWorld)
      mesh.boundingSphere = xongkoroMeshLocalSphere(envelope, rootToMesh)
      mesh.frustumCulled = true
    }
    this.standingSocket = this.root.getObjectByName(SOCKETS[0])!
    this.torsoSocket = this.root.getObjectByName('Bip01_Pelvis')!
    this.headAttackSocket = this.root.getObjectByName(SOCKETS[1])!
    this.leftClawAttackSocket = this.root.getObjectByName(SOCKETS[2])!
    this.rightClawAttackSocket = this.root.getObjectByName(SOCKETS[3])!
    this.neck = this.root.getObjectByName('Bip01_Neck')!
    this.head = this.root.getObjectByName('Bip01_Head')!
    this.thighs = ['Bip01_L_Thigh', 'Bip01_R_Thigh'].map(name => this.root.getObjectByName(name)!)
    this.mixer = new THREE.AnimationMixer(this.root)
    this.flight = this.mixer.clipAction(template.animations.find(clip => clip.name === 'fly')!)
    this.flight.play()
    this.mixer.update(0)
    this.root.updateMatrixWorld(true)
    this.saved = captureEaglePose(this.skeleton)
    const feet = eagleFootVertices(body)
    this.footVertices = feet.flat()
    this.groundPose = buildEagleGroundPose(this.root, body, feet)
    this.wingReference = this.groundPose.filter(pose => WING_BONES.includes(pose.node.name))
  }

  /** Friend-or-foe rim on every eagle LOD, visible across the whole battlefield. */
  bindAllegianceRim(attitude: () => AllegianceRimAttitude): void {
    this.allegianceRimSync = bindBattlefieldAllegianceRim(this.lod.levels.map(level => level.object as THREE.SkinnedMesh), attitude)
  }

  setCameraDistance(distance: number): void {
    const level = distance >= LOD_DISTANCES[2] ? 2 : distance >= LOD_DISTANCES[1] ? 1 : 0
    for (const [index, entry] of this.lod.levels.entries()) entry.object.visible = index === level
  }

  private restorePose(): void {
    if (!this.posed) return
    for (const saved of this.saved) { saved.node.position.copy(saved.position); saved.node.quaternion.copy(saved.quaternion) }
    this.posed = false
  }

  private extend(node: THREE.Object3D, forward: number): void {
    node.getWorldPosition(this.worldPosition)
    this.offset.set(0, 0, forward).applyQuaternion(this.rootRotation)
    this.worldPosition.add(this.offset)
    node.parent!.worldToLocal(this.worldPosition)
    node.position.copy(this.worldPosition)
    node.updateWorldMatrix(false, true)
  }

  private rotate(node: THREE.Object3D, angle: number): void {
    node.getWorldQuaternion(this.worldRotation)
    node.parent!.getWorldQuaternion(this.inverseParent).invert()
    this.rotation.setFromAxisAngle(this.axis, angle)
    node.quaternion.copy(this.inverseParent).multiply(this.rotation).multiply(this.worldRotation)
    node.updateWorldMatrix(false, true)
  }

  private supportTransitionFeet(): void {
    // During the brief pose blend, joint rotation traces an arc below either
    // endpoint. Keep that arc above support using cached foot vertices only;
    // steady flight/standing never scans vertices or rescales the model.
    this.inverseRoot.copy(this.root.matrixWorld).invert()
    let lowest = 0
    for (const index of this.footVertices) {
      this.body.getVertexPosition(index, this.worldPosition).applyMatrix4(this.body.matrixWorld).applyMatrix4(this.inverseRoot)
      lowest = Math.min(lowest, this.worldPosition.y)
    }
    if (lowest >= 0) return
    this.torsoSocket.getWorldPosition(this.worldPosition)
    this.root.getWorldQuaternion(this.rootRotation)
    this.offset.set(0, -lowest, 0).applyQuaternion(this.rootRotation)
    this.worldPosition.add(this.offset)
    this.torsoSocket.position.copy(this.torsoSocket.parent!.worldToLocal(this.worldPosition))
  }

  /** Physics supplies the attack envelope; LOD never owns its time or contacts. */
  update(dt: number, state: XongkoroVisualState): void {
    if (this.disposed || !Number.isFinite(dt) || dt < 0) return
    this.allegianceRimSync?.()
    // Death holds the current flight/standing base and cancels only attack.
    // Corpse physics still owns descent, support and cleanup.
    if (!state.dead) {
      const target = state.flying ? 0 : 1
      const step = dt / XONGKORO_VISUAL.groundTransitionSeconds
      this.groundWeight = dt === 0 ? target : THREE.MathUtils.clamp(target, this.groundWeight - step, this.groundWeight + step)
      this.root.getWorldQuaternion(this.rootRotation)
      this.offset.set(0, 1, 0).applyQuaternion(this.rootRotation)
      const tilt = Math.sqrt(Math.max(0, 1 - this.offset.y * this.offset.y))
      const clearance = (state.groundClearance ?? Infinity) - tilt * XONGKORO.wingClearance
      this.flapWeight = Number.isNaN(clearance) ? 1 : THREE.MathUtils.smoothstep(clearance, XONGKORO_VISUAL.flapClearanceStart, XONGKORO_VISUAL.flapClearanceFull)
    }
    const weight = state.dead ? 0 : THREE.MathUtils.clamp(state.attackWeight, 0, 1)
    const heldPose = state.dead ? 'dead' : this.groundWeight === 1 && weight === 0 ? 'grounded' : null
    this.flight.paused = this.groundWeight === 1 || state.dead
    this.flight.setEffectiveTimeScale(state.sprinting ? XONGKORO_VISUAL.sprintFlapRate : 1)
    // Paused flight plus an unchanged local pose needs no mixer or pose rebuild.
    // Parent/root motion still propagates during corpse descent and repositioning;
    // update(0) deliberately forces initialization and restore callers to resample.
    if (dt > 0 && heldPose !== null && this.heldPose === heldPose) {
      this.root.updateWorldMatrix(true, true)
      return
    }
    this.restorePose()
    this.mixer.update(dt)
    this.flapping = state.flying && !state.dead
      && this.flapWeight > XONGKORO_VISUAL.minimumAudibleFlapWeight
      && this.groundWeight < XONGKORO_VISUAL.maximumAudibleGroundWeight
    this.wingbeatPhase.sample(this.flight.time / this.flight.getClip().duration, this.flapping)
    if (this.groundWeight > 0 || weight > 0 || this.flapWeight < 1) {
      for (const saved of this.saved) { saved.position.copy(saved.node.position); saved.quaternion.copy(saved.node.quaternion) }
      this.posed = true
    }
    // Near support, keep the source spread-wing reference and gradually allow
    // its full downstroke as clearance grows. Legs retain their own blend.
    if (this.flapWeight < 1) for (const pose of this.wingReference) {
      pose.node.position.lerp(pose.position, 1 - this.flapWeight)
      pose.node.quaternion.slerp(pose.quaternion, 1 - this.flapWeight)
    }
    if (this.groundWeight > 0) {
      for (const pose of this.groundPose) {
        pose.node.position.lerp(pose.position, this.groundWeight)
        pose.node.quaternion.slerp(pose.quaternion, this.groundWeight)
      }
      if (this.groundWeight < 1) {
        this.root.updateWorldMatrix(true, true)
        this.supportTransitionFeet()
      }
    }
    if (weight > 0) {
      this.root.getWorldQuaternion(this.rootRotation)
      this.axis.set(1, 0, 0).applyQuaternion(this.rootRotation)
      this.extend(this.neck, XONGKORO_VISUAL.attackNeckExtension * weight)
      this.extend(this.head, XONGKORO_VISUAL.attackHeadExtension * weight)
      this.rotate(this.neck, XONGKORO_VISUAL.attackNeckPitch * weight)
      for (const thigh of this.thighs) this.rotate(thigh, XONGKORO_VISUAL.attackClawPitch * weight)
    }
    this.root.updateWorldMatrix(true, true)
    this.heldPose = heldPose
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.restorePose()
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.root)
    // SkeletonUtils cloned this skeleton for this instance; all LODs use it.
    this.skeleton.dispose()
    this.root.removeFromParent()
    // Geometry, material and textures remain owned by the shared template.
  }
}
