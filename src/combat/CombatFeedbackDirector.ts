/**
 * CombatFeedbackDirector.ts
 * One presentation owner per scene for settled combat events: impact particles,
 * tiered damage numbers and words, the hit marker and hurt flash, positional
 * shield / parry / cry / mount / structure sounds, the player's headshot and kill
 * confirms, axe chops, the player's footsteps, the distant-battle bed, the player's swing whoosh, the low-HP heartbeat and the
 * dynamic music state. Game and TownScene each build one and feed it every event once.
 *
 * Like CombatFeelDirector it only reads events; damage, HP and attribution are settled.
 */
import * as THREE from 'three'
import type { CombatEvent } from './CombatAttribution'
import type { CombatAction } from '../world/CharacterCombatAnimator'
import type { CombatSoundscape } from '../audio/CombatSoundscape'
import type { CombatCue, FootstepSurface } from './CombatFeedback'
import type { DamageNumbers } from '../ui/DamageNumbers'
import { HitImpactEffects } from '../rendering/HitImpactEffects'
import { BodyReactions, deathTurnYaw, staggerLean } from './BodyReactions'
import { EmbeddedArrows, embedAnchorFor, embedRootFor, type EmbedTarget, type EmbeddedProjectileKind } from '../rendering/EmbeddedArrows'
import { ArrowProjectile, PROJECTILE_TIP_LOCAL_Z } from '../world/ArrowProjectile'
import type { CombatContact } from './ShieldBlocking'
import { SoundManager } from '../audio/SoundManager'
import { CHARACTER_LOD_DISTANCES } from '../world/CharacterLODPolicy'
import { CombatHitFeedbackUI } from '../ui/CombatHitFeedbackUI'
import {
  AMBIENCE_RADIUS, CONFIRM_CUES, ambienceLevelFor, ambienceWeightFor, combatCuesFor, cryFor, decayAmbienceEnergy, FOOTSTEP_SPRINT_SPEED, footstepInterval, meleeChopFor, impactDetailForLod, impactsFor, structureImpactsFor, isDynamicMusicEnabled, LOW_HP_HEARTBEAT_RATIO, musicIntensityFor, playerFeedbackFor,
} from './CombatFeedback'
import { PLAYER_ACTOR_ID, isCombatFeelEnabled } from '../camera/CombatFeel'
import { PARRY_STUN_SECONDS } from './ReactiveGuard'
import { FinalBlowSlowMotion } from '../camera/FinalBlowSlowMotion'

/** Chest height above the feet where body hits land, on foot and mounted. */
const CHEST_HEIGHT = 1.25
const MOUNTED_CHEST_HEIGHT = 2.1

export interface CombatFeedbackSceneHooks {
  /** Feet position of an actor or target id, written into `out`; false when unknown. */
  locate(id: string, out: THREE.Vector3): boolean
  /** Whether the located body is mounted (lifts the impact point). */
  isMounted?(id: string): boolean
  /** Current render LOD of an NPC or mount target; undefined falls back to camera distance. */
  lodOf?(id: string): number | undefined
  damageNumbers: DamageNumbers
  /** SoundManager's soundscape, or null where audio is unavailable. */
  soundscape(): CombatSoundscape | null
  /** A humanoid that leans from blows and turns its death fall away from the killer. */
  reactiveBody?(id: string): ReactiveBody | undefined
  /** The local player, whose swing a perfect parry can break. */
  parryablePlayer?(): ParryStunnable | undefined
}

/** An attacker whose swing a perfect parry breaks. */
export interface ParryStunnable { applyParryStun(seconds: number): void }

export interface ReactiveBody extends Partial<ParryStunnable> {
  readonly reactionVisual: THREE.Object3D
  readonly canStagger: boolean
  deathFallHeading(): number | undefined
}

