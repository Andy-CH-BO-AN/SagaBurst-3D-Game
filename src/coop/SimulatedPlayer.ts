/**
 * The single player of a Worker battle lives in the Worker: its movement, swings, guard, shots and wounds
 * run in the same step, on the same clock, as every soldier's. The page only sends what the player presses
 * and plays the Worker's steps back, so nobody on screen is ever ahead of anybody else.
 *
 * Playback feeds the Worker's own recorded input through the page's `Player.update`, which gives the body
 * its ordinary animation, sounds and HUD; where it stands and what it has left always come from the Worker.
 */
import * as THREE from 'three'
import type { DamageNumbers } from '../ui/DamageNumbers'
import type { SoundManager } from '../audio/SoundManager'
import type { CombatEvent } from '../combat/CombatAttribution'
import { IDLE_ACTIONS, type PlayerActions, type PlayerInput } from '../player/PlayerInput'
import { SHIELD_BASH_KEY } from '../combat/ShieldBash'
import type { Player } from '../player/Player'
import type { HandState, InventoryManager } from '../rpg/InventoryManager'
import type { EagleFlightSnapshot } from '../movement/EagleFlightController'
import type { FallingRiderSnapshot } from '../movement/FallingRider'
import type { CombatAction } from '../world/CharacterCombatAnimator'
import type { Mount } from '../world/Mount'
import { angleDelta } from './CoopProtocol'
import type { CoopSession } from './CoopLink'

type Vec3 = [x: number, y: number, z: number]
type BodyInput = Parameters<Player['update']>[1]

/** Page → Worker, every drawn frame. */
interface PlayerControls {
  actions: PlayerActions
  yaw: number
  pitch: number
  aim: Vec3
  /** False while a menu has the player: the body stands and its attacks are dropped. */
  active: boolean
  /** The page dropped the action under way (a command menu took the mouse). */
  cancel?: boolean
  steering?: { yaw: number; pitch: number }
  riderYaw?: number
  /** Only when the page's player changed them, and never before the Worker's own arrived. */
  hands?: HandState
  /** Once: the page now holds the Worker's hands. */
  handsSynced?: true
}

/** Worker → page, every simulation step. */
interface PlayerStep {
  dt: number
  actions: PlayerActions
  yaw: number
  aim: Vec3
  ready: boolean
  cancel?: boolean
  steering?: { yaw: number; pitch: number }
  riderYaw?: number
  position: Vec3
  facing: number
  action: CombatAction
  hp: number
  maxHp: number
  stamina: number
  arrows: number
  dead: boolean
  shield: Readonly<Record<string, number>>
  guardBroken: number
  parryStun: number
  fall?: FallingRiderSnapshot
  mount?: { id: number; position: Vec3; rotation: Vec3; hp: number; armor: number; flight?: EagleFlightSnapshot }
  /** What E would do now. */
  prompt?: string
  /** The Worker's hands: on every step until the page has them, then when they change. */
  hands?: HandState
}

/** What the page's player reached for; a scene whose E does one thing sends nothing more. */
export type PlayerInteraction =
  | { ride: number | null }
  | { pickUp: string; x: number; z: number }

/** Input of one step, in the shape `Player.update` reads. Unread edges stay, exactly as on `PlayerInput`. */
export class SteppedInput {
  readonly keys: Record<string, boolean> = {}
  isLeftMouseDown = false
  isRightMouseDown = false
  private click = false
  private release = false
  private bash = false

  set(actions: PlayerActions): void {
    for (const key of Object.keys(this.keys)) if (!actions.held.includes(key)) delete this.keys[key]
    for (const key of actions.held) this.keys[key] = true
    this.isLeftMouseDown = actions.left
    this.isRightMouseDown = actions.right
    this.click ||= actions.click
    this.release ||= actions.release
    this.bash ||= actions.bash
  }
  consumeLeftClick(): boolean { const value = this.click; this.click = false; return value }
  consumeLeftClickRelease(): boolean { const value = this.release; this.release = false; return value }
  consumeKeyPress(code: string): boolean {
    if (code !== SHIELD_BASH_KEY) return false
    const value = this.bash
    this.bash = false
    return value
  }
}

