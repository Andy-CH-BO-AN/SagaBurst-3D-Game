import { LiveActorRegistry } from './LiveActorRegistry'
import * as THREE from 'three'
import { getScenePlayableWorldBound, clampToPlayableWorld, getObstacleAvoidanceDirection, getTerrainHeight, type ObstacleCollisionResult, ObstacleData } from './Terrain'
import { finishMountGroundMotion, MOUNT_MOVEMENT_RADIUS, settleMountOnTerrain } from './MountGroundBody'
import type { Faction, NPC } from './NPC'
import {
  HorseAssetRegistry,
  horseVariantFromSave,
  type HorseAppearanceVariant,
  type HorseDebugState,
  type HorseInstance,
} from './HorseAssetRegistry'
import { AIM_RAYCAST_LAYER } from './AimTargetRegistry'
import { HorseLandingAnimation } from './HorseLandingAnimation'
import type { NpcSubphaseCollector } from '../debug/NpcSubphaseProfiler'
import { BlackCatVisual, type FelineMountVariant } from './BlackCatVisual'
import { SnowLeopardVisual, SNOW_LEOPARD_HURTBOX } from './SnowLeopardVisual'
import type { QuadrupedVisual } from './QuadrupedVisual'
import { CorgiVisual } from './CorgiVisual'
import { isQuadrupedAnimationState, type MountAnimationState } from './QuadrupedMountAnimation'
import { MountArmor, mountImpactMultiplier } from '../combat/MountArmor'
import { MOUNT_RIDER_SPEED_EXCEPTIONS, mountGroundSpeed, mountStats, type GroundMountKind } from '../combat/MountStats'
import { COMBAT_BALANCE } from '../combat/CombatBalance'
import { LocalBoxCollider } from '../combat/ShieldBlocking'
import { CompoundLocalBoxCollider } from '../combat/CompoundLocalBoxCollider'
import { createNpcCombatActorRef, createPlayerCombatActorRef, type CombatActorRef } from '../combat/CombatAttribution'
import type { Player } from '../player/Player'
import { XongkoroVisual } from './XongkoroVisual'
import { deployBattleEagle, EagleFlightController, type EagleFlightIntent } from '../movement/EagleFlightController'
import { XONGKORO } from '../movement/XongkoroConfig'
import { FallingRider } from '../movement/FallingRider'
import { CorpseSupportWatch } from '../movement/CorpseSupport'
import { EagleAttack } from '../combat/EagleAttack'
import type { CombatContact, PhysicalCombatTarget } from '../combat/ShieldBlocking'
import type { CombatDamageContext } from '../combat/CombatAttribution'
import { corpsesRetained, freezeSettledSkeletons, skipHiddenCorpseMatrices, skipMatrixWorldWhenHidden } from './DeathFade'
import { OFF_FRUSTUM_VISUAL_SLEEP_DISTANCE } from './CharacterLODPolicy'
import { allegianceRimAttitude, type AllegianceRimAttitude } from '../rendering/AllegianceRimLight'

let mountAimGeometry: THREE.BoxGeometry | undefined
let mountAimMaterial: THREE.MeshBasicMaterial | undefined

export enum MountType {
  BLACK_CAT = 'BLACK_CAT',
  WHITE_CAT = 'WHITE_CAT',
  ORANGE_CAT = 'ORANGE_CAT',
  SERVAL = 'SERVAL',
  CARACAL = 'CARACAL',
  CORGI = 'CORGI',
  HORSE = 'HORSE',
  ARMORED_HORSE = 'ARMORED_HORSE',
  XONGKORO = 'xongkoro',
  SNOW_LEOPARD = 'SNOW_LEOPARD',
}

export function isFelineMountType(type: MountType): boolean {
  return (
    type === MountType.BLACK_CAT
    || type === MountType.WHITE_CAT
    || type === MountType.ORANGE_CAT
    || type === MountType.SERVAL
    || type === MountType.CARACAL
  )
}

export function felineVariantForMountType(type: MountType): FelineMountVariant {
  if (type === MountType.WHITE_CAT) return 'white-cat'
  if (type === MountType.ORANGE_CAT) return 'orange-cat'
  if (type === MountType.SERVAL) return 'serval'
  if (type === MountType.CARACAL) return 'caracal'
  return 'black-cat'
}

export function felineVariantFromMountId(value: string | null | undefined): FelineMountVariant | null {
  if (value === 'black-cat') return 'black-cat'
  if (value === 'white-cat') return 'white-cat'
  if (value === 'orange-cat') return 'orange-cat'
  if (value === 'serval') return 'serval'
  if (value === 'caracal') return 'caracal'
  return null
}

/** Shared physical footprint for live mounts and equipment preflight without materialization. */
export function mountCombatRadius(type: MountType): number { return type === MountType.XONGKORO ? 7 : 2 }
export { MOUNT_MOVEMENT_RADIUS }
export const DEFAULT_MOUNT_TYPE = MountType.HORSE

/**
 * The authored leather saddle spans local Z -0.02…0.53m, while its raw socket
 * is at Z -0.19m behind it. Keep the authored socket height and move the rider
 * forward to the visual saddle centre, while preserving the raw socket for
 * tack/camera attachments.
 */
export const HORSE_RIDER_PELVIS_SADDLE_FORWARD_OFFSET = 0.45

const horseRiderSeatWorldOffset = new THREE.Vector3()
const horseRiderSeatWorldQuaternion = new THREE.Quaternion()

export enum MountState {
  IDLE = 'IDLE',
  WANDER = 'WANDER',
  CONTROLLED = 'CONTROLLED',
  DEAD = 'DEAD',
}

export function mountTypeFromSave(value: string): MountType {
  if (!(Object.values(MountType) as string[]).includes(value)) throw new Error('Unsupported saved mount type')
  return value as MountType
}

