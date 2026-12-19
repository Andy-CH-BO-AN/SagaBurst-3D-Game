/**
 * ThirdPersonCamera.ts
 * Player camera that blends between third-person orbit and ranged first-person aim.
 */
import * as THREE from 'three'
import type { Player } from '../player/Player'
import type { PlayerInput } from '../player/PlayerInput'
import { getTerrainHeight, type ObstacleData } from '../world/Terrain'
import { EagleFlightAim, EAGLE_AIM } from '../player/EagleFlightAim'
import { CameraTrauma, type CameraShakeOffsets } from './CameraTrauma'
import { isCombatFeelEnabled } from './CombatFeel'

const MOUSE_SENSITIVITY = 0.002   // radians per pixel
const MIN_PITCH = -0.4            // ~-23 deg
const MAX_PITCH = 1.1             // ~+63 deg
const CAMERA_DISTANCE = 6
// The imported helmet and bow intersect the view at shorter offsets.
const FIRST_PERSON_FORWARD_OFFSET = 0.55
// Viking heroes' helmet, shoulder fur and draw hand need additional aim clearance.
const VIKING_HERO_FIRST_PERSON_FORWARD_OFFSET = 1.1
const COMMANDER_EAGLE_FORWARD_OFFSET = 1.5
const CAMERA_HEIGHT_OFFSET = 0.8  // standing eye/chest line above capsule centre
const MOUNTED_CAMERA_HEIGHT_OFFSET = -0.1 // mounted root already includes seat + capsule height
const CAMERA_COLLISION_MARGIN = 0.28
const FIRST_PERSON_COLLISION_MARGIN = 0.12
const CAMERA_TERRAIN_CLEARANCE = 0.18
const CAMERA_RETURN_SPEED = 8
const CAMERA_MIN_HORIZONTAL_OBSTACLE_SPAN = 1
const CAMERA_TERRAIN_SAMPLE_COUNT = 24

const NORMAL_FOV = 58
const AIM_FOV    = 28
const COMMANDER_EAGLE_AIM_FOV = 22
const LEVEL_AIM_PITCH = 0.3
/** Extra FOV at full speed: a sprint on foot, or a mount at gallop/charge pace. */
const SPRINT_FOV_BOOST = 4
const MOUNTED_FOV_BOOST = 9
const MOUNTED_FOV_MIN_SPEED = 8
const MOUNTED_FOV_FULL_SPEED = 19
const SPEED_FOV_RATE = 4
/** Aiming keeps most of the reticle steady while a shake plays. */
const AIM_SHAKE_SCALE = 0.25

const collisionRay = new THREE.Ray()
const collisionLocalRay = new THREE.Ray()
const collisionDirection = new THREE.Vector3()
const collisionHit = new THREE.Vector3()
const collisionSample = new THREE.Vector3()
const collisionExpandedBox = new THREE.Box3()

export interface CameraCollisionOptions {
  obstacleMargin?: number
  terrainClearance?: number
  terrainHeight?: (x: number, z: number) => number
}

/**
 * Returns the furthest safe distance along a camera ray.
 * Large world obstacles block the camera, while narrow props such as posts and
 * tree trunks stay ignored to avoid noisy camera pumping during movement.
 */