/** Several frames of input can arrive between two steps: a tap that came and went still counts once. */
export function mergeActions(earlier: PlayerActions | null, next: PlayerActions): PlayerActions {
  if (!earlier) return next
  return {
    held: [...new Set([...earlier.held, ...next.held])],
    left: next.left, right: next.right,
    click: earlier.click || next.click, release: earlier.release || next.release, bash: earlier.bash || next.bash,
  }
}

const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z]

export interface SimulatedPlayerHostPort {
  player(): Player
  inventory(): InventoryManager
  mountId(mount: Mount): number
  setView(yaw: number, pitch: number): void
  prompt?(): string | undefined
  interact(what: PlayerInteraction | undefined): void
}

export interface PlayerStepInput { input: BodyInput; yaw: number; aim: THREE.Vector3; active: boolean }

/** Worker side: the scene's own player, driven by the page's input. */
export class SimulatedPlayerHost {
  private readonly input = new SteppedInput()
  private readonly aim = new THREE.Vector3()
  private latest: PlayerControls | null = null
  /** Everything pressed since the last step, then only what is still held. */
  private pressed: PlayerActions | null = null
  private cancel = false
  private readonly interactions: Array<PlayerInteraction | undefined> = []
  /** The page entered with whatever its own copy held; the Worker's mission start is the truth until the page has it. */
  private handsSynced = false
  private handsKey = ''
  private step: Pick<PlayerStep, 'dt' | 'actions' | 'yaw' | 'ready' | 'cancel' | 'steering' | 'riderYaw'> & { aim: Vec3 } | null = null
  private readonly unsubscribe: Array<() => void>

  constructor(private readonly port: SimulatedPlayerHostPort, private readonly link: CoopSession) {
    this.unsubscribe = [
      link.on('playerControls', message => {
        const controls = message.c as PlayerControls
        this.pressed = mergeActions(this.pressed, controls.actions)
        this.cancel ||= controls.cancel === true
        if (controls.handsSynced) this.handsSynced = true
        if (controls.hands) {
          this.port.inventory().adoptHandState(controls.hands)
          this.handsKey = JSON.stringify(controls.hands)
        }
        this.latest = controls
      }),
      link.on('playerInteract', message => { this.interactions.push(message.what as PlayerInteraction | undefined) }),
    ]
  }

  /** Call right before `Player.update`, whose input it returns. `ready`: the scene lets the player fight now. */
  begin(dt: number, ready: boolean): PlayerStepInput {
    const player = this.port.player(), controls = this.latest
    for (const what of this.interactions.splice(0)) if (!player.dead) this.port.interact(what)
    const actions = this.pressed ?? IDLE_ACTIONS
    this.pressed = controls && { ...controls.actions, click: false, release: false, bash: false }
    const yaw = controls?.yaw ?? player.facingYaw + Math.PI
    if (controls) this.port.setView(controls.yaw, controls.pitch)
    if (controls) this.aim.set(...controls.aim)
    else this.aim.copy(player.position).add(new THREE.Vector3(Math.sin(player.facingYaw), 0, Math.cos(player.facingYaw)).multiplyScalar(60))
    const active = ready && controls?.active === true
    this.step = { dt, actions, yaw, aim: vec(this.aim), ready: active, ...(this.cancel ? { cancel: true } : {}),
      steering: controls?.steering, riderYaw: controls?.riderYaw }
    this.cancel = false
    applyStepInput(player, this.input, this.step)
    return { input: this.input, yaw, aim: this.aim, active }
  }

  /** Call once the whole step is settled: hits, pushes and deaths included. */
  end(): void {
    const player = this.port.player(), mount = player.isMounted ? player.currentMount : null
    const hands = this.port.inventory().handState, handsKey = JSON.stringify(hands)
    const sendHands = !this.handsSynced || handsKey !== this.handsKey
    this.handsKey = handsKey
    const step: PlayerStep = {
      ...(this.step ?? { dt: 0, actions: IDLE_ACTIONS as PlayerActions, yaw: this.latest?.yaw ?? 0, aim: vec(this.aim), ready: false }),
      position: vec(player.position), facing: player.facingYaw, action: player.combatAnimationAction,
      hp: player.hp, maxHp: player.maxHp, stamina: player.staminaValue, arrows: player.arrowCount, dead: player.dead,
      shield: player.shield.captureDurability(), guardBroken: player.guardBrokenSeconds, parryStun: player.parryStunSeconds,
      ...(player.isFalling ? { fall: player.fallSnapshot } : {}),
      ...(mount ? { mount: { id: this.port.mountId(mount), position: vec(mount.group.position),
        rotation: [mount.group.rotation.x, mount.group.rotation.y, mount.group.rotation.z] as Vec3,
        hp: mount.currentHp, armor: mount.armorImpactRemaining, ...(mount.flight ? { flight: mount.flight.snapshot() } : {}) } } : {}),
      prompt: this.port.prompt?.(),
      ...(sendHands ? { hands } : {}),
    }
    this.step = null
    this.link.send({ t: 'playerStep', s: step })
  }