export interface CombatFeedbackFrame {
  camera: THREE.Camera
  /** Camera facing as atan2(dx, dz). */
  viewHeading: number
  playerHpRatio: number
  playerDead: boolean
  playerAction: CombatAction
  /** Living hostiles within MUSIC_ENEMY_RADIUS of the player. */
  nearbyHostiles: number
  /** False in menus, spectating or while the scene is paused. */
  playing: boolean
  /** The local player's feet and the ground under them; omit where there are no footsteps. */
  footing?: PlayerFooting
}

export interface PlayerFooting {
  /** Feet position; the director measures ground speed from its frame-to-frame change. */
  position: THREE.Vector3
  /** Walking on the player's own feet: not mounted, dead or held. */
  onFoot: boolean
  surface: FootstepSurface
}

const SWING_ACTIONS: ReadonlySet<CombatAction> = new Set(['daggerSlash', 'swordSlash', 'axeAttack1H', 'axeAttack2H', 'greatswordSlash', 'lanceThrust', 'mountedLance', 'punchCombo', 'punchRight'])
const HEAVY_SWINGS: ReadonlySet<CombatAction> = new Set(['axeAttack2H', 'greatswordSlash', 'mountedLance'])

export class CombatFeedbackDirector {
  readonly effects: HitImpactEffects
  readonly embedded: EmbeddedArrows
  readonly bodies = new BodyReactions()
  readonly ui = new CombatHitFeedbackUI()
  private readonly targetPos = new THREE.Vector3()
  private readonly sourcePos = new THREE.Vector3()
  private readonly point = new THREE.Vector3()
  private readonly away = new THREE.Vector3()
  private readonly cameraPos = new THREE.Vector3()
  private lastCamera: THREE.Camera | null = null
  private lastAction: CombatAction = 'idle'
  private secondsSincePlayerCombat = Infinity
  private lastNearbyHostiles = Infinity
  private disposed = false
  /** Decaying count of recent clashes in earshot; drives the distant-battle bed. */
  private ambienceEnergy = 0
  private readonly lastFeet = new THREE.Vector3()
  private haveLastFeet = false
  private untilNextStep = 0
  /** Slow-motion beat on the kill that clears the fight around the player. */
  readonly finalBlow = new FinalBlowSlowMotion()

  /** Real frame step → simulation step for an offline scene loop. */
  simulationDt(realDt: number): number { return this.finalBlow.advance(realDt) }

  constructor(scene: THREE.Scene, private readonly hooks: CombatFeedbackSceneHooks) {
    this.effects = new HitImpactEffects(scene)
    this.embedded = new EmbeddedArrows(scene, ArrowProjectile.getSharedVisuals().parts, PROJECTILE_TIP_LOCAL_Z)
  }

  /**
   * Gameplay consequence of a perfect parry, settled here because every scene already resolves
   * actor ids for this director: the attacker's swing is cancelled and its next attack waits.
   */
  private breakParriedAttacker(event: Extract<CombatEvent, { type: 'hit_blocked' }>, haveTarget: boolean, haveSource: boolean): void {
    const sourceId = event.source.actorId
    if (sourceId === PLAYER_ACTOR_ID) { this.hooks.parryablePlayer?.()?.applyParryStun(PARRY_STUN_SECONDS); return }
    const body = this.hooks.reactiveBody?.(sourceId)
    body?.applyParryStun?.(PARRY_STUN_SECONDS)
    // The attacker reels back from the shield it struck.
    if (body?.canStagger && haveTarget && haveSource) {
      this.bodies.stagger(body.reactionVisual, this.sourcePos.x - this.targetPos.x, this.sourcePos.z - this.targetPos.z, staggerLean(80), () => body.canStagger)
    }
  }

