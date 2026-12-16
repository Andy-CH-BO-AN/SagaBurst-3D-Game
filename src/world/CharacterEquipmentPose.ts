import { minimumReachableShoulderSwing } from './AuthoredCarryGrip'
import { punchExtension, UNARMED_DURATION } from '../combat/UnarmedCombat'
import { MOUNT_BARREL, MOUNT_SADDLE_FLAP, solveSeatedLeg } from './MountedLegFit'
import { MITTEN_MORPHS } from './MittenHandShape'
import { fingerContactOwnership, type ArticulatedFingerPoses } from './FingerContactPolicy'
import { FittedHumanoidCloth, type FittedHumanoidClothRig } from './FittedHumanoidCloth'
import * as THREE from 'three'
import type { ArmRig, CharacterRig, MountedPoseKind } from './CharacterVisuals'
import { applyCharacterCrouchPose, applyCharacterMountedPose, setRigRotation } from './CharacterVisuals'
import { AXE_HIT_TIMES, COMBAT_ANIMATION_PROFILES } from './CharacterCombatAnimator'
import { axeRecoveryWeight, naturalAxeHandMatrix, swordHandMatrix, type WeaponGripSections } from './SwordAttachmentContract'
import { equipmentWeaponFrame, type EquipmentGripFrame, type EquipmentGripFrames } from './EquipmentAttachmentContract'
import { XONGKORO_VISUAL } from '../movement/XongkoroConfig'
import { SelectedMountedSkirt, type SelectedHumanoidSource } from './SelectedHumanoidSource'
import { BOW_ARROW_REST, BOW_STRING_CONTACT } from './BowDrawHand'
import { angleDifference, mountedBowTorsoTurn, MOUNTED_BOW_MAX_PITCH } from '../movement/MountedArcherOrbit'
import { currentWorldQuaternion, localToWorldBelow, refreshWorldBelow, worldPositionBelow, worldQuaternionBelow, worldToLocalBelow } from './AnchoredWorldMatrix'
const smooth = (x: number): number => { const t = THREE.MathUtils.clamp(x, 0, 1); return t * t * (3 - 2 * t) }
/** Battle-formation overhead shield: hand height above the hips, reach in front, and the board's tilt to face up. */
const SHIELD_OVERHEAD = {
  height: .98,
  forward: .2,
  tilt: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
} as const
/** Defending second-rank shield: raised forward-and-up at 45° to bridge the gap between crouched front and overhead ranks. */
const SHIELD_FRONT_HIGH = {
  height: .72,
  forward: .44,
  tilt: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 4),
} as const
const SHIELD_POSE = { side: 0.36, height: 0.12, forward: 0.26 }
/** Extra forward reach of the shield hand at the peak of a shield bash (m). */
const SHIELD_PUSH_REACH = 0.24

export interface EquipmentPoseState {
  shield: boolean
  carryWeapon?: 'sword' | 'axe'
  /** Current selected attachment, including mounted carry rotation. */
  axeHandFrame?: { center: THREE.Vector3, rotation: THREE.Quaternion }
  axeGripProfile?: string
  prepareAxeAttachment?: (state: EquipmentPoseState) => void
  /** Actual sword kind; a mace also uses the legacy sword attachment owner. */
  actualSword?: boolean
  /** Measured selected handle cross-section, sampled once on attachment. */
  swordGripSections?: WeaponGripSections
  shieldRaised?: boolean
  /** Battle-formation shield: crouched front, standing front, 45° forward-up, or overhead through every action. */
  shieldPose?: 'crouchFront' | 'front' | 'frontHigh' | 'overhead'
  /** 0..1 shield bash: the raised front shield is driven forward by the arm. */
  shieldPush?: number
  lance: boolean
  mounted: boolean
  /** Ground Orbit aim relative to saddle heading; pelvis and legs keep +Z. */
  mountedBowAim?: Readonly<{ yaw: number; pitch: number }>
  moving?: boolean
  flightLean?: number
  /** Mixer-owned: a bow clip still contributes, including its return-to-idle fade. */
  sampledBowPose?: boolean
  /** Actual upper-body locomotion contribution, excluding bow leg-only layers. */
  relaxedHandWeight?: number
  mountKind: MountedPoseKind
  action: string
  elapsed: number
  /** Only measured, trimmed 2H actions opt into continuous pose corrections. */
  continuousAxeAction?: boolean
  /** Which hand holds something; fingerless hands wrap it, otherwise they rest in an empty grip. */
  rightGrip?: boolean
  leftGrip?: boolean
  /** An imported punch clip owns the fist arms; the procedural solve is skipped (shield arm still solves). */
  punchClip?: boolean
  alive: boolean
}
export interface SwordCarryGripProfile {
  palmRadius: number
  fingerRadius: number
  /** Measured palm skin thickness beyond the legacy mathematical contact plane. */
  palmSurfaceOffset: number
  /** Along-finger placement of the natural curled contact area. */
  palmFingerOffset: number
  digits: Record<string, [number, number, number, number]>
}
export const createEquipmentPoseState = (): EquipmentPoseState => ({ shield: false, lance: false, mounted: false, mountKind: 'HORSE', action: 'idle', elapsed: 0, alive: true })

interface ArmBendContinuity {
  ready: boolean
  axis: THREE.Vector3
  bend: THREE.Vector3
  twist: number
  upperReady: boolean
  upperX: THREE.Vector3
  upperY: THREE.Vector3
  upperTransported: THREE.Quaternion
  upperTwist: number
}

/** 只旋轉骨骼的兩節 IK；明確肘平面避免手臂翻面。 */
const PUNCH_TORSO_YAW = .32
const PUNCH_SHIELD_TORSO_YAW = .18
interface PunchPose { local: THREE.Quaternion; inward: 1 | -1; gripAlong: number }

const punchFinger = new THREE.Vector3()
const punchThumb = new THREE.Vector3()
const punchThird = new THREE.Vector3()
const punchBasisMatrix = new THREE.Matrix4()
/** Writes the rotation whose X/Y columns are the given finger and (orthogonalised) thumb directions. */
function punchBasis(finger: THREE.Vector3, thumb: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  punchFinger.copy(finger).normalize()
  punchThumb.copy(thumb).addScaledVector(punchFinger, -thumb.dot(punchFinger)).normalize()
  return out.setFromRotationMatrix(punchBasisMatrix.makeBasis(punchFinger, punchThumb, punchThird.crossVectors(punchFinger, punchThumb)))
}

interface HandAnatomy { finger: THREE.Vector3; thumb: THREE.Vector3; palm: THREE.Vector3 }

/** Hand-local axes measured from the finger bones (some manifests carry default grip directions that don't match
 * the fingers), falling back to the grip frame on fingerless rigs. `inward` is +1 for the right hand's +X. */
function measureHandAnatomy(wrist: THREE.Object3D, frame: EquipmentGripFrame, inward: 1 | -1): HandAnatomy {
  const base = (pattern: RegExp) => wrist.children.find(child => child instanceof THREE.Bone && pattern.test(child.name))?.position
  const index = base(/index/i), pinky = base(/pinky|little/i), middle = base(/middle/i) ?? index
  const finger = middle ? middle.clone().normalize() : new THREE.Vector3(...frame.fingerDirection).normalize()
  const thumb = index && pinky ? index.clone().sub(pinky) : new THREE.Vector3(...frame.gripAxisLocal)
  thumb.addScaledVector(finger, -thumb.dot(finger)).normalize()
  // Right hand: fingers x thumb points out of the back of the hand; left hand: out of the palm.
  const palm = new THREE.Vector3().crossVectors(finger, thumb).multiplyScalar(-inward).normalize()
  return { finger, thumb, palm }
}

function createPunchPose(wrist: THREE.Object3D, frame: EquipmentGripFrame, inward: 1 | -1): PunchPose {
  const { finger, thumb } = measureHandAnatomy(wrist, frame, inward)
  return { local: punchBasis(finger, thumb, new THREE.Quaternion()).invert(), inward,
    gripAlong: new THREE.Vector3(...frame.gripCenterLocal).dot(finger) }
}

interface SeatJoint { node: THREE.Object3D; position: THREE.Vector3; rotation: THREE.Quaternion }
interface SeatLegBind { hip: SeatJoint; knee: SeatJoint; ankle: SeatJoint; toe: THREE.Vector3; side: 1 | -1 }
interface SeatBind { pelvis: THREE.Vector3; pelvisRotation: THREE.Quaternion; legs: SeatLegBind[] }

/** Bind pose in world metres relative to the rider root (bones may carry the asset's uniform scale). */
function captureSeatBind(root: THREE.Object3D, rig: CharacterRig): SeatBind {
  root.updateWorldMatrix(true, true)
  const rootPosition = root.getWorldPosition(new THREE.Vector3()), rootInverse = root.getWorldQuaternion(new THREE.Quaternion()).invert()
  const position = (node: THREE.Object3D) => node.getWorldPosition(new THREE.Vector3()).sub(rootPosition).applyQuaternion(rootInverse)
  const rotation = (node: THREE.Object3D) => node.getWorldQuaternion(new THREE.Quaternion()).premultiply(rootInverse)
  const joint = (node: THREE.Object3D): SeatJoint => ({ node, position: position(node), rotation: rotation(node) })
  const pelvisBone = rig.leftLeg.hip.parent!
  return { pelvis: position(pelvisBone), pelvisRotation: rotation(pelvisBone), legs: [rig.leftLeg, rig.rightLeg].map(leg => {
    const hip = joint(leg.hip)
    return { hip, knee: joint(leg.knee), ankle: joint(leg.ankle), toe: position(leg.foot), side: (hip.position.x >= 0 ? 1 : -1) as 1 | -1 }
  }) }
}

function solveSeatBind(bind: SeatBind, barrel: readonly number[], saddleFlap?: number): Array<{ node: THREE.Object3D, q: THREE.Quaternion }> {
  const result: Array<{ node: THREE.Object3D, q: THREE.Quaternion }> = []
  const up = new THREE.Vector3(0, 1, 0)
  const hingeFrame = (direction: THREE.Vector3, hinge: THREE.Vector3) => new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(direction, hinge, new THREE.Vector3().crossVectors(direction, hinge)))
  for (const leg of bind.legs) {
    const thighRest = leg.knee.position.clone().sub(leg.hip.position), calfRest = leg.ankle.position.clone().sub(leg.knee.position), footRest = leg.toe.clone().sub(leg.ankle.position)
    const solved = solveSeatedLeg(leg.hip.position.clone().sub(bind.pelvis), thighRest.length(), calfRest.length(), leg.side, barrel, saddleFlap)
    thighRest.normalize(); calfRest.normalize()
    // Carry the bind's knee hinge onto the solved plane, so the knee bends one way and neither bone rolls.
    const hingeRest = new THREE.Vector3().crossVectors(thighRest, calfRest).normalize()
    const hinge = new THREE.Vector3().crossVectors(solved.thigh, solved.calf).normalize()
    const pose = (from: THREE.Vector3, to: THREE.Vector3, rest: THREE.Quaternion) => {
      const restHinge = hingeRest.clone().addScaledVector(from, -hingeRest.dot(from)).normalize()
      const toHinge = hinge.clone().addScaledVector(to, -hinge.dot(to)).normalize()
      return hingeFrame(to, toHinge).multiply(hingeFrame(from, restHinge).invert()).multiply(rest)
    }
    const hipWorld = pose(thighRest, solved.thigh, leg.hip.rotation), kneeWorld = pose(calfRest, solved.calf, leg.knee.rotation)
    // The foot stays level and points forward, toes slightly out.
    const ankleWorld = new THREE.Quaternion().setFromAxisAngle(up, leg.side * .15)
      .multiply(new THREE.Quaternion().setFromUnitVectors(footRest.normalize(), new THREE.Vector3(0, footRest.y, Math.hypot(footRest.x, footRest.z)).normalize())).multiply(leg.ankle.rotation)
    // The saddle masks the pelvis to its bind, so bind rotations are the parents here.
    result.push({ node: leg.hip.node, q: bind.pelvisRotation.clone().invert().multiply(hipWorld) },
      { node: leg.knee.node, q: hipWorld.clone().invert().multiply(kneeWorld) },
      { node: leg.ankle.node, q: kneeWorld.clone().invert().multiply(ankleWorld) })
  }
  return result
}

interface FistFinger { node: THREE.Object3D; fist: THREE.Quaternion }
const FIST_FINGER_CURL = [1.25, 1.35, 1, .3]
const FIST_THUMB_CURL = [0, .35, .3, .1]

/** Absolute closed-fist rotations. Fingers bend toward the palm about one axis across the hand; the thumb swings
 * across their front. Expressed in each joint's bind frame so per-frame writes cannot accumulate. */
function createFistFingers(wrist: THREE.Object3D, frame: EquipmentGripFrame, inward: 1 | -1): FistFinger[] {
  const { finger, thumb, palm } = measureHandAnatomy(wrist, frame, inward)
  const fingerAxis = new THREE.Vector3().crossVectors(finger, palm).normalize()
  // The thumb lies across the front of the curled fingers, whatever direction its bind pose points.
  const across = finger.clone().multiplyScalar(.55).addScaledVector(thumb, -.75).addScaledVector(palm, .35).normalize()
  const thumbAxis = new THREE.Vector3().crossVectors(across, palm).normalize()
  const result: FistFinger[] = []
  const bones = (node: THREE.Object3D) => node.children.filter(child => child instanceof THREE.Bone && !/socket|sole|contact|grip/i.test(child.name))
  const visit = (node: THREE.Object3D, depth: number, chain: THREE.Quaternion, chainFist: THREE.Quaternion, isThumb: boolean) => {
    for (const child of bones(node)) {
      const thumbChain = isThumb || /thumb/i.test(child.name)
      const toNode = chain.clone().multiply(child.quaternion)
      let fist: THREE.Quaternion
      const next = bones(child)[0]
      if (thumbChain && depth === 0 && next) {
        // Aim this joint's bone along `across`, expressed in the hand frame.
        const bone = next.position.clone().applyQuaternion(toNode).normalize()
        fist = new THREE.Quaternion().setFromUnitVectors(bone, across).multiply(toNode)
      } else {
        const axis = thumbChain ? thumbAxis : fingerAxis
        const angle = (thumbChain ? FIST_THUMB_CURL : FIST_FINGER_CURL)[Math.min(depth, 3)]
        fist = chainFist.clone().multiply(child.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(axis.clone().applyQuaternion(toNode.clone().invert()), angle))
      }
      result.push({ node: child, fist: chainFist.clone().invert().multiply(fist) })
      visit(child, depth + 1, toNode, fist, thumbChain)
    }
  }
  visit(wrist, 0, new THREE.Quaternion(), new THREE.Quaternion(), false)
  return result
}

