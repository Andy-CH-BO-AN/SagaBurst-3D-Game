import { CHARACTER_LOD_DISTANCES, FarAnimationCadence, HUMANOID_ANIMATION_THROTTLE_DISTANCE, deferFarHumanoidPose, humanoidPoseInterval } from './CharacterLODPolicy'
import { SKIP_HIDDEN_MATRIX_SUBTREES } from './RenderExperiments'
import type { ArticulatedFingerPoses } from './FingerContactPolicy'
import { getOrdinarySoldierAssetId } from '../combat/OrdinarySoldierProfile'
import { prepareSeatSupport } from './SkinnedSeatContact'
import type { FittedHumanoidClothRig } from './FittedHumanoidCloth'
import { prepareAuthoredBowContacts } from './BowDrawHand'
import { configureMultiInfluenceSkinning, multiInfluenceSkinningPlugin } from './MultiInfluenceSkinning'
import { primeSkinnedTemplateBounds } from './SkinnedTemplateBounds'
import { stopBoneEulerSync } from './BoneEulerSync'
import { hideBoneOnlySubtrees } from './BoneRenderTraversal'
import { installCachedSkeletonUpdate } from './CachedSkeletonUpdate'
import { skipMatrixWorldWhenHidden } from './DeathFade'
import { FAR_CROWD_DISTANCE, FAR_CROWD_RETURN_DISTANCE, farCrowdPoseIndex, type FarCrowd, type FarCrowdPose } from './FarCrowd'
import { prepareSelectedHumanoidSource, type SelectedHumanoidSource } from './SelectedHumanoidSource'
import { shareSelectedLodPose, shareIdenticalSkinSkeletons, validateSelectedLodAnimations, optimizeSelectedAnimationClips } from './SelectedLodPose'
import { publicAssetUrl } from '../assets/publicAssetUrl'
import { civilianHumanoidAssetId } from './CivilianAppearance'
import { BANDIT_ASSET } from './BanditAsset'
import { CharacterEquipmentPose, type SwordCarryGripProfile, createEquipmentPoseState, type EquipmentPoseState } from './CharacterEquipmentPose'
import { InertialPoseTransition } from './InertialPoseTransition'
import { calibrateEquipmentFrames, calibrateLanceIdleAttachment, LANCE_RADIUS, type EquipmentGripFrames } from './EquipmentAttachmentContract'
import { prepareEquipmentHandShape } from './EquipmentHandShape'
import * as THREE from 'three'
import type { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { createRuntimeGltfLoader } from './RuntimeGltfLoader'
import { allegianceRimWarmupLevel, applyAllegianceRimWarmup } from '../rendering/AllegianceRimLight'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { cloneActorModel, shareParsedTrackNames } from './ActorSkeleton'
import { createEquipmentSocketProxies } from './HumanoidEquipmentSockets'
import { normalizeBowHandClips, prepareBowGripShape } from './CanonicalBowGripPose'
import type { HandGripFrame } from './BowAttachmentContract'
import { prepareBladeGrip } from './HumanoidBladeGrip'
import { prepareSwordHandShape } from './SwordHandShape'
import { MITTEN_MORPHS, prepareMittenHandShape } from './MittenHandShape'
import {
  AUDITED_ROMAN_LOD2_SHA256,
  consolidateGenericLod2,
  cullRomanLod2TinyDetails,
  consolidateRomanLod2,
  consolidateVikingCaptainLod2,
  isRomanLod2ConsolidationAssetAudited,
  isVikingCaptainLod2AssetAudited,
  tryCreateGenericLod2ConsolidationTemplate,
  tryCreateRomanLod2ConsolidationTemplate,
  tryCreateVikingCaptainLod2ConsolidationTemplate,
  VIKING_CAPTAIN_LOD2_CULLED_TINY_DETAIL_NAMES,
  type GenericLod2ConsolidationTemplate,
  type RomanLod2ConsolidationTemplate,
} from './HumanoidLod2Consolidation'
import { shouldRomanHumanoidCastShadow } from './RomanHumanoidShadowPolicy'
import type { SwordGripFrame } from './SwordAttachmentContract'
import type {
  ArmRig,
  CharacterFaction,
  CharacterRig,
  CharacterVisualConfig,
  CharacterVisualParts,
  HumanoidAnimationController,
  HumanoidAnimationPlayOptions,
  HumanoidAnimationState,
  HumanoidMeleeTiming,
  HumanoidPunchTiming,
  HumanoidSeekNextUpdate,
  LegRig,
} from './CharacterVisuals'

export interface HumanoidAnimationBinding {
  clip: HumanoidAnimationState
  source: 'Kevin Iglesias' | 'Quaternius' | 'tokeshi' | 'Meshy' | 'SagaBurst'
  sourceClip: string
  loop: boolean
  duration: number
  nominalSpeed?: number
  /** Runtime cycle only; the embedded clip and its source event times stay intact. */
  meleeCycleSeconds?: number
  /** Opt-in 2H axe blend length in the base action clock, not source clip time. */
  attackFadeInSeconds?: number
  /** Explicit opt-in for fixed-offset entry/exit blends on this 2H axe take. */
  attackTransition?: 'inertial'
  events?: Record<string, number>
  /** Clip-driven fists: which hand lands each `punchN` contact event. */
  punchHands?: ('left' | 'right')[]
}

export const HUMANOID_LOD_DISTANCES = CHARACTER_LOD_DISTANCES
export { HUMANOID_ANIMATION_THROTTLE_DISTANCE }

export interface HumanoidAssetManifest {
  schemaVersion: 1
  skeleton?: string
  id: string
  status: 'ready' | 'blocked'
  reason?: string
  blocker?: { code: string, message: string, resume?: string }
  attribution: string
  files: { lod0: string, lod1: string, lod2: string } | null
  /** Explicit opt-in for byte-exact buffer compression; images retain their own encoding. */
  bufferCompression?: 'EXT_meshopt_compression'
  metrics: {
    heightM: number
    shoulderWidthM: number
    neckLengthM: number
    triangles: { lod0: number, lod1: number, lod2: number }
    textures: { lod0: number, lod1: number, lod2: number }
  } | null
  selectedSource?: SelectedHumanoidSource
  /** Identical LOD bind spaces and clips share one actor-owned skeleton/mixer. */
  /** Complete source skin, padded to the existing four-set plugin contract. */
  skinInfluenceSets?: 4
  sharedLodPose?: boolean
  /** Preserve authored canonical finger channels when deriving mounted upper-body idle. */
  preserveMountedFingerTracks?: boolean
  /** Absolute target-bind finger poses; free hands and contact have separate owners. */
  articulatedFingerPoses?: ArticulatedFingerPoses
  /** Keep the equipped axe carry forward without changing the authored wrist. */
  forwardAxeCarry?: boolean
  clothRig?: FittedHumanoidClothRig
  /** Measured body-bearing patches; excludes hanging cloth from seated contact. */
  seatBearing?: { mesh: string; points: readonly (readonly number[])[] }
  boneMap?: string
  audit?: string
  handGripFrames?: {
    left?: {
      bowCalibration?: string
      palmContactCenter: [number, number, number]
      palmNormal: [number, number, number]
      thumbDir: number
      thumbDirection: [number, number, number]
      fingerDirection: [number, number, number]
      wristCenter: [number, number, number]
      fingerBase: number
      thumbBaseCenter: [number, number, number]
    }
  }
  swordGripFrames?: Record<'lod0' | 'lod1' | 'lod2', SwordGripFrame>
  /** Source pilum grip can face opposite to its sword grip. */
  rangedGripFrames?: Record<'lod0' | 'lod1' | 'lod2', SwordGripFrame>
  /** Optional authored shield handle, independent from the bow hand frame. */
  shieldGripFrames?: Record<'lod0' | 'lod1' | 'lod2', SwordGripFrame>
  /** Posed source hands already authored in the asset; do not apply faction morphs. */
  handShapeMode?: 'authored'
  /** Align authored finger grasp to the fixed production lance/mounted-sword shaft. */
  alignAuthoredCarryGrip?: boolean
  /** Asset-local anatomical grasp for a visible sword, on foot and mounted. */
  swordCarryGrips?: SwordCarryGripProfile[]
  /** Relaxed fitted left hand: thumb web follows character-forward. */
  relaxedLeftThumbForward?: boolean | 'including-lance'
  /** Generate grip morphs on each authored LOD without substituting LOD0 hand geometry. */
  preserveLodHandTopology?: boolean
  /** These clips already contain asset-specific equipment contact constraints. */
  bakedEquipmentActions?: string[]
  /** Authored standing bow pose turns the whole body; locomotion owns moving/mounted legs. */
  bowFullBodyStance?: boolean
  animations?: {
    embedded: HumanoidAnimationBinding[]
    runtimeGenerated: HumanoidAnimationState[]
    /** Small animation-only assets, sampled offline in each LOD's own bind frame. */
    supplemental?: Array<{
      file: string
      clip: HumanoidAnimationState
      duration: number
      lodClips: [string, string, string]
    }>
  }
}

interface LoadedGltfWithSha256 {
  gltf: GLTF
  sha256?: string
}

async function loadGltfWithSha256(loader: GLTFLoader, url: string, resourcePath: string): Promise<LoadedGltfWithSha256> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Cannot load humanoid asset ${url} (${response.status})`)
  const bytes = await response.arrayBuffer()
  const gltf = await loader.parseAsync(bytes, resourcePath)

  try {
    const subtle = globalThis.crypto?.subtle
    if (!subtle) {
      console.warn('Roman LOD2 consolidation disabled: SHA-256 is unavailable in this runtime')
      return { gltf }
    }
    const digest = await subtle.digest('SHA-256', bytes)
    const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    return { gltf, sha256 }
  } catch (error) {
    console.warn('Roman LOD2 consolidation disabled: failed to hash asset bytes', error)
    return { gltf }
  }
}

function readHandFrame(manifest: HumanoidAssetManifest): HandGripFrame | undefined {
  const data = manifest.handGripFrames?.left
  if (!data) return undefined
  return {
    bowCalibration: data.bowCalibration,
    palmContactCenter: new THREE.Vector3(...data.palmContactCenter),
    palmNormal: new THREE.Vector3(...data.palmNormal),
    thumbDir: data.thumbDir,
    thumbDirection: new THREE.Vector3(...data.thumbDirection),
    fingerDirection: new THREE.Vector3(...data.fingerDirection),
    wristCenter: new THREE.Vector3(...data.wristCenter),
    fingerBase: data.fingerBase,
    thumbBaseCenter: new THREE.Vector3(...data.thumbBaseCenter),
  }
}

export interface HumanoidAssetDescriptor {
  animationContract?: 'bandit'
  assetId: string
  faction: CharacterFaction
  heightM: number
  maxShoulderWidthM: number
  neckLengthM: number
}

/** Civilian faction identity selects an authored source model, independently of allegiance. */
export const CIVILIAN_HUMANOID_ASSETS: Record<CharacterFaction, HumanoidAssetDescriptor> = {
  roman: { assetId: 'roman-civilian', faction: 'roman', heightM: 1.78, maxShoulderWidthM: .368, neckLengthM: .090139 },
  viking: { assetId: 'viking-civilian', faction: 'viking', heightM: 1.78, maxShoulderWidthM: .410, neckLengthM: .090797 },
}

/** Source-specific anatomy, uniformly fitted to the existing gameplay heights.
 * These descriptors do not relax the canonical/legacy manifest contract. */
export const ORDINARY_HUMANOID_ASSETS: Record<CharacterFaction, HumanoidAssetDescriptor> = {
  roman: { assetId: 'roman', faction: 'roman', heightM: 1.78, maxShoulderWidthM: .46, neckLengthM: .06123885836724559 },
  viking: { assetId: 'viking', faction: 'viking', heightM: 1.86, maxShoulderWidthM: .54, neckLengthM: .11037482018019391 },
}

/** Measured source anatomy; T3 continues to use ORDINARY_HUMANOID_ASSETS unchanged. */
export const TIERED_ORDINARY_HUMANOID_ASSETS = {
  'roman-t1': { assetId: 'roman-t1', faction: 'roman', heightM: 1.78, maxShoulderWidthM: .4042321163, neckLengthM: .0768731880 },
  'roman-t2': { assetId: 'roman-t2', faction: 'roman', heightM: 1.78, maxShoulderWidthM: .4145330483, neckLengthM: .0731541124 },
  'viking-t1': { assetId: 'viking-t1', faction: 'viking', heightM: 1.86, maxShoulderWidthM: .4581928559, neckLengthM: .0776720027 },
  'viking-t2': { assetId: 'viking-t2', faction: 'viking', heightM: 1.86, maxShoulderWidthM: .4795944902, neckLengthM: .0773273763 },
} as const satisfies Record<string, HumanoidAssetDescriptor>

export function resolveHumanoidAssetId(config: CharacterVisualConfig, assetId?: string): string | undefined {
  if (config.civilian) return civilianHumanoidAssetId(config.civilianStyle ?? config.faction)
  // Explicit hero, bandit and other specialised appearances retain ownership.
  // Ordinary bodies use the same formal character tier as their combat profile.
  return assetId ?? (config.ordinarySoldier === false ? undefined : getOrdinarySoldierAssetId(config.faction, config.tier))
}

interface HumanoidTemplate {
  /** Shared by every body made from this template, by how it was asked for. */
  clipLibraries?: Map<string, ClipLibrary>
  manifest: HumanoidAssetManifest
  levels: GLTF[]
  animationClips?: THREE.AnimationClip[][]
  bowClips?: THREE.AnimationClip[][]
  romanLod2Consolidation?: RomanLod2ConsolidationTemplate
  /** viking-hero-t4 only; empty or absent keeps the original LOD2 structure. */
  vikingCaptainLod2Consolidation?: RomanLod2ConsolidationTemplate
  /** Generic same-material/same-skeleton LOD2 consolidation across all v2 characters. */
  genericLod2Consolidation?: GenericLod2ConsolidationTemplate
}

const LOD0_MOTION_CLIP_NAMES = new Set(['pilumThrow'])

/** Some source/retargeted bowLoad clips have two almost identical arm keys. Interpolate
 * its original raised-bow pose to its own bowHold pose so charge can drive a
 * draw without importing LOD1's differently aligned arm pose. GLBs stay raw. */
function completeStaticBowLoad(load: THREE.AnimationClip, hold: THREE.AnimationClip): THREE.AnimationClip {
  const holdTracks = new Map(hold.tracks.map(track => [track.name, track]))
  const drawArm = load.tracks.find(track => track.name === 'upper_arm_r.quaternion')
  const holdArm = holdTracks.get('upper_arm_r.quaternion')
  if (!(drawArm instanceof THREE.QuaternionKeyframeTrack) || !(holdArm instanceof THREE.QuaternionKeyframeTrack)) return load
  const quaternionAt = (track: THREE.QuaternionKeyframeTrack, offset: number) =>
    new THREE.Quaternion().set(track.values[offset], track.values[offset + 1], track.values[offset + 2], track.values[offset + 3])
  const start = quaternionAt(drawArm, 0)
  if (start.angleTo(quaternionAt(drawArm, drawArm.values.length - 4)) > 0.01
    || start.angleTo(quaternionAt(holdArm, 0)) < 0.1) return load

  const tracks = load.tracks.map(track => {
    if (!(track instanceof THREE.QuaternionKeyframeTrack)
      || track.times.length !== 2
      || /^(hips|socket_pelvis|upper_leg_|lower_leg_|foot_|socket_foot_|sole_|toe_)/.test(track.name)) return track
    const destination = holdTracks.get(track.name)
    if (!(destination instanceof THREE.QuaternionKeyframeTrack)) return track
    return new THREE.QuaternionKeyframeTrack(track.name, [0, load.duration], [
      ...track.values.slice(0, 4), ...destination.values.slice(0, 4),
    ])
  })
  return new THREE.AnimationClip(load.name, load.duration, tracks)
}

/** Roman LOD0 pilumThrow is static; each bow LOD uses its own pose endpoints. */
export function resolveHumanoidAnimationClips(levelClips: THREE.AnimationClip[][]): THREE.AnimationClip[][] {
  const lod1ByName = new Map((levelClips[1] ?? []).map(clip => [clip.name, clip]))
  return levelClips.map((clips, index) => {
    const hold = clips.find(clip => clip.name === 'bowHold')
    return clips.map(clip => {
      if (clip.name === 'bowLoad' && hold) return completeStaticBowLoad(clip, hold)
      if (index === 0 && LOD0_MOTION_CLIP_NAMES.has(clip.name)) return lod1ByName.get(clip.name) ?? clip
      return clip
    })
  })
}

export interface HumanoidCharacterInstance {
  root: THREE.Group
  skeleton: THREE.Skeleton
  mixers: THREE.AnimationMixer[]
  rig: CharacterRig
  attribution: string
  update(dt: number, cameraDistance?: number): void
  dispose(): void
}

/** Keeps the first skin, whose skeleton stands for the body, and drops the rest of an undrawn one. */
function dropSpareSkins(level: THREE.Object3D): void {
  const kept = firstSkinnedMesh(level), spare: THREE.Object3D[] = []
  level.traverse(object => { if (object instanceof THREE.SkinnedMesh && object !== kept && !object.children.length) spare.push(object) })
  for (const skin of spare) skin.removeFromParent()
}

/** SkeletonUtils clones own their bone textures; geometry/material/skin textures stay shared.
 * Safe to repeat and deduplicated when several meshes use the same instance skeleton. */
export function disposeHumanoidInstanceSkeletons(root: THREE.Object3D): void {
  const skeletons = new Set<THREE.Skeleton>()
  root.traverse(object => {
    if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton)
  })
  for (const skeleton of skeletons) skeleton.dispose()
}

const REQUIRED_BONES = {
  hips: ['hips', 'pelvis', 'mixamorigHips'],
  spine: ['spine', 'mixamorigSpine'],
  chest: ['chest', 'spine_02', 'spine2', 'mixamorigSpine2'],
  neck: ['neck', 'mixamorigNeck'],
  head: ['head', 'mixamorigHead'],
  upperArmL: ['upper_arm_l', 'upperarm.l', 'upperarm_l', 'mixamorigLeftArm'],
  lowerArmL: ['lower_arm_l', 'lowerarm.l', 'lowerarm_l', 'mixamorigLeftForeArm'],
  handL: ['hand_l', 'hand.l', 'mixamorigLeftHand'],
  upperArmR: ['upper_arm_r', 'upperarm.r', 'upperarm_r', 'mixamorigRightArm'],
  lowerArmR: ['lower_arm_r', 'lowerarm.r', 'lowerarm_r', 'mixamorigRightForeArm'],
  handR: ['hand_r', 'hand.r', 'mixamorigRightHand'],
  upperLegL: ['upper_leg_l', 'upperleg.l', 'upperleg_l', 'mixamorigLeftUpLeg'],
  lowerLegL: ['lower_leg_l', 'lowerleg.l', 'lowerleg_l', 'mixamorigLeftLeg'],
  footL: ['foot_l', 'foot.l', 'mixamorigLeftFoot'],
  toeL: ['toe_l', 'toes.l', 'toe.l', 'mixamorigLeftToeBase'],
  upperLegR: ['upper_leg_r', 'upperleg.r', 'upperleg_r', 'mixamorigRightUpLeg'],
  lowerLegR: ['lower_leg_r', 'lowerleg.r', 'lowerleg_r', 'mixamorigRightLeg'],
  footR: ['foot_r', 'foot.r', 'mixamorigRightFoot'],
  toeR: ['toe_r', 'toes.r', 'toe.r', 'mixamorigRightToeBase'],
} as const

type RequiredBoneKey = keyof typeof REQUIRED_BONES

function quaternionValues(eulers: THREE.Vector3[]): number[] {
  const quaternion = new THREE.Quaternion()
  const euler = new THREE.Euler()
  return eulers.flatMap((value) => {
    quaternion.setFromEuler(euler.set(value.x, value.y, value.z))
    return quaternion.toArray()
  })
}

function additiveClip(
  name: string,
  duration: number,
  tracks: Array<{
    bone: string
    times: number[]
    eulers?: THREE.Vector3[]
    positions?: THREE.Vector3[]
  }>,
): THREE.AnimationClip {
  const clip = new THREE.AnimationClip(name, duration, tracks.map((track) => track.positions
    ? new THREE.VectorKeyframeTrack(`${track.bone}.position`, track.times, track.positions.flatMap(value => value.toArray()))
    : new THREE.QuaternionKeyframeTrack(
      `${track.bone}.quaternion`,
      track.times,
      quaternionValues(track.eulers!),
    )))
  clip.blendMode = THREE.AdditiveAnimationBlendMode
  return clip
}

const zero = () => new THREE.Vector3()
const pose = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)

export function createProjectAnimationClips(): THREE.AnimationClip[] {
  const cycle = [0, 0.25, 0.5, 0.75, 1]
  return [
    additiveClip('idle', 2, [
      { bone: 'chest', times: [0, 1, 2], eulers: [zero(), pose(0.015, 0, 0), zero()] },
      { bone: 'head', times: [0, 1, 2], eulers: [zero(), pose(0, 0.018, 0), zero()] },
    ]),
    additiveClip('walk', 1, [
      { bone: 'upper_leg_l', times: cycle, eulers: [pose(0.5), zero(), pose(-0.5), zero(), pose(0.5)] },
      { bone: 'upper_leg_r', times: cycle, eulers: [pose(-0.5), zero(), pose(0.5), zero(), pose(-0.5)] },
      { bone: 'lower_leg_l', times: cycle, eulers: [pose(0.05), pose(0.5), pose(0.05), pose(0.12), pose(0.05)] },
      { bone: 'lower_leg_r', times: cycle, eulers: [pose(0.05), pose(0.12), pose(0.05), pose(0.5), pose(0.05)] },
      { bone: 'upper_arm_l', times: cycle, eulers: [pose(-0.3), zero(), pose(0.3), zero(), pose(-0.3)] },
      { bone: 'upper_arm_r', times: cycle, eulers: [pose(0.3), zero(), pose(-0.3), zero(), pose(0.3)] },
    ]),
    additiveClip('run', 0.7, [
      { bone: 'upper_leg_l', times: [0, 0.35, 0.7], eulers: [pose(0.72), pose(-0.72), pose(0.72)] },
      { bone: 'upper_leg_r', times: [0, 0.35, 0.7], eulers: [pose(-0.72), pose(0.72), pose(-0.72)] },
      { bone: 'upper_arm_l', times: [0, 0.35, 0.7], eulers: [pose(-0.55), pose(0.55), pose(-0.55)] },
      { bone: 'upper_arm_r', times: [0, 0.35, 0.7], eulers: [pose(0.55), pose(-0.55), pose(0.55)] },
    ]),
    // CharacterVisuals owns the mounted leg pose. Keep a named mixer action for
    // state/cross-fade compatibility without applying the same leg rotations a
    // second time on top of that pose.
    additiveClip('mounted', 1.5, []),
    // Template only: a rig with the standard bones plays withFallbackDeath's absolute fall instead.
    additiveClip('death', 1, [
      // Pitch the body forward into a prone fall. A Z-axis roll produces a
      // side-plank pose because the humanoid's local +Z is forward.
      { bone: 'hips', times: [0, 0.25, 1], eulers: [zero(), pose(0.15), pose(1.35)] },
      { bone: 'spine', times: [0, 0.25, 1], eulers: [zero(), pose(0.1), pose(0.25)] },
      // The physics root stays at the character's feet. Lower the animated
      // skeleton as it falls so the prone body settles onto that same ground.
      { bone: 'hips', times: [0, 0.25, 1], positions: [zero(), new THREE.Vector3(0, -0.24, 0), new THREE.Vector3(0, -0.62, 0)] },
    ]),
  ]
}

const fallMatrix = new THREE.Matrix4()
const fallLocal = new THREE.Matrix4()
const fallPosition = new THREE.Vector3()
const fallDelta = new THREE.Vector3()
const fallStart = new THREE.Vector3()
const fallQuaternion = new THREE.Quaternion()
const fallDeltaQuaternion = new THREE.Quaternion()
const deathTracks = new WeakMap<THREE.AnimationClip, Map<string, THREE.KeyframeTrack>>()
/** `bone.property` → track, for the transform tracks of one clip. */
function deathChainTracks(clip: THREE.AnimationClip): Map<string, THREE.KeyframeTrack> {
  let tracks = deathTracks.get(clip)
  if (!tracks) {
    tracks = new Map()
    for (const track of clip.tracks) {
      const parsed = THREE.PropertyBinding.parseTrackName(track.name)
      tracks.set(`${parsed.nodeName}.${parsed.propertyName}`, track)
    }
    deathTracks.set(clip, tracks)
  }
  return tracks
}

let projectAnimationClips: THREE.AnimationClip[] | undefined
function sharedProjectAnimationClips(): THREE.AnimationClip[] {
  return projectAnimationClips ??= createProjectAnimationClips()
}

// Replacement and fitted packages omit a separate recoil clip.
// Supply their missing recoil through the existing additive hit-overlay path;
// it must not interrupt a weapon action or alter its gameplay clock.
let replacementHitClip: THREE.AnimationClip | undefined
function sharedReplacementHitClip(): THREE.AnimationClip {
  return replacementHitClip ??= additiveClip('hit', .24, [
    { bone: 'spine', times: [0, .08, .24], eulers: [zero(), pose(-.13), zero()] },
    { bone: 'chest', times: [0, .08, .24], eulers: [zero(), pose(-.09, .025), zero()] },
  ])
}

/** Reuse authored Idle above the pelvis; mounted legs remain procedural.
 * An empty mounted clip otherwise blends the arms back to the bind T-pose. */
export function filterMountedIdleTracks<T extends { name: string }>(tracks: readonly T[], preserveFingerTracks = false): T[] {
  return tracks.filter(track =>
    /^(spine|chest|upper_chest|clavicle_|upper_arm_|lower_arm_|hand_|neck|head)/.test(track.name)
    || preserveFingerTracks && /^(thumb|index|middle|ring|pinky)_0[123]_[lr]\.quaternion$/.test(track.name))
}

export function createMountedIdleClip(idle: THREE.AnimationClip, preserveFingerTracks = false): THREE.AnimationClip {
  const cache = preserveFingerTracks ? mountedClipsWithFingers : mountedClips
  let clip = cache.get(idle)
  if (!clip) cache.set(idle, clip = new THREE.AnimationClip('mounted', idle.duration, filterMountedIdleTracks(idle.tracks, preserveFingerTracks)))
  return clip
}
const mountedClips = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>()
const mountedClipsWithFingers = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>()

let vikingHornMaterial: THREE.MeshStandardMaterial | undefined
let vikingHornGeometry: THREE.BufferGeometry | undefined

function createHornGeometry(side: -1 | 1): THREE.TubeGeometry {
  // Head-space measurements keep the complete fantasy accent inside the
  // approved 0.44 m span. Geometry and material are shared by every clone.
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(side * 0.065, 0, 0),
    new THREE.Vector3(side * 0.115, 0.035, 0.002),
    new THREE.Vector3(side * 0.165, 0.105, -0.004),
    new THREE.Vector3(side * 0.198, 0.195, -0.012),
    new THREE.Vector3(side * 0.185, 0.255, -0.02),
  ])
  return new THREE.TubeGeometry(curve, 18, 0.022, 8, false)
}

function sharedVikingHornGeometry(): THREE.BufferGeometry {
  if (!vikingHornGeometry) {
    const geometries = [createHornGeometry(-1), createHornGeometry(1)]
    const merged = mergeGeometries(geometries, false)
    if (!merged) throw new Error('Failed to merge Viking horn geometry')
    vikingHornGeometry = merged
  }
  return vikingHornGeometry
}

export function createVikingHornAccessory(castShadow = true): THREE.Group {
  const accessory = new THREE.Group()
  accessory.name = 'viking-short-horns'
  const horns = new THREE.Mesh(sharedVikingHornGeometry(), vikingHornMaterial ??= new THREE.MeshStandardMaterial({
    color: 0x8d7656,
    roughness: 0.72,
    metalness: 0.02,
  }))
  horns.name = 'viking-horns'
  horns.castShadow = castShadow
  accessory.add(horns)
  return accessory
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function findBone(root: THREE.Object3D, aliases: readonly string[]): THREE.Bone {
  const normalized = new Set(aliases.map(normalizeName))
  let match: THREE.Bone | undefined
  root.traverse((object) => {
    if (!match && object instanceof THREE.Bone && normalized.has(normalizeName(object.name))) match = object
  })
  if (!match) throw new Error(`Missing humanoid bone: ${aliases[0]}`)
  return match
}

function findSocket(root: THREE.Object3D, aliases: readonly string[], parent: THREE.Object3D, canonicalName: string): THREE.Object3D {
  const normalized = new Set(aliases.map(normalizeName))
  let socket: THREE.Object3D | undefined
  root.traverse((object) => {
    if (!socket && normalized.has(normalizeName(object.name))) socket = object
  })
  if (socket) return socket
  const generated = new THREE.Group()
  generated.name = canonicalName
  parent.add(generated)
  return generated
}

function firstSkinnedMesh(root: THREE.Object3D): THREE.SkinnedMesh {
  let result: THREE.SkinnedMesh | undefined
  root.traverse((object) => {
    if (!result && object instanceof THREE.SkinnedMesh) result = object
  })
  if (!result) throw new Error('Humanoid GLB contains no SkinnedMesh')
  return result
}

/** Relaxed arm: hanging this far out from the body (radians), elbow and wrist straight. */
const FALLBACK_DEATH_ARM_SPREAD = 0.3
/** Pelvis height above the ground once the body lies flat on its back. */
const FALLBACK_DEATH_PELVIS_HEIGHT = 0.12
/** Foot (ankle) bones sit about this high above the soles. */
const FALLBACK_DEATH_SOLE = 0.15
/** Where the lowest point of a generated fall rests: a little into the ground, so no gap shows. */
const FALLBACK_DEATH_GROUND_CONTACT = -0.02
/** Foot (ankle) bones sit about this high above the soles. */
/** Per rig, keyed by its bind data: SkeletonUtils clones of one asset share `boneInverses`. */
const fallbackDeathClips = new WeakMap<readonly THREE.Matrix4[], THREE.AnimationClip | null>()

function skeletonsOf(root: THREE.Object3D): THREE.Skeleton[] {
  const skeletons: THREE.Skeleton[] = []
  root.traverse(object => { if ((object as THREE.SkinnedMesh).isSkinnedMesh) skeletons.push((object as THREE.SkinnedMesh).skeleton) })
  return skeletons
}

/** Bind (rest) pose of every skinned bone, in the skin's bind space, by name. */
function bindPose(skeletons: readonly THREE.Skeleton[]): Map<string, THREE.Matrix4> {
  const pose = new Map<string, THREE.Matrix4>()
  for (const skeleton of skeletons) skeleton.bones.forEach((bone, index) => {
    if (!pose.has(bone.name)) pose.set(bone.name, skeleton.boneInverses[index].clone().invert())
  })
  return pose
}

/**
 * The built-in death clip is additive: it pitches the hips about their local X and lowers
 * them. On a rig whose hips are not axis-aligned that rolls the body onto its side, and on
 * top of whatever pose was playing it leaves a T-pose, or the idle's carry with the hands
 * through the ground. This builds the same fall as an absolute clip for one rig, from its
 * bind pose: straight and symmetric, arms hanging along the body, hands open, tipping
 * about the body's own left-right axis onto its back. Cached per rig; undefined when the
 * rig lacks the bones.
 */
function fallbackDeathClip(death: THREE.AnimationClip, root: THREE.Object3D): THREE.AnimationClip | undefined {
  const skeletons = skeletonsOf(root)
  const key = skeletons[0]?.boneInverses
  if (!key) return undefined
  const cached = fallbackDeathClips.get(key)
  if (cached !== undefined) return cached ?? undefined
  const clip = buildFallbackDeath(death, root, bindPose(skeletons))
  fallbackDeathClips.set(key, clip ?? null)
  return clip
}

function buildFallbackDeath(death: THREE.AnimationClip, root: THREE.Object3D, bind: Map<string, THREE.Matrix4>): THREE.AnimationClip | undefined {
  const named = ['hips', 'neck', 'upper_arm_l', 'upper_arm_r', 'foot_l'] as const
  if (!named.every(name => bind.has(name))) return undefined
  const position = (name: string) => new THREE.Vector3().setFromMatrixPosition(bind.get(name)!)
  const hips = position('hips')
  const up = position('neck').sub(hips).normalize()
  const left = position('upper_arm_l').sub(position('upper_arm_r'))
  left.addScaledVector(up, -left.dot(up)).normalize()
  if (!Number.isFinite(up.x + left.x)) return undefined
  const tracks: THREE.KeyframeTrack[] = []
  const times = [0, 0.25, 0.6, death.duration]
  const tip = [0, 0.2, 1.1, Math.PI / 2 - 0.03]
  const settle = [0, 0.25, 0.75, 1]
  const drop = Math.max(0, hips.clone().sub(position('foot_l')).dot(up) + FALLBACK_DEATH_SOLE - FALLBACK_DEATH_PELVIS_HEIGHT)
  const local = new THREE.Matrix4(), translation = new THREE.Vector3(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3()
  root.traverse(object => {
    const own = bind.get(object.name)
    if (!own || !(object as THREE.Bone).isBone) return
    let world = own
    const arm = /^upper_arm_([lr])$/.exec(object.name)
    if (arm && bind.has(`lower_arm_${arm[1]}`)) {
      // Hang the arm: from its T direction to down the body, a little out to its side,
      // then roll it about itself so the palms (down in the T) lie flat on the ground
      // once the body is on its back, instead of standing on edge.
      const shoulder = position(object.name)
      const along = position(`lower_arm_${arm[1]}`).sub(shoulder).normalize()
      const hang = along.clone().addScaledVector(up, -along.dot(up)).normalize().multiplyScalar(Math.sin(FALLBACK_DEATH_ARM_SPREAD))
        .addScaledVector(up, -Math.cos(FALLBACK_DEATH_ARM_SPREAD)).normalize()
      const turn = new THREE.Quaternion().setFromUnitVectors(along, hang)
      const palm = up.clone().negate().applyQuaternion(turn)
      const back = new THREE.Vector3().crossVectors(up, left)
      palm.addScaledVector(hang, -palm.dot(hang)).normalize()
      back.addScaledVector(hang, -back.dot(hang)).normalize()
      if (Number.isFinite(palm.x + back.x)) turn.premultiply(new THREE.Quaternion().setFromUnitVectors(palm, back))
      world = new THREE.Matrix4().makeTranslation(shoulder.x, shoulder.y, shoulder.z)
        .multiply(new THREE.Matrix4().makeRotationFromQuaternion(turn))
        .multiply(new THREE.Matrix4().makeTranslation(-shoulder.x, -shoulder.y, -shoulder.z)).multiply(own)
    }
    // As Skeleton.pose(): relative to a parent bone's bind, or as is under a non-bone parent.
    const parent = (object.parent as THREE.Bone | null)?.isBone ? bind.get(object.parent!.name) : undefined
    const parentInverse = parent ? new THREE.Matrix4().copy(parent).invert() : undefined
    if (object.name !== 'hips') {
      local.copy(world)
      if (parentInverse) local.premultiply(parentInverse)
      local.decompose(translation, rotation, scale)
      tracks.push(new THREE.QuaternionKeyframeTrack(`${object.name}.quaternion`, [0], rotation.toArray()))
      return
    }
    // The hips carry the fall: back about the body's left axis (+angle tips it forward) around
    // the hips, and down, in bind space; then into the parent bone's frame when there is one
    // (some rigs hang the hips under a `root` bone, which would otherwise keep them standing).
    const quaternions: number[] = [], positions: number[] = []
    for (let key = 0; key < times.length; key++) {
      local.makeTranslation(hips.x, hips.y, hips.z)
        .multiply(new THREE.Matrix4().makeRotationAxis(left, -tip[key]))
        .multiply(new THREE.Matrix4().makeTranslation(-hips.x, -hips.y, -hips.z))
        .multiply(world)
        .premultiply(new THREE.Matrix4().makeTranslation(up.x * -drop * settle[key], up.y * -drop * settle[key], up.z * -drop * settle[key]))
      if (parentInverse) local.premultiply(parentInverse)
      local.decompose(translation, rotation, scale)
      quaternions.push(...rotation.toArray())
      positions.push(...translation.toArray())
    }
    tracks.push(new THREE.QuaternionKeyframeTrack('hips.quaternion', times, quaternions))
    tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, positions))
  })
  const clip = new THREE.AnimationClip('death', death.duration, tracks)
  groundFallbackDeath(clip, root, settle)
  return clip
}

/**
 * The fall above is shaped from bind data alone; armour, cloaks, a leaning spine or high ankles
 * can leave the body lying in the air or sunk into the ground. Pose the rig in the clip's last
 * frame, find the lowest skinned vertex above the actor's ground (y = 0 in `root`), and move the
 * hips track straight down or up so it rests there, through the hips' actual parent transform.
 * Falls back to the pelvis height when the rig has no skinned mesh. The rig is put back afterwards.
 */
function groundFallbackDeath(clip: THREE.AnimationClip, root: THREE.Object3D, settle: readonly number[]): void {
  const hips = root.getObjectByName('hips')
  const track = clip.tracks.find(candidate => candidate.name === 'hips.position')
  if (!hips?.parent || !track) return
  const saved: [THREE.Object3D, THREE.Vector3, THREE.Quaternion][] = []
  for (const candidate of clip.tracks) {
    const [name, property] = candidate.name.split('.')
    const node = root.getObjectByName(name)
    if (!node || (property !== 'quaternion' && property !== 'position')) continue
    saved.push([node, node.position.clone(), node.quaternion.clone()])
    const values = candidate.values, last = values.length
    if (property === 'quaternion') node.quaternion.set(values[last - 4], values[last - 3], values[last - 2], values[last - 1])
    else node.position.set(values[last - 3], values[last - 2], values[last - 1])
  }
  root.updateWorldMatrix(true, true)
  const inRoot = new THREE.Matrix4().copy(root.matrixWorld).invert()
  const lowest = lowestSkinnedPoint(root, inRoot)
  const shift = new THREE.Vector3(0, lowest === undefined
    ? FALLBACK_DEATH_PELVIS_HEIGHT - new THREE.Vector3().setFromMatrixPosition(hips.matrixWorld).applyMatrix4(inRoot).y
    : FALLBACK_DEATH_GROUND_CONTACT - lowest, 0)
    .applyMatrix3(new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().copy(hips.parent.matrixWorld).invert().multiply(root.matrixWorld)))
  for (const [node, position, quaternion] of saved.reverse()) { node.position.copy(position); node.quaternion.copy(quaternion) }
  root.updateWorldMatrix(true, true)
  root.traverse(object => { if ((object as THREE.SkinnedMesh).isSkinnedMesh) (object as THREE.SkinnedMesh).skeleton.update() })
  if (!Number.isFinite(shift.x + shift.y + shift.z)) return
  for (let key = 0; key < settle.length; key++) {
    track.values[key * 3] += shift.x * settle[key]
    track.values[key * 3 + 1] += shift.y * settle[key]
    track.values[key * 3 + 2] += shift.z * settle[key]
  }
}

/** Lowest y, in `root`'s frame, of the skinned vertices under `root` in their current pose. */
function lowestSkinnedPoint(root: THREE.Object3D, inRoot: THREE.Matrix4): number | undefined {
  let lowest: number | undefined
  const vertex = new THREE.Vector3(), toRoot = new THREE.Matrix4()
  root.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    const positions = mesh.isSkinnedMesh ? mesh.geometry.getAttribute('position') : undefined
    if (!positions || !mesh.geometry.getAttribute('skinIndex')) return
    mesh.skeleton.update()
    toRoot.multiplyMatrices(inRoot, mesh.matrixWorld)
    for (let index = 0; index < positions.count; index++) {
      vertex.fromBufferAttribute(positions, index)
      mesh.applyBoneTransform(index, vertex).applyMatrix4(toRoot)
      if (lowest === undefined || vertex.y < lowest) lowest = vertex.y
    }
  })
  return lowest
}

/** Each level's clips with an additive built-in death replaced by its absolute fall for that level's rig. */
function withFallbackDeath(mixers: readonly THREE.AnimationMixer[], clipsPerLevel: THREE.AnimationClip[][]): THREE.AnimationClip[][] {
  return clipsPerLevel.map((clips, index) => {
    const death = clips.find(clip => clip.name === 'death')
    const root = mixers[index]?.getRoot() as THREE.Object3D | undefined
    if (death?.blendMode !== THREE.AdditiveAnimationBlendMode || !root) return clips
    const fall = fallbackDeathClip(death, root)
    return fall ? clips.map(clip => clip === death ? fall : clip) : clips
  })
}

const hitOverlayClips = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>()
const legClips = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>()
const upperBodyClips = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>()

const isLegTrack = (track: THREE.KeyframeTrack): boolean => /^(upper_leg_|lower_leg_|foot_|toe_)/.test(track.name)

/** A clip derived from a shared one, built once and shared by every body that plays it. */
function derivedClip(cache: WeakMap<THREE.AnimationClip, THREE.AnimationClip>, source: THREE.AnimationClip, build: () => THREE.AnimationClip): THREE.AnimationClip {
  let clip = cache.get(source)
  if (!clip) cache.set(source, clip = build())
  return clip
}

type ClipSources<K extends string> = Map<K, { level: number; clip: () => THREE.AnimationClip }[]>

/** What a rig can play. Built once for an asset and shared by all its bodies; each body binds only what it plays. */
export interface ClipLibrary {
  actions: ClipSources<HumanoidAnimationState>
  rawActions: ClipSources<HumanoidAnimationState>
  bowLegs: ClipSources<'idle' | 'walk' | 'run'>
  hit: ClipSources<'hit'>
  durations: ReadonlyMap<HumanoidAnimationState, number>
  /** Per level, the bones any clip moves; only for rigs with an inertial two-handed axe. */
  inertialBones: readonly (readonly string[])[]
}

function addClip<K extends string>(sources: ClipSources<K>, name: K, level: number, clip: () => THREE.AnimationClip): void {
  const known = sources.get(name)
  if (known) known.push({ level, clip })
  else sources.set(name, [{ level, clip }])
}

function buildClipLibrary(mixers: readonly THREE.AnimationMixer[], clipsPerLevel: THREE.AnimationClip[][], rawClipsPerLevel: THREE.AnimationClip[][], inertialAxe: boolean): ClipLibrary {
  const sameRaw = rawClipsPerLevel === clipsPerLevel
  clipsPerLevel = withFallbackDeath(mixers, clipsPerLevel)
  rawClipsPerLevel = sameRaw ? clipsPerLevel : withFallbackDeath(mixers, rawClipsPerLevel)
  const actions: ClipLibrary['actions'] = new Map(), rawActions: ClipLibrary['rawActions'] = new Map()
  const bowLegs: ClipLibrary['bowLegs'] = new Map(), hit: ClipLibrary['hit'] = new Map(), durations = new Map<HumanoidAnimationState, number>()
  const inertialBones = inertialAxe ? mixers.map((_, index) => {
    const bones = new Set<string>()
    for (const clip of [...clipsPerLevel[index], ...rawClipsPerLevel[index]]) for (const track of clip.tracks) {
      const parsed = THREE.PropertyBinding.parseTrackName(track.name)
      if (!['position', 'quaternion', 'scale'].includes(parsed.propertyName)) continue
      if (parsed.objectName || parsed.propertyIndex) throw new Error(`Unsupported inertial pose track: ${track.name}`)
      bones.add(parsed.nodeName)
    }
    return [...bones]
  }) : []
  mixers.forEach((_, index) => {
    const source = clipsPerLevel[index].find(clip => clip.name === 'hit')
    if (!source) return
    addClip(hit, 'hit', index, () => derivedClip(hitOverlayClips, source, () => {
      const clip = new THREE.AnimationClip('hit-overlay', source.duration, source.tracks.filter(track => /^(spine|chest|upper_chest|neck|head|clavicle_|upper_arm_|lower_arm_|hand_|LeftHand|RightHand)/.test(track.name)).map(track => track.clone()))
      return THREE.AnimationUtils.makeClipAdditive(clip, 0, clip, 30)
    }))
  })
  const names = new Set(clipsPerLevel.flatMap((clips) => clips.map((clip) => clip.name as HumanoidAnimationState)))
  for (const name of names) {
    mixers.forEach((_, index) => {
      const raw = rawClipsPerLevel[index].find((candidate) => candidate.name === name)
      if (raw) addClip(rawActions, name, index, () => raw)
      const clip = clipsPerLevel[index].find((candidate) => candidate.name === name)
      if (!clip) return
      if (name === 'idle' || name === 'walk' || name === 'run') addClip(bowLegs, name, index, () => derivedClip(legClips, clip,
        () => new THREE.AnimationClip(`${name}:bowLegs`, clip.duration, clip.tracks.filter(isLegTrack))))
      const upperBow = name === 'bowLoad' || name === 'bowHold' || name === 'bowRelease'
      addClip(actions, name, index, upperBow ? () => derivedClip(upperBodyClips, clip, () => clip.tracks.some(isLegTrack)
        ? new THREE.AnimationClip(clip.name, clip.duration, clip.tracks.filter(track => !isLegTrack(track))) : clip) : () => clip)
    })
    const duration = clipsPerLevel[0].find((clip) => clip.name === name)?.duration
    if (duration !== undefined) durations.set(name, duration)
  }
  return { actions, rawActions, bowLegs, hit, durations, inertialBones }
}

/**
 * Binds a clip to a body the first time that body plays it. Each bound clip costs a keyframe reader per
 * bone, and a soldier only ever plays a few of the clips its rig knows.
 */
class ClipActions<K extends string> {
  private readonly bound = new Map<K, THREE.AnimationAction[]>()

  constructor(private readonly mixers: readonly THREE.AnimationMixer[], private readonly sources: ClipSources<K>) {}
  count(name: K): number { return this.sources.get(name)?.length ?? 0 }
  clip(name: K): THREE.AnimationClip | undefined { return this.sources.get(name)?.[0]?.clip() }
  get(name: K): readonly THREE.AnimationAction[] {
    let actions = this.bound.get(name)
    if (!actions) this.bound.set(name, actions = (this.sources.get(name) ?? []).map(({ level, clip }) => this.mixers[level].clipAction(clip())))
    return actions
  }
  /** Only if this body has played the clip. */
  played(name: K): readonly THREE.AnimationAction[] { return this.bound.get(name) ?? NO_ACTIONS }
  allPlayed(): Iterable<readonly THREE.AnimationAction[]> { return this.bound.values() }
}

const NO_ACTIONS: readonly THREE.AnimationAction[] = []
const BOW_STATES = ['bowLoad', 'bowHold', 'bowRelease'] as const
const RELAXED_HAND_STATES = ['idle', 'walk', 'run', 'mounted'] as const

const isGait = (state: HumanoidAnimationState | null): boolean => state === 'idle' || state === 'walk' || state === 'run'

export class MixerController implements HumanoidAnimationController {
  equipmentLayers: CharacterEquipmentPose[] = []
  private readonly equipmentState = createEquipmentPoseState()
  private readonly evaluatedEquipmentState = createEquipmentPoseState()
  private visibleLOD: number | null = null
  private transitionRemaining = 0
  private readonly pendingMixerDt: number[]
  private readonly inertialAxe: boolean
  private readonly inertialTransitions: InertialPoseTransition[]
  private relaxedHandTransitionStart: number | undefined
  setEquipmentState(state: Partial<EquipmentPoseState>): void { Object.assign(this.equipmentState, state) }
  private needsLevel(index: number): boolean {
    return this.visibleLOD === null || index === 0 || index === this.visibleLOD || this.transitionRemaining > 0
  }
  private restoreEquipment(all = false): void {
    this.equipmentLayers.forEach((layer, index) => { if (all || this.needsLevel(index)) layer.restore() })
  }
  crowd?: FarCrowd
  crowdLook?: () => string | null
  sharedPose: FarCrowdPose | null = null
  missingPoseKey: string | null = null
  /** The equipment look this body's own bones were last posed in. */
  private posedLook: string | null = null
  /** The bones lag the clip clock (it ran on under a shared pose), so the next update must sample. */
  private posesBehind = false
  private lastCameraDistance = 0

  /**
   * Far, settled locomotion shows the crowd's recorded pose instead of evaluating this body: only the
   * clip's own clock runs on. A changed look is still posed here once, so shields and weapons that
   * combat reads from the bones never keep an outdated guard.
   */
  private holdSharedPose(dt: number, cameraDistance: number): boolean {
    const held = this.sharedPose !== null
    this.sharedPose = null
    this.missingPoseKey = null
    const state = this.current
    const isLocomotion = state === 'idle' || state === 'walk' || state === 'run'
    const isRangedClip = state === 'bowLoad' || state === 'bowHold' || state === 'bowRelease' || state === 'pilumThrow'
    const bowLegAllowed = this.bowLegState === null || (isRangedClip && this.bowLegState === 'idle')
    if (!this.crowd?.enabled || cameraDistance < (held ? FAR_CROWD_RETURN_DISTANCE : FAR_CROWD_DISTANCE)
      || (!isLocomotion && !isRangedClip) || this.mixers.length !== 1
      || this.transitionRemaining > 0 || !bowLegAllowed || !this.poseLayersEnabled
      || this.inertialTransitions.some(transition => transition.active)
      || this.hitReactions.played('hit').some(action => action.isRunning())) return false
    const action = this.actions.get(state)[0], body = this.crowdLook?.()
    if (!action || !body || (!isRangedClip && action.paused) || action.getEffectiveWeight() < 1) return false
    const s = this.equipmentState
    const actionAllowed = s.action === 'idle'
      || (isRangedClip && (s.action === 'bowAim' || s.action === 'bowRelease' || s.action === 'pilumThrow'))
    if (!s.alive || s.mounted || !actionAllowed || s.punchClip) return false
    const look = `${body}|${s.action}|${this.bowLegState ?? ''}|${s.shield}${s.shieldRaised}${s.shieldPose}${s.lance}${s.actualSword}${s.carryWeapon}${s.continuousAxeAction}${s.rightGrip}${s.leftGrip}${this.swordHandEnabled}`
    const duration = action.getClip().duration
    const nextTime = action.paused ? action.time : action.time + dt * action.timeScale
    const time = action.loop === THREE.LoopOnce || action.paused
      ? Math.min(duration, Math.max(0, nextTime))
      : THREE.MathUtils.euclideanModulo(nextTime, duration)
    const key = `${look}|${state}${farCrowdPoseIndex(time, duration)}`
    const pose = this.crowd.pose(key)
    if (!pose || look !== this.posedLook) {
      if (pose === undefined) this.missingPoseKey = key
      this.posedLook = look
      return false
    }
    if (!action.paused) action.time = time
    this.sharedPose = pose
    this.posesBehind = true
    return true
  }

  private unseen = false
  /** The gait an unseen body has changed to; its bones and actions still hold `current`. */
  private unseenGait: { state: HumanoidAnimationState; options: HumanoidAnimationPlayOptions } | null = null

  setUnseen(unseen: boolean): void {
    if (this.unseen === unseen) return
    this.unseen = unseen
    if (unseen) return
    this.flushDeferredSeek()
    this.settleUnseenGait()
  }

  /** Seconds of the running clip an unseen body has not been posed for. */
  private owedSeconds = 0
  get owesPose(): boolean { return this.owedSeconds > 0 || this.undressed }

  /**
   * The bones hold the mixer's sample without the equipment corrections and socket followers on top.
   * Only ever true while unseen: a change of clip leaves it so, and the next reader finishes the pose.
   */
  private undressed = false

  /** Whether a pose nobody is about to read may be left undressed. Punches measure their fists at once. */
  private restsUndressed(state: HumanoidAnimationState | null = this.current): boolean {
    const now = this.equipmentState
    return this.unseen && this.mixers.length === 1 && this.poseLayersEnabled && now.alive && !now.mounted && !now.punchClip
      && state !== null && state !== 'death' && !state.startsWith('punch')
  }

  owePose(dt: number): boolean {
    if (!this.unseen || this.mixers.length !== 1 || !(dt > 0)) return false
    if (this.owedSeconds === 0) { this.flushDeferredSeek(this.restsUndressed()); this.settleUnseenGait() }
    this.owedSeconds += dt
    return true
  }

  settleOwedPose(): void {
    this.settleOwedTime(false)
    if (this.undressed) this.dressPose(true)
  }

  private settleOwedTime(rest: boolean): void {
    if (this.owedSeconds === 0) return
    const owed = this.owedSeconds
    this.owedSeconds = 0
    this.advance(owed, 0, true, rest)
  }

  /** Another clip takes over: its crossfade needs the saved clip time, not the pose it would have shown. */
  private spendOwedOnClip(): void {
    const step = this.farCadence.advance(this.owedSeconds, 0) ?? this.owedSeconds
    this.owedSeconds = 0
    this.seekPending += step
    this.wasInFrustum = true
    this.lastCameraDistance = 0
    this.restoreEquipment(true)
    this.mixers[0].update(step)
    this.transitionRemaining = Math.max(0, this.transitionRemaining - step)
  }

  private settleUnseenGait(): void {
    const gait = this.unseenGait
    if (!gait) return
    this.unseenGait = null
    this.startClip(gait.state, gait.options)
  }

  /**
   * Arrows and blades still test an unseen body's bones, so its last pose may only stand in while
   * everything that places its shield, weapon and arms is as it was when that pose was evaluated.
   */
  private holdsUnseenPose(): boolean {
    const now = this.equipmentState, posed = this.evaluatedEquipmentState
    return this.unseen && this.mixers.length === 1 && this.poseLayersEnabled && now.alive && posed.alive
      && now.action === posed.action && now.mounted === posed.mounted && now.punchClip === posed.punchClip
      && now.shield === posed.shield && now.shieldRaised === posed.shieldRaised && now.shieldPose === posed.shieldPose
      && now.shieldPush === posed.shieldPush && (!now.shieldRaised || now.moving === posed.moving)
      && now.lance === posed.lance && now.actualSword === posed.actualSword && now.carryWeapon === posed.carryWeapon
      && now.swordGripSections === posed.swordGripSections && now.rightGrip === posed.rightGrip && now.leftGrip === posed.leftGrip
      && !this.inertialTransitions.some(transition => transition.active)
  }

  /** `rest`: leave the equipment layers and sockets to whoever reads the pose next (see `undressed`). */
  private finishPose(all = false, rest = false): void {
    this.sharedPose = null
    for (let index = 0; index < this.inertialTransitions.length; index++) {
      if (all || this.needsLevel(index)) this.inertialTransitions[index].apply()
    }
    // Equipment action can already be idle while Three is fading out bowHold
    // or bowRelease. Keep the selected mounted torso compensation until the
    // sampled bow influence is gone, not merely until gameplay ends the action.
    this.equipmentState.sampledBowPose = false
    for (const name of BOW_STATES) {
      const action = this.actions.played(name)[0]
      if (action?.isScheduled() && action.enabled && action.getEffectiveWeight() > 1e-6) {
        this.equipmentState.sampledBowPose = true
        break
      }
    }
    // Let the free-hand correction follow the real mixer crossfade, including
    // returning from bow/attacks. Bow leg-only actions do not own the hands.
    this.equipmentState.relaxedHandWeight = 0
    if (this.relaxedHands) for (const name of RELAXED_HAND_STATES) {
      const action = this.actions.played(name)[0]
      if (action?.isScheduled() && action.enabled) this.equipmentState.relaxedHandWeight += action.getEffectiveWeight()
    }
    this.equipmentState.relaxedHandWeight = Math.min(1, this.equipmentState.relaxedHandWeight)
    if (this.relaxedHandTransitionStart !== undefined) {
      // Native actions switch to full target weight immediately for an inertial
      // pose. Its hand overlay must follow the same clock as the bone offsets.
      const blend = this.inertialTransitions[0]?.blend ?? 1
      this.equipmentState.relaxedHandWeight = THREE.MathUtils.lerp(this.relaxedHandTransitionStart, this.equipmentState.relaxedHandWeight, blend)
      if (blend === 1) this.relaxedHandTransitionStart = undefined
    }
    this.undressed = rest
    // The pose still counts as evaluated in this equipment: whoever reads it gets exactly that.
    if (rest) Object.assign(this.evaluatedEquipmentState, this.equipmentState)
    else this.dressPose(all)
  }

  private dressPose(all: boolean): void {
    this.undressed = false
    const alive = this.equipmentState.alive
    this.equipmentState.alive = alive && this.poseLayersEnabled && this.current !== 'death'
    this.onSkeletonDirty?.()
    if (this.equipmentState.carryWeapon === 'axe' && this.equipmentState.prepareAxeAttachment) {
      // Evaluate the weapon against the newly sampled source hand, before any
      // contact overlay moves it. The final callback then counter-transforms
      // the equipment proxy once; no late attachment owner can move it again.
      this.onPoseEvaluated?.()
      this.equipmentState.prepareAxeAttachment(this.equipmentState)
    }
    Object.assign(this.evaluatedEquipmentState, this.equipmentState)
    this.equipmentLayers.forEach((layer, index) => {
      if (all || this.needsLevel(index)) {
        const palm = index === 0 ? undefined : this.equipmentLayers[0].axeSupportPalm
        if (palm) layer.apply(this.equipmentState, palm)
        else layer.apply(this.equipmentState)
      }
    })
    this.equipmentState.alive = alive
    // Layer 0 (the primary rig) always applies and ends with a full refresh of its subtree.
    this.onPoseEvaluated?.(this.equipmentLayers[0] !== undefined)
  }

  // Advance retained actions, including their loop/fade state, using Three's
  // own evaluator. Debt is settled before any action command changes semantics.
  private catchUp(index: number): void {
    const dt = this.pendingMixerDt[index]
    if (dt === 0) return
    this.equipmentLayers[index]?.restore()
    this.inertialTransitions[index]?.restore()
    this.mixers[index].update(dt)
    this.inertialTransitions[index]?.advance(dt)
    this.pendingMixerDt[index] = 0
    if (this.mixers.length > 1) (this.mixers[index].getRoot() as THREE.Object3D | undefined)?.updateMatrixWorld(true)
    this.inertialTransitions[index]?.apply()
  }
  private catchUpInactive(): void {
    for (let index = 1; index < this.mixers.length; index++) this.catchUp(index)
  }

  /** Called after Three selects its actual render LOD, before traversing meshes. */
  setVisibleLOD(index: number): void {
    this.flushDeferredSeek()
    // Selected LOD meshes share the primary pose; their render level is not a
    // separate mixer index. Legacy assets retain one mixer per representation.
    if (this.mixers.length === 1) index = 0
    if (index === this.visibleLOD) return
    this.visibleLOD = index
    this.catchUp(index)
    const layer = this.equipmentLayers[index]
    // Use the authority's last evaluated pose, not newer gameplay state from a
    // skipped distance tick. Do not consume the shared far accumulator here.
    layer?.restore()
    this.inertialTransitions[index]?.apply()
    const palm = index === 0 ? undefined : this.equipmentLayers[0]?.axeSupportPalm
    if (palm) layer?.apply(this.evaluatedEquipmentState, palm)
    else layer?.apply(this.evaluatedEquipmentState)
    this.onSkeletonDirty?.()
  }

  /** Asset-owned socket followers run after the single pose evaluation.
   * `primaryPoseCurrent`: the primary rig's whole subtree was refreshed just before. */
  onPoseEvaluated?: (primaryPoseCurrent?: boolean) => void
  onSkeletonDirty?: () => void
  markSkeletonDirty(): void { this.onSkeletonDirty?.() }
  isSkeletonDirty?: () => boolean
  private poseLayersEnabled = true
  private readonly bowLegActions: ClipActions<'idle' | 'walk' | 'run'>
  private bowLegState: 'idle' | 'walk' | 'run' | null = null
  private readonly actions: ClipActions<HumanoidAnimationState>
  private readonly rawActions: ClipActions<HumanoidAnimationState>
  private readonly relaxedHands: boolean
  private readonly meleeTimings = new Map<HumanoidAnimationState, HumanoidMeleeTiming>()
  private readonly punchTimings = new Map<HumanoidAnimationState, HumanoidPunchTiming>()
  private current: HumanoidAnimationState | null = null
  private readonly farCadence = new FarAnimationCadence()
  private wasInFrustum = true
  /** Repeated explicit samples (bow draw, pilum) of the still-bound state share the far cadence. */
  private seekedState: HumanoidAnimationState | null = null
  private deferredSeek = false
  private seekPending = Infinity
  private readonly bowMeshes: THREE.SkinnedMesh[] = []
  private readonly swordMeshes: THREE.SkinnedMesh[] = []
  private swordHandEnabled = false
  private readonly hitReactions: ClipActions<'hit'>

  /** Authored upper-body recoil is additive: never cancels an AI attack or its hit clock. */
  playHitReaction(): void {
    this.flushDeferredSeek()
    if (this.current === 'death') return
    this.catchUpInactive()
    for (const action of this.hitReactions.get('hit')) action.reset().setLoop(THREE.LoopOnce, 1).setEffectiveWeight(.65).play()
  }

  /**
   * Where the death clip carries the head, as a world-space offset from start to end. Evaluates
   * only the root→head chain from the clip's first and last keys (additive clips on the current
   * pose); bones the clip does not animate keep their current local pose.
   */
  deathFallOffset(head: THREE.Object3D, out: THREE.Vector3): boolean {
    this.settleOwedPose()
    const clip = this.actions.clip('death')
    const root = this.mixers[0]?.getRoot() as THREE.Object3D | undefined
    if (!clip || !root) return false
    const chain: THREE.Object3D[] = []
    let node: THREE.Object3D | null = head
    while (node && node !== root) { chain.unshift(node); node = node.parent }
    if (node !== root) return false
    const tracks = deathChainTracks(clip)
    const additive = clip.blendMode === THREE.AdditiveAnimationBlendMode
    const evaluate = (last: boolean, target: THREE.Vector3): THREE.Vector3 => {
      fallMatrix.identity()
      for (const bone of chain) {
        fallPosition.copy(bone.position); fallQuaternion.copy(bone.quaternion)
        const position = tracks.get(`${bone.name}.position`)
        const quaternion = tracks.get(`${bone.name}.quaternion`)
        if (position) {
          const at = last ? position.values.length - 3 : 0
          fallDelta.fromArray(position.values, at)
          if (additive) fallPosition.add(fallDelta); else fallPosition.copy(fallDelta)
        }
        if (quaternion) {
          const at = last ? quaternion.values.length - 4 : 0
          const v = quaternion.values
          fallDeltaQuaternion.set(v[at], v[at + 1], v[at + 2], v[at + 3])
          if (additive) fallQuaternion.multiply(fallDeltaQuaternion); else fallQuaternion.copy(fallDeltaQuaternion)
        }
        fallMatrix.multiply(fallLocal.compose(fallPosition, fallQuaternion, bone.scale))
      }
      return target.setFromMatrixPosition(fallMatrix)
    }
    evaluate(true, out).sub(evaluate(false, fallStart))
    root.updateWorldMatrix(true, false)
    out.transformDirection(root.matrixWorld)
    return Number.isFinite(out.x + out.y + out.z)
  }

  /** Pass to the next body of the same asset. */
  readonly library: ClipLibrary

  constructor(private readonly mixers: THREE.AnimationMixer[], clipsPerLevel: THREE.AnimationClip[][], rawClipsPerLevel = clipsPerLevel, bindings: HumanoidAnimationBinding[] = [], relaxedLeftThumbForward: boolean | 'including-lance' = false, library?: ClipLibrary) {
    this.relaxedHands = Boolean(relaxedLeftThumbForward)
    this.inertialAxe = bindings.some(binding => binding.clip === 'axeAttack2H' && binding.attackTransition === 'inertial')
    this.library = library ??= buildClipLibrary(mixers, clipsPerLevel, rawClipsPerLevel, this.inertialAxe)
    this.actions = new ClipActions(mixers, library.actions)
    this.rawActions = new ClipActions(mixers, library.rawActions)
    this.bowLegActions = new ClipActions(mixers, library.bowLegs)
    this.hitReactions = new ClipActions(mixers, library.hit)
    this.inertialTransitions = library.inertialBones.map((bones, index) => new InertialPoseTransition(bones.map(name => {
      const node = THREE.PropertyBinding.findNode(mixers[index].getRoot(), name) as THREE.Object3D | null
      if (!node) throw new Error(`Unsupported inertial pose track: ${name}`)
      return node
    })))
    for (const binding of bindings) {
      const punch = parsePunchTiming(binding)
      if (punch) this.punchTimings.set(binding.clip, punch)
      if (binding.meleeCycleSeconds === undefined) continue
      const { activeStart, hit, activeEnd } = binding.events ?? {}
      if (!(binding.meleeCycleSeconds > 0 && activeStart >= 0 && hit > activeStart && activeEnd > hit && binding.duration > activeEnd)) throw new Error(`Invalid melee timeline: ${binding.clip}`)
      const ratio = binding.meleeCycleSeconds / binding.duration
      const fade = binding.attackFadeInSeconds
      const attackFadeInSeconds = binding.clip === 'axeAttack2H' && typeof fade === 'number' && Number.isFinite(fade) && fade >= 0 ? fade : undefined
      this.meleeTimings.set(binding.clip, {
        duration: binding.meleeCycleSeconds, activeStart: activeStart * ratio, hit: hit * ratio, activeEnd: activeEnd * ratio, clipTimeScale: 1 / ratio,
        ...(attackFadeInSeconds === undefined ? {} : { attackFadeInSeconds }),
      })
    }
    this.pendingMixerDt = mixers.map(() => 0)
    for (const mixer of mixers) (mixer.getRoot() as THREE.Object3D).traverse(object => {
      if (object instanceof THREE.SkinnedMesh && object.morphTargetDictionary?.bowGrip !== undefined) this.bowMeshes.push(object)
    })
    for (const mixer of mixers) (mixer.getRoot() as THREE.Object3D).traverse(object => {
      if (object instanceof THREE.SkinnedMesh && object.morphTargetDictionary?.swordHand !== undefined) this.swordMeshes.push(object)
    })
  }

  has(state: HumanoidAnimationState): boolean {
    return this.actions.count(state) === this.mixers.length
  }

  setSwordHandShape(enabled: boolean): void {
    if (this.swordHandEnabled === enabled) return
    this.swordHandEnabled = enabled
    for (const mesh of this.swordMeshes) mesh.morphTargetInfluences![mesh.morphTargetDictionary!.swordHand] = enabled ? 1 : 0
  }

  setPoseLayersEnabled(enabled: boolean): void {
    this.stop()
    this.poseLayersEnabled = enabled
  }

  setBowLocomotion(state: 'idle' | 'walk' | 'run', timeScale: number): void {
    if (this.bowLegState !== state || this.bowLegActions.get(state).some(action => action.timeScale !== timeScale)) {
      this.flushDeferredSeek()
      this.catchUpInactive()
    }
    if (this.bowLegState !== state) {
      if (this.bowLegState) for (const action of this.bowLegActions.get(this.bowLegState)) action.stop()
      for (const action of this.bowLegActions.get(state)) action.reset().play()
      this.bowLegState = state
    }
    for (const action of this.bowLegActions.get(state)) action.timeScale = timeScale
  }

  getDuration(state: HumanoidAnimationState): number | undefined {
    return this.library.durations.get(state)
  }

  getMeleeTiming(state: HumanoidAnimationState): HumanoidMeleeTiming | undefined {
    return this.meleeTimings.get(state)
  }

  getPunchTiming(state: HumanoidAnimationState): HumanoidPunchTiming | undefined {
    return this.punchTimings.get(state)
  }

  play(state: HumanoidAnimationState, options: HumanoidAnimationPlayOptions = {}): boolean {
    if (this.unseen && state !== this.current && isGait(state) && isGait(this.current) && this.bowLegState === null
      && options.loop !== false && options.startNormalizedTime === undefined && this.has(state) && this.holdsUnseenPose()) {
      this.unseenGait = { state, options }
      return true
    }
    const changedUnseen = this.unseenGait !== null
    this.unseenGait = null
    const started = this.startClip(state, options)
    // Back in the gait its bones hold, but with a shield or weapon that has moved since.
    if (changedUnseen && started && isGait(state) && !this.holdsUnseenPose()) { this.restoreEquipment(true); this.finishPose(true, this.restsUndressed()) }
    return started
  }

  private startClip(state: HumanoidAnimationState, options: HumanoidAnimationPlayOptions): boolean {
    if (this.owedSeconds > 0 && state !== this.current && this.inertialTransitions.length === 0 && this.has(state)) this.spendOwedOnClip()
    this.flushDeferredSeek(this.restsUndressed(state))
    this.seekedState = null
    if (state === 'death') for (const action of this.hitReactions.played('hit')) action.stop()
    const bindings = this.poseLayersEnabled ? this.actions : this.rawActions
    if (bindings.count(state) !== this.mixers.length) return false
    const next = bindings.get(state)
    const loop = options.loop ?? true
    const timeScale = options.timeScale ?? 1
    const loopMode = loop ? THREE.LoopRepeat : THREE.LoopOnce
    if (state !== this.current || options.startNormalizedTime !== undefined
      || next.some(action => action.timeScale !== timeScale || action.loop !== loopMode || action.paused)) this.catchUpInactive()
    if (this.poseLayersEnabled && (state === 'bowLoad' || state === 'bowHold' || state === 'bowRelease')) {
      if (!this.bowLegState) this.setBowLocomotion('idle', 1)
    } else if (this.bowLegState) {
      for (const action of this.bowLegActions.get(this.bowLegState)) action.stop()
      this.bowLegState = null
    }
    const farCrowdSnap = Boolean(this.crowd?.enabled) && this.lastCameraDistance >= FAR_CROWD_DISTANCE
      && (state === 'idle' || state === 'walk' || state === 'run'
        || state === 'bowLoad' || state === 'bowHold' || state === 'bowRelease' || state === 'pilumThrow')
    const inertial = this.poseLayersEnabled && this.inertialAxe && (state === 'axeAttack2H' || this.current === 'axeAttack2H'
      || this.inertialTransitions.some(transition => transition.active))
    const fadeSeconds = farCrowdSnap && !inertial ? 0 : (options.fadeSeconds ?? 0.12)
    if (state === this.current && !(inertial && options.startNormalizedTime !== undefined)) {
      for (const action of next) {
        action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1)
        action.clampWhenFinished = !loop
        action.paused = false
        action.timeScale = timeScale
        if (options.startNormalizedTime !== undefined) {
          action.time = THREE.MathUtils.clamp(options.startNormalizedTime, 0, 1) * action.getClip().duration
        }
      }
      return true
    }
    // New bindings must capture the base. Re-selecting the active locomotion
    // after an NPC update must not erase its completed equipment pose.
    this.transitionRemaining = fadeSeconds <= 0 ? 0 : Math.max(this.transitionRemaining, fadeSeconds)
    this.restoreEquipment(true)
    const previous = this.current ? bindings.get(this.current) : NO_ACTIONS
    if (inertial) {
      if (this.relaxedHands) this.relaxedHandTransitionStart = this.equipmentState.relaxedHandWeight ?? 0
      for (const transition of this.inertialTransitions) transition.capture()
      // Discard only the outgoing pose's unevaluated distance debt. It must not
      // advance the new attack beyond its independently clocked start.
      this.farCadence.reset()
      for (const actions of bindings.allPlayed()) for (const action of actions) action.stop()
    } else if (fadeSeconds <= 0) {
      for (const action of previous) action.stop()
    } else for (const action of previous) action.fadeOut(fadeSeconds)
    for (const action of next) {
      action.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1)
      action.clampWhenFinished = !loop
      action.timeScale = timeScale
      if (options.startNormalizedTime !== undefined) {
        action.time = THREE.MathUtils.clamp(options.startNormalizedTime, 0, 1) * action.getClip().duration
      }
      if (inertial || fadeSeconds <= 0) action.setEffectiveWeight(1).play()
      else action.fadeIn(fadeSeconds).play()
    }
    if (inertial) for (let index = 0; index < this.mixers.length; index++) {
      this.mixers[index].update(0)
      this.inertialTransitions[index].begin(fadeSeconds)
    }
    this.current = state
    for (const mesh of this.bowMeshes) mesh.morphTargetInfluences![mesh.morphTargetDictionary!.bowGrip] = this.poseLayersEnabled && state.startsWith('bow') ? 1 : 0
    // Binding a new clip restores the overlay base. Reapply it and its socket
    // followers now, since the next distance-throttled update may be skipped.
    this.finishPose(true, this.restsUndressed())
    return true
  }

  seek(state: HumanoidAnimationState, normalizedTime: number, cameraDistance = 0, nextUpdate?: HumanoidSeekNextUpdate): boolean {
    this.lastCameraDistance = cameraDistance
    if (this.seekedState === state && this.current === state && this.holdsUnseenPose()) {
      // Only the last step of an unseen draw matters: the release samples it before it starts.
      const time = THREE.MathUtils.clamp(normalizedTime, 0, 1)
      for (const action of this.actions.get(state)) action.time = time * action.getClip().duration
      this.deferredSeek = true
      return true
    }
    this.flushDeferredSeek()
    // A far repeat keeps the last all-level sample: its paused actions are still
    // bound, and the caller's gameplay clock (draw/throw progress) is unaffected.
    if (this.seekedState === state && this.current === state && deferFarHumanoidPose(cameraDistance, this.seekPending)) return true
    // A paused action may skip an unchanged PropertyMixer write. Never restore
    // last frame's overlay base AFTER evaluating the newly requested sample.
    if (!this.play(state, { fadeSeconds: this.current === state ? 0 : 0.12, loop: false })) return false
    // Explicit seeks keep the existing all-level sampling contract (bow draw
    // and studio scrubbing); settle locomotion time before overwriting actions.
    this.catchUpInactive()
    const time = THREE.MathUtils.clamp(normalizedTime, 0, 1)
    for (const action of (this.poseLayersEnabled ? this.actions : this.rawActions).get(state)) {
      action.time = time * action.getClip().duration
      action.paused = true
    }
    this.restoreEquipment(true)
    for (const transition of this.inertialTransitions) transition.clear()
    this.relaxedHandTransitionStart = undefined
    this.seekedState = state
    this.seekPending = 0
    // The caller's update(dt) this tick re-evaluates every action, including this paused
    // sample, so sampling here as well only produced a pose that update overwrote. Defer it
    // only when that update is certain to evaluate (one mixer, not a deferred far tick); any
    // other mixer or pose change first runs the sample in its original order.
    if (nextUpdate && this.mixers.length === 1 && Number.isFinite(nextUpdate.dt) && nextUpdate.dt > 0
      && !this.farCadence.wouldDefer(humanoidPoseInterval(nextUpdate.cameraDistance, nextUpdate.inFrustum), nextUpdate.dt)) {
      this.deferredSeek = true
      return true
    }
    for (const mixer of this.mixers) mixer.update(0)
    this.finishPose(true, this.restsUndressed())
    return true
  }

  /** Runs a deferred seek's sample exactly as seek would have, before anything else touches the pose. */
  private flushDeferredSeek(rest = false): void {
    this.settleOwedTime(rest)
    if (this.deferredSeek) {
      this.deferredSeek = false
      this.restoreEquipment(true)
      for (const mixer of this.mixers) mixer.update(0)
      this.finishPose(true, rest)
    } else if (this.undressed && !rest) this.dressPose(true)
  }

  sampleInitialPose(): void {
    this.flushDeferredSeek()
    this.settleUnseenGait()
    this.restoreEquipment(true)
    for (const transition of this.inertialTransitions) transition.clear()
    this.relaxedHandTransitionStart = undefined
    for (const mixer of this.mixers) mixer.update(0)
    this.finishPose(true)
  }

  isDeathSettled(): boolean {
    if (this.current !== 'death') return true
    if (this.transitionRemaining > 0 || this.inertialTransitions.some(transition => transition.active)) return false
    const bindings = this.poseLayersEnabled ? this.actions : this.rawActions
    const deathActions = bindings.get('death')
    return deathActions.length === 0 || deathActions.every(action => action.paused || action.time >= action.getClip().duration - 1e-6)
  }

  update(dt: number, cameraDistance = 0, inFrustum = true): void { this.advance(dt, cameraDistance, inFrustum, false) }

  private advance(dt: number, cameraDistance: number, inFrustum: boolean, rest: boolean): void {
    // Undrawn simulation workers never render to screen; keep only hit-window forced samples (cameraDistance === 0)
    // and death settling unthrottled while letting visual poses sleep like offscreen actors.
    if (HumanoidAssetRegistry.undrawn && cameraDistance > 0) inFrustum = false
    if (this.owedSeconds > 0) {
      // An unthrottled update evaluates the saved time in the same sample.
      if (dt > 0 && cameraDistance === 0 && inFrustum) { dt += this.owedSeconds; this.owedSeconds = 0 } else this.settleOwedTime(this.restsUndressed())
    }
    this.lastCameraDistance = cameraDistance
    if (!Number.isFinite(dt) || dt < 0) { this.flushDeferredSeek(); return }
    const enteredFrustum = !this.wasInFrustum && inFrustum
    this.wasInFrustum = inFrustum
    if (dt === 0) {
      const unread = this.restsUndressed()
      this.flushDeferredSeek(unread); this.settleUnseenGait(); this.restoreEquipment(); this.finishPose(false, unread)
      return
    }
    this.seekPending += dt
    const settlingDeath = this.current === 'death' && !this.isDeathSettled()
    const returning = this.posesBehind && (this.sharedPose === null || cameraDistance < FAR_CROWD_RETURN_DISTANCE)
    const interval = enteredFrustum || settlingDeath || returning ? 0 : humanoidPoseInterval(cameraDistance, inFrustum, this.current === 'idle')
    const step = this.farCadence.advance(dt, interval)
    if (step === null) {
      if (this.unseen) return
      this.flushDeferredSeek()
      if (this.sharedPose === null && this.crowd?.enabled && cameraDistance >= FAR_CROWD_DISTANCE && !this.missingPoseKey) {
        const s = this.current
        if (s === 'idle' || s === 'walk' || s === 'run' || s === 'bowLoad' || s === 'bowHold' || s === 'bowRelease' || s === 'pilumThrow') {
          this.holdSharedPose(0, cameraDistance)
        }
      }
      return
    }
    this.settleUnseenGait()
    // Returning near must consume the pending far time once, too.
    dt = step
    if (this.holdSharedPose(dt, cameraDistance)) return
    this.posesBehind = false
    // This evaluation supersedes a deferred seek sample (see seek).
    this.deferredSeek = false
    this.restoreEquipment()
    for (let index = 0; index < this.mixers.length; index++) {
      if (settlingDeath || this.needsLevel(index)) {
        const elapsed = this.pendingMixerDt[index] + dt
        this.inertialTransitions[index]?.restore()
        this.mixers[index].update(elapsed)
        this.inertialTransitions[index]?.advance(elapsed)
        this.pendingMixerDt[index] = 0
      } else this.pendingMixerDt[index] += dt
    }
    this.finishPose(settlingDeath, rest)
    this.transitionRemaining = Math.max(0, this.transitionRemaining - dt)
  }

  stop(): void {
    this.flushDeferredSeek()
    this.unseenGait = null
    this.catchUpInactive()
    this.equipmentLayers.forEach(layer => layer.stop())
    for (const transition of this.inertialTransitions) transition.clear()
    this.relaxedHandTransitionStart = undefined
    for (const mixer of this.mixers) mixer.stopAllAction()
    for (const mesh of this.bowMeshes) mesh.morphTargetInfluences![mesh.morphTargetDictionary!.bowGrip] = 0
    this.current = null
    this.seekedState = null
    this.bowLegState = null
    this.transitionRemaining = 0
    this.onPoseEvaluated?.()
    this.onSkeletonDirty?.()
  }
}

/** Fingerless source rig: both hands close through morphs, sized from the same grip frames the weapons use. */
function prepareMittenLevel(manifest: HumanoidAssetManifest, scene: THREE.Object3D, level: number, restHollow: boolean): void {
  const right = manifest.swordGripFrames?.[`lod${level}` as 'lod0'], left = manifest.handGripFrames?.left
  if (!right || !left) throw new Error(`${manifest.id}: mitten hands require grip frames`)
  const leftCenter = new THREE.Vector3(...left.palmContactCenter).addScaledVector(new THREE.Vector3(...left.palmNormal), LANCE_RADIUS).toArray()
  if (restHollow) scene.userData.mittenHands = true
  scene.updateMatrixWorld(true)
  scene.traverse(object => {
    if (!(object instanceof THREE.SkinnedMesh)) return
    prepareMittenHandShape(object, [
      { bone: scene.getObjectByName('hand_r')!, grip: MITTEN_MORPHS.gripRight, hollow: restHollow ? MITTEN_MORPHS.hollowRight : undefined,
        frame: { finger: right.fingerDirection, thumb: right.gripAxisLocal, palm: right.palmNormalLocal, center: right.gripCenterLocal } },
      { bone: scene.getObjectByName('hand_l')!, grip: MITTEN_MORPHS.gripLeft, hollow: restHollow ? MITTEN_MORPHS.hollowLeft : undefined,
        frame: { finger: left.fingerDirection, thumb: left.thumbDirection, palm: left.palmNormal, center: leftCenter } },
    ])
  })
}

/** Contact events `punch0..N` plus `punchHands`; every contact must lie inside the clip and strictly ascend. */
export function parsePunchTiming(binding: HumanoidAnimationBinding): HumanoidPunchTiming | undefined {
  if (!binding.punchHands) return undefined
  const contacts = binding.punchHands.map((hand, index) => ({ time: binding.events?.[`punch${index}`] as number, hand }))
  if (contacts.length === 0 || contacts.some((c, i) => !Number.isFinite(c.time) || c.time <= 0 || c.time >= binding.duration || (i > 0 && c.time <= contacts[i - 1].time))
    || contacts.some(c => c.hand !== 'left' && c.hand !== 'right')) throw new Error(`Invalid punch timeline: ${binding.clip}`)
  return { duration: binding.duration, contacts }
}

function armRig(root: THREE.Object3D, side: 'L' | 'R'): ArmRig {
  const suffix = side === 'L' ? 'L' : 'R'
  const shoulder = findBone(root, REQUIRED_BONES[`upperArm${suffix}` as RequiredBoneKey])
  const elbow = findBone(root, REQUIRED_BONES[`lowerArm${suffix}` as RequiredBoneKey])
  const wrist = findBone(root, REQUIRED_BONES[`hand${suffix}` as RequiredBoneKey])
  const handSocket = findSocket(
    root,
    side === 'L' ? ['socket_hand_l', 'handslot.l', 'handslot_l'] : ['socket_hand_r', 'handslot.r', 'handslot_r'],
    wrist,
    side === 'L' ? 'socket_hand_l' : 'socket_hand_r',
  )
  return { shoulder, elbow, wrist, handSocket }
}

function legRig(root: THREE.Object3D, side: 'L' | 'R'): LegRig {
  const suffix = side === 'L' ? 'L' : 'R'
  const hip = findBone(root, REQUIRED_BONES[`upperLeg${suffix}` as RequiredBoneKey])
  const knee = findBone(root, REQUIRED_BONES[`lowerLeg${suffix}` as RequiredBoneKey])
  const ankle = findBone(root, REQUIRED_BONES[`foot${suffix}` as RequiredBoneKey])
  const foot = findBone(root, REQUIRED_BONES[`toe${suffix}` as RequiredBoneKey])
  return {
    hip,
    knee,
    ankle,
    foot,
    side: side === 'L' ? -1 : 1,
    forwardBendSign: 1,
  }
}

/** Records each bone's bind rotation. Done on the template too, so its bodies share one record per bone. */
function keepRestPose(root: THREE.Object3D): void {
  root.traverse((object) => {
    if (object instanceof THREE.Bone && !object.userData.humanoidRestQuaternion) {
      object.userData.humanoidRestQuaternion = object.quaternion.toArray()
    }
  })
}

export function createHumanoidRigAdapter(root: THREE.Object3D, animation: HumanoidAnimationController): CharacterRig {
  keepRestPose(root)
  const hips = findBone(root, REQUIRED_BONES.hips)
  const spine = findBone(root, REQUIRED_BONES.spine)
  const head = findBone(root, REQUIRED_BONES.head)
  const leftFoot = findBone(root, REQUIRED_BONES.footL)
  const rightFoot = findBone(root, REQUIRED_BONES.footR)
  return {
    left: armRig(root, 'L'),
    right: armRig(root, 'R'),
    leftLeg: legRig(root, 'L'),
    rightLeg: legRig(root, 'R'),
    pelvis: findSocket(root, ['socket_pelvis'], hips, 'socket_pelvis'),
    spine: findSocket(root, ['socket_back'], spine, 'socket_back'),
    head: findSocket(root, ['socket_head'], head, 'socket_head'),
    leftFootSocket: findSocket(root, ['socket_foot_l', 'sole_l'], leftFoot, 'socket_foot_l'),
    rightFootSocket: findSocket(root, ['socket_foot_r', 'sole_r'], rightFoot, 'socket_foot_r'),
    animation,
    equipmentGripFrames: root.userData.equipmentGripFrames,
    mittenHands: root.userData.mittenHands === true,
    upperChest: root.getObjectByName('upper_chest'),
    clavicleLeft: root.getObjectByName('clavicle_l'),
    clavicleRight: root.getObjectByName('clavicle_r'),
  }
}

export function validateHumanoidManifest(faction: CharacterFaction, manifest: HumanoidAssetManifest, descriptor?: HumanoidAssetDescriptor): void {
  if (manifest.bufferCompression !== undefined && manifest.bufferCompression !== 'EXT_meshopt_compression') throw new Error(`${faction} manifest has unsupported buffer compression`)
  if (descriptor && manifest.id !== descriptor.assetId) throw new Error(`Unexpected humanoid asset id: ${manifest.id}`)
  if (descriptor && manifest.skeleton !== 'project-humanoid-v1') throw new Error(`${descriptor.assetId}: incompatible skeleton contract`)
  if (descriptor && manifest.metrics && ![manifest.metrics.heightM, manifest.metrics.shoulderWidthM, manifest.metrics.neckLengthM].every(value => Number.isFinite(value) && value > 0)) throw new Error(`${descriptor.assetId}: invalid measured metrics`)
  if (descriptor && !manifest.animations) throw new Error(`${descriptor.assetId} is missing animation bindings`)
  if (manifest.status !== 'ready') throw new Error(`${faction} humanoid asset is blocked: ${manifest.blocker?.message ?? manifest.reason ?? 'manifest is not ready'}`)
  if (!manifest.files) throw new Error(`${faction} manifest has no LOD files`)
  if (!manifest.metrics) throw new Error(`${faction} manifest has no measured metrics`)
  const targetHeight = descriptor?.heightM ?? (faction === 'viking' ? 1.86 : 1.78)
  const targetShoulder = descriptor?.maxShoulderWidthM ?? (faction === 'viking' ? 0.54 : 0.46)
  if (Math.abs(manifest.metrics.heightM - targetHeight) > 0.02) throw new Error(`${faction} height is outside tolerance`)
  if (manifest.metrics.shoulderWidthM > targetShoulder + 0.01) throw new Error(`${faction} shoulder width is outside tolerance`)
  if (Math.abs(manifest.metrics.neckLengthM - (descriptor?.neckLengthM ?? 0.09)) > 0.015) throw new Error(`${faction} neck length is outside tolerance`)
  if (manifest.animations) {
    const required: HumanoidAnimationState[] = descriptor?.animationContract === 'bandit'
      ? ['idle', 'walk', 'run', 'swordSlash', 'hit', 'death']
      : ['idle', 'walk', 'run', 'bowLoad', 'bowHold', 'bowRelease', 'swordSlash', 'pilumThrow']
    if (descriptor?.animationContract !== 'bandit') required.push('axeAttack1H', 'axeAttack2H')
    const embedded = new Set(manifest.animations.embedded.map((binding) => binding.clip))
    if (required.some((clip) => !embedded.has(clip))) throw new Error(`${faction} manifest is missing a canonical animation binding`)
  }
}

function validateEmbeddedAnimations(faction: CharacterFaction, manifest: HumanoidAssetManifest, levels: GLTF[]): void {
  if (!manifest.animations) return
  const expected = new Map(manifest.animations.embedded.map((binding) => [binding.clip, binding.duration]))
  for (const [index, level] of levels.entries()) {
    const actual = new Map(level.animations.map((clip) => [clip.name, clip.duration]))
    if (actual.size !== expected.size || [...expected.keys()].some((name) => !actual.has(name))) {
      throw new Error(`${faction} LOD${index} animation names do not match its manifest`)
    }
    for (const [name, duration] of expected) {
      if (Math.abs((actual.get(name) ?? -1) - duration) > 0.001) {
        throw new Error(`${faction} LOD${index} ${name} duration does not match its manifest`)
      }
    }
  }
}

export class HumanoidAssetRegistry {
  private static readonly templates = new Map<CharacterFaction, HumanoidTemplate>()
  private static preloadPromise: Promise<void> | null = null
  private static readonly assets = new Map<string, HumanoidTemplate>()
  private static readonly assetLoads = new Map<string, Promise<void>>()

  static preloadAsset(descriptor: HumanoidAssetDescriptor): Promise<void> {
    let pending = this.assetLoads.get(descriptor.assetId)
    if (!pending) {
      pending = this.loadTemplate(descriptor.faction, descriptor.assetId, descriptor).then(template => {
        this.assets.set(descriptor.assetId, template)
      }).catch(error => { this.assetLoads.delete(descriptor.assetId); throw error })
      this.assetLoads.set(descriptor.assetId, pending)
    }
    return pending
  }

  static get ready(): boolean {
    return this.templates.has('viking') && this.templates.has('roman')
      && Object.keys(TIERED_ORDINARY_HUMANOID_ASSETS).every(id => this.assets.has(id))
  }

  static preload(): Promise<void> {
    if (!this.preloadPromise) this.preloadPromise = this.loadAll()
    return this.preloadPromise
  }

  private static async loadTemplate(faction: CharacterFaction, assetId: string, descriptor?: HumanoidAssetDescriptor): Promise<HumanoidTemplate> {
    const loader = createRuntimeGltfLoader()
    const query = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
    const expGroup = query?.get('expGroup')?.toLowerCase()
    const base = publicAssetUrl(`models/characters/v2/${assetId}`)
    const response = await fetch(`${base}/manifest.json`, { cache: 'no-cache' })
    if (!response.ok) throw new Error(`Cannot load ${faction} humanoid manifest (${response.status})`)
    const manifest = await response.json() as HumanoidAssetManifest
    validateHumanoidManifest(faction, manifest, descriptor)
    if (manifest.selectedSource?.rig === 'mixamo66' || manifest.skinInfluenceSets === 4) loader.register(multiInfluenceSkinningPlugin)
    const files = manifest.files!
    const lod0File = (!descriptor && expGroup && ['g0', 'g1', 'g2', 'g3'].includes(expGroup))
      ? `lod0.${expGroup}.glb`
      : files.lod0
    const lod2Url = `${base}/${files.lod2}`
    const lod2Promise: Promise<LoadedGltfWithSha256> = faction === 'roman' && !descriptor || assetId === 'viking-hero-t4'
      ? loadGltfWithSha256(loader, lod2Url, `${base}/`)
      : loader.loadAsync(lod2Url).then(gltf => ({ gltf }))
    const [lod0, lod1, lod2Loaded] = await Promise.all([
      loader.loadAsync(`${base}/${lod0File}`),
      loader.loadAsync(`${base}/${files.lod1}`),
      lod2Promise,
    ])
    const levels = [lod0, lod1, lod2Loaded.gltf]
    if (manifest.selectedSource) for (const level of levels) prepareSelectedHumanoidSource(level, manifest.selectedSource)
    if (manifest.selectedSource || manifest.sharedLodPose) validateSelectedLodAnimations(levels.map(level => level.animations))
    if (descriptor) validateEmbeddedAnimations(faction, manifest, levels)
    for (const level of levels) {
      firstSkinnedMesh(level.scene)
      if (manifest.seatBearing) {
        const body = level.scene.getObjectByName(manifest.seatBearing.mesh)
        if (!(body instanceof THREE.SkinnedMesh)) throw new Error(`${assetId}: missing measured seat mesh`)
        prepareSeatSupport(body, manifest.seatBearing.points)
      }
      if (descriptor) {
        for (const aliases of Object.values(REQUIRED_BONES)) findBone(level.scene, aliases)
        for (const name of ['socket_hand_l', 'socket_hand_r', 'socket_back', 'socket_head', 'socket_pelvis', 'socket_foot_l', 'socket_foot_r', 'sole_l', 'sole_r']) {
          if (!level.scene.getObjectByName(name)) throw new Error(`${assetId}: missing required socket ${name}`)
        }
        if (descriptor.animationContract === 'bandit') {
          const hammer = level.scene.getObjectByName('Bandit_Hammer')
          if (!hammer || hammer.parent?.name !== 'hand_r' || !level.scene.getObjectByName('hammer_tip')) throw new Error(`${assetId}: missing authored hammer attachment`)
        } else if (!manifest.swordGripFrames || !manifest.handGripFrames) throw new Error(`${assetId}: missing asset grip calibration`)
      }
      if (manifest.handShapeMode === 'authored') {
        if (manifest.selectedSource?.rig === 'ordinary22' || manifest.selectedSource?.rig === 'roman54') {
          const frame = readHandFrame(manifest)
          if (frame) prepareAuthoredBowContacts(level.scene, frame)
        }
        continue
      }
      prepareBladeGrip(level.scene, faction)
      const handFrame = readHandFrame(manifest)
      if (handFrame) prepareBowGripShape(level.scene, handFrame, level === levels[0] ? undefined : levels[0].scene,
        { preserveLodHandTopology: manifest.preserveLodHandTopology })
    }
    levels.forEach((level, index) => {
      const swordFrame = manifest.swordGripFrames?.[`lod${index}` as 'lod0' | 'lod1' | 'lod2']
      if (swordFrame && manifest.handShapeMode !== 'authored') prepareSwordHandShape(level.scene, swordFrame)
    })
    const left = readHandFrame(manifest)
    if (left && manifest.swordGripFrames) {
      levels[0].scene.updateMatrixWorld(true)
      const sourceHand = levels[0].scene.getObjectByName('hand_l')!
      levels.forEach((level, index) => {
        level.scene.updateMatrixWorld(true)
        const frames = calibrateEquipmentFrames(manifest.swordGripFrames![`lod${index}` as 'lod0'], left, sourceHand, level.scene.getObjectByName('hand_l')!)
        const shieldFrame = manifest.shieldGripFrames?.[`lod${index}` as 'lod0']
        if (shieldFrame) frames.shieldLeft = { ...shieldFrame }
        level.scene.userData.equipmentGripFrames = frames
        level.scene.userData.equipmentFaction = faction
        const idle = level.animations.find(clip => clip.name === 'idle')!
        // These sources turn the pelvis in foot Idle; mounted locomotion omits
        // that track. Calibrate the mounted lance in the same upper-body basis.
        const replacement = ['ordinary22', 'roman54', 'varangian63'].includes(manifest.selectedSource?.rig ?? '')
        calibrateLanceIdleAttachment(level.scene, replacement ? createMountedIdleClip(idle) : idle, frames.lanceRight)
        const axeIdle = level.animations.find(clip => clip.name === 'axeMountedIdle')
        if (axeIdle) {
          const axeFrame = { ...frames.lanceRight }
          calibrateLanceIdleAttachment(level.scene, axeIdle, axeFrame)
          frames.lanceRight.axeMountedRotationLocal = axeFrame.modelRotationLocal
        }
        if (manifest.handShapeMode !== 'authored') {
          prepareEquipmentHandShape(level.scene, frames.shieldLeft, 'l', 'shieldLeft')
          // Any unbaked humanoid can use a two-handed axe, including Roman.
          prepareEquipmentHandShape(level.scene, frames.lanceLeft, 'l', 'lanceLeft')
        }
      })
    }
    // Fingerless bodies: Byzantine's flat hands rest open-gripped; the ordinary Viking's sculpted hands only close to punch.
    if (manifest.selectedSource?.rig === 'mixamo24' || manifest.selectedSource?.rig === 'ordinary22') levels.forEach((level, index) => prepareMittenLevel(manifest, level.scene, index, manifest.selectedSource?.rig === 'mixamo24'))
    validateEmbeddedAnimations(faction, manifest, levels)
    const frame = readHandFrame(manifest)
    const animationClips = manifest.selectedSource || manifest.sharedLodPose
      ? levels.map(level => optimizeSelectedAnimationClips(level.scene, level.animations))
      : resolveHumanoidAnimationClips(levels.map(level => level.animations))
    for (const supplemental of manifest.animations?.supplemental ?? []) {
      const animationAsset = await loader.loadAsync(`${base}/${supplemental.file}`)
      levels.forEach((_level, index) => {
        const clip = animationAsset.animations.find(clip => clip.name === supplemental.lodClips[index])
        if (!clip || !(supplemental.duration > 0) || !Number.isFinite(supplemental.duration)
          || Math.abs(clip.duration - supplemental.duration) > .001
          || animationClips[index].some(clip => clip.name === supplemental.clip)) {
          throw new Error(`${assetId} LOD${index}: invalid supplemental animation ${supplemental.clip}`)
        }
        // Preserve the original double-precision duration, not GLB's final Float32 key.
        animationClips[index] = [...animationClips[index], new THREE.AnimationClip(
          supplemental.clip, supplemental.duration, clip.tracks, clip.blendMode)]
      })
    }
    const bowClips = levels.map((level, index) => frame && !manifest.selectedSource && !manifest.sharedLodPose ? normalizeBowHandClips(level.scene, animationClips[index]) : animationClips[index])
    let romanLod2Consolidation: RomanLod2ConsolidationTemplate | undefined
    if (faction === 'roman' && !descriptor && !manifest.selectedSource) {
      if (isRomanLod2ConsolidationAssetAudited(lod2Loaded.sha256)) {
        romanLod2Consolidation = tryCreateRomanLod2ConsolidationTemplate(levels[2].scene)
      } else {
        console.warn(
          `Roman LOD2 consolidation disabled: asset SHA-256 ${lod2Loaded.sha256 ?? 'unavailable'} does not match audited ${AUDITED_ROMAN_LOD2_SHA256}`,
        )
      }
    }
    let vikingCaptainLod2Consolidation: RomanLod2ConsolidationTemplate | undefined
    let genericLod2Consolidation: GenericLod2ConsolidationTemplate | undefined
    if (assetId === 'viking-hero-t4' && isVikingCaptainLod2AssetAudited(lod2Loaded.sha256)) {
      vikingCaptainLod2Consolidation = tryCreateVikingCaptainLod2ConsolidationTemplate(levels[2].scene)
    }
    if (!romanLod2Consolidation && !vikingCaptainLod2Consolidation) {
      genericLod2Consolidation = tryCreateGenericLod2ConsolidationTemplate(levels[2].scene, {
        culledDetailNames: assetId === 'viking-hero-t4' ? VIKING_CAPTAIN_LOD2_CULLED_TINY_DETAIL_NAMES : undefined,
      })
    }
    return { manifest, levels, animationClips, bowClips, romanLod2Consolidation, vikingCaptainLod2Consolidation, genericLod2Consolidation }
  }

  private static async loadAll(): Promise<void> {
    await Promise.all([this.preloadAsset(BANDIT_ASSET),
      ...Object.values(TIERED_ORDINARY_HUMANOID_ASSETS).map(descriptor => this.preloadAsset(descriptor)),
      ...(['viking', 'roman'] as const).map(async faction => {
      this.templates.set(faction, await this.loadTemplate(faction, faction, ORDINARY_HUMANOID_ASSETS[faction]))
    })])
  }

  /**
   * Creates an isolated representative warmup group containing cloned skeleton scenes
   * for each LOD level. This ensures GPU shader compilation without mutating or attaching
   * the canonical registry templates.
   */
  static createWarmupGroup(): THREE.Group {
    const warmupGroup = new THREE.Group()
    warmupGroup.name = 'humanoid-warmup-templates'
    for (const [faction, template] of this.templates) {
      template.levels.forEach((gltf, index) => {
        primeSkinnedTemplateBounds(gltf.scene)
        const levelClone = cloneSkeleton(gltf.scene) as THREE.Group
        configureMultiInfluenceSkinning(levelClone)
        levelClone.name = `${faction}-warmup-lod${index}`
        levelClone.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true
            obj.receiveShadow = true
          }
        })
        if (faction === 'roman' && index === 2 && template.romanLod2Consolidation) {
          consolidateRomanLod2(levelClone, template.romanLod2Consolidation, { allowDevControl: false })
          cullRomanLod2TinyDetails(levelClone)
        } else if (index === 2 && template.vikingCaptainLod2Consolidation) {
          consolidateVikingCaptainLod2(levelClone, template.vikingCaptainLod2Consolidation)
        } else if (index === 2 && template.genericLod2Consolidation) {
          consolidateGenericLod2(levelClone, template.genericLod2Consolidation, faction)
        }
        warmupGroup.add(levelClone)
        if (allegianceRimWarmupLevel(index)) {
          // Friend-or-foe rim variants: one extra program per body material, compiled up front.
          const rimClone = cloneSkeleton(gltf.scene) as THREE.Group
          configureMultiInfluenceSkinning(rimClone)
          rimClone.name = `${faction}-warmup-lod${index}-iff-rim`
          applyAllegianceRimWarmup(rimClone)
          warmupGroup.add(rimClone)
        }
      })
    }
    return warmupGroup
  }

  /**
   * Test seam to inspect canonical template without modifying it.
   */
  static getCanonicalLODScene(faction: CharacterFaction, lodIndex: number): THREE.Group | undefined {
    const template = this.templates.get(faction)
    return template?.levels[lodIndex]?.scene
  }

  /** Every loaded faction and asset-ID template level; instances share these materials and textures. */
  static forEachLoadedTemplateScene(callback: (levelScene: THREE.Group) => void): void {
    for (const template of [...this.templates.values(), ...this.assets.values()]) {
      for (const gltf of template.levels) callback(gltf.scene)
    }
  }

  static forEachLODLevel(callback: (levelScene: THREE.Group, faction: CharacterFaction, lodIndex: number) => void): void {
    for (const [faction, template] of this.templates) {
      template.levels.forEach((gltf, index) => {
        callback(gltf.scene, faction, index)
      })
    }
  }

  /** A simulation nobody draws: bodies keep the primary rig that combat reads, without far levels or skins. */
  static undrawn = false

  static createCharacterInstance(config: CharacterVisualConfig, assetId?: string): HumanoidCharacterInstance {
    assetId = resolveHumanoidAssetId(config, assetId)
    const template = assetId ? this.assets.get(assetId) : this.templates.get(config.faction)
    if (!template) throw new Error(`HumanoidAssetRegistry is not preloaded for ${assetId ?? config.faction}`)
    const sharedLodPose = Boolean(template.manifest.selectedSource || template.manifest.sharedLodPose)
    const root = new THREE.Group()
    root.name = `${assetId ?? config.faction}-humanoid-v2`
    const lod = new THREE.LOD()
    const mixers: THREE.AnimationMixer[] = []
    const clipsPerLevel: THREE.AnimationClip[][] = []
    const rawClipsPerLevel: THREE.AnimationClip[][] = []
    let primaryScene: THREE.Group | null = null
    let skeleton: THREE.Skeleton | null = null
    const levels = this.undrawn ? template.levels.slice(0, 1) : template.levels
    const libraryKey = `${assetId ?? ''}:${levels.length}`
    const library = template.clipLibraries?.get(libraryKey)
    shareParsedTrackNames()
    levels.forEach((gltf, index) => {
      primeSkinnedTemplateBounds(gltf.scene)
      keepRestPose(gltf.scene)
      const level = cloneActorModel(gltf.scene)
      configureMultiInfluenceSkinning(level)
      level.name = `${assetId ?? config.faction}-lod${index}`
      level.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = config.faction === 'roman' && !template.manifest.sharedLodPose && template.manifest.selectedSource?.rig !== 'roman54'
            ? shouldRomanHumanoidCastShadow(object.name, index)
            : index < 2
          object.receiveShadow = true
          object.userData.originalMat = object.material
        }
      })
      const preserveOriginalLod2 = import.meta.env.DEV && typeof window !== 'undefined'
        && new URLSearchParams(window.location.search).has('humanoidLod2Original')
      if (config.faction === 'roman' && !config.civilian && index === 2 && !preserveOriginalLod2 && template.romanLod2Consolidation) {
        const representationControl = consolidateRomanLod2(level, template.romanLod2Consolidation)
        if (representationControl) level.userData.humanoidLod2RepresentationControl = representationControl
        cullRomanLod2TinyDetails(level)
      }
      if (config.faction === 'viking' && !assetId && !template.manifest.selectedSource) {
        const head = findBone(level, REQUIRED_BONES.head)
        findSocket(level, ['socket_head'], head, 'socket_head').add(createVikingHornAccessory(index < 2))
      }
      if (index === 0 && ['ordinary22', 'roman54', 'varangian63'].includes(template.manifest.selectedSource?.rig ?? '')) shareIdenticalSkinSkeletons(level)
      if (sharedLodPose && primaryScene) shareSelectedLodPose(primaryScene, level)
      // After LOD2 meshes share the primary skeleton, so merged pairs bind to it directly.
      if (index === 2 && !preserveOriginalLod2 && template.vikingCaptainLod2Consolidation) consolidateVikingCaptainLod2(level, template.vikingCaptainLod2Consolidation)
      else if (index === 2 && !preserveOriginalLod2 && template.genericLod2Consolidation) consolidateGenericLod2(level, template.genericLod2Consolidation, assetId ?? config.faction)
      // Hidden LOD levels are never drawn. A shared-pose level has no skeleton of its own; an
      // independent level re-walks its whole subtree (force) on the frame THREE.LOD shows it.
      if (sharedLodPose ? index > 0 : SKIP_HIDDEN_MATRIX_SUBTREES) skipMatrixWorldWhenHidden(level)
      lod.addLevel(level, HUMANOID_LOD_DISTANCES[index])
      if (sharedLodPose && index > 0) return
      mixers.push(new THREE.AnimationMixer(level))
      if (!library) {
        const animations = template.animationClips?.[index] ?? gltf.animations
        const clips = new Map(sharedProjectAnimationClips().map((clip) => [clip.name, clip]))
        for (const clip of animations) clips.set(clip.name, clip)
        if (!assetId || !animations.some(clip => clip.name === 'mounted')) clips.set('mounted', createMountedIdleClip(clips.get('idle')!, template.manifest.preserveMountedFingerTracks))
        const rawClips = new Map(sharedProjectAnimationClips().map((clip) => [clip.name, clip]))
        for (const clip of gltf.animations) rawClips.set(clip.name, clip)
        for (const supplemental of template.manifest.animations?.supplemental ?? []) {
          const clip = animations.find(clip => clip.name === supplemental.clip)
          if (clip) rawClips.set(clip.name, clip)
        }
        if (template.manifest.sharedLodPose || ['ordinary22', 'roman54', 'varangian63'].includes(template.manifest.selectedSource?.rig ?? '')) {
          if (!clips.has('hit')) clips.set('hit', sharedReplacementHitClip())
          if (!rawClips.has('hit')) rawClips.set('hit', sharedReplacementHitClip())
        }
        if (!assetId || !gltf.animations.some(clip => clip.name === 'mounted')) rawClips.set('mounted', createMountedIdleClip(rawClips.get('idle')!, template.manifest.preserveMountedFingerTracks))
        rawClipsPerLevel.push([...rawClips.values()])
        for (const clip of template.bowClips?.[index] ?? []) clips.set(clip.name, clip)
        clipsPerLevel.push([...clips.values()])
      }
      if (index === 0) {
        primaryScene = level
        skeleton = firstSkinnedMesh(level).skeleton
      }
    })
    if (this.undrawn && primaryScene) dropSpareSkins(primaryScene)
    root.add(lod)
    if (!primaryScene || !skeleton) throw new Error(`Failed to clone ${config.faction} humanoid`)
    const animation = new MixerController(mixers, clipsPerLevel, rawClipsPerLevel, template.manifest.animations?.embedded, template.manifest.relaxedLeftThumbForward, library)
    if (!library) (template.clipLibraries ??= new Map()).set(libraryKey, animation.library)
    const rig = createHumanoidRigAdapter(primaryScene, animation)
    rig.swordGripFrame = template.manifest.swordGripFrames?.lod0
    rig.rangedGripFrame = template.manifest.rangedGripFrames?.lod0
      ?? (template.manifest.selectedSource ? rig.swordGripFrame : undefined)
    rig.right.handSocket.userData.banditFootAxe = animation.has('axeAttack1HFoot')
    if (template.manifest.forwardAxeCarry) rig.right.handSocket.userData.forwardAxeCarryRoot = root
    if (template.manifest.selectedSource || template.manifest.sharedLodPose) rig.meleeTipFollowsVisual = true
    if (template.manifest.selectedSource) {
      rig.right.handSocket.userData.naturalFootAxeCarry = template.manifest.selectedSource.rig === 'roman54'
      rig.right.handSocket.userData.vikingFootAxeCarry = ['ordinary22', 'varangian63'].includes(template.manifest.selectedSource.rig)
      const authoredAxeSocket = (primaryScene as THREE.Group).getObjectByName('socket_axe_2h_r')
      if (authoredAxeSocket) rig.right.handSocket.userData.authoredAxeSocket = authoredAxeSocket
      const authoredAxe1Socket = (primaryScene as THREE.Group).getObjectByName('socket_axe_1h_r')
      if (authoredAxe1Socket) rig.right.handSocket.userData.authoredAxe1Socket = authoredAxe1Socket
    }
    if (template.manifest.handGripFrames?.left) {
      const leftGrip = readHandFrame(template.manifest)!
      rig.handGripFrames = { left: leftGrip }
      if (rig.left?.handSocket) {
        rig.left.handSocket.userData.handGripFrame = leftGrip
      }
    }
    for (const [index, level] of lod.levels.entries()) {
      if (sharedLodPose && index > 0) continue
      const frames = level.object.userData.equipmentGripFrames as EquipmentGripFrames | undefined
      if (frames) {
        const layerRig = createHumanoidRigAdapter(level.object, animation)
        layerRig.swordGripFrame = template.manifest.swordGripFrames?.[(['lod0', 'lod1', 'lod2'] as const)[index]]
        animation.equipmentLayers[index] = new CharacterEquipmentPose(level.object, layerRig, frames, template.manifest.bakedEquipmentActions, template.manifest.bowFullBodyStance, template.manifest.selectedSource, template.manifest.clothRig, template.manifest.relaxedLeftThumbForward, template.manifest.swordCarryGrips, template.manifest.alignAuthoredCarryGrip, template.manifest.articulatedFingerPoses)
      }
    }
    rig.right.handSocket.userData.articulatedAxeContact = !!template.manifest.articulatedFingerPoses?.axeGripProfile
    const updateEquipmentSockets = createEquipmentSocketProxies(root, rig, (template.manifest.swordCarryGrips || template.manifest.alignAuthoredCarryGrip || template.manifest.articulatedFingerPoses?.swordGripCenterLocal) ? () => animation.equipmentLayers[0]?.rightEquipmentHandCorrection : undefined, template.manifest.articulatedFingerPoses?.shieldGripCenterLocal ? () => animation.equipmentLayers[0]?.leftEquipmentHandCorrection : undefined)
    const handBounds: Array<{ mesh: THREE.SkinnedMesh, wrist: THREE.Bone, radius: number }> = []
    root.traverse(node => {
      if (!(node instanceof THREE.SkinnedMesh)) return
      const bound = node.userData.animatedHandBound as { bone: string, radius: number } | undefined
      if (!bound) return
      const wrist = node.skeleton.bones.find(bone => bone.name === bound.bone)
      if (!wrist || !Number.isFinite(bound.radius) || bound.radius <= 0) throw new Error('Invalid animated hand bound')
      node.boundingSphere = new THREE.Sphere()
      handBounds.push({ mesh: node, wrist, radius: bound.radius })
    })
    const handBoundTransform = new THREE.Matrix4()
    animation.onPoseEvaluated = (primaryPoseCurrent = false) => {
      updateEquipmentSockets(primaryPoseCurrent)
      for (const { mesh, wrist, radius } of handBounds) {
        mesh.updateWorldMatrix(true, false)
        handBoundTransform.copy(mesh.matrixWorld).invert().multiply(wrist.matrixWorld)
        mesh.boundingSphere!.center.setFromMatrixPosition(handBoundTransform)
        mesh.boundingSphere!.radius = radius * handBoundTransform.getMaxScaleOnAxis()
      }
    }
    if (template.manifest.swordCarryGrips && rig.right.handSocket) rig.right.handSocket.userData.anatomicalSwordCarry = true
    animation.onPoseEvaluated()
    animation.play('idle')
    animation.setVisibleLOD(0)
    stopBoneEulerSync(root)
    hideBoneOnlySubtrees(root)
    const skeletonCache = installCachedSkeletonUpdate(root)
    animation.onSkeletonDirty = () => skeletonCache.markDirty()
    animation.isSkeletonDirty = () => skeletonCache.dirty
    // THREE.LOD switches levels inside renderer.render, after the scene's matrix walk. Sync the
    // newly chosen level here so even a switch between throttled ticks renders the right pose.
    // A level skipped while hidden (skipMatrixWorldWhenHidden) still holds the matrices of the
    // last frame it was drawn, and the skeleton cache only refreshes bone-only subtrees and their
    // ancestors; a bone carrying a mesh with no bone-only child below it (the bandit's hand_r
    // holding its authored hammer) would keep its old world position and drag the skin there.
    // Re-walk the shown level after its pose catch-up so the skeleton is rebuilt from it.
    let lastLodLevel = lod.getCurrentLevel()
    lod.update = (camera) => {
      THREE.LOD.prototype.update.call(lod, camera)
      const level = lod.getCurrentLevel()
      const switched = level !== lastLodLevel
      if (switched) {
        lastLodLevel = level
        skeletonCache.markDirty()
      }
      animation.setVisibleLOD(level)
      if (switched) lod.levels[level]?.object.updateMatrixWorld(true)
    }
    return {
      root,
      skeleton,
      mixers,
      rig,
      attribution: template.manifest.attribution,
      update: (dt, cameraDistance = 0, inFrustum = true) => animation.update(dt, cameraDistance, inFrustum),
      dispose: () => {
        animation.stop()
        disposeHumanoidInstanceSkeletons(root)
        for (const mixer of mixers) mixer.uncacheRoot(mixer.getRoot())
        root.removeFromParent()
      },
    }
  }

  static createCharacterVisual(root: THREE.Group, config: CharacterVisualConfig, assetId?: string): CharacterVisualParts {
    const instance = this.createCharacterInstance(config, assetId)
    root.add(instance.root)
    const headMesh = firstSkinnedMesh(instance.root)
    const materials = Array.isArray(headMesh.material) ? headMesh.material : [headMesh.material]
    const headMaterial = materials.find((material): material is THREE.MeshStandardMaterial => material instanceof THREE.MeshStandardMaterial)
    if (!headMaterial) throw new Error(`${config.faction} humanoid has no standard PBR material`)
    return {
      bodyMesh: instance.root,
      headMesh,
      bodyMaterial: headMaterial,
      headMaterial,
      rightArm: instance.rig.right.shoulder,
      leftArm: instance.rig.left.shoulder,
      rig: instance.rig,
    }
  }
}