  /** Directional lean on a body hit; at death, turn the fall away from the killer. Reads targetPos / sourcePos. */
  private reactBody(event: CombatEvent): void {
    if (event.type !== 'damage_applied' && event.type !== 'actor_killed') return
    if (event.type === 'damage_applied' && (event.appliedDamage <= 0 || event.method === 'fall' || event.contactKind === 'shield' || event.contactKind === 'mount')) return
    const body = this.hooks.reactiveBody?.(event.target.targetId)
    if (!body) return
    if (event.type === 'actor_killed') {
      const fall = body.deathFallHeading()
      if (fall !== undefined) this.bodies.turn(body.reactionVisual, deathTurnYaw(fall, this.sourcePos, this.targetPos))
      return
    }
    if (!body.canStagger) return
    this.bodies.stagger(body.reactionVisual, this.targetPos.x - this.sourcePos.x, this.targetPos.z - this.sourcePos.z,
      staggerLean(event.appliedDamage), () => body.canStagger)
  }

  /**
   * A projectile struck a shield, body or mount: leave it stuck there. Called by the scene's
   * projectile loop with the contact it resolved; LOD2 targets get none.
   */
  embedProjectile(
    projectile: { readonly kind: EmbeddedProjectileKind; readonly mesh: THREE.Object3D },
    target: EmbedTarget & { readonly currentLod?: number },
    contact: Pick<CombatContact, 'kind' | 'mount'>,
    point: THREE.Vector3,
  ): void {
    if (this.disposed) return
    const lod = contact.kind === 'mount' && contact.mount ? contact.mount.currentLod : target.currentLod ?? 0
    if (impactDetailForLod(lod) === 'none') return
    this.embedded.embed(projectile.kind, embedAnchorFor(target, contact, point), embedRootFor(target, contact), point, projectile.mesh.quaternion, contact.kind === 'shield')
  }

  readonly handle = (event: CombatEvent): void => {
    if (this.disposed) return
    const playerSide = event.source.actorId === PLAYER_ACTOR_ID || event.target.targetId === PLAYER_ACTOR_ID
    if (playerSide) this.secondsSincePlayerCombat = 0
    const targetId = event.target.targetId
    const haveTarget = this.hooks.locate(targetId, this.targetPos)
    const haveSource = this.hooks.locate(event.source.actorId, this.sourcePos)

    if (event.type === 'hit_blocked' && event.parried) this.breakParriedAttacker(event, haveTarget, haveSource)
    // The victim was still counted last frame, so one remaining hostile means this kill cleared the fight.
    const finalBlow = event.type === 'actor_killed' && event.source.actorId === PLAYER_ACTOR_ID && event.target.targetType === 'npc'
      && this.lastNearbyHostiles <= 1 && isCombatFeelEnabled()
    if (finalBlow) this.finalBlow.trigger()

    // The player's own confirms do not fade with the target's distance: a far headshot still rings.
    const cues = combatCuesFor(event)
    if (cues.length > 0) {
      const confirmSound = this.hooks.soundscape()
      if (confirmSound) for (const cue of cues) if (CONFIRM_CUES.has(cue)) this.playConfirm(confirmSound, cue, finalBlow)
    }

    const feedback = playerFeedbackFor(event)
    if (feedback) {
      if (feedback.marker) this.ui.showMarker(feedback.marker)
      if (feedback.numberStyle && event.type === 'damage_applied') this.hooks.damageNumbers.prepareStyle(event.appliedDamage, feedback.numberStyle)
      if (feedback.label && haveTarget) {
        const variant = feedback.marker === 'kill' ? (event.type === 'structure_destroyed' ? 'destroyed' : 'kill')
          : event.type === 'damage_applied' && event.headshot ? 'headshot' : 'blocked'
        this.hooks.damageNumbers.spawnLabel(feedback.label, this.targetPos, variant)
      }
      if (feedback.hurt) {
        const from = feedback.hurt.fromActorId
        const yaw = from && haveSource && haveTarget
          ? Math.atan2(this.sourcePos.x - this.targetPos.x, this.sourcePos.z - this.targetPos.z)
          : undefined
        this.ui.showHurt(feedback.hurt.strength, yaw)
      }
    }

    if (!haveTarget) return
    const weight = ambienceWeightFor(event)
    if (weight > 0 && this.lastCamera && this.cameraPos.setFromMatrixPosition(this.lastCamera.matrixWorld).distanceTo(this.targetPos) < AMBIENCE_RADIUS) {
      this.ambienceEnergy += weight
    }
    if (haveSource) this.reactBody(event)
    // Detail follows the target's LOD: LOD2 bodies are small and coarse, so far fights are neither drawn nor heard.
    const lod = targetId === PLAYER_ACTOR_ID ? 0 : this.hooks.lodOf?.(targetId) ?? this.distanceLod()
    const detail = impactDetailForLod(lod)
    if (detail === 'none') return

    // Particles fly from the attacker through the target.
    if (haveSource) this.away.set(this.targetPos.x - this.sourcePos.x, 0, this.targetPos.z - this.sourcePos.z)
    else this.away.set(0, 0, 0)
    if (this.away.lengthSq() > 1e-6) this.away.normalize()
    const chest = this.hooks.isMounted?.(targetId) ? MOUNTED_CHEST_HEIGHT : CHEST_HEIGHT
    for (const impact of impactsFor(event)) {
      if (impact.atFeet) this.point.copy(this.targetPos)
      else this.point.copy(this.targetPos).addScaledVector(this.away, -0.3).setY(this.targetPos.y + chest)
      this.effects.spawn(impact.kind, this.point, this.targetPos.y, this.away, impact.strength, detail === 'reduced')
    }

    const sound = this.hooks.soundscape()
    if (!sound || !SoundManager.isAudibleAtLod(lod)) return
    if (event.type === 'hit_blocked') sound.playShieldBlock(this.targetPos.x, this.targetPos.z, event.blockedImpact / 60)
    const cry = cryFor(event)
    // The player does not hear their own pain cry; a hurt flash already tells them.
    if (cry && targetId !== PLAYER_ACTOR_ID) sound.playCry(cry.cry, cry.voice, this.targetPos.x, this.targetPos.z)
    if (meleeChopFor(event)) sound.playChop(this.targetPos.x, this.targetPos.z)
    for (const cue of cues) {
      if (!CONFIRM_CUES.has(cue)) this.playAt(sound, cue, this.targetPos, event.type === 'structure_damaged' ? event.appliedDamage : 0, event.target.mountKind === 'horse')
    }
  }