export function resolveCameraDistance(
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  desiredDistance: number,
  obstacles: readonly ObstacleData[],
  options: CameraCollisionOptions = {},
): number {
  if (desiredDistance <= 0) return 0

  collisionDirection.copy(direction)
  if (collisionDirection.lengthSq() < 1e-8) return desiredDistance
  collisionDirection.normalize()
  collisionRay.set(origin, collisionDirection)

  const obstacleMargin = options.obstacleMargin ?? CAMERA_COLLISION_MARGIN
  let allowedDistance = desiredDistance

  for (const obstacle of obstacles) {
    // Walk-surface slabs contain many narrow projectile slices. Their world
    // envelope is conservative; reject a missed slab before visiting its slices.
    if (obstacle.walkSurface && !obstacle.projectileWorldToLocal
      && !collisionRay.intersectsBox(obstacle.box)) continue
    const boxes = obstacle.projectileBoxes ?? [obstacle.box]
    const ray = obstacle.projectileBoxes?.length && obstacle.projectileWorldToLocal
      ? collisionLocalRay.copy(collisionRay).applyMatrix4(obstacle.projectileWorldToLocal)
      : collisionRay
    for (const box of boxes) {
      const width = box.max.x - box.min.x
      const depth = box.max.z - box.min.z
      if (Math.max(width, depth) < CAMERA_MIN_HORIZONTAL_OBSTACLE_SPAN) continue

      if (obstacleMargin > 0) {
        collisionExpandedBox.copy(box).expandByScalar(obstacleMargin)
        if (!collisionExpandedBox.containsPoint(ray.origin)) {
          const hit = ray.intersectBox(collisionExpandedBox, collisionHit)
          if (!hit) continue
          const distance = ray.origin.distanceTo(hit)
          if (distance > desiredDistance) continue
          allowedDistance = Math.min(allowedDistance, distance)
          continue
        }
      }

      const hit = ray.intersectBox(box, collisionHit)
      if (!hit) continue
      // The transform is rigid, so ray distances are preserved in local space.
      const distance = ray.origin.distanceTo(hit)
      if (distance > desiredDistance + obstacleMargin) continue
      allowedDistance = Math.min(allowedDistance, Math.max(0, distance - obstacleMargin))
    }
  }

  if (options.terrainHeight) {
    const terrainClearance = options.terrainClearance ?? CAMERA_TERRAIN_CLEARANCE
    // Some isolated presentation/unit tests intentionally keep the player root
    // at world Y=0 instead of placing it on procedural terrain. Treat terrain
    // as an obstruction only when the ray origin itself starts above ground;
    // real gameplay camera targets always satisfy this after spawn grounding.
    const originGround = options.terrainHeight(origin.x, origin.z)
    if (origin.y > originGround + terrainClearance) {
      const step = desiredDistance / CAMERA_TERRAIN_SAMPLE_COUNT
      for (let i = 1; i <= CAMERA_TERRAIN_SAMPLE_COUNT; i++) {
        const distance = step * i
        if (distance >= allowedDistance) break
        collisionSample.copy(origin).addScaledVector(collisionDirection, distance)
        if (collisionSample.y <= options.terrainHeight(collisionSample.x, collisionSample.z) + terrainClearance) {
          allowedDistance = Math.min(allowedDistance, Math.max(0, distance - step - obstacleMargin))
          break
        }
      }
    }
  }

  return allowedDistance
}

export class ThirdPersonCamera {
  private yaw: number
  private pitch = 0.3
  private readonly aimDirection = new THREE.Vector3(0, 0, 1)
  private readonly cameraTarget = new THREE.Vector3()
  private readonly cameraBackward = new THREE.Vector3()
  private readonly thirdPersonPosition = new THREE.Vector3()
  private readonly firstPersonPosition = new THREE.Vector3()
  private readonly lookTarget = new THREE.Vector3()
  private aimViewBlend = 0
  private thirdPersonDistance = CAMERA_DISTANCE
  private readonly flightAim = new EagleFlightAim()
  private readonly trauma = new CameraTrauma()
  private readonly shake: CameraShakeOffsets = { yaw: 0, pitch: 0, roll: 0 }
  private speedFov = 0

  constructor(private camera: THREE.PerspectiveCamera, private player: Player) {
    this.yaw = (player.facingYaw ?? 0) + Math.PI
    this._updateAimDirection()
  }

  /** Replace the actor without resetting aim blend, collision recovery or flight view. */
  followPlayer(player: Player): void {
    this.player = player
  }

  setYaw(value: number): void {
    this.yaw = value
    this._updateAimDirection()
  }