  dispose(): void { for (const off of this.unsubscribe) off() }
}

function applyStepInput(player: Player, input: SteppedInput, step: Pick<PlayerStep, 'actions' | 'cancel' | 'steering' | 'riderYaw'>): void {
  if (step.cancel) player.clearTownAction()
  input.set(step.actions)
  if (!player.currentMount?.isFlyingMount) return
  if (step.steering) player.setFlightSteering(step.steering)
  player.setFlightRiderAim(step.riderYaw ?? null)
}

export interface SimulatedPlayerViewPort {
  player(): Player
  inventory(): InventoryManager
  mirrorMount(id: number): Mount | null
  /** The scene's ordinary `Player.update` call. */
  update(dt: number, step: PlayerStepInput): void
  hpBar: Parameters<Player['adoptHp']>[2]
  staminaBar: { setFill(ratio: number): void }
  onArrows(count: number): void
  onMounted?(mount: Mount): void
  onDismounted?(mount: Mount): void
  /** How far behind the Worker's present the soldiers on screen are, in Worker seconds: the player keeps pace with them. */
  presentationLag?(): number | undefined
}

const TELEPORT_DISTANCE = 8
/** Unplayed steps on hand just after one arrives: the part above one hides a late arrival. */
const BUFFERED_STEPS = 1.35
/** A hidden page stops drawing while the Worker goes on; it joins again at the present. */
const MAX_BACKLOG_STEPS = 30

/** Page side: sends the input and shows the Worker's player. */
export class SimulatedPlayerView {
  prompt: string | undefined
  private readonly input = new SteppedInput()
  private readonly aim = new THREE.Vector3()
  private readonly queue: PlayerStep[] = []
  /** Unplayed seconds of the step being played; null between steps. */
  private remaining: number | null = null
  private lastArrival = 0
  /** Running averages of what a step covers and how long it takes to come: their ratio is the Worker's pace. */
  private stepSeconds = .05
  private arrivalSeconds = .05
  private cancel = false
  /** Null until the Worker's hands arrive: until then the page's own copy says nothing about the mission's start. */
  private sentHands: string | null = null
  private handsSynced = false
  /** Drawn frames, and those with no step left to play (the body stood still): for tuning. */
  private frames = 0
  private starved = 0
  private readonly from = new THREE.Vector3()
  private readonly to = new THREE.Vector3()
  private readonly fromRotation = new THREE.Vector3()
  private fromFacing = 0
  private readonly unsubscribe: Array<() => void>