/** Working values of one solve; no solve runs inside another, so every arm shares them. */
const ARM_SCRATCH = {
  lowerRotation: new THREE.Quaternion(),
  upperRotation: new THREE.Quaternion(),
  swing: new THREE.Quaternion(),
  inverseRoot: new THREE.Matrix4(),
  rootQ: new THREE.Quaternion(),
  parentQ: new THREE.Quaternion(),
  q: new THREE.Quaternion(),
  shoulder: new THREE.Vector3(),
  elbow: new THREE.Vector3(),
  wrist: new THREE.Vector3(),
  axis: new THREE.Vector3(),
  bend: new THREE.Vector3(),
  x: new THREE.Vector3(),
  y: new THREE.Vector3(),
  sampledElbow: new THREE.Vector3(),
  sampledShoulder: new THREE.Vector3(),
  sampledWrist: new THREE.Vector3(),
  sampledUpper: new THREE.Quaternion(),
  sampledLower: new THREE.Quaternion(),
}

class ArmSolver {
  private readonly neutralShoulder = new THREE.Quaternion()
  private readonly neutralElbow = new THREE.Quaternion()
  private readonly lowerRotation = ARM_SCRATCH.lowerRotation
  private readonly upperRotation = ARM_SCRATCH.upperRotation
  private readonly upperAxis = new THREE.Vector3()
  private readonly neutralWrist = new THREE.Quaternion()
  private readonly lowerAxis = new THREE.Vector3()
  private readonly swing = ARM_SCRATCH.swing
  private readonly inverseRoot = ARM_SCRATCH.inverseRoot
  private readonly rootQ = ARM_SCRATCH.rootQ
  private readonly parentQ = ARM_SCRATCH.parentQ
  private readonly q = ARM_SCRATCH.q
  private readonly shoulder = ARM_SCRATCH.shoulder
  private readonly elbow = ARM_SCRATCH.elbow
  private readonly wrist = ARM_SCRATCH.wrist
  private readonly axis = ARM_SCRATCH.axis
  private readonly bend = ARM_SCRATCH.bend
  private readonly x = ARM_SCRATCH.x
  private readonly y = ARM_SCRATCH.y
  private readonly sampledElbow = ARM_SCRATCH.sampledElbow
  private readonly sampledShoulder = ARM_SCRATCH.sampledShoulder
  private readonly sampledWrist = ARM_SCRATCH.sampledWrist
  private readonly sampledUpper = ARM_SCRATCH.sampledUpper
  private readonly sampledLower = ARM_SCRATCH.sampledLower
  private readonly upperLength: number
  private readonly lowerLength: number
  readonly gripScale = new THREE.Vector3(1, 1, 1)
  get maxReach(): number { return this.upperLength + this.lowerLength - .00101 }