  setPitch(value: number): void {
    this.pitch = THREE.MathUtils.clamp(value, MIN_PITCH, MAX_PITCH)
    this._updateAimDirection()
  }

  get cameraYaw(): number {
    return this.yaw
  }

  get cameraPitch(): number { return this.pitch }

  /** Impact shake (0–1 trauma). Rotation only: the aim ray and projectiles never move. */
  addTrauma(amount: number): void {
    if (isCombatFeelEnabled()) this.trauma.add(amount)
  }

  private _speedFovTarget(flying: boolean): number {
    if (flying || !isCombatFeelEnabled()) return 0
    const mount = this.player.currentMount
    if (this.player.isMounted && mount) {
      const t = (mount.movementSpeed - MOUNTED_FOV_MIN_SPEED) / (MOUNTED_FOV_FULL_SPEED - MOUNTED_FOV_MIN_SPEED)
      return MOUNTED_FOV_BOOST * THREE.MathUtils.clamp(t, 0, 1)
    }
    return this.player.isSprintActive ? SPRINT_FOV_BOOST : 0
  }

  /** Direction represented by the orbit reticle, corrected for the camera's player look-at offset. */
  getAimDirection(target: THREE.Vector3): THREE.Vector3 {
    return target.copy(this.aimDirection)
  }

  /** A world-space point beneath the screen-centre reticle. */
  getAimPoint(target: THREE.Vector3, distance = 60): THREE.Vector3 {
    return target.copy(this.camera.position).addScaledVector(this.aimDirection, distance)
  }

  private _updateAimDirection(): void {
    const aimPitch = LEVEL_AIM_PITCH - this.pitch
    this.aimDirection.set(
      -Math.sin(this.yaw) * Math.cos(aimPitch),
      Math.sin(aimPitch),
      -Math.cos(this.yaw) * Math.cos(aimPitch),
    ).normalize()
  }

  update(input: Pick<PlayerInput, 'keys' | 'isRightMouseDown' | 'consumeMouseDelta'>, dt = 0.016, obstacles: readonly ObstacleData[] = []): void {
    this.steer(input, dt)
    this.follow(dt, obstacles)
  }

  /**
   * Mouse look, aim view and field of view only. A scene whose player is moved later in the frame (played
   * back from a Worker) calls this first and `follow` once the body has moved, so the view never trails it.
   */
  steer(input: Pick<PlayerInput, 'keys' | 'isRightMouseDown' | 'consumeMouseDelta'>, dt = 0.016): void {
    // Consume mouse delta
    const { dx, dy } = input.consumeMouseDelta()
    const flight = this.player.currentMount?.flight
    const commanderEagle = Boolean(flight && (this.player.heroAssetId === 'roman-hero-t5'
      || this.player.heroAssetId === 'viking-hero-t5'))
    if (flight) {
      this.flightAim.update(dx, dy, input.isRightMouseDown, flight, dt,
        Number(Boolean(input.keys['KeyA'])) - Number(Boolean(input.keys['KeyD'])))
      this.player.setFlightSteering(this.flightAim.steering)
      this.player.setFlightRiderAim(input.isRightMouseDown ? this.flightAim.aim.yaw : null)
      this.yaw = this.flightAim.aim.yaw - Math.PI
      this.pitch = LEVEL_AIM_PITCH - this.flightAim.aim.pitch + EAGLE_AIM.followDownPitch * (1 - this.aimViewBlend)
    } else {
      this.flightAim.reset()
      this.yaw -= dx * MOUSE_SENSITIVITY
      this.pitch = THREE.MathUtils.clamp(
      this.pitch + dy * MOUSE_SENSITIVITY,
      MIN_PITCH,
      MAX_PITCH
      )
    }

    const targetBlend = this.player.isRangedAimViewActive ? 1 : 0
    const alpha = 1 - Math.exp(-18 * dt)
    this.aimViewBlend = THREE.MathUtils.lerp(this.aimViewBlend, targetBlend, alpha)
    this.speedFov = THREE.MathUtils.lerp(this.speedFov, this._speedFovTarget(Boolean(flight)), 1 - Math.exp(-SPEED_FOV_RATE * dt))
    this.camera.fov = THREE.MathUtils.lerp(NORMAL_FOV + this.speedFov,
      commanderEagle ? COMMANDER_EAGLE_AIM_FOV : AIM_FOV, this.aimViewBlend)
    this.camera.updateProjectionMatrix()

    // The camera and projectile share one forward ray.  Looking back at the
    // player would make the screen-centre reticle point into the ground while
    // arrows used a separate direction.
    this._updateAimDirection()
  }

