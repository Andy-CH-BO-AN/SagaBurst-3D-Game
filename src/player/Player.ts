import { getOrdinarySoldierHp, resolveOrdinarySoldierTier, type OrdinarySoldierTier, type SoldierFaction } from '../combat/OrdinarySoldierProfile'
import { ParryTimer } from '../combat/ReactiveGuard'
import { Faction } from '../combat/CombatFaction'
import { applyEquipmentAttachment } from '../world/EquipmentAttachmentContract'
import { VIKING_PLAYER_SPAWN } from '../battle/BattleSpawner'
import type { HeroAssetId } from '../world/HeroAssetCatalog'
import { HERO_COMBAT_PROFILE_BY_ASSET, applyHeroIncomingDamage, applyHeroOutgoingDamage, getT4HeroCombatModifiers } from '../battle/T4HeroCatalog'
import { heroMeleeAttackSpeed } from '../battle/HeroCombatProfile'
/**
 * Player.ts
 * The player character (capsule geometry).
 * Calibrated with getTerrainHeight(x, z) for procedural heightmap terrain.
 * Supports shared melee silhouettes with tier patterns plus three ranged geometries.
 * Exposes combat events for the Game audio bridge.
 */
import * as THREE from 'three'
import { drainFistStrikes, type FistStrike } from '../combat/UnarmedCombat'
import { ShieldState, ShieldCollider, WeaponSweep } from '../combat/ShieldBlocking'
import { DeathFadeController } from '../world/DeathFade'

import type { PlayerInput } from './PlayerInput'
import type { StaminaBar } from '../ui/StaminaBar'
import { SHIELD_BASH_KEY, SHIELD_BASH_STAMINA, ShieldBashState } from '../combat/ShieldBash'
import type { HpBar } from '../ui/HpBar'
import type { QuiverUI } from '../ui/QuiverUI'
import type { SoundManager } from '../audio/SoundManager'
import type { InventoryManager } from '../rpg/InventoryManager'
import { WEAPONS, type WeaponData } from '../rpg/WeaponDatabase'
import { getScenePlayableWorldBound, getTerrainHeight, ObstacleData } from '../world/Terrain'
import { PLAYER_FOOT_OFFSET, standingPlayerY, stepPlayerFootBody, recoverPlayerFootBody } from './PlayerFootBody'
import { resolveRangedAim } from './RangedAimGate'
import { WeaponMeshFactory } from '../world/WeaponMeshFactory'
import { Mount } from '../world/Mount'
import { FallingRider, riderFallDamage, type FallingRiderSnapshot } from '../movement/FallingRider'
import { getSceneGroundFallPolicy, groundFallDamage, GroundFallTracker, type GroundFallPolicy } from '../movement/GroundFall'
import { damagePlayer } from '../combat/DamageRouter'
import { projectileAmmoAfterLaunch, type ProjectileLaunchResult } from '../combat/ProjectileAdmission'
import type { CombatDamageContext } from '../combat/CombatAttribution'
import { EAGLE_AIM, eagleRiderAimYaw, type EagleAimHeading } from './EagleFlightAim'
import { fitStandingRider } from '../world/StandingRider'
import { applyCharacterMountedPose, buildCharacterVisual, polishWeaponMaterials } from '../world/CharacterVisuals'
import type { CharacterRig, MountedPoseKind } from '../world/CharacterVisuals'
import { HumanoidAssetRegistry, disposeHumanoidInstanceSkeletons } from '../world/HumanoidAssetRegistry'
import { CharacterCombatAnimator, meleeActionTimeScale, type CombatAction } from '../world/CharacterCombatAnimator'
import { applyAttachmentContract } from '../world/HumanoidAttachmentContract'
import { applySwordAttachment, weaponGripWorld, weaponTipWorld } from '../world/SwordAttachmentContract'
import { applyBowAttachment } from '../world/BowAttachmentContract'
import {
  CharacterBowVisual,
} from '../world/CharacterBowVisual'
import {
  getDirectionalMovementFromKeyboard,
  getEffectiveSpeedMultiplier,
  FORWARD_SPEED_MULTIPLIER,
} from '../movement/DirectionalMovement'
import {
  COMBAT_BALANCE,
  getRangedCombatKind,
  getRangedDamageMultiplier,
  getRangedCooldown,
  getBerserkerModifiers,
} from '../combat/CombatBalance'
import {
  MAX_STAMINA,
  SPRINT_MULTIPLIER,
  STAMINA_DRAIN,
  STAMINA_REGEN,
  STAMINA_SPRINT_MIN,
  INFANTRY_MOVE_SPEED,
} from '../movement/MovementBalance'
import { slopeSpeedMultiplier } from '../movement/SlopeSpeed'
import { activeWeather } from '../world/Weather'
import { ShieldVitalHud } from '../ui/VitalHud'

export { positionArrowCenterFromNock, sampleBowBodyLocal } from '../world/CharacterBowVisual'

// ── Tuning constants ──
/** On-foot walk speed shared with NPC infantry (units/s). */
const MOVE_SPEED        = INFANTRY_MOVE_SPEED
const JUMP_VELOCITY     = 9    // units/s upward
const PLAYER_HALF_HEIGHT = PLAYER_FOOT_OFFSET
const PLAYER_VISUAL_GROUND_OFFSET = -0.15
/** Feet within this of the terrain count as on open ground for slope pace. */
const SLOPE_GROUND_TOLERANCE = 0.4
/** Look this far ahead along the step to measure the grade. */
const SLOPE_SAMPLE_DISTANCE = 1.5

export const DEFAULT_PLAYER_MAX_HP = COMBAT_BALANCE.hp.playerDefault
const MELEE_ATTACK_BUFFER_WINDOW = 0.15 // 150ms input buffer window for early attack clicks

const MAX_BOW_CHARGE_TIME = 1.2
export interface ArrowLaunchEvent {
  origin: THREE.Vector3
  direction: THREE.Vector3
  speed: number
  damage: number
  visualKind: 'arrow' | 'pilum'
}

export const PLAYER_ARROW_CAPACITY = 30

export class Player {
  readonly faction = Faction.PLAYER
  readonly group: THREE.Group

  private characterVisualGroup: THREE.Group
  private readonly standingVisualBase = new THREE.Vector3()
  private hasStandingVisualBase = false
  private externalPelvisHeight = 0
  private usesExternalForwardAdapter = false
  private rig!: CharacterRig
  private animator!: CharacterCombatAnimator
  private currentArmorTier: 1 | 2 | 3 = 2

  // 3D Weapon Pivots & Models
  private swordPivot!: THREE.Group
  private swordGripPivot!: THREE.Group
  private currentMeleeId: string = ''
  private readonly pendingFistStrikes: FistStrike[] = []
  consumeFistStrikes(): FistStrike[] {
    this.group.updateWorldMatrix(true, false)
    return drainFistStrikes(this.pendingFistStrikes, this.group.matrixWorld)
  }

  private bowPivot!: THREE.Group
  private bowGripPivot!: THREE.Group
  private bowVisual: CharacterBowVisual | null = null
  private currentRangedId: string = ''

  private shieldPivot!: THREE.Group
  readonly shield = new ShieldState()
  shieldCollider!: ShieldCollider
  readonly weaponSweep = new WeaponSweep()
  private readonly sweepGrip = new THREE.Vector3()
  readonly bodyBaseOffset = -PLAYER_HALF_HEIGHT
  bodyHitNodes: THREE.Object3D[] = []
  headHitNode?: THREE.Object3D
  blockingLevel = 1
  armorBreakLevel = 1
  onShieldBlock?: (impact: number) => void
  private readonly shieldHud = new ShieldVitalHud()
  private currentShieldId: string | null = null

  private velY = 0
  private onGround = false
  private readonly fallingRider = new FallingRider()
  private fallContext?: CombatDamageContext
  /** Opt-in scene rule for walking/riding off ledges; null keeps ordinary jump rules. */
  private readonly groundFallPolicy: GroundFallPolicy | null
  private readonly footGroundFall = new GroundFallTracker()
  private readonly mountGroundFall = new GroundFallTracker()
  private readonly fallFeet = new THREE.Vector3()
  private readonly seatUp = new THREE.Vector3()
  private flightSteering: EagleAimHeading | null = null
  private flightRiderAimYaw: number | null = null
  private flightRiderYaw = 0
  private damageHud?: Pick<HpBar, 'setFill'>

  get isFalling(): boolean { return this.fallingRider.active }
  get fallSnapshot(): FallingRiderSnapshot { return this.fallingRider.snapshot() }
  restorePendingFall(snapshot: FallingRiderSnapshot): void { this.fallingRider.restore(snapshot) }
  setFlightSteering(heading: EagleAimHeading): void {
    this.flightSteering ??= { yaw: 0, pitch: 0 }
    Object.assign(this.flightSteering, heading)
  }
  setFlightRiderAim(yaw: number | null): void { this.flightRiderAimYaw = yaw }
  setDamageHud(hud: Pick<HpBar, 'setFill'>): void { this.damageHud = hud }

  /** Another simulation owns this body: its HP, falls and death only change through `adopt…`. */
  simulatedElsewhere = false
  get flightAim(): { steering: Readonly<EagleAimHeading> | null; riderYaw: number | null } {
    return { steering: this.flightSteering, riderYaw: this.flightRiderAimYaw }
  }
  get guardBrokenSeconds(): number { return this.guardBrokenTimer }
  get parryStunSeconds(): number { return this.parryStunTimer }