  private playConfirm(sound: CombatSoundscape, cue: CombatCue, finalBlow: boolean): void {
    if (cue === 'headshot') sound.playHeadshot()
    else if (cue === 'kill') sound.playKillConfirm(finalBlow)
  }

  /** A positional cue at a world point; `damage` scales structure knocks, `horse` picks a horse's own cries. */
  private playAt(sound: CombatSoundscape, cue: CombatCue, at: THREE.Vector3, damage: number, horse = false): void {
    switch (cue) {
      case 'parry': sound.playParry(at.x, at.z); break
      case 'mountPain': sound.playMountPain(at.x, at.z, horse); break
      case 'mountFall': sound.playMountFall(at.x, at.z, horse); break
      case 'structureHit': sound.playStructureHit(at.x, at.z, 0.3 + damage / 120); break
      case 'structureCollapse': sound.playStructureCollapse(at.x, at.z); break
    }
  }

  /**
   * A structure hit whose event does not reach `handle` (Town buildings struck during an assault
   * report straight to the defense record). `point` is the contact; `base` the structure's ground point.
   */
  structureImpact(point: THREE.Vector3, base: THREE.Vector3, appliedDamage: number, destroyed: boolean): void {
    if (this.disposed) return
    const detail = impactDetailForLod(this.distanceLod(point))
    if (detail === 'none') return
    this.away.set(0, 0, 0)
    for (const impact of structureImpactsFor(appliedDamage, destroyed)) {
      this.point.copy(impact.atFeet ? base : point)
      this.effects.spawn(impact.kind, this.point, base.y, this.away, impact.strength, detail === 'reduced')
    }
    const sound = this.hooks.soundscape()
    if (!sound) return
    if (destroyed) this.playAt(sound, 'structureCollapse', base, 0)
    else if (appliedDamage > 0) this.playAt(sound, 'structureHit', point, appliedDamage)
  }