  constructor(private readonly root: THREE.Object3D, private readonly arm: ArmRig, private readonly side: number, rootSpaceMetrics = false) {
    root.updateMatrixWorld(true)
    this.neutralWrist.copy(arm.wrist.quaternion).invert()
    this.neutralElbow.copy(arm.elbow.quaternion).invert()
    this.neutralShoulder.copy(root.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(arm.shoulder.getWorldQuaternion(new THREE.Quaternion()))
    this.upperAxis.copy(arm.elbow.position).normalize()
    this.lowerAxis.copy(arm.wrist.position).normalize()
    this.upperLength = arm.elbow.position.length()
    this.lowerLength = arm.wrist.position.length()
    if (rootSpaceMetrics) {
      // Asset normalization can live above the arm bones. Contact targets are
      // root-local, so use lengths and hand offsets in that same metric space.
      this.inverseRoot.copy(root.matrixWorld).invert()
      arm.shoulder.getWorldPosition(this.shoulder).applyMatrix4(this.inverseRoot)
      arm.elbow.getWorldPosition(this.elbow).applyMatrix4(this.inverseRoot)
      arm.wrist.getWorldPosition(this.wrist).applyMatrix4(this.inverseRoot)
      this.upperLength = this.shoulder.distanceTo(this.elbow)
      this.lowerLength = this.elbow.distanceTo(this.wrist)
      this.inverseRoot.multiply(arm.wrist.matrixWorld).decompose(this.wrist, this.q, this.gripScale)
    }
  }

  solve(gripTarget: THREE.Vector3, handRotation: THREE.Quaternion, frame: EquipmentGripFrame, bodyRotation?: THREE.Quaternion, followSampledPose = false, alignForearmRoll = false, continuity?: ArmBendContinuity, sampledFrame?: { rotation: THREE.Quaternion; pivot: THREE.Vector3 }): void {
    // Refresh root before reading matrixWorld; bone getters refresh their own
    // ancestor paths. Keep the solved arm subtree updates below for callers.
    this.root.updateWorldMatrix(true, false)
    this.inverseRoot.copy(this.root.matrixWorld).invert()
    currentWorldQuaternion(this.root, this.rootQ)
    worldPositionBelow(this.arm.shoulder, this.root, this.shoulder).applyMatrix4(this.inverseRoot)
    if (followSampledPose) {
      this.sampledShoulder.copy(this.shoulder)
      worldPositionBelow(this.arm.elbow, this.root, this.sampledElbow).applyMatrix4(this.inverseRoot)
      worldPositionBelow(this.arm.wrist, this.root, this.sampledWrist).applyMatrix4(this.inverseRoot)
      this.parentQ.copy(this.rootQ).invert()
      worldQuaternionBelow(this.arm.shoulder, this.root, this.sampledUpper).premultiply(this.parentQ)
      worldQuaternionBelow(this.arm.elbow, this.root, this.sampledLower).premultiply(this.parentQ)
      if (sampledFrame) {
        this.sampledShoulder.sub(sampledFrame.pivot).applyQuaternion(sampledFrame.rotation).add(sampledFrame.pivot)
        this.sampledElbow.sub(sampledFrame.pivot).applyQuaternion(sampledFrame.rotation).add(sampledFrame.pivot)
        this.sampledWrist.sub(sampledFrame.pivot).applyQuaternion(sampledFrame.rotation).add(sampledFrame.pivot)
        this.sampledUpper.premultiply(sampledFrame.rotation)
        this.sampledLower.premultiply(sampledFrame.rotation)
      }
    }
    this.wrist.fromArray(frame.gripCenterLocal).multiply(this.gripScale).applyQuaternion(handRotation).negate().add(gripTarget)
    this.axis.subVectors(this.wrist, this.shoulder)
    const requested = this.axis.length()
    const distance = THREE.MathUtils.clamp(requested, Math.abs(this.upperLength - this.lowerLength) + 0.001, this.upperLength + this.lowerLength - 0.001)
    this.axis.normalize()
    this.wrist.copy(this.shoulder).addScaledVector(this.axis, distance)
    this.bend.set(this.side < 0 ? -0.15 : 0.65, -1, this.side < 0 ? -0.35 : -0.1)
    if (bodyRotation) this.bend.applyQuaternion(bodyRotation)
    if (followSampledPose) this.bend.subVectors(this.sampledElbow, this.shoulder)
    this.bend.addScaledVector(this.axis, -this.bend.dot(this.axis))
    const poleRatio = continuity ? this.bend.length() / this.upperLength : 1
    const conditionedPole = continuity?.ready && poleRatio < .25
    if (conditionedPole) {
      // Only opted-in 2H conditions the poorly defined sampled elbow plane.
      // Below sin(angle)=.25, transport a root-space reference and smoothly
      // recover the sampled plane's unwrapped angle. Outside this cone
      // use the original solution exactly; no grip target is moved.
      this.y.copy(continuity.bend).applyQuaternion(this.swing.setFromUnitVectors(continuity.axis, this.axis))
      this.y.addScaledVector(this.axis, -this.y.dot(this.axis)).normalize()
      if (this.bend.lengthSq() >= 1e-12) {
        this.bend.normalize()
        const angle = Math.atan2(this.x.crossVectors(this.y, this.bend).dot(this.axis), this.y.dot(this.bend))
        continuity.twist += Math.atan2(Math.sin(angle - continuity.twist), Math.cos(angle - continuity.twist))
      }
      this.bend.copy(this.y).applyQuaternion(this.swing.setFromAxisAngle(this.axis, continuity.twist * smooth(poleRatio / .25)))
      continuity.bend.copy(this.y)
    } else {
      if (continuity && this.bend.lengthSq() < 1e-12) {
        this.bend.set(Math.abs(this.axis.y) < .9 ? 0 : 1, Math.abs(this.axis.y) < .9 ? 1 : 0, 0)
        this.bend.addScaledVector(this.axis, -this.bend.dot(this.axis))
      }
      this.bend.normalize()
    }
    if (continuity) {
      if (!conditionedPole) { continuity.bend.copy(this.bend); continuity.twist = 0 }
      continuity.axis.copy(this.axis); continuity.ready = true
    }
    const along = (this.upperLength ** 2 - this.lowerLength ** 2 + distance ** 2) / (2 * distance)
    this.elbow.copy(this.shoulder).addScaledVector(this.axis, along).addScaledVector(this.bend, Math.sqrt(Math.max(0, this.upperLength ** 2 - along ** 2)))
    if (followSampledPose) {
      // Move the sampled elbow plane to the new grasp with shortest swings.
      // Palm pronation must not be propagated backwards into the shoulder.
      this.x.subVectors(this.sampledWrist, this.sampledElbow).normalize()
      this.y.subVectors(this.wrist, this.elbow).normalize()
      this.lowerRotation.copy(this.sampledLower).premultiply(this.swing.setFromUnitVectors(this.x, this.y))
      if (alignForearmRoll) {
        // The selected rigs have no separate forearm-twist joints. Keep the
        // sampled elbow plane, but put grasp pronation in the forearm rather
        // than concentrating a full axial twist at the wrist/cuff seam.
        this.lowerRotation.copy(handRotation).multiply(this.neutralWrist)
        this.x.copy(this.lowerAxis).applyQuaternion(this.lowerRotation)
        this.lowerRotation.premultiply(this.swing.setFromUnitVectors(this.x, this.y))
      }
      this.x.subVectors(this.sampledElbow, this.sampledShoulder).normalize()
      this.y.subVectors(this.elbow, this.shoulder).normalize()
      this.swing.setFromUnitVectors(this.x, this.y)
      if (continuity) {
        const upperDot = this.x.dot(this.y)
        if (!continuity.upperReady || upperDot >= -.8) {
          continuity.upperTransported.copy(this.swing)
          continuity.upperTwist = 0
        } else {
          // Near antiparallel upper-arm directions, transport the swing from
          // both endpoint increments so it still maps x -> y exactly, then
          // smoothly recover the shortest-arc axial twist as upperDot -> -0.8.
          this.upperRotation.setFromUnitVectors(continuity.upperY, this.y)
          this.parentQ.setFromUnitVectors(this.x, continuity.upperX)
          continuity.upperTransported.premultiply(this.upperRotation).multiply(this.parentQ).normalize()
          this.upperRotation.copy(this.swing).multiply(this.parentQ.copy(continuity.upperTransported).invert()).normalize()
          const twist = 2 * Math.atan2(this.upperRotation.x * this.y.x + this.upperRotation.y * this.y.y + this.upperRotation.z * this.y.z, this.upperRotation.w)
          continuity.upperTwist += Math.atan2(Math.sin(twist - continuity.upperTwist), Math.cos(twist - continuity.upperTwist))
          this.swing.setFromAxisAngle(this.y, continuity.upperTwist * smooth((upperDot + 1) / .2)).multiply(continuity.upperTransported).normalize()
        }
        continuity.upperX.copy(this.x)
        continuity.upperY.copy(this.y)
        continuity.upperReady = true
      }
      this.q.copy(this.sampledUpper).premultiply(this.swing)
    } else {
      this.q.copy(handRotation).multiply(this.neutralWrist)
      this.x.copy(this.lowerAxis).applyQuaternion(this.q)
      this.y.subVectors(this.wrist, this.elbow).normalize()
      this.swing.setFromUnitVectors(this.x, this.y)
      this.lowerRotation.copy(this.q).premultiply(this.swing)
      this.q.copy(this.lowerRotation).multiply(this.neutralElbow)
      this.x.copy(this.upperAxis).applyQuaternion(this.q)
      this.y.subVectors(this.elbow, this.shoulder).normalize()
      this.swing.setFromUnitVectors(this.x, this.y)
      this.q.premultiply(this.swing)
      this.upperRotation.copy(this.q)
      this.q.copy(this.neutralShoulder)
      if (bodyRotation) this.q.premultiply(bodyRotation)
      this.x.copy(this.upperAxis).applyQuaternion(this.q)
      this.swing.setFromUnitVectors(this.x, this.y)
      this.q.premultiply(this.swing).slerp(this.upperRotation, 0.35)
    }
    // Each parent read below refreshes its own ancestor chain, so one subtree pass
    // after the last joint leaves exactly the matrices the old per-joint passes did.
    // Only the joint just written lies between consecutive parents, so each read
    // starts from the previous (still current) parent.
    worldQuaternionBelow(this.arm.shoulder.parent!, this.root, this.parentQ).invert()
    this.arm.shoulder.quaternion.copy(this.parentQ).multiply(this.rootQ).multiply(this.q)
    // Match forearm roll to the anatomical hand frame, then swing its long axis
    // to the wrist. This leaves flexion at the wrist without a 180-degree twist.
    this.q.copy(this.lowerRotation)
    worldQuaternionBelow(this.arm.elbow.parent!, this.arm.shoulder.parent!, this.parentQ).invert()
    this.arm.elbow.quaternion.copy(this.parentQ).multiply(this.rootQ).multiply(this.q)
    worldQuaternionBelow(this.arm.wrist.parent!, this.arm.elbow.parent!, this.parentQ).invert()
    this.arm.wrist.quaternion.copy(this.parentQ).multiply(this.rootQ).multiply(handRotation)
    this.arm.shoulder.updateWorldMatrix(false, true)
  }

}

/** 每個 LOD 一份骨架求值器；不持有或修正武器物件。 */
export function blendContinuousLocalQuaternion(
  saved: THREE.Quaternion,
  target: THREE.Quaternion,
  weight: number,
  prevDelta?: THREE.Quaternion,
  deltaScratch = new THREE.Quaternion(),
  axisScratch = new THREE.Vector3(),
): THREE.Quaternion {
  deltaScratch.copy(saved).invert().multiply(target).normalize()
  if (prevDelta ? deltaScratch.dot(prevDelta) < 0 : deltaScratch.w < 0) {
    deltaScratch.set(-deltaScratch.x, -deltaScratch.y, -deltaScratch.z, -deltaScratch.w)
  }
  prevDelta?.copy(deltaScratch)
  if (weight <= 0) target.copy(saved)
  else if (weight < 1) {
    axisScratch.set(deltaScratch.x, deltaScratch.y, deltaScratch.z)
    const sinHalf = axisScratch.length()
    if (sinHalf > 1e-8) {
      const angle = 2 * Math.atan2(sinHalf, deltaScratch.w)
      axisScratch.multiplyScalar(1 / sinHalf)
      target.setFromAxisAngle(axisScratch, angle * weight).premultiply(saved).normalize()
    } else target.copy(saved)
  }
  return deltaScratch
}

export class CharacterEquipmentPose {
  private continuousAxeClearanceYaw: number | undefined
  private continuousAxeLeftElapsed: number | undefined
  private hasContinuousAxeLeftOffset = false
  private readonly continuousAxeLeftOffset = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()]
  private hasContinuousRelaxedDelta = false
  private readonly continuousRelaxedDelta = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()]
  private readonly continuousAxeLeftPole: ArmBendContinuity = {
    ready: false, axis: new THREE.Vector3(), bend: new THREE.Vector3(), twist: 0,
    upperReady: false, upperX: new THREE.Vector3(), upperY: new THREE.Vector3(), upperTransported: new THREE.Quaternion(), upperTwist: 0,
  }
  private readonly continuousAxePalm = {
    ready: false, source: new THREE.Quaternion(), shaft: new THREE.Vector3(),
    transported: new THREE.Quaternion(), result: new THREE.Quaternion(), twist: 0,
  }
  private readonly fittedCloth?: FittedHumanoidCloth
  private readonly mountedSkirt?: SelectedMountedSkirt
  private readonly saved: Array<{ node: THREE.Object3D, q: THREE.Quaternion }> = []
  private applied = false
  private readonly left: ArmSolver
  private readonly axeRight: ArmSolver
  private readonly swordCarry: THREE.Quaternion
  private readonly axeCarry: THREE.Quaternion
  private readonly axe1Carry: THREE.Quaternion
  private readonly carrySaved = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()]
  private readonly carryBones: THREE.Object3D[]
  private readonly shieldL: THREE.Quaternion
  private readonly punchPoses: Record<'right' | 'left', PunchPose>
  private readonly punchRootInverse = new THREE.Quaternion()
  private readonly punchThumbGoal = new THREE.Vector3()
  private readonly punchForearm = new THREE.Vector3()
  private readonly punchElbow = new THREE.Vector3()
  private readonly punchFingers: Record<'right' | 'left', FistFinger[]>
  private readonly seatBind: SeatBind
  private readonly seatLegCache = new Map<MountedPoseKind, Array<{ node: THREE.Object3D, q: THREE.Quaternion }>>()
  private readonly shieldBody: THREE.Object3D
  private readonly shieldBindInverse = new THREE.Matrix4()
  private readonly shieldBodyDelta = new THREE.Matrix4()
  private readonly shieldBodyRotation = new THREE.Quaternion()
  private readonly shieldHandRotation = new THREE.Quaternion()
  private readonly target = new THREE.Vector3()
  private readonly attackAxis = new THREE.Vector3()
  private readonly attackRotation = new THREE.Quaternion()
  private readonly boneWorld = new THREE.Quaternion()
  private readonly parentInverse = new THREE.Quaternion()
  private readonly handWorld = new THREE.Quaternion()
  private readonly rootWorld = new THREE.Quaternion()
  private readonly axeGripInHand: THREE.Matrix4
  private readonly axeLeftPalmFrame: THREE.Quaternion
  private readonly axeLeftPalmInverse: THREE.Quaternion
  private readonly supportPalm = new THREE.Quaternion()
  private hasSupportPalm = false
  private readonly axeMatrix = new THREE.Matrix4()
  private readonly axeInverseRoot = new THREE.Matrix4()
  private readonly axeRightGrip = new THREE.Vector3()
  private readonly axeLeftOffset = new THREE.Vector3()
  private readonly axeWristOffset = new THREE.Vector3()
  private readonly axeShoulder = new THREE.Vector3()
  private readonly axeReach = new THREE.Vector3()
  private readonly axeRightRotation = new THREE.Quaternion()
  private readonly axeSavedLeft = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()]
  private readonly axeLeftBones: THREE.Object3D[]
  private readonly hipsY: number
  private readonly seatedHips: THREE.Object3D
  private readonly seatedSpine: THREE.Object3D | undefined
  private readonly seatedTorso: THREE.Object3D[]
  private readonly hipsBindPosition: THREE.Vector3
  private readonly hipsSamplePosition = new THREE.Vector3()
  private readonly seatedRotation = new THREE.Quaternion()
  private readonly bowSpine: THREE.Object3D | undefined
  private readonly bowHipsWorld = new THREE.Quaternion()
  private readonly bowSpineWorld = new THREE.Quaternion()
  private readonly bowChestWorld = new THREE.Quaternion()
  private readonly bowHalfTurnInverse = new THREE.Quaternion()
  private readonly orbitTorso: THREE.Object3D[]
  private readonly orbitNock?: THREE.Object3D
  private readonly orbitRest?: THREE.Object3D
  private readonly orbitDirection = new THREE.Vector3()
  private readonly orbitNockPosition = new THREE.Vector3()
  private readonly orbitChestBindInverse = new THREE.Quaternion()
  private readonly orbitAimRotation = new THREE.Quaternion()
  private readonly orbitPivot = new THREE.Vector3()
  private readonly orbitHandTargets = [new THREE.Vector3(), new THREE.Vector3()]
  private readonly orbitHandRotations = [new THREE.Quaternion(), new THREE.Quaternion()]
  private readonly orbitSampleFrame = { rotation: new THREE.Quaternion(), pivot: new THREE.Vector3() }
  private readonly orbitArms?: [ArmSolver, ArmSolver]
  private readonly orbitWristFrame: EquipmentGripFrame
  private readonly orbitNeck?: THREE.Object3D
  private readonly orbitNeckTarget = new THREE.Quaternion()

  private readonly carryClavicle?: THREE.Object3D
  private readonly carryClavicleAnchor = new THREE.Vector3()
  private readonly carryShoulderAxis = new THREE.Vector3()
  private readonly carryWristAxis = new THREE.Vector3()
  private readonly mountedSwordShaftLocal?: THREE.Vector3
  private readonly swordCarryDigits: Array<{ node: THREE.Object3D, targets: THREE.Quaternion[] }> = []
  private readonly swordCarryFrame?: EquipmentGripFrame
  private readonly swordCarryCenter = new THREE.Vector3()
  private readonly swordCarryNormal = new THREE.Vector3()
  private readonly swordCarryTarget = new THREE.Quaternion()
  private readonly swordEquipmentCorrection = new THREE.Matrix4()
  private hasSwordEquipmentCorrection = false
  private readonly shieldEquipmentCorrection = new THREE.Matrix4()
  private hasShieldEquipmentCorrection = false
  get leftEquipmentHandCorrection(): THREE.Matrix4 | undefined {
    return this.hasShieldEquipmentCorrection ? this.shieldEquipmentCorrection : undefined
  }

  /** Hand-local compensation follows later actor movement and saddle fitting. */
  get rightEquipmentHandCorrection(): THREE.Matrix4 | undefined {
    return this.hasSwordEquipmentCorrection ? this.swordEquipmentCorrection : undefined
  }

  private readonly morphs: Array<{ mesh: THREE.SkinnedMesh, right: number | undefined, left: number | undefined, shield: number | undefined, mitten?: { gripR: number, gripL: number, hollowR?: number, hollowL?: number } }> = []
  private readonly articulatedFingers: Array<{ node: THREE.Object3D, left: boolean, relaxed: THREE.Quaternion, grip: THREE.Quaternion, sword?: THREE.Quaternion, mountedSword?: THREE.Quaternion, axe?: THREE.Quaternion, shield?: THREE.Quaternion }> = []
  private readonly articulatedAxeNeutralWrist: THREE.Quaternion
  private readonly articulatedAxeProfile?: string
  private readonly articulatedAxeFrame?: EquipmentGripFrame
  private readonly articulatedShieldFrame?: EquipmentGripFrame
  private readonly articulatedShieldArm?: ArmSolver
  private readonly articulatedSwordFrame?: EquipmentGripFrame
  private readonly articulatedMountedSwordFrame?: EquipmentGripFrame
  private readonly articulatedSwordArm?: ArmSolver

  constructor(private readonly root: THREE.Object3D, private readonly rig: CharacterRig, private readonly frames: EquipmentGripFrames, private readonly bakedActions: readonly string[] = [], private readonly bowFullBodyStance = false, private readonly selectedSource?: SelectedHumanoidSource, clothRig?: FittedHumanoidClothRig, private readonly relaxedLeftThumbForward: boolean | 'including-lance' = false, private readonly swordCarryGrips?: readonly SwordCarryGripProfile[], private readonly alignAuthoredCarryGrip = false, fingerPoses?: ArticulatedFingerPoses) {
    this.articulatedAxeNeutralWrist = rig.right.wrist.quaternion.clone()
    if (fingerPoses) for (const [name, natural] of Object.entries(fingerPoses.relaxed)) {
      const node = root.getObjectByName(name), contact = fingerPoses.grip[name]
      if (!node || !contact || !/^(thumb|index|middle|ring|pinky)_0[123]_[lr]$/.test(name)) throw new Error(`Invalid articulated finger pose: ${name}`)
      const sword = fingerPoses.sword?.[name]
      const mountedSword = fingerPoses.mountedSword?.[name]
      const axe = fingerPoses.axe?.[name], shield = fingerPoses.shield?.[name]
      this.articulatedFingers.push({ axe: axe ? new THREE.Quaternion(axe[0], axe[1], axe[2], axe[3]) : undefined, shield: shield ? new THREE.Quaternion(shield[0], shield[1], shield[2], shield[3]) : undefined, node, left: name.endsWith('_l'), relaxed: new THREE.Quaternion(natural[0], natural[1], natural[2], natural[3]), grip: new THREE.Quaternion(contact[0], contact[1], contact[2], contact[3]), sword: sword ? new THREE.Quaternion(sword[0], sword[1], sword[2], sword[3]) : undefined, mountedSword: mountedSword ? new THREE.Quaternion(mountedSword[0], mountedSword[1], mountedSword[2], mountedSword[3]) : undefined })
    }
    if (fingerPoses?.swordGripCenterLocal && rig.swordGripFrame) {
      const center = fingerPoses.swordGripCenterLocal
      this.articulatedSwordFrame = { ...frames.lanceRight, ...rig.swordGripFrame, gripCenterLocal: [center[0], center[1], center[2]] }
      this.articulatedSwordArm = new ArmSolver(root, rig.right, 1, true)
      if (fingerPoses.mountedSwordGripCenterLocal) this.articulatedMountedSwordFrame = { ...this.articulatedSwordFrame, gripCenterLocal: [...fingerPoses.mountedSwordGripCenterLocal] }
    }
    this.articulatedAxeProfile = fingerPoses?.axeGripProfile
    if (fingerPoses?.axeGripCenterLocal && rig.swordGripFrame) this.articulatedAxeFrame = { ...frames.lanceRight, ...rig.swordGripFrame, gripCenterLocal: [...fingerPoses.axeGripCenterLocal] }
    if (fingerPoses?.shieldGripCenterLocal) {
      this.articulatedShieldFrame = { ...frames.shieldLeft, gripCenterLocal: [...fingerPoses.shieldGripCenterLocal] }
      this.articulatedShieldArm = new ArmSolver(root, rig.left, 1, true)
    }
    if (alignAuthoredCarryGrip || this.articulatedSwordFrame) {
      if (rig.right.shoulder.parent?.name !== 'clavicle_r') throw new Error('Authored carry alignment requires the canonical right clavicle')
      this.carryClavicle = rig.right.shoulder.parent
    }
    if ((swordCarryGrips?.length || alignAuthoredCarryGrip || this.articulatedSwordFrame) && frames.lanceRight.modelRotationLocal) this.mountedSwordShaftLocal = new THREE.Vector3(0, 1, 0)
      .applyQuaternion(new THREE.Quaternion().fromArray(frames.lanceRight.modelRotationLocal))
    if (swordCarryGrips?.length && rig.swordGripFrame) {
      this.swordCarryFrame = { ...frames.lanceRight, ...rig.swordGripFrame, gripCenterLocal: [...rig.swordGripFrame.gripCenterLocal] }
      for (const name of Object.keys(swordCarryGrips[0].digits)) {
        const node = root.getObjectByName(name)
        if (node && /^(thumb|index|middle|ring|pinky)_0[123]_r$/.test(name)) this.swordCarryDigits.push({ node,
          targets: swordCarryGrips.map(profile => new THREE.Quaternion().fromArray(profile.digits[name])),
        })
      }
    }
    if (clothRig) this.fittedCloth = new FittedHumanoidCloth(root, clothRig)
    if (selectedSource?.rig === 'steppe37') this.mountedSkirt = new SelectedMountedSkirt(root)
    if (selectedSource?.rig === 'varangian63') this.mountedSkirt = new SelectedMountedSkirt(root, 'skirt_front_center')
    this.left = new ArmSolver(root, rig.left, 1)
    this.axeRight = new ArmSolver(root, rig.right, -1)
    this.axeLeftBones = [rig.left.shoulder, rig.left.elbow, rig.left.wrist]
    const hand = (frame: EquipmentGripFrame) => new THREE.Quaternion().setFromRotationMatrix(swordHandMatrix(frame)).invert()
    const forwardCarry = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0)))
    this.swordCarry = forwardCarry.clone().multiply(hand(frames.lanceRight))
    const axeHand = selectedSource?.rig === 'roman54' ? naturalAxeHandMatrix(frames.lanceRight)
      : swordHandMatrix(frames.lanceRight).multiply(new THREE.Matrix4().makeRotationX(.45))
    this.axeCarry = forwardCarry.clone().multiply(new THREE.Quaternion().setFromRotationMatrix(axeHand).invert())
    this.carryBones = [rig.right.shoulder, rig.right.elbow, rig.right.wrist]
    this.punchPoses = { right: createPunchPose(rig.right.wrist, frames.lanceRight, 1), left: createPunchPose(rig.left.wrist, frames.lanceLeft, -1) }
    this.axe1Carry = this.axeCarry
    this.shieldL = new THREE.Quaternion().setFromRotationMatrix(equipmentWeaponFrame('shield')).multiply(hand(frames.shieldLeft))
    // The existing axe visual tilts 0.45 radians about its grip. Attacks use
    // the foot attachment on both foot and horse; never edit the axe model.
    this.axeGripInHand = swordHandMatrix(frames.lanceRight).multiply(new THREE.Matrix4().makeRotationX(.45))
    this.axeLeftPalmFrame = new THREE.Quaternion().setFromRotationMatrix(swordHandMatrix(frames.lanceLeft))
    this.axeLeftPalmInverse = this.axeLeftPalmFrame.clone().invert()
    root.updateMatrixWorld(true)
    this.hipsY = root.worldToLocal((rig.pelvis?.parent ?? rig.rightLeg.hip).getWorldPosition(new THREE.Vector3())).y
    // Carry the guard in the animated chest frame, including torso translation
    // and lean. Capturing the bind basis also handles different LOD bone axes.
    this.shieldBody = rig.upperChest ?? rig.left.shoulder.parent!
    this.shieldBindInverse.copy(this.shieldBody.matrixWorld).invert().multiply(root.matrixWorld)
    this.seatedHips = rig.pelvis?.parent ?? rig.rightLeg.hip.parent!
    this.seatedSpine = selectedSource ? root.getObjectByName('spine') : rig.upperChest ?? root.getObjectByName('spine')
    this.seatedTorso = selectedSource
      ? ['spine', 'chest', 'upper_chest'].map(name => root.getObjectByName(name)).filter((node): node is THREE.Object3D => !!node)
      : []
    this.bowSpine = root.getObjectByName('spine')
    this.orbitTorso = ['spine', 'chest', 'upper_chest'].map(name => root.getObjectByName(name)).filter((node): node is THREE.Object3D => !!node)
    this.orbitNock = root.getObjectByName(BOW_STRING_CONTACT)
    this.orbitRest = root.getObjectByName(BOW_ARROW_REST)
    this.orbitWristFrame = { ...frames.lanceLeft, gripCenterLocal: [0, 0, 0] }
    this.orbitNeck = root.getObjectByName('neck') ?? root.getObjectByName('head')
    if (this.orbitTorso.length && this.orbitNock && this.orbitRest) {
      this.orbitArms = [new ArmSolver(root, rig.left, 1, true), new ArmSolver(root, rig.right, -1, true)]
      // Selected assets can arrive in an authored stance. Their canonical rest
      // metadata, rather than the initial displayed pose, defines anatomical yaw.
      const chain: THREE.Object3D[] = []
      for (let node: THREE.Object3D | null = this.orbitTorso[this.orbitTorso.length - 1]; node && node !== root; node = node.parent) chain.unshift(node)
      for (const node of chain) {
        const rest = node.userData.humanoidRestQuaternion as [number, number, number, number] | undefined
        this.orbitChestBindInverse.multiply(rest ? this.boneWorld.fromArray(rest) : node.quaternion)
      }
      this.orbitChestBindInverse.invert()
    }
    this.hipsBindPosition = this.seatedHips.position.clone()
    const nodes = [rig.right.shoulder, rig.right.elbow, rig.right.wrist, rig.left.shoulder, rig.left.elbow, rig.left.wrist,
      rig.leftLeg.hip, rig.leftLeg.knee, rig.leftLeg.ankle, rig.rightLeg.hip, rig.rightLeg.knee, rig.rightLeg.ankle]
    nodes.push(this.seatedHips)
    if (this.carryClavicle) nodes.push(this.carryClavicle)
    if (this.articulatedShieldFrame && rig.left.shoulder.parent?.name === 'clavicle_l') nodes.push(rig.left.shoulder.parent)
    nodes.push(...this.swordCarryDigits.map(digit => digit.node))
    nodes.push(...this.articulatedFingers.map(entry => entry.node))
    if (this.mountedSkirt) nodes.push(...this.mountedSkirt.nodes)
    if (this.fittedCloth) nodes.push(...this.fittedCloth.nodes)
    if (this.seatedSpine) nodes.push(this.seatedSpine)
    nodes.push(...this.seatedTorso.filter(node => node !== this.seatedSpine))
    nodes.push(...this.orbitTorso.filter(node => !nodes.includes(node)))
    if (this.orbitNeck && !nodes.includes(this.orbitNeck)) nodes.push(this.orbitNeck)
    if (this.bowFullBodyStance && this.bowSpine && this.bowSpine !== this.seatedSpine) nodes.push(this.bowSpine)
    this.seatBind = captureSeatBind(root, rig)
    this.punchFingers = { right: createFistFingers(rig.right.wrist, frames.lanceRight, 1), left: createFistFingers(rig.left.wrist, frames.lanceLeft, -1) }
    nodes.push(...this.punchFingers.right.map(f => f.node), ...this.punchFingers.left.map(f => f.node))
    for (const node of nodes) this.saved.push({ node, q: node.quaternion.clone() })
    root.traverse(o => { if (o instanceof THREE.SkinnedMesh) this.morphs.push({ mesh: o, right: o.morphTargetDictionary?.lanceRight, left: o.morphTargetDictionary?.lanceLeft, shield: o.morphTargetDictionary?.shieldLeft, mitten: o.morphTargetDictionary?.[MITTEN_MORPHS.gripRight] === undefined ? undefined : { gripR: o.morphTargetDictionary![MITTEN_MORPHS.gripRight], gripL: o.morphTargetDictionary![MITTEN_MORPHS.gripLeft], hollowR: o.morphTargetDictionary![MITTEN_MORPHS.hollowRight], hollowL: o.morphTargetDictionary![MITTEN_MORPHS.hollowLeft] } }) })
  }

  private solveHandContact(solver: ArmSolver, arm: ArmRig, frame: EquipmentGripFrame): void {
    const clavicle = arm.shoulder.parent
    if (clavicle?.name === 'clavicle_r' || clavicle?.name === 'clavicle_l') {
      worldPositionBelow(clavicle, this.root, this.carryClavicleAnchor)
      worldToLocalBelow(this.root, this.root, this.carryClavicleAnchor)
      worldPositionBelow(arm.shoulder, this.root, this.carryShoulderAxis)
      worldToLocalBelow(this.root, this.root, this.carryShoulderAxis)
      this.carryShoulderAxis.sub(this.carryClavicleAnchor)
      this.carryWristAxis.fromArray(frame.gripCenterLocal).multiply(solver.gripScale).applyQuaternion(this.handWorld)
        .negate().add(this.target).sub(this.carryClavicleAnchor)
      const swing = minimumReachableShoulderSwing(this.carryShoulderAxis, this.carryWristAxis, solver.maxReach)
      if (swing !== null && swing > 0) {
        this.attackRotation.setFromUnitVectors(this.carryShoulderAxis.normalize(), this.carryWristAxis.normalize())
        this.attackAxis.set(this.attackRotation.x, this.attackRotation.y, this.attackRotation.z).normalize()
        currentWorldQuaternion(this.root, this.rootWorld)
        this.attackAxis.applyQuaternion(this.rootWorld)
        this.rotateArm(clavicle, swing)
      }
    }
    solver.solve(this.target, this.handWorld, frame, undefined, true, true)
  }

  restore(): void {
    this.hasSwordEquipmentCorrection = false
    this.hasShieldEquipmentCorrection = false
    if (!this.applied) return
    for (const s of this.saved) s.node.quaternion.copy(s.q)
    this.seatedHips.position.copy(this.hipsSamplePosition)
    this.applied = false
  }

  stop(): void {
    this.restore()
    this.continuousAxeClearanceYaw = undefined
    this.continuousAxeLeftElapsed = undefined
    this.hasContinuousAxeLeftOffset = false
    this.hasContinuousRelaxedDelta = false
    this.continuousAxeLeftPole.ready = this.continuousAxeLeftPole.upperReady = this.continuousAxePalm.ready = false
    for (const { mesh, right, left, shield } of this.morphs) {
      for (const index of [right, left, shield]) if (index !== undefined) mesh.morphTargetInfluences![index] = 0
    }
  }

  private blendContinuousLocal(saved: THREE.Quaternion, target: THREE.Quaternion, weight: number, prevDelta?: THREE.Quaternion): void {
    blendContinuousLocalQuaternion(saved, target, weight, prevDelta, this.boneWorld, this.attackAxis)
  }

  /** Seated legs for this rig and mount, solved once from its bind pose and the mount's measured width. */
  private fittedSeatLegs(kind: MountedPoseKind): Array<{ node: THREE.Object3D, q: THREE.Quaternion }> | undefined {
    // Only the Byzantine bind has bent legs that the shared per-mount angles don't fit; other riders keep them.
    const barrel = this.selectedSource?.rig === 'mixamo24' ? MOUNT_BARREL[kind] : undefined
    if (!barrel) return undefined
    let cached = this.seatLegCache.get(kind)
    if (!cached) { cached = solveSeatBind(this.seatBind, barrel, MOUNT_SADDLE_FLAP[kind]); this.seatLegCache.set(kind, cached) }
    return cached
  }

  /** One pass from the top seated joint (spine → chest → upper_chest) after a torso loop. */
  private updateTorsoSubtree(): void {
    this.seatedTorso[0]?.updateWorldMatrix(false, true)
  }

  private rotateArm(node: THREE.Object3D, angle: number, updateSubtree = true): void {
    worldQuaternionBelow(node, this.root, this.boneWorld)
    // The read above just refreshed the parent chain.
    currentWorldQuaternion(node.parent!, this.parentInverse).invert()
    this.attackRotation.setFromAxisAngle(this.attackAxis, angle)
    node.quaternion.copy(this.parentInverse).multiply(this.attackRotation).multiply(this.boneWorld)
    if (updateSubtree) node.updateWorldMatrix(false, true)
  }

  /** Borrowed root-space physical palm frame, shared by the authority's LODs. */
  get axeSupportPalm(): THREE.Quaternion | undefined { return this.hasSupportPalm ? this.supportPalm : undefined }

  /**
   * Matrix refresh contract: every exit ends with a full subtree refresh of `root`.
   * The pass never writes `root` or its ancestors, so it refreshes that chain once on
   * entry; world reads then start at `root` (AnchoredWorldMatrix) and refresh their own
   * chain below it. A branch needs its own subtree refresh only before it reads a
   * descendant's `.matrixWorld` directly.
   */
  apply(state: EquipmentPoseState, authorityPalm?: THREE.Quaternion): void {
    this.root.updateWorldMatrix(true, false)
    this.hasSupportPalm = false
    this.hasSwordEquipmentCorrection = false
    this.hasShieldEquipmentCorrection = false
    for (const s of this.saved) s.q.copy(s.node.quaternion)
    this.hipsSamplePosition.copy(this.seatedHips.position)
    this.applied = true
    const live = state.alive && state.action !== 'death'
    if (!live || !state.continuousAxeAction || state.action !== 'axeAttack2H' || !state.mounted || state.mountKind !== 'CORGI' || state.elapsed <= 0) this.continuousAxeClearanceYaw = undefined
    const continuousLeftAcquisition = live && state.continuousAxeAction && !state.shield
      && state.action === 'axeAttack2H' && !this.bakedActions.includes(state.action)
    if (!continuousLeftAcquisition || state.elapsed <= 0 || (this.continuousAxeLeftElapsed !== undefined && state.elapsed < this.continuousAxeLeftElapsed)) {
      this.hasContinuousAxeLeftOffset = false
      this.hasContinuousRelaxedDelta = false
      this.continuousAxeLeftPole.ready = this.continuousAxeLeftPole.upperReady = this.continuousAxePalm.ready = false
    } else if (this.continuousAxeLeftElapsed !== undefined && this.continuousAxeLeftElapsed < .42 && state.elapsed >= .42) {
      this.hasContinuousAxeLeftOffset = false
    }
    this.continuousAxeLeftElapsed = continuousLeftAcquisition ? state.elapsed : undefined
    const selectedMountedBow = live && state.mounted && !!this.selectedSource
      && (state.action === 'bowAim' || state.action === 'bowRelease' || (state.action === 'idle' && !!state.sampledBowPose))
    if (live && this.bowFullBodyStance && (state.moving || state.mounted)
      && (state.action === 'bowAim' || state.action === 'bowRelease') && this.bowSpine && this.seatedSpine) {
      // Standing keeps the authored whole-body side-on stance. Moving/seated
      // legs face their travel direction; transfer the same turn above the
      // pelvis without re-solving either arm or rotating the weapon grip.
      worldQuaternionBelow(this.seatedHips, this.root, this.bowHipsWorld)
      worldQuaternionBelow(this.bowSpine, this.root, this.bowSpineWorld)
      worldQuaternionBelow(this.seatedSpine, this.root, this.bowChestWorld)
      setRigRotation(this.seatedHips, 0, 0, 0)
      worldQuaternionBelow(this.seatedHips, this.root, this.parentInverse).invert()
      this.bowHipsWorld.multiply(this.parentInverse).invert()
      this.bowHalfTurnInverse.identity().slerp(this.bowHipsWorld, .5)
      this.bowSpineWorld.premultiply(this.bowHalfTurnInverse)
      worldQuaternionBelow(this.bowSpine.parent!, this.root, this.parentInverse).invert()
      this.bowSpine.quaternion.copy(this.parentInverse).multiply(this.bowSpineWorld)
      this.bowSpine.updateWorldMatrix(false, true)
      worldQuaternionBelow(this.seatedSpine.parent!, this.root, this.parentInverse).invert()
      this.seatedSpine.quaternion.copy(this.parentInverse).multiply(this.bowChestWorld)
    }
    if (live && state.mounted && (this.selectedSource || state.mountKind === 'CORGI' || state.mountKind === 'xongkoro') && this.seatedSpine) {
      // Selected foot clips turn the pelvis by over 100 degrees. Mask the
      // seated pelvis; a sword swing may carry at most 45 degrees of its yaw
      // through the whole torso, never through a single lumbar joint.
      if (!this.selectedSource) worldQuaternionBelow(this.seatedSpine, this.root, this.seatedRotation)
      else worldQuaternionBelow(this.seatedHips, this.root, this.seatedRotation)
      setRigRotation(this.seatedHips, 0, 0, 0)
      this.seatedHips.position.x = this.hipsBindPosition.x
      this.seatedHips.position.z = this.hipsBindPosition.z
      if (state.mountKind === 'xongkoro') this.seatedHips.position.y = this.hipsBindPosition.y
      if (!this.selectedSource) {
        worldQuaternionBelow(this.seatedSpine.parent!, this.root, this.parentInverse).invert()
        this.seatedSpine.quaternion.copy(this.parentInverse).multiply(this.seatedRotation)
      } else if (selectedMountedBow && this.seatedTorso.length) {
        // Preserve the sampled bow's world-facing direction when seating removes
        // the source pelvis turn. Transfer that measured world-space delta above
        // the saddle, split across the torso rather than twisting one lumbar joint.
        // Arms, hand attachment, actor heading and projectile aim stay untouched.
        worldQuaternionBelow(this.seatedHips, this.root, this.parentInverse).invert()
        this.seatedRotation.multiply(this.parentInverse).normalize()
        if (this.seatedRotation.w < 0) this.seatedRotation.set(-this.seatedRotation.x, -this.seatedRotation.y, -this.seatedRotation.z, -this.seatedRotation.w)
        this.attackAxis.set(this.seatedRotation.x, this.seatedRotation.y, this.seatedRotation.z)
        if (this.attackAxis.lengthSq() > 1e-12) {
          const angle = 2 * Math.acos(THREE.MathUtils.clamp(this.seatedRotation.w, -1, 1))
          this.attackAxis.normalize()
          for (const joint of this.seatedTorso) this.rotateArm(joint, angle / this.seatedTorso.length, false)
          this.updateTorsoSubtree()
        }
      } else if (state.action === 'axeAttack2H' && this.seatedTorso.length) {
        // Seating removes the foot clip's pelvis rotation. Carry that rotation
        // through the torso so the authored right-high / left-low axe arc keeps
        // its world direction, with the saddle and legs remaining planted.
        worldQuaternionBelow(this.seatedHips, this.root, this.parentInverse).invert()
        this.seatedRotation.multiply(this.parentInverse).normalize()
        if (this.seatedRotation.w < 0) this.seatedRotation.set(-this.seatedRotation.x, -this.seatedRotation.y, -this.seatedRotation.z, -this.seatedRotation.w)
        this.attackAxis.set(this.seatedRotation.x, this.seatedRotation.y, this.seatedRotation.z)
        const angle = 2 * Math.acos(THREE.MathUtils.clamp(this.seatedRotation.w, -1, 1))
        const blend = smooth(state.elapsed / .08) * (1 - smooth((state.elapsed - .42) / .06))
        if (this.attackAxis.lengthSq() > 1e-12) {
          this.attackAxis.normalize()
          for (const joint of this.seatedTorso) this.rotateArm(joint, angle * blend / this.seatedTorso.length, false)
          this.updateTorsoSubtree()
        }
      } else if (state.action === 'swordSlash' && this.seatedTorso.length) {
        worldQuaternionBelow(this.seatedHips, this.root, this.parentInverse).invert()
        this.seatedRotation.multiply(this.parentInverse)
        currentWorldQuaternion(this.root, this.rootWorld)
        this.parentInverse.copy(this.rootWorld).invert()
        this.seatedRotation.premultiply(this.parentInverse).multiply(this.rootWorld)
        const yaw = THREE.MathUtils.euclideanModulo(2 * Math.atan2(this.seatedRotation.y, this.seatedRotation.w) + Math.PI, 2 * Math.PI) - Math.PI
        const { windup, active, recovery } = COMBAT_ANIMATION_PROFILES.swordSlash
        const release = 1 - smooth((state.elapsed - windup - active) / recovery)
        const turn = THREE.MathUtils.clamp(yaw, -Math.PI / 4, Math.PI / 4) * release
        this.attackAxis.set(0, 1, 0).applyQuaternion(this.rootWorld)
        for (const joint of this.seatedTorso) this.rotateArm(joint, turn / this.seatedTorso.length, false)
        this.updateTorsoSubtree()
      }
    }
    if (live && state.mounted) {
      const fitted = this.fittedSeatLegs(state.mountKind)
      if (fitted) for (const entry of fitted) entry.node.quaternion.copy(entry.q)
      else applyCharacterMountedPose(this.rig, true, state.mountKind)
    } else if (live && !state.moving && state.shield && state.shieldRaised && state.shieldPose === 'crouchFront') {
      // Defending front rank (testudo / circle): drop the hips and bend the legs into a low crouch.
      // Lowering hips before shieldBodyDelta automatically brings the raised shield down with the chest.
      this.seatedHips.position.y = Math.abs(this.hipsBindPosition.y) > 0.05
        ? this.hipsSamplePosition.y * 0.68
        : this.hipsSamplePosition.y - 0.30
      applyCharacterCrouchPose(this.rig)
    }
    if (live && state.mounted) this.mountedSkirt?.apply()
    if (live && state.mounted && state.mountKind === 'xongkoro' && this.seatedSpine && state.flightLean) {
      // Flight still leans the lower torso, but must not tilt a selected bow's
      // already aligned shoulder/hand frame away from the aim during sprint.
      const bowChest = selectedMountedBow ? this.seatedTorso[this.seatedTorso.length - 1] : undefined
      bowChest && worldQuaternionBelow(bowChest, this.root, this.bowChestWorld)
      this.seatedRotation.setFromAxisAngle(this.attackAxis.set(1, 0, 0), THREE.MathUtils.clamp(state.flightLean, 0, 1) * XONGKORO_VISUAL.sprintRiderLean)
      this.seatedSpine.quaternion.multiply(this.seatedRotation)
      if (bowChest) {
        worldQuaternionBelow(bowChest.parent!, this.root, this.parentInverse).invert()
        bowChest.quaternion.copy(this.parentInverse).multiply(this.bowChestWorld)
      }
    }
    // Fitted free hands keep their sampled wrist and elbow plane. Rotate the
    // anatomical thumb web toward +Z, distributing pronation into the forearm.
    // The mixer weight releases this correction before bow/2H contacts take over.
    const relaxedHandWeight = state.relaxedHandWeight ?? 0
    if (live && this.relaxedLeftThumbForward && !state.shield
      && (!state.lance || this.relaxedLeftThumbForward === 'including-lance') && !state.sampledBowPose
      && !this.bakedActions.includes(state.action) && state.action !== 'greatswordSlash' && relaxedHandWeight > 0) {
      currentWorldQuaternion(this.root, this.rootWorld).invert()
      worldQuaternionBelow(this.rig.left.wrist, this.root, this.handWorld).premultiply(this.rootWorld)
      this.attackAxis.fromArray(this.frames.lanceLeft.fingerDirection).applyQuaternion(this.handWorld).normalize()
      this.target.set(0, 0, 1).addScaledVector(this.attackAxis, -this.attackAxis.z)
      if (this.target.lengthSq() > 1e-6) {
        this.target.normalize()
        this.axeReach.fromArray(this.frames.lanceLeft.gripAxisLocal).applyQuaternion(this.handWorld).normalize()
        this.attackRotation.setFromUnitVectors(this.axeReach, this.target)
        this.handWorld.premultiply(this.attackRotation)
        this.target.fromArray(this.frames.lanceLeft.gripCenterLocal).applyQuaternion(this.handWorld)
        worldPositionBelow(this.rig.left.wrist, this.root, this.axeReach)
        worldToLocalBelow(this.root, this.root, this.axeReach)
        this.target.add(this.axeReach)
        this.axeLeftBones.forEach((bone, index) => this.axeSavedLeft[index].copy(bone.quaternion))
        this.left.solve(this.target, this.handWorld, this.frames.lanceLeft, undefined, true, true)
        if (continuousLeftAcquisition) {
          for (let i = 0; i < 3; i++) {
            const prev = this.hasContinuousRelaxedDelta ? this.continuousRelaxedDelta[i] : undefined
            this.blendContinuousLocal(this.axeSavedLeft[i], this.axeLeftBones[i].quaternion, relaxedHandWeight, prev)
            if (!prev) this.continuousRelaxedDelta[i].copy(this.boneWorld)
          }
          this.hasContinuousRelaxedDelta = true
        } else this.axeLeftBones.forEach((bone, index) => bone.quaternion.copy(this.axeSavedLeft[index].slerp(bone.quaternion, relaxedHandWeight)))
      }
    }
    // Free Roman wrist: mirror the sampled opposite hand in character space,
    // distribute pronation through the forearm and retain the sampled elbow.
    // Trimmed 2H releases this source-owned hand only during recovery.
    const authoredRecovery = axeRecoveryWeight(state.action, state.elapsed, state.continuousAxeAction)
    if (live && this.selectedSource?.rig === 'roman54' && !state.shield && !state.sampledBowPose && (state.action === 'idle' || authoredRecovery > 0)) {
      this.root.updateWorldMatrix(false, true)
      currentWorldQuaternion(this.root, this.rootWorld).invert()
      worldQuaternionBelow(this.rig.right.wrist, this.root, this.handWorld).premultiply(this.rootWorld)
      this.handWorld.set(this.handWorld.x, -this.handWorld.y, -this.handWorld.z, this.handWorld.w)
      this.target.fromArray(this.frames.lanceLeft.gripCenterLocal).applyQuaternion(this.handWorld)
      worldPositionBelow(this.rig.left.wrist, this.root, this.axeReach)
      worldToLocalBelow(this.root, this.root, this.axeReach)
      this.target.add(this.axeReach)
      if (authoredRecovery > 0) for (let i = 0; i < 3; i++) this.axeSavedLeft[i].copy(this.axeLeftBones[i].quaternion)
      this.left.solve(this.target, this.handWorld, this.frames.lanceLeft, undefined, true, true)
      if (authoredRecovery > 0) for (let i = 0; i < 3; i++) this.axeLeftBones[i].quaternion.copy(this.axeSavedLeft[i].slerp(this.axeLeftBones[i].quaternion, authoredRecovery))
    }
    // Shared sword/axe foot carry: +Y shaft points toward gameplay +Z and the axe's
    // +X cutting edge points down. Solve the arm around its existing palm,
    // preserving the fixed weapon attachment and source finger animation.
    const fittedAxe = state.carryWeapon === 'axe' && state.action !== 'axeAttack2H' && state.axeGripProfile === this.articulatedAxeProfile && !!this.articulatedAxeFrame
    const naturalAxeCarry = live && !state.mounted && state.shield && !state.sampledBowPose && fittedAxe
    const carryBlend = state.action === 'idle' ? 1 : authoredRecovery > 0 ? authoredRecovery : state.action === 'axeAttack1H' || state.action === 'swordSlash'
      ? 1 - smooth(state.elapsed / .08) + smooth((state.elapsed - .42) / .06) : 0
    if (live && !naturalAxeCarry && !state.mounted && !state.lance && !state.sampledBowPose && carryBlend > 0
      && state.carryWeapon && (this.selectedSource?.rig === 'roman54' || state.carryWeapon === 'axe')) {
      // localToWorld below refreshes the wrist's ancestor chain. No other
      // subtree is read before the arm solve and the final pose refresh.
      this.target.fromArray(this.frames.lanceRight.gripCenterLocal)
      localToWorldBelow(this.rig.right.wrist, this.root, this.target); worldToLocalBelow(this.root, this.root, this.target)
      this.handWorld.copy(state.carryWeapon === 'axe' ? state.action === 'axeAttack1H' ? this.axe1Carry : this.axeCarry : this.swordCarry)
      this.carryBones.forEach((bone, index) => this.carrySaved[index].copy(bone.quaternion))
      this.axeRight.solve(this.target, this.handWorld, this.frames.lanceRight, undefined, true, true)
      this.carryBones.forEach((bone, index) => bone.quaternion.copy(this.carrySaved[index].slerp(bone.quaternion, carryBlend)))
    }
    // Source 2H cutting edges strike right of +Z: ordinary Viking 0.609802
    // radians at source 1.058333s; Varangian 0.748852 at 1.066667s. These
    // are measured hips-to-mock-edge bearings, not collision tolerances.
    // Turn the whole authored pose toward gameplay-forward, never the weapon
    // alone. Both palms and their socket retain the delivered relative motion.
    if (live && (this.selectedSource?.rig === 'ordinary22' || this.selectedSource?.rig === 'varangian63') && state.action === 'axeAttack2H') {
      const facing = this.selectedSource.rig === 'ordinary22' ? -.6098016643687594 : -.7488516894154653
      const weight = smooth(state.elapsed / .08) * (1 - smooth((state.elapsed - .38) / .1))
      currentWorldQuaternion(this.root, this.rootWorld)
      this.attackAxis.set(0, 1, 0).applyQuaternion(this.rootWorld)
      if (state.mounted && this.seatedTorso.length) {
        for (const joint of this.seatedTorso) this.rotateArm(joint, facing * weight / this.seatedTorso.length, false)
        this.updateTorsoSubtree()
      } else this.rotateArm(this.seatedHips, facing * weight)
    }
    // Corgi thighs sit wider and higher than the horse's. Carry the right hand
    // forward and outside that thigh, retaining the sampled wrist orientation
    // and fixed weapon grip. This is shared by mounted melee weapons.
    if (live && state.mounted && state.mountKind === 'CORGI'
      && !this.selectedSource
      && state.action !== 'bowAim' && state.action !== 'bowRelease' && state.action !== 'pilumThrow') {
      worldQuaternionBelow(this.rig.right.wrist, this.root, this.handWorld)
      currentWorldQuaternion(this.root, this.rootWorld)
      this.attackAxis.set(0, 0, 1).applyQuaternion(this.rootWorld)
      this.rotateArm(this.rig.right.shoulder, -0.60)
      this.attackAxis.set(1, 0, 0).applyQuaternion(this.rootWorld)
      let carry = 1
      if (state.action === 'axeAttack1H') carry = 1 - smooth(state.elapsed / .08) + smooth((state.elapsed - .38) / .1)
      if (state.action === 'swordSlash' || state.action === 'daggerSlash' || state.action === 'greatswordSlash') {
        const { windup, active, recovery } = COMBAT_ANIMATION_PROFILES[state.action]
        carry = state.elapsed < windup ? 1 - smooth(state.elapsed / windup)
          : smooth((state.elapsed - windup - active) / recovery)
      }
      this.rotateArm(this.rig.right.shoulder, -1.05 * carry)
      worldQuaternionBelow(this.rig.right.wrist.parent!, this.root, this.parentInverse).invert()
      this.rig.right.wrist.quaternion.copy(this.parentInverse).multiply(this.handWorld)
      this.rig.right.wrist.updateWorldMatrix(false, true)
      // Lift the cutting edge over the neck while the authored slash crosses
      // the saddle centreline, then return to its sampled hand direction.
      if (state.action === 'swordSlash') {
        const { windup, active, recovery } = COMBAT_ANIMATION_PROFILES.swordSlash
        const lift = state.elapsed < windup + active * 0.7
          ? smooth((state.elapsed - windup - active * 0.4) / (active * 0.3))
          : 1 - smooth((state.elapsed - windup - active * 0.7) / (active * 0.3 + recovery * 0.5))
        this.rotateArm(this.rig.right.elbow, -1.15 * lift)
        this.rotateArm(this.rig.right.wrist, -0.65 * lift)
      }
    }
    // Lance uses the sampled carry pose; attacks add an FK extension.
    // The grip/weapon attachment never moves relative to the hand.
    if (live && state.lance && (state.action === 'lanceThrust' || state.action === 'mountedLance')) {
      const { windup, active, recovery } = COMBAT_ANIMATION_PROFILES[state.action]
      const peak = windup + active * .9, end = windup + active
      const extension = state.elapsed < windup ? -.18 * smooth(state.elapsed / windup)
        : state.elapsed < peak ? -.18 + 1.18 * smooth((state.elapsed - windup) / (peak - windup))
          : state.elapsed < end ? 1 : 1 - smooth((state.elapsed - end) / recovery)
      worldQuaternionBelow(this.rig.right.wrist, this.root, this.handWorld)
      currentWorldQuaternion(this.root, this.rootWorld)
      this.attackAxis.set(1, 0, 0).applyQuaternion(this.rootWorld)
      this.rotateArm(this.rig.right.shoulder, -1.55 * extension)
      this.rotateArm(this.rig.right.elbow, .56 * extension)
      // Keep the original hand direction: the lance translates forward instead
      // of pitching upward with the arm. No roll/supination or IK is added.
      worldQuaternionBelow(this.rig.right.wrist.parent!, this.root, this.parentInverse).invert()
      this.rig.right.wrist.quaternion.copy(this.parentInverse).multiply(this.handWorld)
    }
    if (live && state.mounted && (state.action === 'axeAttack1H' || state.action === 'axeAttack2H')) {
      // Adapt the source arm as a whole so its fixed palm/haft contact survives.
      const lift = smooth(state.elapsed / .06) * (1 - smooth((state.elapsed - .38) / .1))
      this.root.updateWorldMatrix(false, true)
      currentWorldQuaternion(this.root, this.rootWorld)
      this.attackAxis.set(1, 0, 0).applyQuaternion(this.rootWorld)
      if (state.action === 'axeAttack1H') {
        // Raise during preparation, then descend through the original contact
        // time toward infantry height. A permanent upward lift missed targets.
        const swing = smooth((state.elapsed - .06) / (AXE_HIT_TIMES.axeAttack1H + .04 - .06))
        const weight = smooth(state.elapsed / .06) * (1 - smooth((state.elapsed - .32) / .16))
        this.rotateArm(this.rig.right.shoulder, (-.65 + .85 * swing) * weight)
        this.attackAxis.set(0, 1, 0).applyQuaternion(this.rootWorld)
        this.rotateArm(this.rig.right.shoulder, -.55 * weight)
      } else if (!this.selectedSource) this.rotateArm(this.rig.right.shoulder, -.35 * lift)
      if (!this.selectedSource && state.mountKind === 'CORGI' && state.action === 'axeAttack2H') {
        // Keep the descending two-handed arc on the rider's right flank;
        // the Corgi's ears stand above the horse-neck clearance envelope.
        this.axeInverseRoot.copy(this.root.matrixWorld).invert()
        this.axeMatrix.copy(this.axeInverseRoot).multiply(this.rig.right.wrist.matrixWorld).multiply(this.axeGripInHand)
        this.target.set(0, 1, 0).transformDirection(this.axeMatrix)
        const horizontal = Math.hypot(this.target.x, this.target.z)
        this.axeReach.set(-Math.sin(.9) * horizontal, this.target.y, Math.cos(.9) * horizontal)
        const clearance = smooth(state.elapsed / .08) * (1 - smooth((state.elapsed - .38) / .1))
        if (state.continuousAxeAction) {
          // The target keeps the same height and horizontal length. A root-up
          // yaw reaches it without a near-antipodal 3D cross-product axis flip.
          let yaw = -.9 - Math.atan2(this.target.x, this.target.z)
          yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw))
          if (this.continuousAxeClearanceYaw !== undefined) yaw = this.continuousAxeClearanceYaw + Math.atan2(Math.sin(yaw - this.continuousAxeClearanceYaw), Math.cos(yaw - this.continuousAxeClearanceYaw))
          this.continuousAxeClearanceYaw = clearance > 0 ? yaw : undefined
          this.attackAxis.set(0, 1, 0).applyQuaternion(this.rootWorld)
          this.rotateArm(this.rig.right.shoulder, yaw * clearance)
        } else {
          const angle = this.target.angleTo(this.axeReach)
          this.attackAxis.crossVectors(this.target, this.axeReach).normalize().applyQuaternion(this.rootWorld)
          if (angle > 1e-6) this.rotateArm(this.rig.right.shoulder, angle * clearance)
        }
      }
    }
    // Keep the existing attack/equipment grip solve; only idle/moving gets raised stance.
    if (live && state.shield) {
      // The guard delta only reads the chest and root. Refresh that chain;
      // ArmSolver refreshes the arm, and the final refresh publishes all bones.
      refreshWorldBelow(this.shieldBody, this.root)
      this.shieldBodyDelta.copy(this.root.matrixWorld).invert().multiply(this.shieldBody.matrixWorld).multiply(this.shieldBindInverse)
      this.shieldBodyRotation.setFromRotationMatrix(this.shieldBodyDelta)
      if (state.shieldRaised && state.shieldPose === 'overhead') {
        // Testudo / circle rear ranks: the board lies flat above the head, its face turned to the sky.
        this.target.set(.1, this.hipsY + SHIELD_OVERHEAD.height, SHIELD_OVERHEAD.forward).applyMatrix4(this.shieldBodyDelta)
        this.shieldHandRotation.copy(this.shieldBodyRotation).multiply(SHIELD_OVERHEAD.tilt).multiply(this.shieldL)
        this.left.solve(this.target, this.shieldHandRotation, this.frames.shieldLeft, this.shieldBodyRotation)
      } else if (state.shieldRaised && state.shieldPose === 'frontHigh') {
        // Defending second rank: arm raised forward-up at 45° to cover above the crouched front rank.
        this.target.set(.11, this.hipsY + SHIELD_FRONT_HIGH.height, SHIELD_FRONT_HIGH.forward).applyMatrix4(this.shieldBodyDelta)
        this.shieldHandRotation.copy(this.shieldBodyRotation).multiply(SHIELD_FRONT_HIGH.tilt).multiply(this.shieldL)
        this.left.solve(this.target, this.shieldHandRotation, this.frames.shieldLeft, this.shieldBodyRotation)
      } else if (state.shieldRaised && (state.action === 'idle' || state.shieldPose === 'front' || state.shieldPose === 'crouchFront')) {
        this.target.set(.12, this.hipsY + .38, (this.selectedSource?.rig === 'varangian63' ? .52 : .46) + SHIELD_PUSH_REACH * (state.shieldPush ?? 0)).applyMatrix4(this.shieldBodyDelta)
        this.shieldHandRotation.copy(this.shieldBodyRotation).multiply(this.shieldL)
        this.left.solve(this.target, this.shieldHandRotation, this.frames.shieldLeft, this.shieldBodyRotation)
      } else if (state.mounted && state.mountKind === 'CORGI') {
        // Hold the tall scutum outside the saddle during torso rotation.
        // The shield remains attached to the same palm grip.
        this.target.set(.55, this.hipsY + .26, .22)
        if (this.selectedSource) {
          this.target.applyMatrix4(this.shieldBodyDelta)
          this.shieldHandRotation.copy(this.shieldBodyRotation).multiply(this.shieldL)
          this.left.solve(this.target, this.shieldHandRotation, this.frames.shieldLeft, this.shieldBodyRotation)
        } else this.left.solve(this.target, this.shieldL, this.frames.shieldLeft)
      } else {
        const varangian = this.selectedSource?.rig === 'varangian63'
        this.target.set(SHIELD_POSE.side + (varangian ? .04 : 0),
          this.hipsY + SHIELD_POSE.height,
          SHIELD_POSE.forward + (varangian ? .10 : 0)).applyMatrix4(this.shieldBodyDelta)
        this.shieldHandRotation.copy(this.shieldBodyRotation).multiply(this.shieldL)
        this.left.solve(this.target, this.shieldHandRotation, this.frames.shieldLeft, this.shieldBodyRotation)
      }
    }
    // Baked asset-specific contacts must not receive the generic axe-haft solve.
    const twoHandedAxe = live && !state.shield && state.action === 'axeAttack2H' && !this.bakedActions.includes(state.action)
    if (twoHandedAxe) {
      // Source 2H has the left hand below the right hand. Constrain its grasp
      // to the actual haft (5cm above the butt), retaining the source torso,
      // right arm and weapon arc. Blend acquisition/release, not the strike.
      const blend = smooth(state.elapsed / .08) * (1 - smooth((state.elapsed - .42) / .06))
      const blendRight = state.continuousAxeAction && state.elapsed >= .42 && blend < 1
      for (let i = 0; i < 3; i++) this.axeSavedLeft[i].copy(this.axeLeftBones[i].quaternion)
      if (blendRight) for (let i = 0; i < 3; i++) this.carrySaved[i].copy(this.carryBones[i].quaternion)
      this.root.updateWorldMatrix(false, true)
      this.axeInverseRoot.copy(this.root.matrixWorld).invert()
      this.axeMatrix.copy(this.axeInverseRoot).multiply(this.rig.right.wrist.matrixWorld).multiply(this.axeGripInHand)
      this.axeRightGrip.setFromMatrixPosition(this.axeMatrix)
      this.axeLeftOffset.set(0, -.1, 0).transformDirection(this.axeMatrix).multiplyScalar(.1)
      currentWorldQuaternion(this.root, this.rootWorld).invert()
      if (authorityPalm) this.handWorld.copy(authorityPalm).multiply(this.axeLeftPalmInverse)
      else {
        worldQuaternionBelow(this.rig.left.wrist, this.root, this.handWorld).premultiply(this.rootWorld)
        this.attackAxis.fromArray(this.frames.lanceLeft.gripAxisLocal).applyQuaternion(this.handWorld).normalize()
        this.target.set(0, 1, 0).transformDirection(this.axeMatrix)
        if (continuousLeftAcquisition) {
          const palm = this.continuousAxePalm, alignment = this.attackAxis.dot(this.target)
          // Repeated update(0) is exact, but changed inputs at the same action
          // time (for example a new mount/LOD) still get aligned to their shaft.
          if (palm.ready && palm.source.equals(this.handWorld) && palm.shaft.equals(this.target)) this.handWorld.copy(palm.result)
          else {
            this.boneWorld.copy(this.handWorld)
            this.parentInverse.copy(this.handWorld).premultiply(this.attackRotation.setFromUnitVectors(this.attackAxis, this.target))
            if (!palm.ready || (alignment >= -.85 && state.elapsed < .42)) {
              this.handWorld.copy(this.parentInverse)
              palm.transported.copy(this.handWorld); palm.twist = 0
            } else {
              // Near antiparallel axes or during release, preserve source angular
              // increments in a transported palm and align the grasp axis to the haft.
              this.attackRotation.copy(palm.source).invert().premultiply(this.boneWorld)
              palm.transported.premultiply(this.attackRotation)
              this.attackAxis.fromArray(this.frames.lanceLeft.gripAxisLocal).applyQuaternion(palm.transported).normalize()
              palm.transported.premultiply(this.attackRotation.setFromUnitVectors(this.attackAxis, this.target)).normalize()
              if (state.elapsed >= .42) {
                this.handWorld.copy(palm.transported)
                palm.twist = 0
              } else {
                this.attackRotation.copy(palm.transported).invert().premultiply(this.parentInverse).normalize()
                const twist = 2 * Math.atan2(this.attackRotation.x * this.target.x + this.attackRotation.y * this.target.y + this.attackRotation.z * this.target.z, this.attackRotation.w)
                palm.twist += Math.atan2(Math.sin(twist - palm.twist), Math.cos(twist - palm.twist))
                this.handWorld.copy(palm.transported).premultiply(this.attackRotation.setFromAxisAngle(this.target, palm.twist * smooth((alignment + 1) / .15))).normalize()
              }
            }
            palm.source.copy(this.boneWorld); palm.shaft.copy(this.target); palm.result.copy(this.handWorld); palm.ready = true
          }
        } else this.handWorld.premultiply(this.attackRotation.setFromUnitVectors(this.attackAxis, this.target))
      }
      this.supportPalm.copy(this.handWorld).multiply(this.axeLeftPalmFrame)
      this.hasSupportPalm = true
      worldQuaternionBelow(this.rig.right.wrist, this.root, this.axeRightRotation).premultiply(this.rootWorld)
      // Different shoulder widths can put the retargeted grasp beyond the
      // opposite arm's reach. Project the shared haft into both reach spheres,
      // moving both hands together while retaining its authored orientation.
      for (let iteration = 0; iteration < 6; iteration++) {
        for (let side = 0; side < 2; side++) {
          const right = side === 0
          const limb = right ? this.rig.right : this.rig.left
          const frame = right ? this.frames.lanceRight : this.frames.lanceLeft
          const rotation = right ? this.axeRightRotation : this.handWorld
          worldPositionBelow(limb.shoulder, this.root, this.axeShoulder).applyMatrix4(this.axeInverseRoot)
          this.axeWristOffset.fromArray(frame.gripCenterLocal).applyQuaternion(rotation)
          this.axeReach.copy(this.axeRightGrip).sub(this.axeWristOffset).sub(this.axeShoulder)
          if (!right) this.axeReach.add(this.axeLeftOffset)
          const distance = this.axeReach.length(), limit = limb.elbow.position.length() + limb.wrist.position.length() - .005
          if (distance > limit) this.axeRightGrip.addScaledVector(this.axeReach, (limit - distance) / distance)
        }
      }
      this.axeRight.solve(this.axeRightGrip, this.axeRightRotation, this.frames.lanceRight, undefined, true)
      if (blendRight) {
        // The shared reach projection moves the right hand too. Release both
        // arms together so the shortened clip does not drop that correction
        // abruptly at completion; acquisition and the strike remain unchanged.
        for (let i = 0; i < 3; i++) this.carryBones[i].quaternion.copy(this.carrySaved[i].slerp(this.carryBones[i].quaternion, blend))
        refreshWorldBelow(this.rig.right.shoulder.parent!, this.root); this.rig.right.shoulder.updateWorldMatrix(false, true)
        // Follow the actual, partially released haft rather than the fully
        // projected target. Carry its palm rotation into the support solve.
        worldQuaternionBelow(this.rig.right.wrist, this.root, this.boneWorld).premultiply(this.rootWorld)
        this.attackRotation.copy(this.axeRightRotation).invert().premultiply(this.boneWorld)
        this.handWorld.premultiply(this.attackRotation)
        this.supportPalm.copy(this.handWorld).multiply(this.axeLeftPalmFrame)
        this.axeMatrix.copy(this.axeInverseRoot).multiply(this.rig.right.wrist.matrixWorld).multiply(this.axeGripInHand)
        this.axeRightGrip.setFromMatrixPosition(this.axeMatrix)
        this.axeLeftOffset.set(0, -.1, 0).transformDirection(this.axeMatrix).multiplyScalar(.1)
      }
      this.target.copy(this.axeRightGrip).add(this.axeLeftOffset)
      this.left.solve(this.target, this.handWorld, this.frames.lanceLeft, undefined, true, !!this.selectedSource, continuousLeftAcquisition ? this.continuousAxeLeftPole : undefined)
      if (continuousLeftAcquisition && state.elapsed < .08 && !state.mounted) {
        // Qsolve(t) * offset(0) starts at the sampled local pose. Decay this
        // fixed right-local offset, not a newly chosen sampled-to-IK short arc:
        // that moving arc can cross 180 degrees and flip during acquisition.
        if (!this.hasContinuousAxeLeftOffset) {
          for (let i = 0; i < 3; i++) {
            const offset = this.continuousAxeLeftOffset[i].copy(this.axeLeftBones[i].quaternion).invert().multiply(this.axeSavedLeft[i]).normalize()
            if (offset.w < 0) offset.set(-offset.x, -offset.y, -offset.z, -offset.w)
          }
          this.hasContinuousAxeLeftOffset = true
        }
        for (let i = 0; i < 3; i++) {
          this.attackRotation.identity().slerp(this.continuousAxeLeftOffset[i], 1 - smooth(state.elapsed / .08))
          if (state.elapsed <= 0) this.axeLeftBones[i].quaternion.copy(this.axeSavedLeft[i])
          else this.axeLeftBones[i].quaternion.multiply(this.attackRotation).normalize()
        }
        if (state.elapsed > 0) this.hasContinuousAxeLeftOffset = true
      } else if (continuousLeftAcquisition && (state.elapsed >= .42 || (state.mounted && state.elapsed < .08))) {
        for (let i = 0; i < 3; i++) {
          const prev = this.hasContinuousAxeLeftOffset ? this.continuousAxeLeftOffset[i] : undefined
          this.blendContinuousLocal(this.axeSavedLeft[i], this.axeLeftBones[i].quaternion, blend, prev)
          if (!prev) this.continuousAxeLeftOffset[i].copy(this.boneWorld)
        }
        this.hasContinuousAxeLeftOffset = true
      } else for (let i = 0; i < 3; i++) this.axeLeftBones[i].quaternion.copy(this.axeSavedLeft[i].slerp(this.axeLeftBones[i].quaternion, blend))
    }
    // These authored finger rigs curl around their measured anatomical shaft.
    // Production lance/mounted-sword attachments instead keep a forward shaft.
    // Align the arm to that existing shaft, then counter-transform only the
    // equipment proxy: neither weapon world pose nor gameplay reach may change.
    // Bow, throws and two-handed contacts retain their own pose owners.
    const fittedSwordContact = live && this.articulatedSwordFrame && state.actualSword && !state.lance && !state.sampledBowPose && state.action !== 'pilumThrow'
    if (this.rig.swordGripFrame && (fittedSwordContact || live && this.alignAuthoredCarryGrip && this.mountedSwordShaftLocal
      && (state.lance || state.mounted && state.actualSword) && !state.sampledBowPose
      && !['pilumThrow', 'axeAttack2H', 'greatswordSlash'].includes(state.action))) {
      const sourceFrame = this.rig.swordGripFrame
      const frame = fittedSwordContact
        ? (state.mounted ? this.articulatedMountedSwordFrame : undefined) ?? this.articulatedSwordFrame!
        : sourceFrame
      const solver = fittedSwordContact ? this.articulatedSwordArm! : this.axeRight
      this.root.updateWorldMatrix(false, true)
      this.swordEquipmentCorrection.copy(this.rig.right.wrist.matrixWorld)
      currentWorldQuaternion(this.root, this.rootWorld).invert()
      worldQuaternionBelow(this.rig.right.wrist, this.root, this.handWorld).premultiply(this.rootWorld)
      if (fittedSwordContact) {
        if (state.mounted && this.mountedSwordShaftLocal) {
          this.attackAxis.fromArray(sourceFrame.gripAxisLocal).applyQuaternion(this.handWorld).normalize()
          this.axeReach.copy(this.mountedSwordShaftLocal).applyQuaternion(this.handWorld).normalize()
          this.handWorld.premultiply(this.attackRotation.setFromUnitVectors(this.attackAxis, this.axeReach))
        }
      } else {
        this.attackAxis.fromArray(frame.gripAxisLocal).applyQuaternion(this.handWorld).normalize()
        this.axeReach.copy(this.mountedSwordShaftLocal!).applyQuaternion(this.handWorld).normalize()
        this.handWorld.premultiply(this.attackRotation.setFromUnitVectors(this.attackAxis, this.axeReach))
      }
      this.target.fromArray(sourceFrame.gripCenterLocal).applyMatrix4(this.swordEquipmentCorrection)
      worldToLocalBelow(this.root, this.root, this.target)
      // Near full extension, recover reach through anatomical shoulder-girdle
      // protraction, not a discontinuous hand roll or a stretched arm. The
      // clavicle rotates about its existing root and is restored each sample.
      if (this.carryClavicle) {
        worldPositionBelow(this.carryClavicle, this.root, this.carryClavicleAnchor)
        worldToLocalBelow(this.root, this.root, this.carryClavicleAnchor)
        worldPositionBelow(this.rig.right.shoulder, this.root, this.carryShoulderAxis)
        worldToLocalBelow(this.root, this.root, this.carryShoulderAxis)
        this.carryShoulderAxis.sub(this.carryClavicleAnchor)
        this.carryWristAxis.fromArray(frame.gripCenterLocal).multiply(solver.gripScale).applyQuaternion(this.handWorld)
          .negate().add(this.target).sub(this.carryClavicleAnchor)
        const reach = solver.maxReach
        const swing = minimumReachableShoulderSwing(this.carryShoulderAxis, this.carryWristAxis, reach)
        if (swing !== null && swing > 0) {
          this.attackRotation.setFromUnitVectors(this.carryShoulderAxis.normalize(), this.carryWristAxis.normalize())
          this.attackAxis.set(this.attackRotation.x, this.attackRotation.y, this.attackRotation.z).normalize()
          currentWorldQuaternion(this.root, this.rootWorld)
          this.attackAxis.applyQuaternion(this.rootWorld)
          this.rotateArm(this.carryClavicle, swing)
        }
      }
      solver.solve(this.target, this.handWorld, frame, undefined, true, true)
      this.axeMatrix.copy(this.rig.right.wrist.matrixWorld).invert()
      this.swordEquipmentCorrection.premultiply(this.axeMatrix)
      this.hasSwordEquipmentCorrection = true
    }
    // Fitted sword grasp owns only the right arm/digits. Keep the sampled
    // source blade orientation, including attacks; shift only its grasp station.
    if (live && this.mountedSwordShaftLocal && this.swordCarryFrame && this.swordCarryGrips && this.rig.swordGripFrame && state.actualSword
      && !state.lance && !state.sampledBowPose && state.action !== 'pilumThrow') {
      const swordFrame = this.rig.swordGripFrame
      const section = state.swordGripSections?.[state.mounted ? 'mounted' : 'foot']
      const first = this.swordCarryGrips[0]
      let lower = 0, upper = 0, nearest = Infinity, second = Infinity
      const measuredPalm = Number.isFinite(section?.palmRadius) ? section!.palmRadius : first.palmRadius
      const measuredFinger = Number.isFinite(section?.fingerRadius) ? section!.fingerRadius : first.fingerRadius
      const radius = THREE.MathUtils.clamp(measuredPalm, .005, .06), fingerRadius = THREE.MathUtils.clamp(measuredFinger, .005, .06)
      for (let i = 0; i < this.swordCarryGrips.length; i++) {
        const profile = this.swordCarryGrips[i]
        const distance = (profile.palmRadius - radius) ** 2 + (profile.fingerRadius - fingerRadius) ** 2
        if (distance < nearest) { upper = lower; second = nearest; lower = i; nearest = distance }
        else if (distance < second) { upper = i; second = distance }
      }
      const blend = nearest < 1e-10 || !Number.isFinite(second) ? 0 : nearest / (nearest + second)
      const surfaceOffset = THREE.MathUtils.lerp(this.swordCarryGrips[lower].palmSurfaceOffset, this.swordCarryGrips[upper].palmSurfaceOffset, blend)
      this.root.updateWorldMatrix(false, true)
      this.swordEquipmentCorrection.copy(this.rig.right.wrist.matrixWorld)
      currentWorldQuaternion(this.root, this.rootWorld).invert()
      worldQuaternionBelow(this.rig.right.wrist, this.root, this.handWorld).premultiply(this.rootWorld)
      if (state.mounted) {
        this.attackAxis.fromArray(swordFrame.gripAxisLocal).applyQuaternion(this.handWorld).normalize()
        this.axeReach.copy(this.mountedSwordShaftLocal).applyQuaternion(this.handWorld).normalize()
        this.handWorld.premultiply(this.attackRotation.setFromUnitVectors(this.attackAxis, this.axeReach))
      }
      // Keep the sampled wrist station. Only the mounted shaft orientation
      // needs an arm solve; the equipment moves into the natural curled palm.
      if (state.mounted) {
        worldPositionBelow(this.rig.right.wrist, this.root, this.target); worldToLocalBelow(this.root, this.root, this.target)
        this.target.add(this.swordCarryCenter.fromArray(swordFrame.gripCenterLocal).applyQuaternion(this.handWorld))
        this.axeRight.solve(this.target, this.handWorld, this.swordCarryFrame, undefined, true, true)
      }
      const fingerOffset = THREE.MathUtils.lerp(this.swordCarryGrips[lower].palmFingerOffset, this.swordCarryGrips[upper].palmFingerOffset, blend)
      this.swordCarryCenter.fromArray(swordFrame.gripCenterLocal)
        .addScaledVector(this.swordCarryNormal.fromArray(swordFrame.palmNormalLocal), radius - swordFrame.gripRadius + surfaceOffset - (section?.palmOffset ?? 0))
        .addScaledVector(this.axeReach.fromArray(swordFrame.fingerDirection), fingerOffset - (section?.fingerOffset ?? 0))
      // Foot carry has no intervening bone writes; mounted solve already
      // synchronizes the wrist subtree before returning.
      this.swordCarryCenter.applyMatrix4(this.rig.right.wrist.matrixWorld)
      this.target.fromArray(swordFrame.gripCenterLocal).applyMatrix4(this.swordEquipmentCorrection)
      this.swordCarryCenter.sub(this.target)
      this.swordEquipmentCorrection.elements[12] += this.swordCarryCenter.x
      this.swordEquipmentCorrection.elements[13] += this.swordCarryCenter.y
      this.swordEquipmentCorrection.elements[14] += this.swordCarryCenter.z
      this.axeMatrix.copy(this.rig.right.wrist.matrixWorld).invert()
      this.swordEquipmentCorrection.premultiply(this.axeMatrix)
      this.hasSwordEquipmentCorrection = true
      for (const { node, targets } of this.swordCarryDigits) {
        this.swordCarryTarget.copy(targets[lower]).slerp(targets[upper], blend)
        node.quaternion.copy(this.swordCarryTarget)
      }
    }
    // Repaired palms have a different contact station from the authored
    // tubular hands. Keep each equipment world transform while moving only
    // the hand to the measured handle; the next sample restores both arms.
    const contact = fingerContactOwnership(state)
    if (contact && fittedAxe && contact.right && this.articulatedAxeFrame && this.articulatedSwordArm) {
      this.root.updateWorldMatrix(false, true)
      this.swordEquipmentCorrection.copy(this.rig.right.wrist.matrixWorld)
      const naturalCarryWeight = naturalAxeCarry ? carryBlend : 0
      if (naturalCarryWeight < 1) {
        if (naturalCarryWeight > 0) {
          for (let index = 0; index < 2; index++) this.carrySaved[index].copy(this.carryBones[index].quaternion)
          if (this.carryClavicle) this.axeRightRotation.copy(this.carryClavicle.quaternion)
        }
        currentWorldQuaternion(this.root, this.rootWorld).invert()
        worldQuaternionBelow(this.rig.right.wrist, this.root, this.handWorld).premultiply(this.rootWorld)
        if (state.axeHandFrame) this.attackRotation.copy(state.axeHandFrame.rotation)
        else this.attackRotation.setFromRotationMatrix(this.axeGripInHand)
        // Preserve the sampled palm roll and use the shortest shaft swing.
        // Forcing the cutting edge's roll onto the wrist can put an otherwise
        // valid running/mounted grasp outside the shoulder girdle's reach.
        this.attackAxis.fromArray(this.articulatedAxeFrame.gripAxisLocal).applyQuaternion(this.handWorld).normalize()
        this.axeReach.set(0, 1, 0).applyQuaternion(this.attackRotation).applyQuaternion(this.handWorld).normalize()
        this.handWorld.premultiply(this.attackRotation.setFromUnitVectors(this.attackAxis, this.axeReach))
        if (state.axeHandFrame) this.target.copy(state.axeHandFrame.center)
        else this.target.fromArray(this.frames.lanceRight.gripCenterLocal)
        this.target.applyMatrix4(this.swordEquipmentCorrection)
        worldToLocalBelow(this.root, this.root, this.target)
        this.solveHandContact(this.articulatedSwordArm, this.rig.right, this.articulatedAxeFrame)
        if (naturalCarryWeight > 0) {
          for (let index = 0; index < 2; index++) this.carryBones[index].quaternion.slerp(this.carrySaved[index], naturalCarryWeight)
          if (this.carryClavicle) this.carryClavicle.quaternion.slerp(this.axeRightRotation, naturalCarryWeight)
        }
      }
      if (naturalCarryWeight > 0) {
        // Carry belongs to the relaxed arm. Keep the anatomical wrist bind
        // relative to its forearm instead of bending it to the legacy shaft.
        this.rig.right.wrist.quaternion.slerp(this.articulatedAxeNeutralWrist, naturalCarryWeight)
        refreshWorldBelow(this.rig.right.wrist.parent!, this.root); this.rig.right.wrist.updateWorldMatrix(false, true)
      }
      this.axeMatrix.copy(this.rig.right.wrist.matrixWorld).invert()
      this.swordEquipmentCorrection.premultiply(this.axeMatrix)
      if (naturalCarryWeight > 0 && state.axeHandFrame) {
        // Carry-only attachment: put the measured handle in the natural palm.
        // Blend back to the original weapon transform before active contact;
        // hit/release clocks and the active swing remain source-owned.
        this.axeInverseRoot.compose(state.axeHandFrame.center, state.axeHandFrame.rotation, this.carryWristAxis.set(1, 1, 1)).invert()
        this.axeMatrix.copy(swordHandMatrix(this.articulatedAxeFrame)).multiply(this.axeInverseRoot)
        this.swordEquipmentCorrection.decompose(this.target, this.handWorld, this.swordCarryCenter)
        this.axeMatrix.decompose(this.axeReach, this.attackRotation, this.carryWristAxis)
        this.handWorld.slerp(this.attackRotation, naturalCarryWeight)
        this.swordCarryCenter.lerp(this.carryWristAxis, naturalCarryWeight)
        this.axeReach.copy(state.axeHandFrame.center).multiply(this.swordCarryCenter).applyQuaternion(this.handWorld)
        this.target.fromArray(this.articulatedAxeFrame.gripCenterLocal).sub(this.axeReach)
        this.swordEquipmentCorrection.compose(this.target, this.handWorld, this.swordCarryCenter)
      }
      this.hasSwordEquipmentCorrection = true
    }
    if (contact?.left && state.shield && this.articulatedShieldFrame && this.articulatedShieldArm) {
      this.root.updateWorldMatrix(false, true)
      this.shieldEquipmentCorrection.copy(this.rig.left.wrist.matrixWorld)
      currentWorldQuaternion(this.root, this.rootWorld).invert()
      worldQuaternionBelow(this.rig.left.wrist, this.root, this.handWorld).premultiply(this.rootWorld)
      this.target.fromArray(this.frames.shieldLeft.gripCenterLocal).applyMatrix4(this.shieldEquipmentCorrection)
      worldToLocalBelow(this.root, this.root, this.target)
      this.solveHandContact(this.articulatedShieldArm, this.rig.left, this.articulatedShieldFrame)
      this.axeMatrix.copy(this.rig.left.wrist.matrixWorld).invert()
      this.shieldEquipmentCorrection.premultiply(this.axeMatrix)
      this.hasShieldEquipmentCorrection = true
    }
    for (const morph of this.morphs) {
      const values = morph.mesh.morphTargetInfluences!
      if (morph.right !== undefined) values[morph.right] = 0
      if (morph.left !== undefined) values[morph.left] = twoHandedAxe ? smooth(state.elapsed / .08) * (1 - smooth((state.elapsed - .42) / .06)) : 0
      if (morph.shield !== undefined) values[morph.shield] = Number(live && state.shield)
      if (morph.mitten) {
        const punching = state.action === 'punchCombo' || state.action === 'punchRight'
        const hollowRest = morph.mitten.hollowR !== undefined
        const right = live && (punching || hollowRest && !!state.rightGrip), left = live && (state.action === 'punchCombo' || hollowRest && (state.shield || twoHandedAxe || !!state.leftGrip))
        values[morph.mitten.gripR] = Number(right); values[morph.mitten.gripL] = Number(left)
        if (morph.mitten.hollowR !== undefined) values[morph.mitten.hollowR] = Number(!right)
        if (morph.mitten.hollowL !== undefined) values[morph.mitten.hollowL] = Number(!left)
      }
    }
    const fingerContact = contact
    if (fingerContact) for (const entry of this.articulatedFingers) {
      const weaponGrip = !entry.left && state.actualSword
        ? (state.mounted ? entry.mountedSword : undefined) ?? entry.sword ?? entry.grip
        : entry.left && state.shield ? entry.shield ?? entry.grip : !entry.left && fittedAxe ? entry.axe ?? entry.grip : entry.grip
      entry.node.quaternion.copy(fingerContact[entry.left ? 'left' : 'right'] ? weaponGrip : entry.relaxed)
    }
    if (live && state.mounted && state.mountKind !== 'xongkoro' && state.mountedBowAim
      && (state.action === 'bowAim' || state.action === 'bowRelease' || state.sampledBowPose)
      && this.orbitNock && this.orbitRest && this.orbitArms && this.orbitTorso.length) {
      // The source stance is already side-on. Cap its total chest twist, then
      // use the existing two-bone solves only for the remaining arm reach.
      // Wrist targets rotate together, retaining the source finger/weapon frame.
      worldPositionBelow(this.orbitNock, this.root, this.orbitNockPosition)
      worldPositionBelow(this.orbitRest, this.root, this.orbitDirection).sub(this.orbitNockPosition)
      currentWorldQuaternion(this.root, this.rootWorld)
      this.orbitDirection.applyQuaternion(this.parentInverse.copy(this.rootWorld).invert()).normalize()
      const yaw = angleDifference(state.mountedBowAim.yaw, Math.atan2(this.orbitDirection.x, this.orbitDirection.z))
      const pitch = THREE.MathUtils.clamp(state.mountedBowAim.pitch - Math.atan2(this.orbitDirection.y, Math.hypot(this.orbitDirection.x, this.orbitDirection.z)), -MOUNTED_BOW_MAX_PITCH, MOUNTED_BOW_MAX_PITCH)
      const chest = this.orbitTorso[this.orbitTorso.length - 1]
      worldQuaternionBelow(chest, this.root, this.bowChestWorld).premultiply(this.parentInverse).multiply(this.orbitChestBindInverse)
      this.orbitDirection.set(0, 0, 1).applyQuaternion(this.bowChestWorld)
      const torsoYaw = mountedBowTorsoTurn(Math.atan2(this.orbitDirection.x, this.orbitDirection.z), yaw)
      const solveArms = Math.abs(torsoYaw - yaw) > .001
      if (solveArms) {
        this.orbitAimRotation.setFromAxisAngle(this.attackAxis.set(0, 1, 0), yaw)
        this.attackRotation.setFromAxisAngle(this.attackAxis.set(Math.cos(state.mountedBowAim.yaw), 0, -Math.sin(state.mountedBowAim.yaw)), -pitch)
        this.orbitAimRotation.premultiply(this.attackRotation)
        worldPositionBelow(chest, this.root, this.orbitPivot); worldToLocalBelow(this.root, this.root, this.orbitPivot)
        for (let i = 0; i < 2; i++) {
          const arm = i === 0 ? this.rig.left : this.rig.right
          worldPositionBelow(arm.wrist, this.root, this.orbitHandTargets[i]); worldToLocalBelow(this.root, this.root, this.orbitHandTargets[i])
          this.orbitHandTargets[i].sub(this.orbitPivot).applyQuaternion(this.orbitAimRotation).add(this.orbitPivot)
          worldQuaternionBelow(arm.wrist, this.root, this.orbitHandRotations[i]).premultiply(this.parentInverse).premultiply(this.orbitAimRotation)
        }
        this.orbitNeck && worldQuaternionBelow(this.orbitNeck, this.root, this.orbitNeckTarget)
        this.orbitNeckTarget.premultiply(this.parentInverse).premultiply(this.orbitAimRotation).premultiply(this.rootWorld)
      }
      this.attackAxis.set(0, 1, 0).applyQuaternion(this.rootWorld)
      for (const joint of this.orbitTorso) this.rotateArm(joint, torsoYaw / this.orbitTorso.length, false)
      this.attackAxis.set(Math.cos(state.mountedBowAim.yaw), 0, -Math.sin(state.mountedBowAim.yaw)).applyQuaternion(this.rootWorld)
      for (const joint of this.orbitTorso) this.rotateArm(joint, -pitch / this.orbitTorso.length, false)
      if (solveArms) {
        // Transport the sampled elbow planes from the torso turn to the full aim.
        // Translate both contacts together if a shortened cross-body reach is
        // needed. Never clamp each hand independently and bend the arrow line.
        for (let i = 0; i < 2; i++) {
          const arm = i === 0 ? this.rig.left : this.rig.right
          worldPositionBelow(arm.shoulder, this.root, this.target); worldToLocalBelow(this.root, this.root, this.target)
          this.axeReach.subVectors(this.orbitHandTargets[i], this.target)
          const reach = this.axeReach.length(), maxReach = this.orbitArms[i].maxReach - .01
          if (reach > maxReach) {
            this.axeReach.multiplyScalar((maxReach - reach) / reach)
            for (const hand of this.orbitHandTargets) hand.add(this.axeReach)
          }
        }
        this.orbitSampleFrame.pivot.copy(this.orbitPivot)
        this.orbitSampleFrame.rotation.setFromAxisAngle(this.attackAxis.set(0, 1, 0), yaw - torsoYaw)
        for (let i = 0; i < 2; i++) this.orbitArms[i].solve(this.orbitHandTargets[i], this.orbitHandRotations[i], this.orbitWristFrame, undefined, true, false, undefined, this.orbitSampleFrame)
        if (this.orbitNeck) {
          worldQuaternionBelow(this.orbitNeck.parent!, this.root, this.parentInverse).invert()
          this.orbitNeck.quaternion.copy(this.parentInverse).multiply(this.orbitNeckTarget)
        }
      }
    }
    if (live && state.mounted) this.fittedCloth?.applyMounted()
    if (live && !state.punchClip && (state.action === 'punchCombo' || state.action === 'punchRight')) {
      // A straight punch: shoulders turn into it, the fist drives from the guard toward the centre line and the
      // wrist stays in line with the forearm. A shield retains its existing left-arm solve.
      const shield = state.action === 'punchRight'
      const right = punchExtension(state.elapsed, 'right', shield), leftHand = shield ? 0 : punchExtension(state.elapsed, 'left', false)
      const torso = this.seatedTorso.length ? this.seatedTorso : this.seatedSpine ? [this.seatedSpine] : []
      currentWorldQuaternion(this.root, this.rootWorld)
      this.attackAxis.set(0, 1, 0).applyQuaternion(this.rootWorld)
      for (const joint of torso) this.rotateArm(joint, (right - leftHand) * (shield ? PUNCH_SHIELD_TORSO_YAW : PUNCH_TORSO_YAW) / torso.length)
      // Ease in from and out to the sampled locomotion pose rather than snapping to the guard.
      const blend = smooth(state.elapsed / .1) * (1 - smooth((state.elapsed - (UNARMED_DURATION - .1)) / .1))
      for (const hand of ['right', 'left'] as const) {
        if (shield && hand === 'left') continue
        const arm = this.rig[hand], solver = hand === 'right' ? this.axeRight : this.left, pose = this.punchPoses[hand]
        const frame = hand === 'right' ? this.frames.lanceRight : this.frames.lanceLeft
        const extension = hand === 'right' ? right : leftHand
        worldPositionBelow(arm.shoulder, this.root, this.axeReach); worldToLocalBelow(this.root, this.root, this.axeReach)
        const x = this.axeReach.x, y = this.axeReach.y, z = this.axeReach.z
        const reach = (solver.maxReach + pose.gripAlong) * .97, dx = x * .7, dy = .04
        const strikeZ = z + Math.sqrt(Math.max(.04, reach * reach - dx * dx - dy * dy))
        this.target.set(x * .8 + (x * .3 - x * .8) * extension, y - .03 - .01 * extension, z + .25 + (strikeZ - z - .25) * extension)
        if (blend < 1) {
          localToWorldBelow(arm.wrist, this.root, this.axeReach.fromArray(frame.gripCenterLocal)); worldToLocalBelow(this.root, this.root, this.axeReach)
          this.target.lerpVectors(this.axeReach, this.target, blend)
        }
        // Guard: thumb up, palm inward. Strike: thumb inward, palm down. The hand's back always follows the real
        // forearm, measured from the previous solve, so the wrist stays straight in every frame.
        this.punchThumbGoal.set(pose.inward * extension, 1 - extension, 0)
        this.punchForearm.set(pose.inward * .25 * (1 - extension), .35 * (1 - extension), 1)
        for (let pass = 0; pass < 2; pass++) {
          punchBasis(this.punchForearm, this.punchThumbGoal, this.handWorld).multiply(pose.local)
          if (blend < 1) {
            worldQuaternionBelow(arm.wrist, this.root, this.parentInverse).premultiply(this.punchRootInverse.copy(this.rootWorld).invert())
            this.handWorld.copy(this.parentInverse.slerp(this.handWorld, blend))
          }
          solver.solve(this.target, this.handWorld, frame, undefined, false, true)
          worldPositionBelow(arm.elbow, this.root, this.punchElbow); worldPositionBelow(arm.wrist, this.root, this.punchForearm)
          worldToLocalBelow(this.root, this.root, this.punchElbow); worldToLocalBelow(this.root, this.root, this.punchForearm)
          this.punchForearm.sub(this.punchElbow)
        }
        for (const finger of this.punchFingers[hand]) finger.node.quaternion.copy(finger.fist)
      }
    }
    this.root.updateWorldMatrix(false, true)
  }
}