  constructor(private readonly port: SimulatedPlayerViewPort, private readonly link: CoopSession) {
    if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { simulatedPlayerView?: SimulatedPlayerView }).simulatedPlayerView = this
    const player = port.player()
    player.simulatedElsewhere = true
    // The Worker's own shot arrives like every other archer's.
    player.onFireArrow = () => true
    this.unsubscribe = [link.on('playerStep', message => {
      const now = performance.now()
      const step = message.s as PlayerStep
      if (this.lastArrival) {
        this.arrivalSeconds += (Math.min(.5, (now - this.lastArrival) / 1000) - this.arrivalSeconds) * .1
        this.stepSeconds += (step.dt - this.stepSeconds) * .1
      }
      this.lastArrival = now
      if (step.hands) {
        const inventory = this.port.inventory()
        inventory.adoptHandState(step.hands)
        this.sentHands = JSON.stringify(inventory.handState)
      }
      this.queue.push(step)
      if (this.queue.length > MAX_BACKLOG_STEPS) { this.queue.splice(0, this.queue.length - 2); this.remaining = null }
    })]
  }

  /** DEV console (`simulatedPlayerView.playbackStats()`): how the playback keeps up; `starvedShare` near 0 is smooth. */
  playbackStats(): Record<string, number> {
    return { pace: this.stepSeconds / this.arrivalSeconds, stepSeconds: this.stepSeconds, arrivalMs: this.arrivalSeconds * 1000,
      queued: this.queue.length, frames: this.frames, starvedShare: this.frames ? this.starved / this.frames : 0 }
  }

  /** The page's menus took the mouse: the Worker drops the action under way too. */
  cancelAction(): void { this.cancel = true }
  interact(what?: PlayerInteraction): void { this.link.send({ t: 'playerInteract', ...(what ? { what } : {}) }) }

  send(input: PlayerInput, view: { cameraYaw: number; cameraPitch: number }, aim: THREE.Vector3, active: boolean): void {
    const player = this.port.player()
    if (player.dead) return
    const taken = input.takeActions(), hands = this.port.inventory().handState, key = JSON.stringify(hands)
    const { steering, riderYaw } = player.flightAim
    const controls: PlayerControls = {
      actions: active ? taken : IDLE_ACTIONS as PlayerActions, yaw: view.cameraYaw, pitch: view.cameraPitch, aim: vec(aim), active,
      ...(this.cancel ? { cancel: true } : {}),
      ...(steering ? { steering: { yaw: steering.yaw, pitch: steering.pitch } } : {}),
      ...(riderYaw !== null ? { riderYaw } : {}),
      ...(this.sentHands !== null && key !== this.sentHands ? { hands } : {}),
      ...(this.sentHands !== null && !this.handsSynced ? { handsSynced: true as const } : {}),
    }
    this.cancel = false
    if (this.sentHands !== null) { this.sentHands = key; this.handsSynced = true }
    this.link.send({ t: 'playerControls', c: controls })
  }

  /** Plays at the Worker's average pace, leaning gently toward a small backlog: arrivals jitter, the body does not. */
  update(dt: number): void {
    const player = this.port.player()
    if (player.dead) { this.followCorpse(dt); return }
    let pending = this.remaining ?? 0
    for (let i = this.remaining === null ? 0 : 1; i < this.queue.length; i++) pending += this.queue[i].dt
    const pace = this.stepSeconds / this.arrivalSeconds
    const backlog = pending + Math.min(this.arrivalSeconds, (performance.now() - this.lastArrival) / 1000) * pace
    // Kept as far behind the Worker as the soldiers around it, so its blade meets them where they are drawn.
    const target = Math.max(this.stepSeconds, this.port.presentationLag?.() ?? BUFFERED_STEPS * this.stepSeconds)
    const lean = THREE.MathUtils.clamp((backlog - target) / Math.max(1e-3, this.stepSeconds), -.4, 3)
    let advance = Math.min(pending, dt * pace * (1 + lean * .4))
    this.frames++
    if (pending <= 1e-6) this.starved++
    while (this.queue.length && !player.dead) {
      const step = this.queue[0]
      if (this.remaining === null) { this.remaining = step.dt; this.prepare(step) }
      const slice = Math.min(advance, this.remaining)
      if (slice > 1e-6) {
        this.remaining -= slice
        advance -= slice
        this.port.update(slice, { input: this.input, yaw: step.yaw, aim: this.aim, active: step.ready })
        // The Worker judges every blow; here they are only shown.
        player.consumeShieldBashImpact()
        player.consumeFistStrikes()
        this.place(step, 1 - this.remaining / step.dt)
      }
      if (this.remaining > 1e-6) break
      this.remaining = null
      this.queue.shift()
      this.settle(step)
    }
    player.group.updateWorldMatrix(true, true)
  }

  dispose(): void { for (const off of this.unsubscribe) off() }

  private prepare(step: PlayerStep): void {
    const player = this.port.player()
    const mount = step.mount ? this.port.mirrorMount(step.mount.id) : null
    if (player.currentMount !== mount) {
      const left = player.currentMount
      player.dismountFromMount({ preserveWorldPosition: true })
      if (left) this.port.onDismounted?.(left)
      if (mount) {
        // Nobody climbs onto a mount in the air, but the Worker's player may already be up there.
        const flight = step.mount!.flight
        mount.onGround = true
        if (flight) mount.flight?.restore({ ...flight, phase: 'grounded' })
        player.mountVehicle(mount, step.mount!.rotation[1])
        if (flight) mount.flight?.restore(flight)
        if (player.currentMount === mount) this.port.onMounted?.(mount)
      }
    }
    if (Boolean(step.fall) !== player.isFalling) player.adoptFall(step.fall ?? null)
    if (step.guardBroken > 0 && player.guardBrokenSeconds <= 0) player.applyGuardBreak(step.guardBroken)
    if (step.parryStun > 0 && player.parryStunSeconds <= 0) player.applyParryStun(step.parryStun)
    applyStepInput(player, this.input, step)
    this.aim.set(...step.aim)
    const body = player.currentMount?.group ?? player.group
    this.from.copy(body.position)
    this.fromRotation.set(body.rotation.x, body.rotation.y, body.rotation.z)
    this.fromFacing = player.facingYaw
  }

  /** `t`: how much of the step has been played. */
  private place(step: PlayerStep, t: number): void {
    const player = this.port.player(), mount = player.currentMount
    if (mount && step.mount) {
      const { position, rotation } = step.mount, from = this.fromRotation
      this.travel(position, t, mount.group.position)
      mount.group.rotation.set(from.x + angleDelta(from.x, rotation[0]) * t, from.y + angleDelta(from.y, rotation[1]) * t,
        from.z + angleDelta(from.z, rotation[2]) * t)
      player.syncMountTransform()
      return
    }
    this.travel(step.position, t, player.group.position)
    const yaw = this.fromFacing + angleDelta(this.fromFacing, step.facing) * t
    player.faceDirection(Math.sin(yaw), Math.cos(yaw))
  }

  private travel(target: Vec3, t: number, out: THREE.Vector3): void {
    this.to.set(...target)
    if (this.from.distanceTo(this.to) > TELEPORT_DISTANCE) out.copy(this.to)
    else out.lerpVectors(this.from, this.to, t)
  }

  private settle(step: PlayerStep): void {
    const player = this.port.player(), mount = player.currentMount
    this.place(step, 1)
    player.setStamina(step.stamina)
    this.port.staminaBar.setFill(player.staminaRatio)
    player.setArrowCount(step.arrows)
    this.port.onArrows(step.arrows)
    player.shield.restoreDurability(step.shield)
    if (mount && step.mount) {
      mount.currentHp = step.mount.hp
      mount.restoreArmor(step.mount.armor)
      if (step.mount.flight) mount.flight?.restore(step.mount.flight)
    }
    if (step.action === 'idle' && player.combatAnimationAction !== 'idle') player.clearTownAction()
    this.prompt = step.prompt
    player.adoptHp(step.dead ? 0 : step.hp, step.maxHp, this.port.hpBar)
  }

  /** The death plays here; a thrown rider still comes down where the Worker says. */
  private followCorpse(dt: number): void {
    const last = this.queue.at(-1)
    this.queue.length = 0
    this.remaining = null
    this.prompt = undefined
    const player = this.port.player()
    if (!last) return
    player.adoptFall(null)
    player.group.position.lerp(this.to.set(...last.position), 1 - Math.exp(-dt * 14))
  }
}