export function mountTypeFromId(value: string | null | undefined): MountType {
  if (value === 'armored-horse' || value === 'ARMORED_HORSE') return MountType.ARMORED_HORSE
  if (value === 'xongkoro') return MountType.XONGKORO
  if (value === 'black-cat') return MountType.BLACK_CAT
  if (value === 'white-cat') return MountType.WHITE_CAT
  if (value === 'orange-cat') return MountType.ORANGE_CAT
  if (value === 'serval') return MountType.SERVAL
  if (value === 'caracal') return MountType.CARACAL
  if (value === 'snow-leopard') return MountType.SNOW_LEOPARD
  if (value === 'corgi') return MountType.CORGI
  return DEFAULT_MOUNT_TYPE
}

/** Only a mount with a rider speed exception (the armored horse) changes speed with its rider; see MountStats. */
function speedWithRider(type: MountType, current: number, riderHeroAssetId: string | null | undefined): number {
  return type in MOUNT_RIDER_SPEED_EXCEPTIONS ? mountGroundSpeed(type as GroundMountKind, riderHeroAssetId) : current
}

/** Longer than any mount death clip; clamped clips simply hold their last frame. */
const CORPSE_SETTLE_SECONDS = 10

function hideMountCorpse(mount: Pick<Mount, 'group' | 'eagleVisual'>): void {
  mount.group.visible = false
  // Three.js traverses invisible children for scene matrix updates too.
  // The Mount remains in its owner's roster for settlement/checkpoints;
  // only the completed, hidden visual subtree sleeps outside the scene.
  mount.eagleVisual?.root.removeFromParent()
}

export class Mount {
  readonly group: THREE.Group
  readonly type: MountType
  readonly horseVisual: HorseInstance | null
  readonly catVisual: BlackCatVisual | null = null
  readonly snowLeopardVisual: SnowLeopardVisual | null = null
  readonly corgiVisual: CorgiVisual | null = null
  readonly eagleVisual: XongkoroVisual | null = null
  readonly flight: EagleFlightController | null = null
  readonly eagleAttack: EagleAttack | null = null
  knockdownContext: CombatDamageContext | undefined
  private readonly eagleCorpseFall = new FallingRider({ radius: XONGKORO.bodyRadius, height: XONGKORO.bodyHeight })
  /** A ground corpse whose support (a siege ramp, a walkway) was removed under it. */
  private readonly groundCorpseFall = new FallingRider({ radius: MOUNT_MOVEMENT_RADIUS, height: 1 })
  private readonly corpseSupport = new CorpseSupportWatch()
  private readonly eagleAttackSockets: THREE.Object3D[] = []
  private collisionObstacles: readonly ObstacleData[] = []
  get isFlyingMount(): boolean { return this.type === MountType.XONGKORO }
  /** Horses (plain or barded) have their own recorded pain and death cries. */
  get isHorse(): boolean { return this.type === MountType.HORSE || this.type === MountType.ARMORED_HORSE }
  get combatRadius(): number { return mountCombatRadius(this.type) }
  get isAirborne(): boolean { return this.isFlyingMount && this.flight?.phase !== 'grounded' }

  get proceduralVisual(): QuadrupedVisual | CorgiVisual | null { return this.catVisual ?? this.snowLeopardVisual ?? this.corgiVisual }
  public appearanceVariant: HorseAppearanceVariant
  public readonly aimCollider: THREE.Mesh
  public readonly aimColliders: readonly THREE.Mesh[]
  public readonly mountCollider: LocalBoxCollider
  /** Runtime combat attribution, independent of an attached rider or Career ownership. */
  public combatOwner: CombatActorRef | undefined
  public temporaryCombatId: string | null = null
  public riderPlayer: Player | null = null
  public disposed = false
  public readonly onDeathCallbacks: Array<(mount: Mount) => void> = []

  public reservedForTown = false
  readonly armor: MountArmor
  get armorImpactMax(): number { return this.armor.max }
  get armorImpactRemaining(): number { return this.armor.remaining }
  restoreArmor(value?: number): void { this.armor.restore(value) }
  get impactMultiplier(): number { return mountImpactMultiplier(this.type) }
  public maxHp = 100
  public currentHp = 100
  public baseSpeed = 12
  public state: MountState = MountState.IDLE
  public riderNpc: NPC | null = null
  public riderFaction: Faction | null = null
  public previousPosition = new THREE.Vector3()
  public movementSpeed = 0
  public isSprinting = false
  private combatImpactSuppressed = false
  private obstacleRecoveryThisFrame = false
  get skipImpactThisFrame(): boolean { return this.combatImpactSuppressed || this.obstacleRecoveryThisFrame }
  set skipImpactThisFrame(value: boolean) { this.combatImpactSuppressed = value }
  public velY = 0
  public onGround = false
  public deathTimer = 3
  public rideHeightOffset = 1.6
  public ridePitch = 0.4
  public visualHold = false

  get currentLod(): number {
    return this.eagleVisual?.lod.getCurrentLevel() ?? this.horseVisual?.lod.getCurrentLevel() ?? this.proceduralVisual?.lod.getCurrentLevel() ?? 0
  }

  private impactTimes = new Map<object, number>()
  private wanderTimer = 0
  private wanderTarget = new THREE.Vector3()
  private cameraDistance = 0
  private inFrustum = true
  private visualHidden = false
  private offFrustumVisualSleep = false
  private riderPreventsVisualSleep = false
  private readonly cachedSaddleLocal = new THREE.Vector3()
  private saddleLocalDirty = true
  private readonly _tmpInvMountWorld = new THREE.Matrix4()
  private pendingJumpLanding = false
  private readonly horseLanding = new HorseLandingAnimation()

  private readonly playableWorldBound: number