  /** The owning simulation's HP: a loss shows the ordinary recoil, zero plays the ordinary death. */
  adoptHp(hp: number, maxHp: number, hpBar: Pick<HpBar, 'setFill'>): void {
    if (this.isDead) return
    this.maxHp = maxHp
    if (hp < this.currentHp - .05 || hp <= 0) this.loseHp(this.currentHp - Math.max(0, hp), hpBar)
    else this.currentHp = Math.min(maxHp, hp)
    hpBar.setFill(this.hpRatio)
  }

  adoptFall(fall: FallingRiderSnapshot | null): void {
    if (fall?.active) this.fallingRider.restore(fall)
    else if (this.fallingRider.active) {
      this.fallingRider.clear()
      this.fallContext = undefined
      this.velY = 0
    }
  }

  public maxHp: number = DEFAULT_PLAYER_MAX_HP
  private currentHp: number = DEFAULT_PLAYER_MAX_HP
  private stamina = MAX_STAMINA
  private isSprinting = false
  private pilumCooldownTimer = 0
  private bowCooldownTimer = 0

  get bowCooldown(): number { return this.bowCooldownTimer }
  get pilumCooldown(): number { return this.pilumCooldownTimer }

  setMaxHp(value: number, resetCurrent = true): void {
    this.maxHp = value
    if (resetCurrent) {
      this.currentHp = value
    } else {
      this.currentHp = Math.min(this.currentHp, value)
    }
  }

  private isSwinging = false
  private attackHitProcessed = false
  private hitEventPending = false
  private meleeAttackBufferTimer = 0

  public readonly prevLanceTipPos = new THREE.Vector3()
  public hasPrevLanceTip = false

  private aiming = false
  private rangedAimViewActive = false
  private rangedAimRequiresRmbRelease = false
  private bowChargeTime = 0
  private bowVisualDrawRatio = 0
  private nockedArrowReleased = false
  private aimBlend = 0
  private pendingBowChargeTime = 0
  private pendingArcheryMultiplier = 1
  private pendingRangedWeapon?: WeaponData
  private pilumProjectileReleased = false
  private pilumReadyAfterThrow = false
  private readonly pendingArrowTarget = new THREE.Vector3()
  private arrows = PLAYER_ARROW_CAPACITY
  private isDead = false
  private readonly deathFade = new DeathFadeController()
  public spectatorOnly = false

  onFireArrow: ((evt: ArrowLaunchEvent) => ProjectileLaunchResult) | null = null
  onPlayerDeath: (() => void) | null = null

  // ── Reusable temporary vectors (P-1: avoid per-frame GC pressure) ──
  private readonly _tmpTipWorld = new THREE.Vector3()
  private readonly _tmpForward = new THREE.Vector3()
  private readonly _tmpRight = new THREE.Vector3()
  private readonly _tmpMoveDir = new THREE.Vector3()
  private readonly _tmpPreviousPosition = new THREE.Vector3()
  private readonly _tmpWorldNock = new THREE.Vector3()
  private readonly _tmpArrowDirection = new THREE.Vector3()
  private readonly _tmpPelvisWorld = new THREE.Vector3()

  public spawnX = VIKING_PLAYER_SPAWN.x
  public spawnZ = VIKING_PLAYER_SPAWN.z
  public isMounted = false
  public currentMount: Mount | null = null

  get position(): THREE.Vector3 { return this.group.position }
  get staminaRatio(): number    { return this.stamina / MAX_STAMINA }
  /** On-foot or flight sprint currently applied this frame. */
  get isSprintActive(): boolean { return this.isSprinting }
  get hpRatio(): number         { return Math.max(0, this.currentHp / this.maxHp) }

  get combatPosition(): THREE.Vector3 {
    if (this.isMounted && this.currentMount && !this.currentMount.isFlyingMount) {
      return this.currentMount.group.position.clone()
    }
    return this.group.position.clone()
  }

  get hp(): number              { return this.currentHp }
  get facingYaw(): number { return this.group.rotation.y - (this.usesExternalForwardAdapter ? 0 : Math.PI) }

  faceDirection(x: number, z: number): void {
    const yaw = Math.atan2(x, z)
    this.group.rotation.y = this._characterYaw(yaw)
    if (this.isMounted && this.currentMount) {
      this.currentMount.group.rotation.y = yaw
    }
  }
  get staminaValue(): number    { return this.stamina }
  get swinging(): boolean       { return this.isSwinging }
  get isAiming(): boolean       { return this.aiming }
  get isRangedAimViewActive(): boolean { return this.rangedAimViewActive }
  get bowDrawRatio(): number    { return this.bowVisualDrawRatio }
  get rangedVisualKind(): 'bow' | 'pilum' { return WEAPONS[this.currentRangedId]?.animationKind === 'pilum' ? 'pilum' : 'bow' }
  get arrowCount(): number      { return this.arrows }
  get dead(): boolean           { return this.isDead }
  /** On-foot support contact from the last movement step (mounted: the mount's). */
  get isGrounded(): boolean      { return this.currentMount ? this.currentMount.onGround : this.onGround }
  get targetable(): boolean     { return !this.isDead && !this.spectatorOnly }
  get characterFaction(): 'viking' | 'roman' { return this.visualFaction }
  get hasShield(): boolean      { return Boolean(this.currentShieldId) && !this.shield.shieldBroken }
  get combatAnimationAction(): CombatAction { return this.animator.currentAction }
  get isLanceThrustActive(): boolean { return this.animator.isLanceThrustActive }

  updatePrevLanceTip(): void {
    if (this.animator.isLanceThrustActive) {
      this.prevLanceTipPos.copy(this.getSwordTipPosition())
      this.hasPrevLanceTip = true
    }
  }

  getWeaponGripPosition(target: THREE.Vector3): THREE.Vector3 {
    return weaponGripWorld(this.swordGripPivot, target)
  }

  getBowGripPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.bowVisual?.getGripPosition(target) ?? this.bowGripPivot.getWorldPosition(target)
  }

  getBowNockPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.bowVisual?.getNockPosition(target) ?? this.bowGripPivot.getWorldPosition(target)
  }

  getBowTopTipPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.bowVisual?.getTopTipPosition(target) ?? this.bowGripPivot.getWorldPosition(target)
  }

  getBowBottomTipPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.bowVisual?.getBottomTipPosition(target) ?? this.bowGripPivot.getWorldPosition(target)
  }

  writeBowBodyProfile(target: Float32Array, pointCount = 9): number {
    return this.bowVisual?.writeBodyProfile(target, pointCount) ?? 0
  }

  getBowStringHandPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.rig.right.handSocket.getWorldPosition(target)
  }

  getNockedArrowTipPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.bowVisual?.getArrowTipPosition(target) ?? this.bowGripPivot.getWorldPosition(target)
  }

  setPosition(x: number, y: number, z: number): void {
    this.group.position.set(x, y, z)
  }
  setStamina(value: number): void {
    this.stamina = Math.max(0, Math.min(MAX_STAMINA, value))
  }
  setHp(value: number): void {
    this.currentHp = Math.max(0, Math.min(this.maxHp, value))
  }
  setArrowCount(count: number): void {
    this.arrows = count
  }

  private readonly playableWorldBound: number

  constructor(scene: THREE.Scene, private visualFaction: SoldierFaction = 'viking', readonly heroAssetId?: HeroAssetId | null,
    private visualTier: OrdinarySoldierTier = 2) {
    this.playableWorldBound = getScenePlayableWorldBound(scene)
    this.groundFallPolicy = getSceneGroundFallPolicy(scene)
    this.group = new THREE.Group()
    this.group.name = 'player'

    this.characterVisualGroup = new THREE.Group()
    // The collision capsule centre rests 0.95m above terrain while the visual
    // boot sole is authored at -0.8m. Lower only the render rig by the 0.15m
    // difference so feet touch terrain without changing physics or camera roots.
    this.characterVisualGroup.position.y = PLAYER_VISUAL_GROUND_OFFSET
    this.group.add(this.characterVisualGroup)

    this.swordPivot = new THREE.Group()
    this.swordGripPivot = new THREE.Group()
    this.swordPivot.add(this.swordGripPivot)
    this.bowPivot = new THREE.Group()
    this.bowGripPivot = new THREE.Group()
    this.bowPivot.add(this.bowGripPivot)

    // Shield Pivot (defaults to leftArm after character mesh is built)
    this.shieldPivot = new THREE.Group()
    this.shieldCollider = new ShieldCollider(this.shieldPivot, this.shield)

    try {
      this._buildMesh(this.visualTier ?? 2)

      const heroCombat = this.heroAssetId ? getT4HeroCombatModifiers(HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId]) : null
      this.setMaxHp(heroCombat?.maxHp ?? getOrdinarySoldierHp(this.visualFaction, this.visualTier))

      // Build default initial weapons (Steel Sword & Recurve Longbow)
      this.rebuildMeleeWeapon('steel_sword')
      this.rebuildRangedWeapon('recurve_longbow')

      scene.add(this.group)

      // Initial position calibrated with terrain height at [0, 0]
      const terrainY = getTerrainHeight(0, 0)
      this.group.position.set(0, terrainY + PLAYER_HALF_HEIGHT, 0)
    } catch (error) {
      // A failed constructor has no caller-owned instance to dispose later.
      this.dispose()
      throw error
    }
  }

  get characterTier(): 1 | 2 | 3 | 4 | 5 {
    return this.heroAssetId ? this.heroAssetId.endsWith('-t5') ? 5 : 4 : this.visualTier
  }
  get ordinaryCharacterTier(): OrdinarySoldierTier { return this.visualTier }

  /** Restore a formal ordinary identity; equipment updates never call this method. */
  setCharacterIdentity(faction: SoldierFaction, tier: OrdinarySoldierTier): void {
    if (this.heroAssetId || faction === this.visualFaction && tier === this.visualTier) return
    this.visualFaction = faction
    this.visualTier = resolveOrdinarySoldierTier(tier)
    this._buildMesh(this.visualTier)
  }

  private _buildMesh(tier: 1 | 2 | 3): void {
    this.currentArmorTier = tier
    this.swordPivot.removeFromParent()
    this.bowPivot.removeFromParent()
    this.shieldPivot.removeFromParent()
    this.animator?.cancel()
    this.rig?.animation?.stop()
    disposeHumanoidInstanceSkeletons(this.characterVisualGroup)
    this.characterVisualGroup.clear()
    this.characterVisualGroup.position.y = HumanoidAssetRegistry.ready
      ? -PLAYER_HALF_HEIGHT
      : PLAYER_VISUAL_GROUND_OFFSET
    const config = {
      faction: this.visualFaction,
      tier,
      isPlayer: true,
    } as const
    const allowLegacyFixture = import.meta.env.MODE === 'test'
      || (import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('legacyhumanoids'))
    const parts = HumanoidAssetRegistry.ready
      ? HumanoidAssetRegistry.createCharacterVisual(this.characterVisualGroup, config, this.heroAssetId ?? undefined)
      : allowLegacyFixture
        ? buildCharacterVisual(this.characterVisualGroup, config)
        : (() => { throw new Error('Viking humanoid assets were not preloaded') })()
    this.usesExternalForwardAdapter = HumanoidAssetRegistry.ready
    // Project humanoids are exported facing the same +Z gameplay heading used
    // by mounts and movement. Keep the render adapter unrotated; group yaw is
    // therefore the actual desired world heading.
    this.characterVisualGroup.rotation.y = 0
    this.rig = parts.rig
    this.bodyHitNodes = [this.rig.left.elbow, this.rig.left.wrist, this.rig.right.elbow, this.rig.right.wrist, this.rig.leftLeg.ankle, this.rig.rightLeg.ankle]
    this.headHitNode = this.rig.head
    this.externalPelvisHeight = 0
    if (HumanoidAssetRegistry.ready && this.rig.pelvis) {
      this.characterVisualGroup.updateWorldMatrix(true, true)
      this.rig.pelvis.getWorldPosition(this._tmpPelvisWorld)
      this.externalPelvisHeight = this.characterVisualGroup.worldToLocal(this._tmpPelvisWorld).y
    }
    applyAttachmentContract(this.rig.right.handSocket, 'r', this.swordPivot, 'melee', 0.15)
    this.swordPivot.userData.swordAttachmentOwned = false
    delete this.swordPivot.userData.equipmentAttachmentOwned
    if (this.rig.swordGripFrame && (WEAPONS[this.currentMeleeId]?.animationKind === 'sword' || WEAPONS[this.currentMeleeId]?.animationKind === 'axe')) {
      applySwordAttachment(this.rig.right.handSocket, this.swordPivot, this.swordGripPivot, this.rig.swordGripFrame, this.rig.equipmentGripFrames?.lanceRight.modelRotationLocal, this.rig.equipmentGripFrames?.lanceRight.axeMountedRotationLocal)
    }
    if (this.rig.equipmentGripFrames && WEAPONS[this.currentMeleeId]?.animationKind === 'lance') applyEquipmentAttachment(this.rig.right.handSocket, this.swordPivot, this.swordGripPivot, this.rig.equipmentGripFrames.lanceRight, 'lance')
    this.rig.right.handSocket.add(this.swordPivot)
    this.rig.left.handSocket.add(this.shieldPivot)
    this.shieldPivot.position.set(0, 0.124, 0.019)
    this.shieldPivot.rotation.set(-1.42, Math.PI, -0.12)
    if (this.rig.equipmentGripFrames) applyEquipmentAttachment(this.rig.left.handSocket, this.shieldPivot, this.shieldPivot, this.rig.equipmentGripFrames.shieldLeft, 'shield')
    this.animator = new CharacterCombatAnimator(this.rig, this.swordPivot, this.bowPivot)
    this.isSwinging = false
    this.hitEventPending = false
    if (this.currentRangedId) {
      const rangedId = this.currentRangedId
      this.currentRangedId = ''
      this.rebuildRangedWeapon(rangedId)
    }
  }

  // ── Dynamic 3D Melee Weapon Builders ──
  private swordTipLocal = new THREE.Vector3(0, 1.2, 0)

  rebuildMeleeWeapon(weaponId: string): void {
    if (this.currentMeleeId === weaponId) return
    this._cancelEquipmentAction()
    this.currentMeleeId = weaponId

    // Clear existing meshes
    while (this.swordGripPivot.children.length > 0) {
      this.swordGripPivot.remove(this.swordGripPivot.children[0])
    }

    const { tipLocal } = WeaponMeshFactory.buildMelee(weaponId, this.swordGripPivot)
    this.swordTipLocal.copy(tipLocal)

    this.swordGripPivot.position.set(0, 0, 0)
    this.swordGripPivot.rotation.set(0, 0, 0)

    this.swordPivot.userData.swordAttachmentOwned = false
    delete this.swordPivot.userData.equipmentAttachmentOwned
    if (this.rig.swordGripFrame && (WEAPONS[weaponId]?.animationKind === 'sword' || WEAPONS[weaponId]?.animationKind === 'axe')) {
      applySwordAttachment(this.rig.right.handSocket, this.swordPivot, this.swordGripPivot, this.rig.swordGripFrame, this.rig.equipmentGripFrames?.lanceRight.modelRotationLocal, this.rig.equipmentGripFrames?.lanceRight.axeMountedRotationLocal)
    }
    if (this.rig.equipmentGripFrames && WEAPONS[weaponId]?.animationKind === 'lance') {
      applyEquipmentAttachment(this.rig.right.handSocket, this.swordPivot, this.swordGripPivot, this.rig.equipmentGripFrames.lanceRight, 'lance')
    }
    polishWeaponMaterials(this.swordGripPivot)
  }

  // ── Dynamic 3D Ranged Builders (Bow / Pilum) ──
  rebuildRangedWeapon(weaponId: string): void {
    if (this.currentRangedId === weaponId) return
    this._cancelEquipmentAction()
    this.currentRangedId = weaponId
    const weapon = WEAPONS[weaponId]
    this.bowPivot.removeFromParent()
    this.bowVisual?.dispose()
    this.bowGripPivot.clear()
    if (weapon?.animationKind === 'pilum') {
      this.bowVisual = null
      applyAttachmentContract(this.rig.right.handSocket, 'r', this.bowPivot, 'ranged', this.rig.rangedGripFrame ? .55 : 0, this.rig.rangedGripFrame)
      this.rig.right.handSocket.add(this.bowPivot)
      WeaponMeshFactory.buildNpcRanged('roman', weapon.tier, this.bowGripPivot)
    } else {
      this.bowVisual = new CharacterBowVisual(this.bowPivot, this.bowGripPivot, this.characterVisualGroup)
      applyBowAttachment(this.rig.left.handSocket, this.bowPivot)
      this.rig.left.handSocket.add(this.bowPivot)
      this.bowVisual.rebuild(weaponId)
    }
    polishWeaponMaterials(this.bowPivot)
    this.bowPivot.visible = false
  }

  getSwordTipPosition(): THREE.Vector3 {
    const tipWorld = this._tmpTipWorld
    weaponTipWorld(this.swordGripPivot, this.swordTipLocal, tipWorld, this.rig.meleeTipFollowsVisual)
    return tipWorld
  }

  // ── Dynamic 3D Shield Builder ──
  rebuildShield(shieldId: string | null): void {
    if (this.currentShieldId === shieldId) return
    this._cancelEquipmentAction()
    this.currentShieldId = shieldId
    this.shield.equip(shieldId)
    this.shieldCollider.setModel(shieldId)
    this.shieldCollider.refreshVisibility()

    while (this.shieldPivot.children.length > 0) {
      this.shieldPivot.remove(this.shieldPivot.children[0])
    }

    if (shieldId) {
      WeaponMeshFactory.buildShield(shieldId, this.shieldPivot)
      polishWeaponMaterials(this.shieldPivot)
      if (this.rig.equipmentGripFrames) applyEquipmentAttachment(this.rig.left.handSocket, this.shieldPivot, this.shieldPivot, this.rig.equipmentGripFrames.shieldLeft, 'shield')
    }
  }

  /** Shield raise timing for the perfect parry; battle-local. */
  readonly parryTimer = new ParryTimer()
  /** V: on-foot shield bash timing; the scene resolves the landed shove. Battle-local. */
  readonly shieldBash = new ShieldBashState()
  /** True once per shield bash, on the frame the shield lands. */
  consumeShieldBashImpact(): boolean { return this.shieldBash.consumeImpact() }
  /** Seconds an enemy shield bash keeps the player's shield down. Battle-local. */
  private guardBrokenTimer = 0
  get shieldRaised(): boolean { return this.shield.shieldRaised }
  /** An enemy shield bash knocked the guard aside: shield down and no attack until it recovers. */
  applyGuardBreak(seconds: number): void {
    if (this.isDead) return
    this.applyParryStun(seconds)
    this.guardBrokenTimer = Math.max(this.guardBrokenTimer, seconds)
    this.shield.shieldRaised = false
  }
  private _canShieldBash(): boolean {
    return !this.isDead && !this.isMounted && this.hasShield && !this.aiming && !this.animator.busy && this.guardBrokenTimer <= 0
      && this.parryStunTimer <= 0 && !this.spectatorOnly
  }
  private parryStunTimer = 0
  /** The shield went up just before this melee block. */
  get perfectParryWindowOpen(): boolean { return this.parryTimer.windowOpen }
  /** A perfect parry broke the player's swing: cancel it and lock attacks briefly. */
  applyParryStun(seconds: number): void {
    if (this.dead) return
    if (this.isSwinging) this._cancelEquipmentAction()
    this.parryStunTimer = Math.max(this.parryStunTimer, seconds)
  }

  private _cancelEquipmentAction(): void {
    this.pendingFistStrikes.length = 0
    this.animator?.cancel()
    this.isSwinging = false
    this.hitEventPending = false
    this.attackHitProcessed = false
    this.hasPrevLanceTip = false
    this.meleeAttackBufferTimer = 0
    this.bowChargeTime = 0
    this.bowVisualDrawRatio = 0
    this.pilumProjectileReleased = false
    this.pilumReadyAfterThrow = false
    this.rangedAimViewActive = false
    this.rangedAimRequiresRmbRelease = false
    this.aiming = false
    this.aimBlend = 0
    this.bowVisual?.hideArrow()
  }

  private _tryTriggerMeleeAttack(
    equippedMelee: WeaponData | null | undefined,
    wantsBowAim = false,
  ): boolean {
    if (
      wantsBowAim ||
      this.aiming ||
      this.parryStunTimer > 0 ||
      this.shieldBash.busy ||
      this.animator.busy || (!equippedMelee && this.shield.shieldRaised)
    ) {
      return false
    }
    const action = equippedMelee ? this._meleeAction(equippedMelee) : this.currentShieldId ? 'punchRight' : 'punchCombo'
    if (this.animator.start(action, meleeActionTimeScale(action, equippedMelee ?? undefined, heroMeleeAttackSpeed(this.heroAssetId ? HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId] : null)))) {
      this.isSwinging = true
      this.attackHitProcessed = false
      this.hitEventPending = false
      this.meleeAttackBufferTimer = 0
      return true
    }
    return false
  }

  setMountedHeading(heading: number): void {
    if (!this.currentMount) return
    this.currentMount.group.rotation.y = heading
    if (this.currentMount.flight?.phase === 'grounded') {
      this.currentMount.flight.yaw = heading
      this.currentMount.setFlightIntent({ yaw: heading, pitch: 0 })
    }
    this.group.rotation.y = this._characterYaw(heading)
  }

  unarmedDuelOnly = false

  mountVehicle(mount: Mount, heading?: number): void {
    if (this.unarmedDuelOnly) return
    if (this.isDead || this.isFalling || this.currentMount?.isAirborne || mount.isAirborne || this.spectatorOnly || mount.dead || mount.disposed || mount.riderNpc || mount.riderPlayer && mount.riderPlayer !== this) return
    if (this.currentMount && this.currentMount !== mount) this.dismountFromMount()
    if (this.currentMount && this.currentMount !== mount) return
    // Re-entry for the mount already ridden keeps that mount's fall history.
    const alreadyRiding = this.currentMount === mount
    this.isMounted = true
    this.currentMount = mount
    // A rider who catches a mount mid-fall still lands from the original height.
    if (!alreadyRiding) this.footGroundFall?.handOffTo(this.mountGroundFall, mount.group.position.y)
    this.flightSteering = null
    this.flightRiderAimYaw = null
    this.flightRiderYaw = 0
    mount.setPlayerRider(this)
    // Keep a grounded eagle inside the clearance envelope it landed in.
    // A rider approaching from its side must not rotate its wings into a wall.
    const targetHeading = heading ?? (mount.isFlyingMount ? mount.group.rotation.y : this.facingYaw)
    this.setMountedHeading(targetHeading)
    this.prepareInitialMountedVisual?.()
  }

  /**
   * Prepares initial visual posture and samples the animation mixer before the first gameplay frame.
   * Ensures that riders do not render in bind pose (T-pose) or jump into the saddle on entry.
   */
  prepareInitialMountedVisual(): void {
    if (!this.isMounted || !this.currentMount) return
    const equippedMelee = this.currentMeleeId ? WEAPONS[this.currentMeleeId] : null
    this.animator?.setEquipment(equippedMelee?.combatKind === 'lance', this.hasShield, this.currentMount.type as MountedPoseKind)
    if (equippedMelee?.combatKind === 'lance') this.animator?.poseLanceReady(true)
    this.animator?.setLocomotion(0, true, false, { fadeSeconds: 0 })
    this.animator?.sampleInitialPose?.()
    this.currentMount.group?.updateMatrixWorld?.(true)
    this.syncMountTransform?.()
    this.fitMountedSeat?.()
    this.group?.updateMatrixWorld?.(true)
  }

  syncMountTransform(): void {
    if (!this.isMounted || !this.currentMount) return
    if (this.currentMount.isFlyingMount) {
      this.currentMount.getRiderStandingSeatWorld(this.group.position)
      this.group.quaternion.copy(this.currentMount.group.quaternion)
      this.group.position.add(this.seatUp.set(0, PLAYER_HALF_HEIGHT, 0).applyQuaternion(this.group.quaternion))
      this.group.rotateY(this.flightRiderYaw)
      if (!this.usesExternalForwardAdapter) this.group.rotateY(Math.PI)
      if (!this.rig.equipmentGripFrames) applyCharacterMountedPose(this.rig, true, this.currentMount.type as MountedPoseKind)
      this.rig.animation?.setEquipmentState?.({ mounted: true, mountKind: this.currentMount.type as MountedPoseKind })
      this._alignExternalVisualToMount(true)
      this.group.updateMatrixWorld(true)
      return
    }
    this.currentMount.getRiderPelvisSeatWorld(this.group.position)
    this.group.position.y += PLAYER_HALF_HEIGHT
    if (!this.rig.equipmentGripFrames) applyCharacterMountedPose(this.rig, true, this.currentMount.type as MountedPoseKind)
    this.rig.animation?.setEquipmentState?.({ mounted: true, mountKind: this.currentMount.type as MountedPoseKind })
    this._alignExternalVisualToMount(true)
    this.group.rotation.x = this.currentMount.ridePitch
    this.group.rotation.y = this._characterYaw(this.currentMount.group.rotation.y)
  }

  dismountFromMount({ preserveWorldPosition = false, forceFall = false }: { preserveWorldPosition?: boolean; forceFall?: boolean } = {}): void {
    if (!this.isMounted || !this.currentMount) return
    const mount = this.currentMount
    const aerialFall = mount.isFlyingMount && (mount.isAirborne || mount.dead || this.dead || forceFall)
    const groundedEagleDismount = mount.isFlyingMount && !aerialFall && !preserveWorldPosition
    if (groundedEagleDismount && !mount.findGroundDismountPosition(this.fallFeet)) return
    if (aerialFall) {
      mount.getRiderStandingSeatWorld(this.fallFeet)
      this.fallingRider.begin(this.fallFeet, mount.flight!.velocity)
      this.fallContext = mount.knockdownContext
      this.group.position.copy(this.fallFeet).y += PLAYER_HALF_HEIGHT
      preserveWorldPosition = true
    }
    const mountPosition = groundedEagleDismount ? this.fallFeet.clone().addScaledVector(THREE.Object3D.DEFAULT_UP, PLAYER_HALF_HEIGHT)
      : preserveWorldPosition ? null : this.currentMount.group.position.clone().addScaledVector(THREE.Object3D.DEFAULT_UP, PLAYER_HALF_HEIGHT)
    // Leaving a jumping or falling ground mount continues that fall on foot:
    // its apex and vertical speed carry over until the rider really lands.
    const airborneGroundMount = !mount.isFlyingMount && !mount.onGround
    const carriedVelocityY = airborneGroundMount ? mount.velY : 0
    this.currentMount.releaseRider()
    this.currentMount = null
    this.isMounted = false
    if (airborneGroundMount) this.mountGroundFall?.handOffTo(this.footGroundFall, mount.group.position.y)
    else {
      this.footGroundFall?.reset()
      this.mountGroundFall?.reset()
    }
    if (!this.rig.equipmentGripFrames) applyCharacterMountedPose(this.rig, false)
    this.rig.animation?.setEquipmentState?.({ mounted: false })
    this.animator.setLocomotion(0, false)
    this.rig.animation?.update(0)
    this._alignExternalVisualToMount(false)
    // When a mount dies, start falling from the rider's seat height rather than
    // placing the player's collision body inside the surface beneath the mount.
    if (mountPosition) this.group.position.copy(mountPosition)
    if (!mountPosition || airborneGroundMount) this.onGround = false
    this.group.rotation.x = 0
    this.group.rotation.z = 0
    this.flightSteering = null
    this.flightRiderAimYaw = null
    this.flightRiderYaw = 0
    this.velY = carriedVelocityY
  }

  /**
   * Dedicated detach flow on player death.
   * Releases mount reference without overwriting the player's world transform,
   * avoiding visual teleporting or ground resets.
   */
  detachFromMountOnDeath(): void {
    if (!this.isMounted || !this.currentMount) return
    if (this.currentMount.isFlyingMount) { this.dismountFromMount({ preserveWorldPosition: true }); return }
    this.currentMount.releaseRider()
    this.currentMount = null
    this.isMounted = false
    if (!this.rig.equipmentGripFrames) applyCharacterMountedPose(this.rig, false)
    this.rig.animation?.setEquipmentState?.({ mounted: false })
    this._alignExternalVisualToMount(false)
    this.velY = 0
  }

  takeDamage(amount: number, hpBar: Pick<HpBar, 'setFill'>, _riderHit = true): boolean {
    return this.applyHpDamage(applyHeroIncomingDamage(amount, this.heroAssetId ? HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId] : null), hpBar)
  }

  takeFallDamage(amount: number, hpBar: Pick<HpBar, 'setFill'>): boolean {
    return this.applyHpDamage(amount, hpBar)
  }

  private applyHpDamage(amount: number, hpBar: Pick<HpBar, 'setFill'>): boolean {
    if (this.isDead || this.spectatorOnly || this.simulatedElsewhere) return false
    this.loseHp(amount, hpBar)
    return true
  }

  private loseHp(amount: number, hpBar: Pick<HpBar, 'setFill'>): void {
    this.damageHud = hpBar
    this.currentHp = Math.max(0, this.currentHp - amount)
    hpBar.setFill(this.hpRatio)
    // Same additive upper-body recoil NPCs use: it never cancels the player's swing, draw or block.
    if (this.currentHp > 0 && amount > 0) this.rig.animation?.playHitReaction?.()

    if (this.currentHp <= 0) {
      this.isDead = true
      this.deathFade.start(this.group)
      if (this.isMounted) {
        this.detachFromMountOnDeath()
      }
      this._cancelEquipmentAction()
      this.animator?.cancel()
      this.rig.animation?.play('death', { fadeSeconds: 0.12, loop: false })
      if (this.onPlayerDeath) this.onPlayerDeath()
    }
  }

  isHitFrame(equippedMelee?: WeaponData): boolean {
    if (this.attackHitProcessed) return false
    if (equippedMelee?.combatKind === 'lance') {
      return this.animator.isLanceThrustActive
    }
    return this.hitEventPending || this.animator.meleeHitActive
  }

  /** Upper torso bone: a projectile stuck in the body rides it, including the death fall. */
  get torsoAnchor(): THREE.Object3D | undefined { return this.rig.upperChest ?? this.rig.spine ?? this.rig.pelvis }

  /** Presentation hit-stop on this body's animation clock; total action time is unchanged. */
  holdForImpact(seconds: number): void { this.animator?.holdForImpact(seconds) }

  markHitProcessed(): void {
    this.attackHitProcessed = true
    this.hitEventPending = false
  }

  private _meleeAction(weapon: WeaponData): Exclude<CombatAction, 'idle' | 'bowAim' | 'bowRelease'> {
    if (weapon.combatKind === 'lance') {
      return this.isMounted ? 'mountedLance' : 'lanceThrust'
    }
    switch (weapon.animationKind) {
      case 'axe': return this.hasShield ? 'axeAttack1H' : 'axeAttack2H'
      case 'dagger': return 'daggerSlash'
      case 'greatsword': return 'greatswordSlash'
      default: return 'swordSlash'
    }
  }

  private _updateRangedAim(rightMouseDown: boolean, wantAim: boolean): void {
    const aim = resolveRangedAim(this.animator.currentAction, rightMouseDown, wantAim,
      this.rangedAimRequiresRmbRelease, this.isSwinging, this.rangedAimViewActive)
    this.aiming = aim.aiming
    this.rangedAimViewActive = aim.viewActive
    this.rangedAimRequiresRmbRelease = aim.requiresRmbRelease
  }

  private _startBowRelease(
    cameraAimPoint: THREE.Vector3,
    archeryMultiplier: number,
    equippedRanged?: WeaponData,
  ): void {
    if (this.currentShieldId || this.bowChargeTime <= 0.1 || this.arrows <= 0 || this.animator.busy || this.bowCooldownTimer > 0) return
    this.pendingBowChargeTime = this.bowChargeTime
    const maxChargeTime = equippedRanged?.speedOrCharge ?? MAX_BOW_CHARGE_TIME
    this.bowVisualDrawRatio = THREE.MathUtils.clamp(this.pendingBowChargeTime / maxChargeTime, 0, 1)
    this.nockedArrowReleased = false
    this.pendingArrowTarget.copy(cameraAimPoint)
    this.pendingArcheryMultiplier = archeryMultiplier
    this.pendingRangedWeapon = equippedRanged
    if (!this.animator.start('bowRelease', getT4HeroCombatModifiers(this.heroAssetId ? HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId] : null)?.attackSpeedMultiplier ?? 1)) return
    this.bowCooldownTimer = getRangedCooldown(getRangedCombatKind(equippedRanged) ?? 'bow') / (getT4HeroCombatModifiers(this.heroAssetId ? HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId] : null)?.attackSpeedMultiplier ?? 1)
    this.bowChargeTime = 0
  }

  private _startPilumThrow(
    cameraAimPoint: THREE.Vector3,
    archeryMultiplier: number,
    equippedRanged?: WeaponData,
  ): void {
    if (this.currentShieldId || this.arrows <= 0 || this.animator.busy || equippedRanged?.combatKind !== 'javelin') return
    if (this.pilumCooldownTimer > 0) return
    this.pendingArrowTarget.copy(cameraAimPoint)
    this.pendingArcheryMultiplier = archeryMultiplier
    this.pendingRangedWeapon = equippedRanged
    if (!this.animator.start('pilumThrow', getT4HeroCombatModifiers(this.heroAssetId ? HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId] : null)?.attackSpeedMultiplier ?? 1)) return
    this.pilumProjectileReleased = false
    this.rangedAimRequiresRmbRelease = true
    this.pilumCooldownTimer = getRangedCooldown(getRangedCombatKind(equippedRanged) ?? 'javelin') / (getT4HeroCombatModifiers(this.heroAssetId ? HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId] : null)?.attackSpeedMultiplier ?? 1)
  }

  dispose(): void {
    this.pendingFistStrikes.length = 0
    this.bowVisual?.dispose()
    this.fallingRider.clear()
    this.fallContext = undefined
    this.onPlayerDeath = null
    this.animator?.cancel()
    this.rig?.animation?.stop()
    disposeHumanoidInstanceSkeletons(this.characterVisualGroup)
    this.onFireArrow = null
    this.group.removeFromParent()
  }

  clearTownAction(): void {
    // Observer and result panels clear input after the death clip has started.
    if (!this.isDead) this._cancelEquipmentAction()
    this.pendingRangedWeapon = undefined
  }

  restoreForTown(): void {
    if (this.isFalling) return
    this.shield.reset()
    this.weaponSweep.reset()
    this.isDead = false
    this.deathFade.reset(this.group)
    this._cancelEquipmentAction()
    this.pendingRangedWeapon = undefined
    this.pendingBowChargeTime = 0
    this.pendingArcheryMultiplier = 1
    this.nockedArrowReleased = false
    this.isSprinting = false
    this.bowCooldownTimer = 0
    this.pilumCooldownTimer = 0
    this.animator.setLocomotion(0, this.isMounted)
    this.animator.cancel()
    this.rig.animation?.update(0)
    this.refillCombatSupplies()
  }

  refillCombatSupplies(): void {
    this.setHp(this.maxHp)
    this.setStamina(MAX_STAMINA)
    // Bow and pilum use the same formal ammunition pool.
    this.setArrowCount(PLAYER_ARROW_CAPACITY)
    this.shield.reset()
    this.shieldCollider.refreshVisibility()
  }

  /** The on-foot ordinary fall in progress (scene ground-fall rule): vertical speed, support state and fall apex. */
  captureFootFall(): { velocityY: number; grounded: boolean; apexY: number | null } {
    return { velocityY: this.velY, grounded: this.onGround, apexY: this.footGroundFall.apex }
  }

  /** Restores a saved foot pose and its ordinary ground-fall state after resetForScene(). */
  restoreFootFall(saved: { velocityY: number; grounded: boolean; apexY: number | null }, obstacles: ObstacleData[]): void {
    const collision = recoverPlayerFootBody(this.group.position, {
      velocityY: Number.isFinite(saved.velocityY) ? saved.velocityY : 0,
      onGround: saved.grounded,
    }, obstacles, this.playableWorldBound)
    this.velY = collision.velocityY
    this.onGround = collision.onGround
    this.footGroundFall.restore(saved.apexY)
  }

  /**
   * Stands the on-foot body on a verified floor (walk surface or terrain) with the shared foot
   * offset and a grounded start, so the first physics step keeps it on that floor.
   */
  standOn(x: number, floorY: number, z: number): void {
    this.group.position.set(x, standingPlayerY(floorY), z)
    this.velY = 0
    this.onGround = true
    this.footGroundFall?.reset()
  }

  /** Scene reset cancels airborne detachment before restoring the ordinary player state. */
  resetForScene(x: number, y: number, z: number): void {
    this.dismountFromMount({ preserveWorldPosition: true })
    this.fallingRider.clear()
    this.fallContext = undefined
    this.restoreForTown()
    this.group.position.set(x, y, z)
    this.group.rotation.x = this.group.rotation.z = 0
    this.velY = 0
    this.onGround = true
    this.footGroundFall?.reset()
    this.mountGroundFall?.reset()
    this.spawnX = x; this.spawnZ = z
  }

  update(
    dt: number,
    input: Pick<PlayerInput, 'keys' | 'isLeftMouseDown' | 'isRightMouseDown' | 'consumeLeftClick' | 'consumeLeftClickRelease'> & Partial<Pick<PlayerInput, 'consumeKeyPress'>>,
    cameraYaw: number,
    cameraAimPoint: THREE.Vector3,
    obstacles: ObstacleData[],
    staminaBar: Pick<StaminaBar, 'setFill'>,
    quiverUI: Pick<QuiverUI, 'setShieldBlocked' | 'setAiming' | 'setChargeRatio'>,
    soundManager: Pick<SoundManager, 'playBowRelease'>,
    inventoryManager?: InventoryManager,
    archeryMultiplier = 1.0,
    combatEnabled = true,
  ): void {
    // Deployment can advance locomotion without releasing queued combat actions.
    // Drain click edges so they cannot replay when readiness changes next frame.
    if (!combatEnabled) {
      input.consumeLeftClick(); input.consumeLeftClickRelease()
      if (!this.isDead && (this.animator.currentAction !== 'idle' || this.isSwinging || this.pendingRangedWeapon
        || this.meleeAttackBufferTimer > 0 || this.bowChargeTime > 0)) this.clearTownAction()
      this.currentMount?.eagleAttack?.cancel()
      this.shield.shieldRaised = false
      this.shieldCollider.refreshVisibility()
    }
    if (this.isDead || this.isMounted || !combatEnabled || !this.hasShield) this.shieldBash.cancel()
    if (this.spectatorOnly && !this.fallingRider.active) return

    if (this.fallingRider.active) {
      this.fallFeet.copy(this.group.position).y -= PLAYER_HALF_HEIGHT
      const height = this.fallingRider.update(this.fallFeet, dt, obstacles, this.playableWorldBound)
      this.group.position.copy(this.fallFeet).y += PLAYER_HALF_HEIGHT
      if (height !== null) {
        this.onGround = true
        this.velY = 0
        if (!this.isDead) {
          const amount = riderFallDamage(this.maxHp, height)
          const hud = this.damageHud ?? { setFill() {} }
          if (this.fallContext) damagePlayer(this, amount, hud, null, {
            source: this.fallContext.source, emit: this.fallContext.emit, method: 'fall',
          })
          else this.takeFallDamage(amount, hud)
        }
        this.fallContext = undefined
      }
      // Input and ground movement cannot erase a pending fall; a dead rider
      // continues physically falling before its ordinary death fade starts.
      this.animator?.update(dt)
      if (this.isDead && !this.fallingRider.active) this.deathFade.update(this.group, dt)
      return
    }

    this.shieldHud.update(this.shield, this.isDead)

    if (this.isDead) {
      const hidden = this.deathFade.update(this.group, dt)
      if (!hidden || this.rig.animation?.isDeathSettled?.() === false) this.animator?.update(dt)
      return
    }
    this.hitEventPending = false

    const equippedMelee = inventoryManager?.activeMelee
    const equippedRanged = inventoryManager?.rangedEnabled === false ? undefined : inventoryManager?.equippedRanged
    const flyingMount = this.currentMount?.isFlyingMount ? this.currentMount : null

    const leftMouseDown = combatEnabled && input.isLeftMouseDown
    const rightMouseDown = combatEnabled && input.isRightMouseDown

    const visualTier = this.visualTier
    if (visualTier !== this.currentArmorTier) this._buildMesh(visualTier)

    if (equippedMelee) this.rebuildMeleeWeapon(equippedMelee.id)
    else if (this.currentMeleeId) {
      this._cancelEquipmentAction()
      this.currentMeleeId = ''
      this.swordPivot.visible = false
      this.swordPivot.userData.swordAttachmentOwned = false
      delete this.swordPivot.userData.axeVisual
      delete this.swordPivot.userData.equipmentAttachmentOwned
    }
    if (equippedRanged) this.rebuildRangedWeapon(equippedRanged.id)

    const equippedShield = inventoryManager?.shieldEnabled === false ? null : inventoryManager?.equippedShield ?? null
    this.rebuildShield(equippedShield ? equippedShield.id : null)
    this.shield.shieldRaised = this.shield.active && rightMouseDown
    if (combatEnabled && input.consumeKeyPress?.(SHIELD_BASH_KEY) && this.shieldBash.tryStart(this.stamina, this._canShieldBash())) {
      this.stamina = Math.max(0, this.stamina - SHIELD_BASH_STAMINA)
      this.isSprinting = false
    }
    this.shieldBash.update(dt)
    const bashShield = this.shieldBash.shieldOverride
    this.guardBrokenTimer = Math.max(0, this.guardBrokenTimer - dt)
    if (this.guardBrokenTimer > 0) {
      // Knocked aside: holding the guard key does not bring the shield back, nor earn a parry when it returns.
      this.shield.shieldRaised = false
      this.parryTimer.suppress()
    } else if (bashShield !== null) {
      // The shove drives the shield forward, then leaves it low: neither is a raise that earns a parry.
      this.shield.shieldRaised = this.shield.active && bashShield
      this.parryTimer.suppress()
    } else this.parryTimer.update(dt, this.shield.shieldRaised)
    this.parryStunTimer = Math.max(0, this.parryStunTimer - dt)
    this.shieldCollider.refreshVisibility()

    const maxChargeTime = equippedRanged ? equippedRanged.speedOrCharge : MAX_BOW_CHARGE_TIME
    const isPilum = equippedRanged?.animationKind === 'pilum'
    this.animator.setEquipment(equippedMelee?.combatKind === 'lance', this.hasShield, this.currentMount?.type as MountedPoseKind | undefined)
    this.animator.setShieldRaised(this.shield.shieldRaised)
    this.animator.setShieldPush(this.shieldBash.push)
    if (this.shield.shieldRaised && (this.animator.currentAction === 'punchCombo' || this.animator.currentAction === 'punchRight')) this._cancelEquipmentAction()
    quiverUI.setShieldBlocked?.(false)
    const wantAim = rightMouseDown && Boolean(equippedRanged) && !equippedShield
    const wantsBowAim = rightMouseDown && (Boolean(equippedRanged) || Boolean(flyingMount))
    if (wantsBowAim) {
      this.meleeAttackBufferTimer = 0
    }
    this._updateRangedAim(rightMouseDown, wantAim)
    this.aimBlend = THREE.MathUtils.clamp(this.aimBlend + (this.aiming ? dt / 0.18 : -dt / 0.18), 0, 1)

    if (this.aiming) {
      this.swordPivot.visible = false
      this.bowPivot.visible = true
      this.nockedArrowReleased = false

      if (isPilum) {
        this.bowChargeTime = 0
        quiverUI.setChargeRatio(0)
        this.animator.posePilum(0)
        if (combatEnabled && input.consumeLeftClick()) this._startPilumThrow(cameraAimPoint, archeryMultiplier, equippedRanged)
      } else {
        if (leftMouseDown && this.arrows > 0) {
          this.bowChargeTime = Math.min(maxChargeTime, this.bowChargeTime + dt * (getT4HeroCombatModifiers(this.heroAssetId ? HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId] : null)?.attackSpeedMultiplier ?? 1))
          quiverUI.setChargeRatio(this.bowChargeTime / maxChargeTime)
        }
        this.bowVisualDrawRatio = THREE.MathUtils.clamp(this.bowChargeTime / maxChargeTime, 0, 1)
        if (combatEnabled && input.consumeLeftClickRelease()) {
          this._startBowRelease(cameraAimPoint, archeryMultiplier, equippedRanged)
          if (this.animator.currentAction !== 'bowRelease') {
            this.bowChargeTime = 0
            this.bowVisualDrawRatio = 0
          }
          quiverUI.setChargeRatio(0)
        }
      }
    } else {
      this.bowChargeTime = 0
      quiverUI.setChargeRatio(0)

      const isLance = equippedMelee?.combatKind === 'lance'
      if (combatEnabled && input.consumeLeftClick() && !wantsBowAim) {
        if (flyingMount) {
          flyingMount.startEagleAttack()
          this.meleeAttackBufferTimer = 0
        } else if (!this._tryTriggerMeleeAttack(equippedMelee, wantsBowAim)) {
          if (isLance && this.animator.busy) {
            this.meleeAttackBufferTimer = MELEE_ATTACK_BUFFER_WINDOW
          } else {
            this.meleeAttackBufferTimer = 0
          }
        }
      } else if (this.meleeAttackBufferTimer > 0 && isLance && !wantsBowAim) {
        this.meleeAttackBufferTimer = Math.max(0, this.meleeAttackBufferTimer - dt)
        if (this.meleeAttackBufferTimer > 0) {
          this._tryTriggerMeleeAttack(equippedMelee, wantsBowAim)
        }
      }
    }

    const rangedActionActive = this.animator.currentAction === 'bowRelease' || this.animator.currentAction === 'pilumThrow'
    const meleeActionActive = this.animator.busy && !rangedActionActive
    const showingHeldPilum = isPilum && this.arrows > 0 && !this.pilumProjectileReleased
      && !meleeActionActive
      && (this.aiming || this.pilumReadyAfterThrow || this.animator.currentAction === 'pilumThrow')
    const showingRanged = isPilum ? showingHeldPilum : this.aiming || this.animator.currentAction === 'bowRelease'
    const hidingMeleeForRanged = this.aiming || rangedActionActive || showingHeldPilum
    this.swordPivot.visible = Boolean(equippedMelee) && !hidingMeleeForRanged
    this.rig.animation?.setSwordHandShape?.(!hidingMeleeForRanged && (this.swordPivot.userData.swordAttachmentOwned === true || this.swordPivot.userData.equipmentAttachmentOwned === 'lance'))
    this.bowPivot.visible = showingRanged

    const forward = this._tmpForward.set(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw))
    const right   = this._tmpRight.set( Math.cos(cameraYaw), 0, -Math.sin(cameraYaw))

    const moveDir = this._tmpMoveDir.set(0, 0, 0)
    if (input.keys['KeyW']) moveDir.addScaledVector(forward, 1)
    if (input.keys['KeyS']) moveDir.addScaledVector(forward, -1)
    if (input.keys['KeyA']) moveDir.addScaledVector(right, -1)
    if (input.keys['KeyD']) moveDir.addScaledVector(right, 1)

    const isMoving = moveDir.lengthSq() > 0
    if (isMoving) {
      moveDir.normalize()
    }

    const directionalPolicy = getDirectionalMovementFromKeyboard(
      Boolean(input.keys['KeyW']),
      Boolean(input.keys['KeyS']),
      Boolean(input.keys['KeyA']),
      Boolean(input.keys['KeyD']),
    )

    const wantSprint = input.keys['ShiftLeft'] || input.keys['ShiftRight']
    const canSprint = Boolean(directionalPolicy?.canSprint)

    if (wantSprint && canSprint && isMoving && this.stamina >= STAMINA_SPRINT_MIN && !this.isSwinging && !this.aiming) {
      this.isSprinting = true
    }
    if (!wantSprint || !canSprint || !isMoving || this.stamina <= 0 || this.isSwinging || this.aiming) {
      this.isSprinting = false
    }
    if (flyingMount) this.isSprinting = Boolean(wantSprint && this.stamina >= STAMINA_SPRINT_MIN)

    if (this.pilumCooldownTimer > 0) {
      this.pilumCooldownTimer -= dt
    }
    if (this.bowCooldownTimer > 0) {
      this.bowCooldownTimer -= dt
    }

    const isMounted = Boolean(this.isMounted && this.currentMount)
    const activeCombatKind = (this.aiming || this.animator.currentAction === 'bowAim' || this.animator.currentAction === 'bowRelease' || this.animator.currentAction === 'pilumThrow')
      ? (equippedRanged?.combatKind ?? null)
      : (equippedMelee?.combatKind ?? null)
    const berserker = getBerserkerModifiers(
      this.visualFaction,
      isMounted,
      activeCombatKind,
      Boolean(this.currentShieldId),
    )
    const speedMultiplier = directionalPolicy
      ? getEffectiveSpeedMultiplier(directionalPolicy, isMounted)
      : FORWARD_SPEED_MULTIPLIER
    const baseSpeed = isMounted && this.currentMount
      ? this.currentMount.baseSpeed
      : MOVE_SPEED * berserker.moveSpeedMultiplier
    const effectiveSpeed = isMoving
      ? baseSpeed * speedMultiplier * (this.isSprinting ? SPRINT_MULTIPLIER : 1) * (getT4HeroCombatModifiers(this.heroAssetId ? HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId] : null)?.moveSpeedMultiplier ?? 1)
        * activeWeather().moveSpeedMultiplier * (flyingMount ? 1 : this._terrainSlopeMultiplier(moveDir))
      : 0
    if (this.aiming) {
      if (!isPilum) {
      this.animator.poseBow(this.bowChargeTime / maxChargeTime, this.aimBlend)
      }
    } else if (!this.animator.busy) {
      if (equippedMelee?.combatKind === 'lance') this.animator.poseLanceReady(this.isMounted)
      else if (!isMoving || this.animator.currentAction === 'bowAim') this.animator.poseIdle()
    }

    if (flyingMount?.flight) {
      const steering = this.flightSteering ?? flyingMount.flight
      flyingMount.beginControlledFrame()
      flyingMount.setFlightIntent({ yaw: steering.yaw, pitch: steering.pitch,
        bankInput: Number(Boolean(input.keys['KeyA'])) - Number(Boolean(input.keys['KeyD'])),
        sprint: this.isSprinting, brake: Boolean(input.keys['KeyS']), takeoff: Boolean(input.keys['KeyW']) })
      flyingMount.finishControlledFrame(dt, obstacles)
      // Resolve against this frame's flight pose. Smooth both aim entry and
      // release, and keep only a bounded local turn rather than accumulating it.
      const riderTarget = this.flightRiderAimYaw === null ? 0
        : eagleRiderAimYaw(flyingMount.group.quaternion, this.flightRiderAimYaw)
      const riderDelta = Math.atan2(Math.sin(riderTarget - this.flightRiderYaw), Math.cos(riderTarget - this.flightRiderYaw))
      const riderAlpha = 1 - Math.exp(-(this.flightRiderAimYaw === null ? EAGLE_AIM.releaseRate : 18) * dt)
      this.flightRiderYaw += riderDelta * riderAlpha
      this.flightRiderYaw = Math.atan2(Math.sin(this.flightRiderYaw), Math.cos(this.flightRiderYaw))
      this.syncMountTransform()
    }
    this.animator.setLocomotion(flyingMount ? 0 : effectiveSpeed, this.isMounted, this.isSprinting)

    // Player Berserker attack-rate bonus only speeds up melee attack cadence/animation, never global animator.update
    const isMeleeAttack = this.animator.currentAction === 'swordSlash'
      || this.animator.currentAction === 'axeAttack1H'
      || this.animator.currentAction === 'axeAttack2H'
      || this.animator.currentAction === 'daggerSlash'
      || this.animator.currentAction === 'greatswordSlash'
      || this.animator.currentAction === 'lanceThrust'
      || this.animator.currentAction === 'mountedLance'
    const animDt = isMeleeAttack ? dt * berserker.meleeAttackRateMultiplier : dt
    const animationEvents = this.animator.update(animDt)
    for (const strike of animationEvents.fists) this.pendingFistStrikes.push({
      from: this.group.worldToLocal(strike.from.clone()), to: this.group.worldToLocal(strike.to.clone()),
    })
    if (flyingMount?.eagleVisual) fitStandingRider(this.characterVisualGroup, this.rig, flyingMount.eagleVisual.standingSocket)
    this.weaponSweep.capture(this.getWeaponGripPosition(this.sweepGrip), this.getSwordTipPosition())
    if (!isPilum) this._updateBowPose(maxChargeTime, cameraAimPoint)
    if (animationEvents.hitActiveStarted) this.hitEventPending = true
    if (this.animator.isLanceThrustActive) {
      if (!this.hasPrevLanceTip) {
        this.prevLanceTipPos.copy(this.getSwordTipPosition())
        this.hasPrevLanceTip = true
      }
    } else {
      this.hasPrevLanceTip = false
    }
    if (animationEvents.projectileRelease) {
      if (this.pendingRangedWeapon?.combatKind === 'javelin') {
        this._firePilum(this.pendingArrowTarget, this.pendingArcheryMultiplier, this.pendingRangedWeapon)
        this.pilumProjectileReleased = true
        this.nockedArrowReleased = true
        this.bowVisualDrawRatio = 0
        this.bowPivot.visible = false
        this.rangedAimViewActive = false
      } else {
        this._fireArrow(this.pendingArrowTarget, this.pendingArcheryMultiplier, this.pendingRangedWeapon, this.pendingBowChargeTime)
      }
      if (this.pendingRangedWeapon?.combatKind !== 'javelin') {
        this.nockedArrowReleased = true
        this.bowVisualDrawRatio = 0
        soundManager.playBowRelease(0, true, 0)
      }
    }
    quiverUI.setAiming(this.rangedAimViewActive)
    if (animationEvents.actionCompleted) {
      if (isPilum && this.pilumProjectileReleased) {
        // Recovery has finished: show the next held pilum only when ammo remains.
        this.pilumProjectileReleased = false
        this.pilumReadyAfterThrow = this.arrows > 0
        this.bowPivot.visible = this.pilumReadyAfterThrow
        this.swordPivot.visible = Boolean(equippedMelee) && !this.pilumReadyAfterThrow
        this.rig.animation?.setSwordHandShape?.(!this.pilumReadyAfterThrow && (this.swordPivot.userData.swordAttachmentOwned === true || this.swordPivot.userData.equipmentAttachmentOwned === 'lance'))
      }
      this.isSwinging = false
      this.attackHitProcessed = false
      this.hasPrevLanceTip = false
      if (this.meleeAttackBufferTimer > 0 && !wantsBowAim && equippedMelee?.combatKind === 'lance') {
        this._tryTriggerMeleeAttack(equippedMelee, wantsBowAim)
      }
    }


    if (this.isSprinting) {
      this.stamina = Math.max(0, this.stamina - STAMINA_DRAIN * dt)
    } else if (!this.isSwinging) {
      this.stamina = Math.min(MAX_STAMINA, this.stamina + STAMINA_REGEN * dt)
    }
    staminaBar.setFill(this.staminaRatio)

    if (flyingMount) {
      this.velY = 0
    } else if (this.isMounted && this.currentMount) {
      this.currentMount.beginControlledFrame()
      // Guarding does not change mounted movement or impact eligibility.
      // MountImpact reads this flag for the existing sprint damage multiplier.
      this.currentMount.isSprinting = this.isSprinting
      this.currentMount.addControlledMovement(moveDir, effectiveSpeed, dt)
      
      // Jump (Mount)
      if (input.keys['Space'] && this.currentMount.onGround) {
        this.currentMount.startJump(JUMP_VELOCITY * 1.6)
      }

      this.currentMount.finishControlledFrame(dt, obstacles)
      if (this.groundFallPolicy) this._settleMountedGroundFall(this.currentMount)

      // Rotation: resolve final heading before syncing mount transform
      if (isMoving) {
        const mountAngle = Math.atan2(moveDir.x, moveDir.z)
        this.setMountedHeading(mountAngle)
      } else if (this.aiming || this.isSwinging) {
        this.setMountedHeading(cameraYaw + Math.PI)
      }

      // Sync player to mount (runs after rotation so saddle seat world matrix reflects current frame heading)
      this.syncMountTransform()

      // Reset player velY so when dismounting they don't fall fast
      this.velY = 0

    } else {
      // Normal Player Movement
      this.group.rotation.x = 0
      // External clips own the legs on foot; resetting them here erased the
      // walk/run pose after the mixer had already advanced this frame.
      if (!this.rig.animation) applyCharacterMountedPose(this.rig, false)
      this._alignExternalVisualToMount(false)
      const previousPlayerPosition = this._tmpPreviousPosition.copy(this.group.position)
      this.group.position.addScaledVector(moveDir, effectiveSpeed * dt)
      
      // On foot, movement and facing are independent: S backpedals and A/D strafe
      // while the player keeps the camera/combat heading. Mounted steering keeps
      // its existing movement-vector heading in the branch above.
      if (this.aiming || isMoving || this.isSwinging) {
        this.group.rotation.y = this._characterYaw(cameraYaw + Math.PI)
      }

      // Jump
      if (input.keys['Space'] && this.onGround) {
        this.velY = JUMP_VELOCITY
        this.onGround = false
      }

      // Gravity, heightmap ground, then obstacle sides and walk-surface tops.
      const playerCollision = stepPlayerFootBody(this.group.position, previousPlayerPosition,
        { velocityY: this.velY, onGround: this.onGround }, dt, obstacles, getTerrainHeight, this.playableWorldBound)
      this.velY = playerCollision.velocityY
      this.onGround = playerCollision.onGround

      if (this.groundFallPolicy) {
        const height = this.footGroundFall.observe(this.group.position.y - PLAYER_HALF_HEIGHT, this.onGround)
        if (height !== null) this._applyGroundFall(groundFallDamage(this.maxHp, height, this.groundFallPolicy))
      }
    }
  }

  /** A ridden ground mount that lands from a scene-lethal height injures both bodies by the same ratio. */
  private _settleMountedGroundFall(mount: Mount): void {
    const height = this.mountGroundFall.observe(mount.group.position.y, mount.onGround)
    if (height === null || !this.groundFallPolicy) return
    const ratio = groundFallDamage(1, height, this.groundFallPolicy)
    if (ratio <= 0) return
    // A fatal landing leaves the rider beside the mount on the ground, not at saddle height.
    if (ratio >= 1 || mount.currentHp <= mount.maxHp * ratio || this.currentHp <= this.maxHp * ratio) this.dismountFromMount()
    mount.takeDamage(mount.maxHp * ratio)
    this._applyGroundFall(this.maxHp * ratio)
  }

  private _applyGroundFall(amount: number): void {
    if (amount <= 0 || this.isDead) return
    this.takeFallDamage(amount, this.damageHud ?? { setFill() {} })
  }

  /** Run after the mount animation, before render; keeps the contact on this frame's seat. */
  /** `publish = false` only when the renderer refreshes the scene immediately afterwards. */
  fitMountedSeat(publish = true): void {
    if (!this.currentMount || this.dead) return
    this.currentMount.corgiVisual?.fitRider(this.characterVisualGroup)
    this.currentMount.catVisual?.fitRider(this.characterVisualGroup, publish)
    this.currentMount.snowLeopardVisual?.fitRider(this.characterVisualGroup, publish)
  }

  private _alignExternalVisualToMount(mounted: boolean): void {
    const standing = mounted && Boolean(this.currentMount?.isFlyingMount)
    if (standing && !this.hasStandingVisualBase) {
      this.standingVisualBase.copy(this.characterVisualGroup.position)
      this.hasStandingVisualBase = true
    } else if (!standing && this.hasStandingVisualBase) {
      // Sole alignment may translate every axis; remove that correction once
      // when leaving the eagle, preserving the normal authored visual origin.
      this.characterVisualGroup.position.copy(this.standingVisualBase)
      this.hasStandingVisualBase = false
    }
    if (this.externalPelvisHeight <= 0) return
    this.characterVisualGroup.position.y = -PLAYER_HALF_HEIGHT - (mounted && !this.currentMount?.isFlyingMount ? this.externalPelvisHeight : 0)
  }

  private _characterYaw(desiredForwardYaw: number): number {
    // Browser-validated v2 assets already align with the gameplay heading.
    // Applying the legacy 180-degree procedural-mesh correction makes W move
    // the character butt-first.
    return desiredForwardYaw + (this.usesExternalForwardAdapter ? 0 : Math.PI)
  }

  private _updateBowPose(maxChargeTime = MAX_BOW_CHARGE_TIME, cameraAimPoint?: THREE.Vector3): void {
    if (!this.aiming && this.animator.currentAction !== 'bowRelease') return
    const drawRatio = this.animator.currentAction === 'bowRelease'
      ? this.bowVisualDrawRatio
      : this.bowChargeTime / maxChargeTime
    this.bowVisual?.update(drawRatio, cameraAimPoint, this.arrows > 0 && !this.nockedArrowReleased)
  }

  private _fireArrow(
    cameraAimPoint: THREE.Vector3,
    archeryMultiplier = 1.0,
    equippedRanged?: WeaponData,
    chargeTime = this.bowChargeTime,
  ): void {
    if (this.arrows <= 0) return

    const ammoBeforeLaunch = this.arrows
    this.arrows -= 1

    const maxChargeTime = equippedRanged ? equippedRanged.speedOrCharge : MAX_BOW_CHARGE_TIME
    const speedMin = equippedRanged?.arrowSpeedMin ?? 18
    const speedMax = equippedRanged?.arrowSpeedMax ?? 48
    const dmgMin   = equippedRanged?.damageMin ?? 15
    const dmgMax   = equippedRanged?.damageMax ?? 42

    const chargeRatio = chargeTime / maxChargeTime
    // Flight range grows with speed squared: √ keeps the weather's range share exact.
    const speed  = THREE.MathUtils.lerp(speedMin, speedMax, chargeRatio) * Math.sqrt(activeWeather().rangedRangeMultiplier)
    const baseDamage = THREE.MathUtils.lerp(dmgMin, dmgMax, chargeRatio)
    const damage = applyHeroOutgoingDamage(
      Math.round(baseDamage * archeryMultiplier * getRangedDamageMultiplier(getRangedCombatKind(this.pendingRangedWeapon) ?? 'bow')),
      this.heroAssetId ? HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId] : null,
    )

    const arrowOrigin = this._tmpWorldNock
    const arrowDirection = this._tmpArrowDirection
    this.bowVisual?.writeLaunch(arrowOrigin, arrowDirection, cameraAimPoint)

    if (this.onFireArrow) {
      const accepted = this.onFireArrow({
        origin: arrowOrigin.clone(),
        direction: arrowDirection.clone(),
        speed,
        damage,
        visualKind: 'arrow',
      })
      this.arrows = projectileAmmoAfterLaunch(ammoBeforeLaunch, accepted)
    }
  }

  /** Up- and downhill pace over open terrain; walls, ramps and floors stay flat-speed. */
  private _terrainSlopeMultiplier(moveDir: THREE.Vector3): number {
    const mount = this.isMounted ? this.currentMount : null
    const position = mount ? mount.group.position : this.group.position
    const feetY = mount ? position.y : position.y - PLAYER_HALF_HEIGHT
    const ground = getTerrainHeight(position.x, position.z)
    if (Math.abs(feetY - ground) > SLOPE_GROUND_TOLERANCE) return 1
    const ahead = getTerrainHeight(position.x + moveDir.x * SLOPE_SAMPLE_DISTANCE, position.z + moveDir.z * SLOPE_SAMPLE_DISTANCE)
    return slopeSpeedMultiplier((ahead - ground) / SLOPE_SAMPLE_DISTANCE)
  }

  private _firePilum(cameraAimPoint: THREE.Vector3, archeryMultiplier: number, equippedRanged: WeaponData): void {
    if (this.arrows <= 0) return
    const ammoBeforeLaunch = this.arrows
    this.arrows -= 1
    const origin = this.bowGripPivot.getWorldPosition(this._tmpWorldNock)
    const direction = this._tmpArrowDirection.copy(cameraAimPoint).sub(origin).normalize()
    const rangedKind = getRangedCombatKind(equippedRanged) ?? 'javelin'
    if (this.onFireArrow) {
      const accepted = this.onFireArrow({
        origin: origin.clone(),
        direction: direction.clone(),
        speed: (equippedRanged.arrowSpeedMax ?? 48) * Math.sqrt(activeWeather().rangedRangeMultiplier),
        damage: applyHeroOutgoingDamage(Math.round(equippedRanged.damageMax * archeryMultiplier * getRangedDamageMultiplier(rangedKind)), this.heroAssetId ? HERO_COMBAT_PROFILE_BY_ASSET[this.heroAssetId] : null),
        visualKind: 'pilum',
      })
      this.arrows = projectileAmmoAfterLaunch(ammoBeforeLaunch, accepted)
    }
  }

}