// ── What the Worker's blows look and sound like on the page ──

const HIT_SOUNDS = ['playProjectileImpact', 'playSwordHit', 'playLanceImpact', 'playHorseImpact'] as const
type HitSound = typeof HIT_SOUNDS[number]
/** A blow between two soldiers, heard where it landed: the page plays it at the Worker's own LOD. */
type WorldSound = [name: HitSound, lod: number, x: number, z: number]
type Feedback =
  | { kind: 'sound'; name: HitSound; at?: Vec3 }
  | { kind: 'number'; amount: number; at: Vec3 }
  | { kind: 'shieldBash'; at: Vec3; guardBroken: boolean }
  | { kind: 'target'; name: string; hpRatio: number }
  | { kind: 'event'; event: CombatEvent }
  | { kind: 'world'; events: CombatEvent[]; sounds: WorldSound[] }

/** One Worker step of fighting the player takes no part in; more than this is a melee too dense to tell apart. */
const MAX_WORLD_EVENTS = 96, MAX_WORLD_SOUNDS = 24

/**
 * Worker side: the player's own hits and wounds go to the page that shows them. Everyone else's
 * blows go too, batched once per Worker step, so the page draws their sparks, stagger and sound.
 */
export class PlayerFeedbackRelay {
  private worldEvents: CombatEvent[] = []
  private worldSounds: WorldSound[] = []
  private flushQueued = false
  constructor(private readonly link: CoopSession) {}