  constructor(
    scene: THREE.Scene,
    type: MountType,
    x: number,
    z: number,
    y?: number,
    appearanceVariant: HorseAppearanceVariant = 0,
  ) {
    this.playableWorldBound = getScenePlayableWorldBound(scene)
    this.type = type
    this.armor = new MountArmor(type)
    this.appearanceVariant = type === MountType.HORSE ? horseVariantFromSave(appearanceVariant) : 0
    this.group = new THREE.Group()
    Mount.live.add(this)
    this.group.name = `mount_${type}`
    skipHiddenCorpseMatrices(this.group, () => this.deathPresentationComplete || this.offFrustumVisualSleep)
    const stats = mountStats(type)
    this.baseSpeed = stats.kind === 'flying' ? stats.cruiseSpeed : stats.baseSpeed
    this.maxHp = this.currentHp = stats.maxHp

    if (type === MountType.XONGKORO) {
      this.horseVisual = null
      this.eagleVisual = new XongkoroVisual()
      this.eagleVisual.bindAllegianceRim(() => this.eagleRimAttitude())
      this.group.add(this.eagleVisual.root)
      this.flight = new EagleFlightController()
      this.eagleAttack = new EagleAttack()
      this.eagleAttackSockets.push(this.eagleVisual.headAttackSocket, this.eagleVisual.leftClawAttackSocket, this.eagleVisual.rightClawAttackSocket)
      this.ridePitch = 0
    } else if (type === MountType.HORSE || type === MountType.ARMORED_HORSE) {
      if (type === MountType.ARMORED_HORSE ? !HorseAssetRegistry.armoredReady : !HorseAssetRegistry.ready) {
        throw (type === MountType.ARMORED_HORSE ? HorseAssetRegistry.armoredError : null)
          ?? new Error(type === MountType.ARMORED_HORSE ? 'Armored horse assets were not preloaded' : 'Horse assets were not preloaded')
      }
      this.horseVisual = HorseAssetRegistry.createInstance({ variant: this.appearanceVariant, armored: type === MountType.ARMORED_HORSE })
      this.group.add(this.horseVisual.root)
      this.horseVisual.root.updateWorldMatrix(true, true)
      const saddleWorld = this.horseVisual.saddleSeat.getWorldPosition(new THREE.Vector3())
      this.rideHeightOffset = this.horseVisual.root.worldToLocal(saddleWorld).y
      this.ridePitch = 0
    } else {
      this.horseVisual = null
      if (isFelineMountType(type)) {
        this.catVisual = new BlackCatVisual(felineVariantForMountType(type))
        this.group.add(this.catVisual.root)
        this.catVisual.root.updateWorldMatrix(true, true)
        this.rideHeightOffset = this.catVisual.root.worldToLocal(this.catVisual.saddleSeat.getWorldPosition(new THREE.Vector3())).y
        this.ridePitch = 0
      }
      else if (type === MountType.SNOW_LEOPARD) {
        this.snowLeopardVisual = new SnowLeopardVisual()
        this.group.add(this.snowLeopardVisual.root)
        this.snowLeopardVisual.root.updateWorldMatrix(true, true)
        this.rideHeightOffset = this.getSaddleSeatLocal().y
        this.ridePitch = 0
      }
      else if (type === MountType.CORGI) {
        this.corgiVisual = new CorgiVisual()
        this.group.add(this.corgiVisual.root)
        this.corgiVisual.root.updateWorldMatrix(true, true)
        this.rideHeightOffset = this.getSaddleSeatLocal().y
        this.ridePitch = 0
      } else throw new Error(`Unsupported mount type: ${type}`)
    }

    const startY = y ?? getTerrainHeight(x, z)
    this.group.position.set(x, startY, z)
    this.previousPosition.copy(this.group.position)
    this.cachedSaddleLocal.set(0, this.rideHeightOffset, 0)
    if (this.groundVisualRoot) {
      skipHiddenCorpseMatrices(this.groundVisualRoot, () => this.offFrustumVisualSleep)
    }
    // A settled corpse no longer animates, so its skeleton is computed once and then left alone.
    freezeSettledSkeletons(this.group, () => this.deathPresentationComplete)

    this.aimCollider = new THREE.Mesh(mountAimGeometry ??= new THREE.BoxGeometry(1.1, 1.65, 2.4),
      mountAimMaterial ??= new THREE.MeshBasicMaterial())
    this.aimCollider.name = `aim_proxy_mount_${type}`
    this.aimCollider.position.set(0, 0.825, 0)
    if (this.type === MountType.SNOW_LEOPARD) {
      this.aimCollider.scale.set(SNOW_LEOPARD_HURTBOX.size[0] / 1.1, SNOW_LEOPARD_HURTBOX.size[1] / 1.65, SNOW_LEOPARD_HURTBOX.size[2] / 2.4)
      this.aimCollider.position.fromArray(SNOW_LEOPARD_HURTBOX.center)
    } else if (this.type === MountType.SERVAL || this.type === MountType.CARACAL) {
      this.aimCollider.scale.set(1.12 / 1.1, 2.04 / 1.65, 2.38 / 2.4)
      this.aimCollider.position.set(0, 1.02, 0)
    }
    if (this.isFlyingMount) {
      this.aimCollider.scale.set(XONGKORO.torsoHurtSize[0] / 1.1, XONGKORO.torsoHurtSize[1] / 1.65, XONGKORO.torsoHurtSize[2] / 2.4)
      this.aimCollider.position.fromArray(XONGKORO.torsoHurtCenter)
    }
    this.aimCollider.layers.set(AIM_RAYCAST_LAYER)
    this.group.add(this.aimCollider)
    if (!mountAimGeometry.boundingBox) mountAimGeometry.computeBoundingBox()
    if (this.eagleVisual) {
      const head = new THREE.Mesh(mountAimGeometry, mountAimMaterial)
      head.name = 'aim_proxy_mount_xongkoro_head'
      head.layers.set(AIM_RAYCAST_LAYER)
      this.group.updateWorldMatrix(true, true)
      this.eagleVisual.headAttackSocket.getWorldPosition(head.position)
      this.group.worldToLocal(head.position).add(new THREE.Vector3().fromArray(XONGKORO.headHurtSocketOffset))
      head.scale.set(XONGKORO.headHurtSize[0] / 1.1, XONGKORO.headHurtSize[1] / 1.65, XONGKORO.headHurtSize[2] / 2.4)
      this.group.add(head)
      // Preserve the measured world-size box while converting to the source
      // socket's local space. Its donor scale must not enlarge the hurt region.
      this.eagleVisual.headAttackSocket.attach(head)
      this.eagleVisual.torsoSocket.attach(this.aimCollider)
      this.aimColliders = [this.aimCollider, head]
      this.mountCollider = new CompoundLocalBoxCollider(this.aimCollider, mountAimGeometry.boundingBox!, [new LocalBoxCollider(head, mountAimGeometry.boundingBox!)])
      // Calibrate anatomy in the authored reference before taking the grounded pose.
      this.eagleVisual.update(0, { flying: false, sprinting: false, attackWeight: 0, dead: false, groundClearance: 0 })
    } else {
      this.aimColliders = [this.aimCollider]
      this.mountCollider = new LocalBoxCollider(this.aimCollider, mountAimGeometry.boundingBox!)
    }

    scene.add(this.group)
    this._pickWanderTarget()
  }

