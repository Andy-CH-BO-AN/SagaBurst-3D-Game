/**
 * ArenaCombatPresentation.ts
 * The Game/TownScene combat presentation (hit feel + feedback) for the two arena hosts, so trials,
 * prison break and the duel arena share one wiring. Presentation only: it reads settled CombatEvents.
 */
import * as THREE from 'three'
import type { CombatEvent } from '../combat/CombatAttribution'
import { CombatFeelDirector, PLAYER_ACTOR_ID } from '../camera/CombatFeel'
import { CombatFeedbackDirector } from '../combat/CombatFeedbackDirector'
import { MUSIC_ENEMY_RADIUS, footingSurface, type FootstepSurface } from '../combat/CombatFeedback'
import type { PlayerFooting } from '../combat/CombatFeedbackDirector'
import { getTerrainHeight } from '../world/Terrain'
import type { DamageNumbers } from '../ui/DamageNumbers'
import type { SoundManager } from '../audio/SoundManager'
import type { Player } from '../player/Player'
import { PLAYER_FOOT_OFFSET } from '../player/PlayerFootBody'
import { NPC } from '../world/NPC'
import { Mount } from '../world/Mount'
import { isPlayerHostileNpc } from '../world/HostileNpcGrid'

export interface ArenaCombatPresentationHost {
  readonly scene: THREE.Scene
  readonly camera: THREE.Camera
  readonly damageNumbers: DamageNumbers
  readonly sound: SoundManager
  player(): Player
  /** Camera yaw of the follow camera (orbit.cameraYaw); the view heading is yaw + PI. */
  cameraYaw(): number
  addTrauma(amount: number): void
  /** False in menus, panels or while spectating. */
  playing(): boolean
  /** The venue floor the player walks on. */
  readonly footingGround: FootstepSurface
}

export class ArenaCombatPresentation {
  readonly feedback: CombatFeedbackDirector
  private readonly feel: CombatFeelDirector
  private readonly npcs = new Map<string, NPC>()
  private npcsFresh = false
  private readonly mounts = new Map<string, Mount>()
  private mountsFresh = false
  private hostileTimer = 0
  private hostiles = 0
  private readonly footing: PlayerFooting = { position: new THREE.Vector3(), onFoot: false, surface: 'sand' }

  constructor(private readonly host: ArenaCombatPresentationHost) {
    this.feel = new CombatFeelDirector({
      addTrauma: amount => host.addTrauma(amount),
      holdActor: (actorId, seconds) => this.holdActor(actorId, seconds),
      nudgeTarget: () => {},
    })
    this.feedback = new CombatFeedbackDirector(host.scene, {
      locate: (id, out) => this.locate(id, out),
      isMounted: id => id === PLAYER_ACTOR_ID ? host.player().isMounted : this.npc(id)?.isMounted ?? false,
      lodOf: id => id.startsWith('mount:') ? this.mount(id)?.currentLod : this.npc(id)?.currentLod,
      damageNumbers: host.damageNumbers,
      soundscape: () => host.sound.combatSoundscape ?? null,
      reactiveBody: id => this.npc(id),
      parryablePlayer: () => host.player(),
    })
  }

  /** Feed every settled combat event exactly once (subscribe this to the scene's event stream). */
  readonly handle = (event: CombatEvent): void => {
    this.feel.handle(event)
    this.feedback.handle(event)
  }

  private sceneNpcs(): NPC[] {
    const scene = this.host.scene
    return NPC.live.collect(npc => {
      if (!npc.group.visible) return false
      for (let node: THREE.Object3D | null = npc.group; node; node = node.parent) if (node === scene) return true
      return false
    })
  }

  private npc(id: string): NPC | undefined {
    if (!this.npcsFresh) {
      this.npcs.clear()
      for (const npc of this.sceneNpcs()) this.npcs.set(npc.combatantId, npc)
      this.npcsFresh = true
    }
    return this.npcs.get(id)
  }

  private mount(id: string): Mount | undefined {
    if (!this.mountsFresh) {
      this.mounts.clear()
      for (const mount of Mount.live.collect(candidate => !candidate.disposed)) this.mounts.set(`mount:${mount.group.uuid}`, mount)
      this.mountsFresh = true
    }
    return this.mounts.get(id)
  }

  private holdActor(actorId: string, seconds: number): void {
    if (actorId === PLAYER_ACTOR_ID) this.host.player().holdForImpact(seconds)
    else this.npc(actorId)?.holdForImpact(seconds)
  }

  private locate(id: string, out: THREE.Vector3): boolean {
    const player = this.host.player()
    if (id === PLAYER_ACTOR_ID) {
      const mount = player.isMounted ? player.currentMount : null
      if (mount && !mount.isFlyingMount) out.copy(mount.group.position)
      else out.copy(player.position).setY(player.position.y - PLAYER_FOOT_OFFSET)
      return true
    }
    if (id.startsWith('mount:')) {
      const mount = this.mount(id)
      if (!mount) return false
      out.copy(mount.group.position)
      return true
    }
    const npc = this.npc(id)
    if (!npc) return false
    out.copy(npc.combatPosition)
    return true
  }

  /** Once per frame, after combat for the frame has settled. */
  update(dt: number): void {
    this.npcsFresh = false
    this.mountsFresh = false
    const player = this.host.player()
    this.hostileTimer -= dt
    if (this.hostileTimer <= 0) {
      this.hostileTimer = 0.5
      const origin = player.combatPosition
      let count = 0
      for (const npc of this.sceneNpcs()) {
        if (!npc.dead && isPlayerHostileNpc(npc) && npc.combatPosition.distanceToSquared(origin) < MUSIC_ENEMY_RADIUS * MUSIC_ENEMY_RADIUS) count++
      }
      this.hostiles = count
    }
    this.feedback.update(dt, {
      camera: this.host.camera,
      viewHeading: this.host.cameraYaw() + Math.PI,
      playerHpRatio: player.hpRatio,
      playerDead: player.dead,
      playerAction: player.combatAnimationAction,
      nearbyHostiles: this.hostiles,
      playing: this.host.playing() && !player.spectatorOnly,
      footing: this.footingOf(player),
    })
  }

  private footingOf(player: Player): PlayerFooting {
    const feet = this.footing.position.copy(player.position).setY(player.position.y - PLAYER_FOOT_OFFSET)
    this.footing.onFoot = !player.isMounted && !player.dead
    this.footing.surface = footingSurface(this.host.footingGround, feet.y, getTerrainHeight(feet.x, feet.z))
    return this.footing
  }

  /** Scene reset: drop particles and overlays. */
  clear(): void { this.feedback.clear() }

  dispose(): void { this.feedback.dispose() }
}