  /** The Worker has no speakers or screen: the scene's ordinary calls leave as messages. */
  capture(sound: SoundManager | undefined, numbers: DamageNumbers): void {
    if (sound) for (const name of HIT_SOUNDS) {
      sound[name] = (lod, priority, at) => {
        if (priority) this.send({ kind: 'sound', name, ...(at ? { at: [at.x, 0, at.z] as Vec3 } : {}) })
        // LOD 2 and farther are not heard (SoundManager.isAudibleAtLod), so they never leave the Worker.
        else if (at && (lod ?? 0) < 2 && this.worldSounds.length < MAX_WORLD_SOUNDS) {
          this.worldSounds.push([name, lod ?? 0, at.x, at.z]); this.queueFlush()
        }
      }
    }
    numbers.spawn = (amount, at) => this.send({ kind: 'number', amount, at: vec(at) })
    // The page's own feedback writes the words, from the events.
    numbers.spawnLabel = () => {}
  }

  shieldBash(at: THREE.Vector3, guardBroken: boolean): void { this.send({ kind: 'shieldBash', at: vec(at), guardBroken }) }
  target(name: string, hpRatio: number): void { this.send({ kind: 'target', name, hpRatio }) }
  event(event: CombatEvent): void {
    if (event.source.actorType === 'player' || 'target' in event && event.target.targetType === 'player') this.send({ kind: 'event', event })
    else if (this.worldEvents.length < MAX_WORLD_EVENTS) { this.worldEvents.push(event); this.queueFlush() }
  }

  /** A Worker step runs synchronously, so its blows leave together once it ends. */
  private queueFlush(): void {
    if (this.flushQueued) return
    this.flushQueued = true
    queueMicrotask(() => {
      this.flushQueued = false
      const events = this.worldEvents, sounds = this.worldSounds
      this.worldEvents = []; this.worldSounds = []
      if (events.length || sounds.length) this.send({ kind: 'world', events, sounds })
    })
  }

  private send(f: Feedback): void { this.link.send({ t: 'playerFeedback', f }) }
}

export function showPlayerFeedback(link: CoopSession, sound: SoundManager | undefined, numbers: DamageNumbers, player: () => Player,
  scene: {
    event(event: CombatEvent): void; target(name: string, hpRatio: number): void; shieldBash(at: THREE.Vector3, guardBroken: boolean): void
    /** Presentation only (sparks, stagger, cries, ambience): never stats, merit or XP. */
    world(event: CombatEvent): void
  }): () => void {
  return link.on('playerFeedback', message => {
    const f = message.f as Feedback
    if (f.kind === 'world') {
      for (const event of Array.isArray(f.events) ? f.events : []) scene.world(event)
      for (const entry of Array.isArray(f.sounds) ? f.sounds : []) {
        const [name, lod, x, z] = entry
        if (HIT_SOUNDS.includes(name) && Number.isFinite(lod) && Number.isFinite(x) && Number.isFinite(z)) sound?.[name](lod, false, { x, z })
      }
    } else if (f.kind === 'sound') sound?.[f.name](0, true, f.at && { x: f.at[0], z: f.at[2] })
    else if (f.kind === 'number') numbers.spawn(f.amount, new THREE.Vector3(...f.at))
    else if (f.kind === 'target') scene.target(f.name, f.hpRatio)
    else if (f.kind === 'shieldBash') scene.shieldBash(new THREE.Vector3(...f.at), f.guardBroken)
    else {
      scene.event(f.event)
      // Blocking trains on the player's own shield, not on the attacker's event.
      if (f.event.type === 'hit_blocked' && f.event.target.targetType === 'player') player().onShieldBlock?.(f.event.blockedImpact)
    }
  })
}