  get dead(): boolean { return this.state === MountState.DEAD }
  get combatPosition(): THREE.Vector3 { return this.group.position }
  get isMounted(): boolean { return false }
  get availableForPlayer(): boolean {
    return !this.disposed && (!this.reservedForTown || this.temporaryCombatId !== null) && !this.dead && this.state !== MountState.CONTROLLED && this.riderNpc === null
  }
  get displayName(): string {
    if (this.isFlyingMount) return 'xongkoro'
    if (this.type === MountType.ARMORED_HORSE) return '重甲戰馬'
    if (this.type === MountType.HORSE) return '戰馬'
    if (this.type === MountType.SNOW_LEOPARD) return '重甲雪豹'
    if (this.type === MountType.WHITE_CAT) return '白貓'
    if (this.type === MountType.ORANGE_CAT) return '橘貓'
    if (this.type === MountType.SERVAL) return '藪貓'
    if (this.type === MountType.CARACAL) return '獰貓'
    return this.type === MountType.BLACK_CAT ? '黑貓' : '柯基'
  }
  get mountDisplayName(): string { return `${this.displayName}坐騎` }
  get horseSkeleton(): THREE.Skeleton | null { return this.horseVisual?.skeleton ?? null }

  getSaddleSeatLocal(target = new THREE.Vector3()): THREE.Vector3 {
    if (this.eagleVisual) {
      this.getRiderStandingSeatWorld(target)
      return this.group.worldToLocal(target)
    }
    if (this.proceduralVisual) {
      this.group.updateWorldMatrix(true, true)
      this.proceduralVisual.saddleSeat.getWorldPosition(target)
      return this.group.worldToLocal(target)
    }
    if (!this.horseVisual) return target.set(0, this.rideHeightOffset, 0)
    this.group.updateWorldMatrix(true, true)
    this.horseVisual.saddleSeat.getWorldPosition(target)
    return this.group.worldToLocal(target)
  }

  /** Anatomical pelvis socket, accounting for the rider contact surface and saddle fit. */
  getRiderPelvisSeatLocal(target = new THREE.Vector3()): THREE.Vector3 {
    if (this.corgiVisual) {
      this.corgiVisual.riderPelvisSeat.getWorldPosition(target)
      return this.group.worldToLocal(target)
    }
    this.getSaddleSeatLocal(target)
    if (this.type === MountType.HORSE) {
      target.z += HORSE_RIDER_PELVIS_SADDLE_FORWARD_OFFSET
    }
    return target
  }

  getSaddleSeatWorld(target = new THREE.Vector3()): THREE.Vector3 {
    if (this.eagleVisual) return this.getRiderStandingSeatWorld(target)
    const saddleSeat = this.catVisual?.saddleSeat ?? this.snowLeopardVisual?.saddleSeat ?? this.horseVisual?.saddleSeat
    if (saddleSeat) {
      if (!this.saddleLocalDirty || this.offFrustumVisualSleep) {
        this.group.updateWorldMatrix(false, false)
        return target.copy(this.cachedSaddleLocal).applyMatrix4(this.group.matrixWorld)
      }
      saddleSeat.getWorldPosition(target)
      this.group.updateWorldMatrix(false, false)
      this._tmpInvMountWorld.copy(this.group.matrixWorld).invert()
      this.cachedSaddleLocal.copy(target).applyMatrix4(this._tmpInvMountWorld)
      this.saddleLocalDirty = false
      return target
    }
    if (this.proceduralVisual) return this.proceduralVisual.saddleSeat.getWorldPosition(target)
    return target.copy(this.group.position).addScaledVector(THREE.Object3D.DEFAULT_UP, this.rideHeightOffset)
  }

  /** Anatomical pelvis socket, accounting for the rider contact surface and saddle fit. */
  getRiderPelvisSeatWorld(target = new THREE.Vector3()): THREE.Vector3 {
    if (this.corgiVisual) return this.corgiVisual.riderPelvisSeat.getWorldPosition(target)
    this.getSaddleSeatWorld(target)
    if (this.type === MountType.HORSE) {
      this.group.getWorldQuaternion(horseRiderSeatWorldQuaternion)
      target.add(horseRiderSeatWorldOffset
        .set(0, 0, HORSE_RIDER_PELVIS_SADDLE_FORWARD_OFFSET)
        .applyQuaternion(horseRiderSeatWorldQuaternion))
    }
    return target
  }