  /** Structures, training dummies and unknown targets use the character LOD distances from the camera. */
  private distanceLod(at: THREE.Vector3 = this.targetPos): number {
    if (!this.lastCamera) return 0
    const distance = this.cameraPos.setFromMatrixPosition(this.lastCamera.matrixWorld).distanceTo(at)
    return distance < CHARACTER_LOD_DISTANCES[1] ? 0 : distance < CHARACTER_LOD_DISTANCES[2] ? 1 : 2
  }

  update(dt: number, frame: CombatFeedbackFrame): void {
    if (this.disposed) return
    this.lastCamera = frame.camera
    this.secondsSincePlayerCombat += dt
    this.effects.update(dt)
    this.embedded.update(dt)
    this.bodies.update(dt)
    const lowHealth = frame.playing && !frame.playerDead && frame.playerHpRatio > 0 && frame.playerHpRatio < LOW_HP_HEARTBEAT_RATIO
    this.ui.update(dt, frame.viewHeading, lowHealth)
    this.lastNearbyHostiles = frame.playing ? frame.nearbyHostiles : Infinity

    const sound = this.hooks.soundscape()
    if (!sound) return
    this.cameraPos.setFromMatrixPosition(frame.camera.matrixWorld)
    sound.setListener(this.cameraPos.x, this.cameraPos.z, frame.viewHeading)
    if (frame.playerAction !== this.lastAction && SWING_ACTIONS.has(frame.playerAction) && frame.playing) {
      sound.playWhoosh(HEAVY_SWINGS.has(frame.playerAction))
    }
    this.lastAction = frame.playerAction
    this.ambienceEnergy = decayAmbienceEnergy(this.ambienceEnergy, dt)
    sound.setAmbience(frame.playing ? ambienceLevelFor(this.ambienceEnergy) : 0)
    this.stepFeet(sound, dt, frame)
    sound.setHeartbeat(lowHealth)
    sound.setMusicEnabled(frame.playing && isDynamicMusicEnabled())
    sound.setMusicIntensity(frame.playerDead ? 'calm' : musicIntensityFor(frame.nearbyHostiles, this.secondsSincePlayerCombat))
    sound.update()
  }

  /** Footfalls paced by the player's ground speed; the first step lands as soon as they set off. */
  private stepFeet(sound: CombatSoundscape, dt: number, frame: CombatFeedbackFrame): void {
    const footing = frame.footing
    if (!footing || !frame.playing || frame.playerDead || !footing.onFoot || dt <= 0) {
      this.haveLastFeet = false
      return
    }
    const speed = this.haveLastFeet
      ? Math.hypot(footing.position.x - this.lastFeet.x, footing.position.z - this.lastFeet.z) / dt : 0
    this.lastFeet.copy(footing.position)
    this.haveLastFeet = true
    const interval = footstepInterval(speed)
    if (interval === null) {
      this.untilNextStep = 0
      return
    }
    this.untilNextStep -= dt
    if (this.untilNextStep > 0) return
    this.untilNextStep = interval
    sound.playFootstep(footing.surface, Math.min(1, speed / FOOTSTEP_SPRINT_SPEED))
  }

  /** Scene reset: drop particles and screen overlays. */
  clear(): void {
    this.ambienceEnergy = 0
    this.haveLastFeet = false
    this.finalBlow.clear()
    this.effects.clear()
    this.embedded.clear()
    this.bodies.clear()
    this.ui.clear()
    this.secondsSincePlayerCombat = Infinity
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.effects.dispose()
    this.embedded.dispose()
    this.bodies.clear()
    this.ui.dispose()
    this.hooks.soundscape()?.stop()
  }
}