  /** Places the camera behind the player where it stands now. */
  follow(dt = 0.016, obstacles: readonly ObstacleData[] = []): void {
    const flight = this.player.currentMount?.flight
    const commanderEagle = Boolean(flight && (this.player.heroAssetId === 'roman-hero-t5'
      || this.player.heroAssetId === 'viking-hero-t5'))
    this.cameraTarget.copy(this.player.position)
    this.cameraTarget.y += flight
      ? THREE.MathUtils.lerp(EAGLE_AIM.followHeight, EAGLE_AIM.aimHeight, this.aimViewBlend)
      : this.player.isMounted ? MOUNTED_CAMERA_HEIGHT_OFFSET : CAMERA_HEIGHT_OFFSET

    const safeThirdPersonDistance = resolveCameraDistance(
      this.cameraTarget,
      this.cameraBackward.copy(this.aimDirection).multiplyScalar(-1),
      flight ? EAGLE_AIM.followDistance : CAMERA_DISTANCE,
      obstacles,
      {
        obstacleMargin: CAMERA_COLLISION_MARGIN,
        terrainClearance: CAMERA_TERRAIN_CLEARANCE,
        terrainHeight: getTerrainHeight,
      },
    )
    if (safeThirdPersonDistance < this.thirdPersonDistance) {
      // Pull inward immediately so a fast turn cannot expose the far side of a wall.
      this.thirdPersonDistance = safeThirdPersonDistance
    } else {
      // Recover the normal follow distance smoothly once the obstruction clears.
      const returnAlpha = 1 - Math.exp(-CAMERA_RETURN_SPEED * dt)
      this.thirdPersonDistance = THREE.MathUtils.lerp(this.thirdPersonDistance, safeThirdPersonDistance, returnAlpha)
    }

    const safeFirstPersonDistance = resolveCameraDistance(
      this.cameraTarget,
      this.aimDirection,
      commanderEagle ? COMMANDER_EAGLE_FORWARD_OFFSET
        : this.player.heroAssetId === 'viking-hero-t4' || this.player.heroAssetId === 'viking-hero-t5'
          ? VIKING_HERO_FIRST_PERSON_FORWARD_OFFSET : FIRST_PERSON_FORWARD_OFFSET,
      obstacles,
      { obstacleMargin: FIRST_PERSON_COLLISION_MARGIN },
    )

    this.thirdPersonPosition.copy(this.cameraTarget).addScaledVector(this.aimDirection, -this.thirdPersonDistance)
    this.firstPersonPosition.copy(this.cameraTarget).addScaledVector(this.aimDirection, safeFirstPersonDistance)
    this.camera.position.lerpVectors(this.thirdPersonPosition, this.firstPersonPosition, this.aimViewBlend)
    this.camera.lookAt(this.lookTarget.copy(this.camera.position).add(this.aimDirection))

    if (!isCombatFeelEnabled()) this.trauma.clear()
    if (this.trauma.level > 0) {
      this.trauma.update(dt, this.shake)
      const scale = THREE.MathUtils.lerp(1, AIM_SHAKE_SCALE, this.aimViewBlend)
      this.camera.rotateY(this.shake.yaw * scale)
      this.camera.rotateX(this.shake.pitch * scale)
      this.camera.rotateZ(this.shake.roll * scale)
    }
  }
}