  private get groundVisualRoot(): THREE.Group | null {
    return this.horseVisual?.root ?? this.catVisual?.root ?? this.snowLeopardVisual?.root ?? null
  }

  get isVisualSleeping(): boolean {
    return this.offFrustumVisualSleep
  }

  setRiderVisualAwake(awake: boolean): void {
    if (awake === this.riderPreventsVisualSleep) return
    this.riderPreventsVisualSleep = awake
    this.syncGroundVisualSleep()
  }

  private syncGroundVisualSleep(): void {
    const visualRoot = this.groundVisualRoot
    if (!visualRoot) return
    const sleep = !this.dead
      && (this.riderNpc !== null || this.state !== MountState.CONTROLLED)
      && !this.riderPreventsVisualSleep
      && !this.inFrustum
      && this.cameraDistance > OFF_FRUSTUM_VISUAL_SLEEP_DISTANCE
    if (sleep === this.offFrustumVisualSleep) return
    this.offFrustumVisualSleep = sleep
    skipMatrixWorldWhenHidden(visualRoot)
    visualRoot.visible = !this.visualHidden && !sleep
    if (!sleep) {
      this.saddleLocalDirty = true
      this.catVisual?.markSeatDirty()
      this.snowLeopardVisual?.markSeatDirty()
    }
  }

  setInFrustum(inFrustum: boolean): void {
    this.inFrustum = inFrustum
    this.syncGroundVisualSleep()
  }

  setCameraDistance(distance: number): void {
    this.cameraDistance = Number.isFinite(distance) ? Math.max(0, distance) : 0
    this.eagleVisual?.setCameraDistance(this.cameraDistance)
    this.syncGroundVisualSleep()
  }

  getRiderStandingSeatWorld(target = new THREE.Vector3()): THREE.Vector3 {
    // getWorldPosition updates this socket's ancestors; the visual already
    // propagated its pose, so reading a seat need not traverse every LOD again.
    if (this.eagleVisual) return this.eagleVisual.standingSocket.getWorldPosition(target)
    this.group.updateWorldMatrix(true, true)
    return this.getSaddleSeatWorld(target)
  }

  /** Search real ground support beside the torso; grounded dismount is not a fall. */
  findGroundDismountPosition(target: THREE.Vector3, obstacles: readonly ObstacleData[] = this.collisionObstacles): boolean {
    for (const radius of [3, 4.5, 6]) for (const angle of [Math.PI / 2, -Math.PI / 2, Math.PI * .75, -Math.PI * .75, Math.PI]) {
      const yaw = this.group.rotation.y + angle
      const x = this.group.position.x + Math.sin(yaw) * radius
      const z = this.group.position.z + Math.cos(yaw) * radius
      const y = getTerrainHeight(x, z)
      if (Math.abs(x) > this.playableWorldBound - .5 || Math.abs(z) > this.playableWorldBound - .5
        || Math.abs(y - this.group.position.y) > 1.5) continue
      if (obstacles.some(({ box }) => x + .45 > box.min.x && x - .45 < box.max.x
        && z + .45 > box.min.z && z - .45 < box.max.z && y + 1.85 > box.min.y && y < box.max.y)) continue
      target.set(x, y, z)
      return true
    }
    return false
  }

  setFlightIntent(intent: EagleFlightIntent): void { this.flight?.setIntent(intent) }

  /** Join a battle already cruising. Grounded deployment can never leave a spot that is not a landing pad. */
  beginDeployedFlight(): void {
    if (!this.flight || this.dead) return
    const yaw = this.group.rotation.y
    deployBattleEagle(this.group.position, yaw, this.flight)
    this.group.rotation.set(0, yaw, 0)
    this.previousPosition.copy(this.group.position)
    this.onGround = false
  }
  startEagleAttack(): boolean {
    return !this.dead && Boolean(this.eagleAttack?.start(this.eagleAttackSockets))
  }
  traceEagleAttack(targets: readonly PhysicalCombatTarget[], mounts: readonly Mount[] = [], obstacles: readonly ObstacleData[] = []): readonly CombatContact[] {
    return this.eagleAttack?.trace(targets, mounts, this, obstacles) ?? []
  }

  startJump(velocity: number): void {
    if (this.isFlyingMount) return
    if (this.dead || !this.onGround) return
    this.velY = velocity
    this.onGround = false
    this.pendingJumpLanding = true
    this.horseVisual?.playOnce('jump')
    if (this.proceduralVisual) {
      this.proceduralVisual.playOnce('jump')
    }
  }

  playStudioClip(state: MountAnimationState): void {
    this.horseVisual?.playStudioClip(state === 'run' ? 'gallop' : state)
    if (isQuadrupedAnimationState(state)) this.proceduralVisual?.playStudioClip(state)
  }

  toggleStudioPause(): boolean {
    return this.proceduralVisual?.togglePaused() ?? this.horseVisual?.togglePaused() ?? false
  }

  getHorseDebugState(): HorseDebugState | null {
    return this.horseVisual?.debugState() ?? null
  }

  setAppearanceVariant(variant: HorseAppearanceVariant): void {
    if (!this.horseVisual) return
    this.appearanceVariant = horseVariantFromSave(variant)
    this.horseVisual.setAppearanceVariant(this.appearanceVariant)
  }

  setVisualHidden(hidden: boolean): void {
    this.visualHidden = hidden
    if (this.eagleVisual) this.eagleVisual.root.visible = !hidden
    if (this.proceduralVisual) this.proceduralVisual.root.visible = !hidden && !this.offFrustumVisualSleep
    if (this.horseVisual) {
      this.horseVisual.root.visible = !hidden && !this.offFrustumVisualSleep
    }
  }

  isVisualHidden(): boolean {
    if (this.eagleVisual) return !this.eagleVisual.root.visible
    return this.visualHidden
  }

  dispose(): void {
    Mount.live.delete(this)
    if (this.disposed) return
    this.riderNpc?.dismountFromMount({ forceFall: this.isFlyingMount })
    this.riderPlayer?.dismountFromMount({ forceFall: this.isFlyingMount })
    this.disposed = true
    this.horseVisual?.dispose()
    this.proceduralVisual?.dispose()
    this.eagleVisual?.dispose()
    this.eagleAttack?.cancel()
    this.eagleCorpseFall.clear()
    this.groundCorpseFall.clear()
    this.group.removeFromParent()
  }

  /** The existing dead update, rather than visibility or a new retirement timer, owns completion. */
  get deathPresentationComplete(): boolean { return this.dead && this.deathTimer <= 0 && !this.eagleCorpseFall.active && !this.groundCorpseFall.active }

  /**
   * DEV-only diagnostic hook to replace mount visual materials with simple diagnostic materials.
   */
  devApplySimpleMaterials(getDiagnosticMaterial: (sourceMat: THREE.Material, isSkinned: boolean) => THREE.Material): void {
    if (!import.meta.env.DEV) return
    const root = this.horseVisual?.root ?? this.group
    root.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh
        const isSkinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh === true
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((mat) => getDiagnosticMaterial(mat, isSkinned))
        } else if (mesh.material) {
          mesh.material = getDiagnosticMaterial(mesh.material, isSkinned)
        }
      }
    })
  }

  /** A giant eagle shows its NPC rider's side; riderless, the Player's own and dead eagles stay plain. */
  private eagleRimAttitude(): AllegianceRimAttitude {
    if (this.dead || !this.riderNpc) return 'neutral'
    return allegianceRimAttitude(this.riderNpc)
  }

  setNpcRider(npc: NPC, faction: Faction): void {
    this.baseSpeed = speedWithRider(this.type, this.baseSpeed, null)
    if (this.dead) return
    this.riderNpc = npc
    this.riderFaction = faction
    this.combatOwner = createNpcCombatActorRef(npc)
    this.state = MountState.CONTROLLED
    this.alignGroundFlightHeading()
  }

  setPlayerRider(player: Player): void {
    this.baseSpeed = speedWithRider(this.type, this.baseSpeed, player.heroAssetId)
    this.riderPlayer = player
    this.combatOwner = createPlayerCombatActorRef(player)
    this.state = MountState.CONTROLLED
    this.syncGroundVisualSleep?.()
    this.alignGroundFlightHeading()
  }

  private alignGroundFlightHeading(): void {
    if (!this.flight || this.flight.phase !== 'grounded') return
    this.flight.yaw = this.group.rotation.y
    this.flight.setIntent({ yaw: this.flight.yaw, pitch: 0 })
  }

  releaseRider(): void {
    this.baseSpeed = speedWithRider(this.type, this.baseSpeed, null)
    this.riderNpc = null
    this.riderFaction = null
    this.riderPlayer = null
    this.riderPreventsVisualSleep = false
    if (!this.dead) this.state = MountState.IDLE
    this.syncGroundVisualSleep()
    this.eagleAttack?.cancel()
  }

  /** A body built ahead of its spawn and never yet updated takes the point it would have been built at. */
  relocateUnspawned(x: number, z: number, y?: number): void {
    this.group.position.set(x, y ?? getTerrainHeight(x, z), z)
    this.previousPosition.copy(this.group.position)
    this._pickWanderTarget()
  }

  /** `y` keeps a mount on a raised floor (e.g. inside a hall); omitted, it stands on the terrain. */
  restoreForTown(x: number, z: number, yaw: number, y?: number): void {
    this.riderNpc = null
    this.riderFaction = null
    this.riderPreventsVisualSleep = false
    this.currentHp = this.maxHp
    this.armor.reset()
    this.state = MountState.IDLE
    this.deathTimer = 3
    // Completed eagle corpses retain their logical actor, but their hidden rig
    // leaves the scene graph until this same native mount is restored.
    if (this.eagleVisual && this.eagleVisual.root.parent !== this.group) this.group.add(this.eagleVisual.root)
    this.group.visible = true
    this.group.position.set(x, y ?? getTerrainHeight(x, z), z)
    this.group.rotation.set(0, yaw, 0)
    this.previousPosition.copy(this.group.position)
    this.movementSpeed = 0
    this.isSprinting = false
    this.skipImpactThisFrame = true
    this.velY = 0
    this.onGround = true
    this.ridePitch = 0
    this.visualHold = false
    this.pendingJumpLanding = false
    this.horseLanding.reset()
    this.impactTimes.clear()
    this.wanderTimer = 0
    this._pickWanderTarget()
    this.horseVisual?.playStudioClip('idle')
    this.proceduralVisual?.playStudioClip('idle')
    this.horseVisual?.setLocomotion(0)
    this.proceduralVisual?.setLocomotion(0)
    this.eagleCorpseFall.clear()
    this.groundCorpseFall.clear()
    this.corpseSupport.reset()
    this.knockdownContext = undefined
    this.eagleAttack?.cancel()
    this.flight?.restore({ phase: 'grounded', yaw, pitch: 0, bank: 0, speed: 0, velocity: { x: 0, y: 0, z: 0 } })
    this.eagleVisual?.update(0, { flying: false, sprinting: false, attackWeight: 0, dead: false, groundClearance: 0 })
  }

  /** Reset a scene-owned mount after the player has safely detached. */
  resetForScene(x: number, z: number, yaw: number): void {
    this.releaseRider()
    this.combatOwner = undefined
    this.restoreForTown(x, z, yaw)
  }

  takeDamage(amount: number): boolean {
    if (this.dead || this.disposed) return false
    this.currentHp = Math.max(0, this.currentHp - amount)
    if (this.currentHp <= 0) {
      this.state = MountState.DEAD
      if (this.flight && this.isAirborne) this.eagleCorpseFall.begin(this.group.position, this.flight.velocity)
      this.riderNpc?.dismountFromMount()
      this.riderPlayer?.dismountFromMount({ preserveWorldPosition: true })
      this.riderNpc = null
      this.riderFaction = null
      this.horseVisual?.playDeath()
      this.proceduralVisual?.playOnce('death')
      this.syncGroundVisualSleep?.()
      this.saddleLocalDirty = true
      this.eagleAttack?.cancel()
      for (const cb of this.onDeathCallbacks) cb(this)
    } else {
      this.horseVisual?.playOnce('hit')
      this.proceduralVisual?.playOnce('hit')
      this.saddleLocalDirty = true
    }
    return true
  }

  /** Every constructed, undisposed mount; co-op scene snapshots read it. */
  static readonly live = new LiveActorRegistry<Mount>()
  /** Co-op: a peer owns this mount's transform; it never wanders or collides here. */
  coopPuppet = false

  /** Co-op mirror/proxy: present a peer-owned frame and advance only the visual. */
  updateCoopPuppet(dt: number, x: number, y: number, z: number, yaw: number, pitch: number, speed: number, dead: boolean, airborne: boolean): void {
    if (this.disposed) return
    if (dead) {
      if (!this.dead) this.takeDamage(Infinity)
      this.update(dt, this.collisionObstacles as ObstacleData[])
      return
    }
    this.currentHp = Math.max(1, this.currentHp)
    this.previousPosition.copy(this.group.position)
    this.group.position.set(x, y, z)
    this.group.rotation.y = yaw
    if (this.eagleVisual) this.group.rotation.x = pitch
    this.movementSpeed = speed
    this.onGround = !airborne
    if (this.flight) this.flight.phase = airborne ? 'cruise' : 'grounded'
    if (this.eagleVisual) {
      this.eagleVisual.update(dt, { flying: airborne, sprinting: false, attackWeight: 0, dead: false,
        groundClearance: this.group.position.y - getTerrainHeight(x, z) })
      return
    }
    if (this.proceduralVisual) {
      this.proceduralVisual.setLocomotion(speed)
      this.updateProceduralVisual(dt)
    }
    if (this.horseVisual) {
      this.horseVisual.setLocomotion(speed)
      this.horseVisual.update(dt, this.cameraDistance)
    }
  }

  beginControlledFrame(): void {
    this.obstacleRecoveryThisFrame = false
    this.previousPosition.copy(this.group.position)
    this.movementSpeed = 0
  }

  addControlledMovement(direction: THREE.Vector3, speed: number, dt: number): void {
    if (this.flight) {
      this.flight.setIntent({ yaw: Math.atan2(direction.x, direction.z), pitch: Math.atan2(direction.y, Math.hypot(direction.x, direction.z)), takeoff: true })
      return
    }
    if (this.dead || direction.lengthSq() === 0) return
    this.group.position.addScaledVector(direction, speed * dt)
  }

  /** Recovery is a placement. It does not create an impact sweep or locomotion. */
  applyObstacleRecovery(collision: ObstacleCollisionResult): void {
    this.velY = collision.velocityY
    this.onGround = collision.onGround
    this.previousPosition.copy(this.group.position)
    this.movementSpeed = 0
    this.obstacleRecoveryThisFrame = true
  }

  finishControlledFrame(
    dt: number,
    obstacles: ObstacleData[],
    collector: NpcSubphaseCollector | null = null,
  ): void {
    if (this.dead) return
    this.collisionObstacles = obstacles
    if (this.flight && this.eagleVisual) {
      this.eagleAttack!.advance(dt)
      this.flight.update(this.group.position, this.group.rotation, dt, obstacles, this.playableWorldBound)
      this.onGround = this.flight.phase === 'grounded'
      this.velY = this.flight.velocity.y
      this.movementSpeed = this.previousPosition.distanceTo(this.group.position) / Math.max(dt, .0001)
      this.isSprinting = this.flight.intent.sprint === true
      this.skipImpactThisFrame = true
      this.eagleVisual.update(dt, { flying: this.isAirborne, sprinting: this.isSprinting, attackWeight: this.eagleAttack!.weight, dead: false,
        groundClearance: this.group.position.y - getTerrainHeight(this.group.position.x, this.group.position.z) })
      // Visual update has already propagated the current mount transform and
      // final pose to the attack sockets before hit sampling.
      this.eagleAttack!.sample(this.eagleAttackSockets)
      return
    }
    if (import.meta.env.DEV && collector) { var _tPhysics = performance.now() }
    clampToPlayableWorld(this.group.position, this.playableWorldBound)
    const settled = settleMountOnTerrain(this.group.position, this.velY, dt)
    this.velY = settled.velocityY
    this.onGround = settled.onGround
    if (import.meta.env.DEV && collector) { collector.endPhase('mountPhysics', _tPhysics!) }

    if (import.meta.env.DEV && collector) { var _tObstacle = performance.now() }
    const collision = finishMountGroundMotion(this.group.position, this.previousPosition, settled, dt, obstacles, this.playableWorldBound)
    this.velY = collision.velocityY
    this.onGround = collision.onGround
    this.movementSpeed = collision.movementSpeed
    if (collision.recovered) this.obstacleRecoveryThisFrame = true
    if (import.meta.env.DEV && collector) { collector.endPhase('mountObstacleCollision', _tObstacle!) }
    if (this.proceduralVisual) {
      // Terrain following can briefly leave the ground on slopes without a jump.
      if (this.pendingJumpLanding && this.onGround) {
        this.pendingJumpLanding = false
        this.proceduralVisual.playOnce('land')
      }
      this.proceduralVisual.setLocomotion(this.movementSpeed)
      this.updateProceduralVisual(dt)
    }
    if (this.horseVisual) {
      if (this.horseLanding.update(dt, this.onGround, this.group.position.y, this.pendingJumpLanding)) {
        this.horseVisual.playOnce('land')
      }
      if (this.onGround) this.pendingJumpLanding = false
      if (import.meta.env.DEV && collector) { var _tHorseAnimation = performance.now() }
      this.horseVisual.setLocomotion(this.movementSpeed)
      if (this.horseVisual.update(dt, this.cameraDistance, this.inFrustum)) this.saddleLocalDirty = true
      if (import.meta.env.DEV && collector) { collector.endPhase('mountHorseAnimation', _tHorseAnimation!) }
    }
  }

  private updateProceduralVisual(dt: number): void {
    const quadruped = this.catVisual ?? this.snowLeopardVisual
    if (quadruped) {
      if (quadruped.update(dt, this.cameraDistance, this.inFrustum)) this.saddleLocalDirty = true
    }
    else this.corgiVisual?.update(dt)
  }

  canImpact(target: object, now: number): boolean {
    if (this.isFlyingMount) return false
    const lastImpact = this.impactTimes.get(target) ?? -Infinity
    if (now - lastImpact < COMBAT_BALANCE.mountImpact.sameTargetCooldown) return false
    this.impactTimes.set(target, now)
    return true
  }

  private _pickWanderTarget(): void {
    const angle = Math.random() * Math.PI * 2
    const distance = 5 + Math.random() * 15
    this.wanderTarget.set(
      this.group.position.x + Math.cos(angle) * distance,
      0,
      this.group.position.z + Math.sin(angle) * distance,
    )
    clampToPlayableWorld(this.wanderTarget, this.playableWorldBound)
  }

  update(dt: number, obstacles: ObstacleData[]): void {
    if (this.disposed) return
    this.collisionObstacles = obstacles
    if (this.state === MountState.DEAD) {
      this.corpseSupport.check(this.group.position, obstacles, this.flight ? this.eagleCorpseFall : this.groundCorpseFall)
      if (this.groundCorpseFall.active) this.groundCorpseFall.update(this.group.position, dt, obstacles, this.playableWorldBound)
      if (this.deathPresentationComplete) {
        // A settled corpse is frozen in its last pose; it only vanishes once the scene stops retaining corpses.
        if (this.group.visible && !corpsesRetained()) hideMountCorpse(this)
        return
      }
      if (this.eagleVisual) {
        this.eagleVisual.update(dt, { flying: false, sprinting: false, attackWeight: 0, dead: true })
        if (this.eagleCorpseFall.active) {
          if (this.eagleCorpseFall.update(this.group.position, dt, obstacles, this.playableWorldBound) !== null && this.flight) {
            this.flight.phase = 'grounded'
            this.flight.speed = 0
            this.flight.velocity.set(0, 0, 0)
            this.onGround = true
          }
          return
        }
      }
      if (this.horseVisual) this.horseVisual.update(dt, this.cameraDistance)
      else if (this.proceduralVisual) this.updateProceduralVisual(dt)
      else this.group.rotation.z = THREE.MathUtils.lerp(this.group.rotation.z, Math.PI / 2, dt * 8)
      this.deathTimer -= dt
      if (this.deathTimer <= 0) {
        if (!corpsesRetained()) hideMountCorpse(this)
        else {
          // Finish the clamped death clip so the retained corpse freezes fully fallen, whatever cadence it ran at.
          if (this.horseVisual) this.horseVisual.update(CORPSE_SETTLE_SECONDS, 0, true)
          else if (this.catVisual ?? this.snowLeopardVisual) (this.catVisual ?? this.snowLeopardVisual)!.update(CORPSE_SETTLE_SECONDS, 0, true)
          else if (this.corgiVisual) this.corgiVisual.update(CORPSE_SETTLE_SECONDS)
          else if (!this.eagleVisual) this.group.rotation.z = Math.PI / 2
          this.saddleLocalDirty = true
        }
      }
      return
    }
    if (this.state === MountState.CONTROLLED && !this.visualHold) return

    if (this.visualHold) {
      this.onGround = true
      this.updateProceduralVisual(dt)
      if (this.horseVisual) this.horseVisual.update(dt, this.cameraDistance)
      this.eagleVisual?.update(dt, { flying: false, sprinting: false, attackWeight: 0, dead: false, groundClearance: 0 })
      return
    }

    if (this.flight) {
      this.beginControlledFrame()
      // Riderless living eagles descend under the same movement and landing policy.
      this.setFlightIntent({ yaw: this.flight.yaw, pitch: -.25, brake: true })
      this.finishControlledFrame(dt, obstacles)
      return
    }

    this.beginControlledFrame()
    this.wanderTimer -= dt
    if (this.state === MountState.IDLE) {
      if (this.wanderTimer <= 0) {
        this.state = MountState.WANDER
        this.wanderTimer = 3 + Math.random() * 5
        this._pickWanderTarget()
      }
    } else if (this.state === MountState.WANDER) {
      if (this.wanderTimer <= 0) {
        this.state = MountState.IDLE
        this.wanderTimer = 2 + Math.random() * 4
      } else {
        const direction = new THREE.Vector3().subVectors(this.wanderTarget, this.group.position)
        direction.y = 0
        if (direction.length() > 0.5) {
          direction.normalize()
          direction.copy(getObstacleAvoidanceDirection(this.group.position, direction, 1, 2.6, 0, obstacles))
          this.group.position.addScaledVector(direction, 2 * dt)
          const targetRotation = Math.atan2(direction.x, direction.z)
          const delta = Math.atan2(Math.sin(targetRotation - this.group.rotation.y), Math.cos(targetRotation - this.group.rotation.y))
          this.group.rotation.y += delta * 5 * dt
        } else {
          this.state = MountState.IDLE
          this.wanderTimer = 2 + Math.random() * 4
        }
      }
    }
    this.finishControlledFrame(dt, obstacles)
  }
}
