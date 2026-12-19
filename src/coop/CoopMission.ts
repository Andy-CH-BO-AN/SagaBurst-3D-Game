/**
 * LAN co-op inside one Career mission.
 *
 * Host: the normal Game simulation stays authoritative. Every NPC/mount gets a
 * small wire ID; spawns carry the actor's construction descriptor and a 20 Hz
 * binary snapshot carries transforms, actions and HP. Each guest (one slot per
 * seat) is a friendly puppet NPC here, so enemy AI targets and damages it through
 * the ordinary NPC combat paths; every guest is sent the others' puppets too.
 *
 * Guest: builds the same mission scene, removes its local actors and shows the
 * host's world as puppets. Its own Player runs locally; hits on puppets are
 * forwarded to the host, and its HP comes back from the host.
 */
import * as THREE from 'three'
import {
  createNpcCombatActorRef,
  createPlayerCombatActorRef,
  type CombatAttackSource,
  type CombatDamageContext,
  type CombatDamageMethod,
  type CombatEvent,
  type CombatEventSink,
} from '../combat/CombatAttribution'
import { damageMount, damageNpc, damageObstacle, setDamageInterceptor, type DamageResult } from '../combat/DamageRouter'
import { resolveStructureAttackerFaction, type DamageableObstacle, type DamageableObstacleHitResult } from '../world/DamageableObstacle'
import { MAX_SKILL_LEVEL } from '../rpg/SkillManager'
import { isSkillProgressionTarget } from '../rpg/CombatSkillProgression'
import type { CharacterTier } from '../combat/CharacterIdentity'
import type { UnitTier } from '../battle/UnitPresetCatalog'
import { combatAllegiancesHostile, Faction } from '../combat/CombatFaction'
import type { Player } from '../player/Player'
import type { HpBar } from '../ui/HpBar'
import { npcCombatDisplayName } from '../ui/CombatTargetDisplayName'
import { ArrowProjectile, type ProjectileVisualKind } from '../world/ArrowProjectile'
import type { CharacterFaction } from '../world/CharacterVisuals'
import type { HeroAssetId } from '../world/HeroAssetCatalog'
import { Mount, MountType, mountTypeFromSave } from '../world/Mount'
import { NPC, type NpcNetworkDescriptor } from '../world/NPC'
import { AIType } from '../world/NpcAIType'
import { PLAYER_FOOT_OFFSET } from '../player/PlayerFootBody'
import { resolveEntityCollision, type ObstacleData } from '../world/Terrain'
import { HERO_ASSETS } from '../world/HeroAssetCatalog'
import { HumanoidAssetRegistry } from '../world/HumanoidAssetRegistry'
import { prepareByzantineEquipment } from '../world/HighTierEquipment'
import { gameplayNpcSpawns, NPC_SPAWN_FRAME_BUDGET_MS, type NpcSpawnBatch } from '../world/NpcSpawnScheduler'
import { MirrorReserve } from './MirrorReserve'
import { followLocalOffset } from '../battle/FollowOrder'
import type { TacticalOrder } from '../battle/TacticalOrder'
import { parsePersonalSquad, type CareerPersonalSquadMember } from '../career/CareerPersonalSquad'
import { preloadPersonalSquadMember, spawnPersonalSquadActor } from '../career/PersonalSquadRuntime'
import { coopSession, type CoopMessage, type CoopSession } from './CoopLink'
import { coopGuestCareerStorage, coopGuestLaunchId } from './CoopLaunch'
import { commitCoopMissionMerit, emptyCoopStats, parseCoopMissionMerit, recordCoopGuestEvent, recordCoopGuestSquadSkillXp, type CoopMissionKind } from './CoopMissionMerit'
import type { PersonalSquadSkillXp } from '../career/PersonalSquadSkills'
import { showCoopToast } from './CoopLobbyUI'
import { CoopSiegeMirror, coopSiegeStructures, coopSiegeWire, parseCoopSiegeWire, type CoopSiegeGate, type CoopSiegeWorld } from './CoopSiegeMirror'
import type { MobileSiegeRamp } from '../campaign/MobileSiegeRamp'
import type { MobileSiegeRampId } from '../campaign/MobileSiegeRampPolicy'
import type { PrisonBattleId } from '../career/CareerPrisonBreak'
import {
  ACTOR_DEAD, ACTOR_HIDDEN, ACTOR_MELEE_STOWED, ACTOR_RANGED, ACTOR_SHIELD_STOWED, ACTOR_SHIELD, ACTOR_SHIELD_BROKEN, ACTOR_SPRINT, ACTOR_TOWN_ARMED, COOP_NO_ID, COOP_SNAPSHOT_HZ, CoopIdRegistry, MOUNT_AIRBORNE, MOUNT_DEAD, MOUNT_HIDDEN,
  angleDelta, decodeShieldPoseFlags, decodeSnapshot, encodeRimAttitude, encodeShieldPoseFlags, encodeSnapshot, parseCoopRimUpdates, parseCoopSpareUpdates, type CoopActorFrame, type CoopMountFrame, type CoopRimUpdate, type CoopSpareUpdate,
} from './CoopProtocol'
import { FrameTrack, SnapshotClock, blendActorFrame, blendMountFrame } from './SnapshotTimeline'
import { allegianceRimAttitude, type AllegianceRimAttitude } from '../rendering/AllegianceRimLight'
import type { CombatAction } from '../world/CharacterCombatAnimator'

/** What the co-op controllers may touch in a scene (Game, Town, arena); built with live getters. */
/** Takes a freshly built body out of the scene it was built into. */
function offScene<T extends { group: THREE.Object3D }>(body: T): T {
  body.group.removeFromParent()
  return body
}

export interface CoopGamePort {
  readonly scene: THREE.Scene
  readonly camera: THREE.Camera
  readonly player: Player
  readonly npcs: NPC[]
  readonly mounts: Mount[]
  readonly arrows: ArrowProjectile[]
  readonly hpBar: HpBar
  readonly combatEmit: CombatEventSink
  /** The guest's own (local, non-mirrored) mount, if the mission gave it one. */
  readonly ownMount: Mount | null
  /** Guest: which of the scene's shared horses its own mount is (Town stable), so the host hides its copy. */
  readonly borrowedMountKey?: () => string | null
  readonly equippedWeapons: () => { melee: string | null; ranged: string | null; shield: string | null }
  /** Whether this player's melee weapon and shield are drawn (not put away). */
  readonly weaponsDrawn: () => { melee: boolean; shield: boolean }
  readonly registerNpc: (npc: NPC) => void
  readonly unregisterNpc: (npc: NPC) => void
  readonly registerMount: (mount: Mount) => void
  readonly unregisterMount: (mount: Mount) => void
  readonly markVisualArrow: (arrow: ArrowProjectile) => void
  /** Host: bodies built but not in the world yet, so the guest can build its own ahead of their arrival. */
  readonly reserves?: () => Iterable<{ npc: NPC; mount?: Mount }> | undefined
  /** Guest: whether a body here can be on screen, from this frame's camera. Without it every mirror is posed every frame. */
  readonly bodyInView?: (position: THREE.Vector3, radius: number) => boolean
  /** Host: its own body stands in for a guest's and is not shown. */
  readonly hostBodyHidden?: boolean
  /** Guest side of a single-player Worker: the host simulates this page's own player too (see SimulatedPlayer). */
  readonly playerSimulatedByHost?: boolean
  /** Scenes whose own loop never updates co-op puppets (Town, arena) let the host bridge do it. */
  readonly selfUpdatesPuppets?: boolean
  /** False where the scene has no shared projectile loop: projectile visuals are not mirrored. */
  readonly projectiles?: boolean
  /** Which actors the guest may damage here (arena: the duel opponent). Default: any. */
  readonly acceptsGuestHit?: (target: NPC | Mount) => boolean
  /** Scenes with their own damage rules (Town hostility) apply the guest's hit themselves; `attacker` is that guest's puppet. */
  readonly applyGuestHit?: (target: NPC | Mount, damage: number, context: CombatDamageContext, attacker: NPC) => void
  /** Whether the guest's own HR squad joins this scene now (battlefields; Town only during a mission). Read each frame. */
  readonly guestSquad?: boolean
  /** Host: whether a squad member's body fits at this point (no wall, building or prop); default: anywhere. */
  readonly guestSquadSpotClear?: (x: number, z: number) => boolean
  /** Host: actors the guest's own melee/shots may target in scenes without a faction rule (arena opponent). */
  readonly guestTarget?: (npc: NPC) => boolean
  /**
   * Host: once per snapshot, the rule for which world actors the guest's own blade, arrows, fists and
   * charge may strike (Town: enemies, or residents only where the host would start the hostility). Actors
   * it refuses are sent as spared, so the guest's swing passes through them like the host's own does.
   * Default: none are spared.
   */
  readonly guestMayHit?: () => (npc: NPC) => boolean
  /**
   * Other breakable structures both pages built the same way (palisades, towers), by a key both agree
   * on. With the siege vehicles and gates, the guest's hits on them go to the host and HP comes back.
   */
  readonly structures?: () => ReadonlyMap<string, DamageableObstacle>
  /**
   * Breakable scenery that only the host's own rules damage (Town buildings, camp tents), by a key
   * both pages agree on. The guest takes their HP from the host with the structures above, but never
   * sends a hit at them: its blows on them stay the no-op they were.
   */
  readonly syncedStructures?: () => ReadonlyMap<string, DamageableObstacle>
  /** Guest: the host's structure HP was just applied, so the scene can redraw damage and refresh its navigation. */
  readonly onStructuresApplied?: () => void
  /** Host: the live mobile siege vehicles (Town four-gate, Outpost assault). */
  readonly siegeRamps?: () => Iterable<MobileSiegeRamp<MobileSiegeRampId>>
  /** Both: the scene's gates by an id both pages share. */
  readonly siegeGates?: () => ReadonlyMap<string, CoopSiegeGate>
  /** Guest: how this scene builds and docks mirrored siege vehicles. */
  readonly siegeMirror?: Omit<CoopSiegeWorld, 'gates'>
  /** Host: scenes with their own structure rules (Town siege) apply the guest's structure hit themselves. */
  readonly applyGuestStructureHit?: (target: DamageableObstacle, damage: number, context: CombatDamageContext, attacker: NPC) => void
  /** Host: this scene's formal mission once its own claim is saved, so the guest earns its own merit. */
  readonly missionSettlement?: () => { missionId: string; kind: CoopMissionKind; victory: boolean; prison?: PrisonBattleId } | null
}

interface CoopLook {
  faction: CharacterFaction
  hero: HeroAssetId | null
  tier: CharacterTier
  melee: string | null
  ranged: string | null
  shield: string | null
}

interface CoopMountState { type: MountType; variant: number; x: number; y: number; z: number; yaw: number; pitch: number; speed: number; airborne: boolean; dead: boolean }

interface CoopGuestState {
  x: number; y: number; z: number; yaw: number; speed: number
  action: CombatAction; flags: number; draw: number
  riding: boolean
  mount: CoopMountState | null
  look: CoopLook
  /** The guest player's own max HP (career rank, skills); its proxy uses it. */
  maxHp: number
  /** The guest player's own Blocking level (1..50). */
  blockingLevel?: number
  /** The guest player's own Armor Break level (1..50). */
  armorBreakLevel?: number
  /** The scene horse the guest took as its own mount (Town stable), by the scene's key. */
  borrowed?: string
}

type CoopSkillXpEvent =
  | { kind: 'damage'; method: CombatDamageMethod; weaponId?: string; attackSource?: CombatAttackSource; appliedDamage: number; targetType: 'npc' | 'mount' }
  | { kind: 'armorBreak'; blockedImpact: number; targetType: 'npc' | 'mount' }
  | { kind: 'blocking'; blockedImpact: number }

/** Host: extract the direct combat skill XP event earned by a single guest's own proxy (excluding its squad). */
export function coopSkillXpFromEvent(event: CombatEvent, proxyId: string): CoopSkillXpEvent | null {
  if (event.type === 'damage_applied') {
    if (event.source.actorId !== proxyId || (event.target.targetType !== 'npc' && event.target.targetType !== 'mount')
      || event.appliedDamage <= 0 || event.target.allegiance === event.source.allegiance) return null
    return {
      kind: 'damage', method: event.method, appliedDamage: event.appliedDamage, targetType: event.target.targetType,
      ...(event.weaponId ? { weaponId: event.weaponId } : {}),
      ...(event.attackSource ? { attackSource: event.attackSource } : {}),
    }
  }
  if (event.type === 'hit_blocked' && event.blockedImpact > 0) {
    if (event.source.actorId === proxyId && (event.target.targetType === 'npc' || event.target.targetType === 'mount')) {
      return { kind: 'armorBreak', blockedImpact: event.blockedImpact, targetType: event.target.targetType }
    }
    if (event.target.targetId === proxyId && event.source.allegiance !== Faction.PLAYER) {
      return { kind: 'blocking', blockedImpact: event.blockedImpact }
    }
  }
  return null
}

const COOP_MAX_SINGLE_HIT_DAMAGE = 1500
const COOP_MAX_MELEE_DISTANCE = 12
const COOP_SELF_DAMAGE_HOLD_MS = 350

function clampCoopSkillLevel(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(MAX_SKILL_LEVEL, Math.floor(n))
}

interface SpawnActor {
  id: number; d: NpcNetworkDescriptor; hp: number
  /** The guest's own personal squad member. */ own?: boolean
  /** A target for the guest's attacks. */ target?: boolean
  /** The host player's body. */ avatar?: boolean
  /** Another guest's body. */ partner?: boolean
}

/** A guest command for one of its own squad members, captured from its local command menu. */
interface SquadOrder {
  id: number
  order: TacticalOrder
  formation?: { commandId: number; x: number; y?: number; z: number; yaw: number; speedLimit?: number; arrivalOrder?: TacticalOrder }
}
const TACTICAL_ORDERS: ReadonlySet<string> = new Set(['attack', 'charge', 'defend', 'formation', 'follow'])
/** Guest formation command IDs live in their own range per seat so neither the host's nor another guest's formation bookkeeping matches them. */
const GUEST_FORMATION_ID_BASE = 1_000_000
function guestFormationId(seat: number, commandId: number): number { return GUEST_FORMATION_ID_BASE * (seat + 1) + commandId }
/** A guest puppet's name on the host and on the other guests' screens. */
function guestName(seat: number): string { return `隊友 ${seat}` }
interface SpawnMount { id: number; type: MountType; variant: number; x: number; y: number; z: number; yaw: number }

type FireEvent = [number, number, number, number, number, number, number, number]

const SNAPSHOT_INTERVAL = 1 / COOP_SNAPSHOT_HZ
const TELEPORT_DISTANCE = 8
const RANGED_ACTIONS: ReadonlySet<CombatAction> = new Set(['bowAim', 'bowRelease', 'pilumThrow'])

function smoothing(dt: number): number { return 1 - Math.exp(-dt * 14) }

function lookKey(look: CoopLook): string {
  return `${look.faction}|${look.hero ?? ''}|${look.tier}|${look.melee ?? ''}|${look.ranged ?? ''}|${look.shield ?? ''}`
}

function playerLook(port: CoopGamePort): CoopLook {
  const weapons = port.equippedWeapons()
  return { faction: port.player.characterFaction, hero: port.player.heroAssetId ?? null, tier: port.player.characterTier, ...weapons }
}

function lookDescriptor(look: CoopLook, name: string, x: number, z: number): NpcNetworkDescriptor {
  return {
    x, z, faction: Faction.PLAYER, characterFaction: look.faction, aiType: look.ranged && !look.melee ? AIType.RANGED : AIType.MELEE,
    name, tier: Math.min(look.tier, 5) as UnitTier,
    loadout: { meleeWeaponId: look.melee, rangedWeaponId: look.ranged, shieldId: look.shield, mountId: null },
    visualAssetId: look.hero ?? undefined, characterTier: look.tier,
  }
}

/** The Player root is its collision centre; NPC roots stand on their feet. */
function playerFeet(player: Player): { x: number; y: number; z: number } {
  const p = player.position
  return { x: p.x, y: p.y - PLAYER_FOOT_OFFSET, z: p.z }
}

function playerActionFlags(port: CoopGamePort, action: CombatAction): number {
  const player = port.player, drawn = port.weaponsDrawn()
  let flags = (drawn.melee ? 0 : ACTOR_MELEE_STOWED) | (drawn.shield ? 0 : ACTOR_SHIELD_STOWED)
  if (player.dead) flags |= ACTOR_DEAD
  if (player.isAiming || RANGED_ACTIONS.has(action)) flags |= ACTOR_RANGED
  if (player.shield.shieldRaised) flags |= ACTOR_SHIELD
  if (player.shield.shieldBroken) flags |= ACTOR_SHIELD_BROKEN
  return flags
}

function mountState(mount: Mount): CoopMountState {
  return {
    type: mount.type, variant: mount.appearanceVariant, x: mount.group.position.x, y: mount.group.position.y, z: mount.group.position.z,
    yaw: mount.group.rotation.y, pitch: mount.group.rotation.x, speed: mount.movementSpeed, airborne: mount.isAirborne, dead: mount.dead,
  }
}

/**
 * The players never overlap: each computer pushes only its own Player (or the mount it rides) out of
 * the other players' bodies, whose positions their own computers own.
 */
/**
 * Where one guest squad member spawns: its rank-and-file spot behind the guest when that is clear, else the nearest
 * clear point on rings around the guest (who stands somewhere open). Members never share a point.
 */
export function guestSquadSpot(wanted: { x: number; z: number }, anchor: { x: number; z: number }, taken: readonly { x: number; z: number }[],
  clear?: (x: number, z: number) => boolean): { x: number; z: number } {
  const free = (x: number, z: number): boolean => !taken.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 1.6 ** 2) && (!clear || clear(x, z))
  if (free(wanted.x, wanted.z)) return wanted
  for (let ring = 1; ring <= 18; ring++) {
    const radius = ring * 2.2, steps = Math.max(8, Math.round(2 * Math.PI * radius / 2.2))
    for (let i = 0; i < steps; i++) {
      const angle = i / steps * Math.PI * 2, x = anchor.x + Math.sin(angle) * radius, z = anchor.z + Math.cos(angle) * radius
      if (free(x, z)) return { x, z }
    }
  }
  // Nothing open within ~40 m: stand with the guest rather than inside a wall.
  return { x: anchor.x, z: anchor.z }
}

export function separateLocalPlayerFromPeers(player: Player, peers: readonly NPC[], obstacles: readonly ObstacleData[]): void {
  for (const peer of peers) separateLocalPlayerFromPeer(player, peer, obstacles)
}

export function separateLocalPlayerFromPeer(player: Player, peer: NPC | null | undefined, obstacles: readonly ObstacleData[]): void {
  if (!peer || peer.dead || !peer.group.parent || player.dead || player.isFalling) return
  const mount = player.isMounted ? player.currentMount : null
  if (mount?.isFlyingMount || peer.mount?.isFlyingMount) return
  const body = mount
    ? { position: mount.group.position, radius: 1, height: 2.6, bottomOffset: 0, mountedSurfaces: true }
    : { position: player.group.position, radius: .42, height: PLAYER_FOOT_OFFSET * 2, bottomOffset: PLAYER_FOOT_OFFSET, walkSurfaces: true }
  resolveEntityCollision(body, { position: peer.combatPosition, radius: peer.isMounted ? 1 : .42, height: peer.isMounted ? 2.6 : 1.8,
    bottomOffset: 0, anchored: true, walkSurfaces: !peer.isMounted }, obstacles as ObstacleData[])
  if (mount) player.syncMountTransform()
}

function removeFrom<T>(list: T[], item: T): void {
  const index = list.indexOf(item)
  if (index >= 0) list.splice(index, 1)
}

function syncMountRider(npc: NPC, mount: Mount | null): void {
  if (npc.dead) return
  if (mount && !mount.dead && npc.mount !== mount) npc.mountVehicle(mount)
  else if (!mount && npc.mount) npc.dismountFromMount()
}

// ─────────────────────────────────────────── Host ───────────────────────────

/**
 * One guest seat on the host: its puppet, its own HR squad, its own combat record and what it has
 * been sent. The record outlives a disconnect, so a guest that reconnects keeps its mission merit.
 */
class CoopGuestSlot {
  ready = false
  state: CoopGuestState | null = null
  lookKey = ''
  proxy: NPC | null = null
  proxyMount: Mount | null = null
  /** The guest's own HR squad, simulated here and commanded only by that guest. */
  readonly squad: NPC[] = []
  squadKey = ''
  /** Owns the queued spawn jobs of the current roster; a new generation retires every older async spawn. */
  squadBatch: NpcSpawnBatch | null = null
  squadGeneration = 0
  pendingSquad: CareerPersonalSquadMember[] | null = null
  /** The guest's own combat record (its body and its own squad), by the single-player stat rules. */
  readonly stats = emptyCoopStats()
  readonly actorIds = new Set<string>()
  /** The guest's HR squad members (not its body), whose skill XP goes back with the merit record. */
  readonly squadIds = new Set<string>()
  readonly squadSkillXp: PersonalSquadSkillXp = {}
  meritSent = false
  /** World actors this guest has been sent, by wire id, with the equipment key they were sent with. */
  readonly sentNpcs = new Map<number, { npc: NPC; key: string }>()
  /** Allegiance rim attitude code last sent to this guest, by wire id. */
  readonly sentRim = new Map<number, number>()
  /** Whether each world actor was last sent to this guest as spared from its hits (1) or not (0), by wire id. */
  readonly sentSpare = new Map<number, number>()
  readonly sentMounts = new Map<number, Mount>()
  /** The other guests' puppets (by wire id, with their look key) and mounts this guest shows. */
  readonly sentPartners = new Map<number, string>()
  readonly sentPartnerMounts = new Set<number>()
  /** Structure HP last sent to this guest, by structure key. */
  readonly sentStructureHp = new Map<string, number>()
  hostAvatarKey = ''
  reservesSent = false

  constructor(readonly seat: number) {}

  /** The guest (re)built its scene: everything is sent again. */
  resetSent(): void {
    this.sentNpcs.clear()
    this.sentRim.clear()
    this.sentSpare.clear()
    this.sentMounts.clear()
    this.sentPartners.clear()
    this.sentPartnerMounts.clear()
    this.sentStructureHp.clear()
    this.hostAvatarKey = ''
    this.reservesSent = false
  }
}

/** This tick's shared view of the host world, built once and sent to every ready guest. */
interface HostWorldView {
  /** `rim`: the host's allegiance rim attitude code for the actor (see encodeRimAttitude). */
  /** `spare`: 1 when the host refuses the guest's hits on the actor (see CoopGamePort.guestMayHit). */
  npcs: Array<{ id: number; npc: NPC; key: string; rim: number; spare: number }>
  mounts: Array<{ id: number; mount: Mount }>
  actorFrames: CoopActorFrame[]
  mountFrames: CoopMountFrame[]
  partners: Array<{ slot: CoopGuestSlot; proxy: NPC; state: CoopGuestState; id: number; mountId: number | null }>
}

interface GuestFire { from: number | null; f: FireEvent }

/** Host-side mission bridge; created only when the host page has a connected co-op link. */
export class CoopHostMission {
  private readonly npcIds = new CoopIdRegistry<NPC>()
  private readonly mountIds = new CoopIdRegistry<Mount>()
  private readonly hostAvatar = {}
  /** Guest seats of this scene, created on their first message. */
  private readonly slots = new Map<number, CoopGuestSlot>()
  private snapshotTimer = 0
  private elapsed = 0
  private fire: GuestFire[] = []
  /** Guests' own hero bodies/gear may be new to this computer: load them before building a proxy. */
  private readonly lookAssets = new Map<string, 'loading' | 'ready' | 'failed'>()
  private settlementTimer = 0
  private siegeTimer = 0
  private readonly target = new THREE.Vector3()
  private readonly unsubscribe: Array<() => void> = []

  constructor(private readonly port: CoopGamePort, private readonly link: CoopSession = coopSession()) {
    // DEV console: `coopHostMission.debugGuests()` shows what this host sees of each guest.
    if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { coopHostMission?: CoopHostMission }).coopHostMission = this
    // DEV: a guest's console can ask what this host sees of it (`coopGuestMission.debugHost()`).
    if (import.meta.env.DEV) this.unsubscribe.push(link.on('debugGuests', (_message, from) => {
      const targetName = (target: NPC | 'player' | null): string | null => target === null ? null : target === 'player' ? 'host player'
        : target === this.slots.get(from)?.proxy ? 'YOU' : target.name
      const npc = (body: NPC | null | undefined) => body ? { pos: [body.combatPosition.x, body.combatPosition.y, body.combatPosition.z].map(n => +n.toFixed(1)),
        dead: body.dead, hp: body.hp, faction: body.faction, hostileToPlayer: body.hostileToPlayer === true, hasTarget: body.hasLiveCombatTarget, inScene: Boolean(body.group.parent),
        target: targetName(body.combatTargetForDebug) } : null
      const proxy = this.slots.get(from)?.proxy
      const nearest = [...this.port.npcs].filter(other => !other.dead && !other.coopPuppet && (!proxy || combatAllegiancesHostile(other, proxy)))
        .map(other => ({ other, d: proxy ? other.combatPosition.distanceTo(proxy.combatPosition) : Infinity }))
        .sort((a, b) => a.d - b.d).slice(0, 3).map(({ other, d }) => ({ ...npc(other), distance: +d.toFixed(1), name: other.name }))
      link.send({ t: 'debugGuests', guests: this.debugGuests(), nearestToYou: nearest, host: { pos: [this.port.player.position.x, this.port.player.position.z].map(n => +n.toFixed(1)) } }, from)
    }))
    this.unsubscribe.push(
      link.on('ready', (_message, from) => {
        const slot = this.slotFor(from)
        if (slot) { slot.ready = true; slot.resetSent() }
      }),
      link.on('guest', (message, from) => { const slot = this.slotFor(from); if (slot) slot.state = message.s as CoopGuestState }),
      link.on('hit', (message, from) => { const slot = this.slots.get(from); if (slot) this.applyGuestHit(slot, message) }),
      link.on('selfDamage', (message, from) => {
        const damage = Number(message.damage), proxy = this.slots.get(from)?.proxy
        if (proxy && Number.isFinite(damage) && damage > 0) proxy.takeFallDamage(damage)
      }),
      link.on('fire', (message, from) => { const slot = this.slots.get(from); if (slot) this.showGuestProjectile(slot, message.f as FireEvent) }),
      link.on('guestSquad', (message, from) => {
        // Kept even while this scene refuses squads: a Town mission that starts later brings them in.
        const slot = this.slotFor(from)
        if (slot) this.acceptGuestSquad(slot, message.members)
      }),
      link.on('order', (message, from) => { const slot = this.slots.get(from); if (slot) this.applySquadOrder(slot, message.o as SquadOrder) }),
      link.on('squadFollow', (_message, from) => { const slot = this.slots.get(from); if (slot) this.followGuest(slot) }),
      link.onChange(() => { for (const slot of this.slots.values()) if (!link.isPeer(slot.seat)) this.releaseSlot(slot) }),
    )
  }

  /** DEV diagnostics: each guest seat's last reported state, its look asset status and the proxy the host fights with. */
  debugGuests(): Record<string, unknown>[] {
    const round = (v: { x: number; y: number; z: number }) => [v.x, v.y, v.z].map(n => +n.toFixed(1))
    return [...this.slots.values()].map(slot => ({
      seat: slot.seat, peer: this.link.isPeer(slot.seat), ready: slot.ready,
      reported: slot.state ? round(slot.state) : null, look: slot.state ? this.lookAssets.get(lookKey(slot.state.look)) ?? 'not requested' : null,
      proxy: slot.proxy ? { pos: round(slot.proxy.combatPosition), dead: slot.proxy.dead, hp: slot.proxy.hp, faction: slot.proxy.faction,
        inNpcList: this.port.npcs.includes(slot.proxy), inScene: Boolean(slot.proxy.group.parent) } : null,
      squad: slot.squad.length,
    }))
  }

  /** The partner of a one-guest scene (Town, arenas): the lowest seat with a puppet. */
  get guestProxy(): NPC | null { return this.primarySlot()?.proxy ?? null }

  /** Every connected guest's own squad member still standing (the host simulates them). */
  get guestSquadActors(): NPC[] {
    const out: NPC[] = []
    for (const slot of this.slots.values()) for (const npc of slot.squad) if (!npc.dead) out.push(npc)
    return out
  }

  /** Every connected guest's puppet. */
  get guestProxies(): NPC[] {
    const out: NPC[] = []
    for (const slot of this.slots.values()) if (slot.proxy) out.push(slot.proxy)
    return out
  }

  /** The scene horses connected guests took as their own mounts, lowest seat first; their proxies show those horses. */
  get guestBorrowedMounts(): string[] {
    const out: string[] = []
    for (const slot of [...this.slots.values()].sort((a, b) => a.seat - b.seat)) {
      const key = slot.state?.borrowed
      if (slot.proxy && this.link.isPeer(slot.seat) && typeof key === 'string' && !out.includes(key)) out.push(key)
    }
    return out
  }

  /** The seat whose puppet this is, or null. */
  seatOf(npc: NPC): number | null {
    for (const slot of this.slots.values()) if (slot.proxy === npc) return slot.seat
    return null
  }

  /** The scene horse a connected guest took as its own mount (Town stable key), or null. */
  borrowedMountOf(seat: number): string | null {
    const slot = this.slots.get(seat), key = slot?.state?.borrowed
    return slot?.proxy && this.link.isPeer(seat) && typeof key === 'string' ? key : null
  }

  /** The wire id a guest knows this mount by. */
  mountIdFor(mount: Mount): number { return this.mountIds.ensure(mount).id }

  /** A connected guest's puppet by seat. */
  proxyOf(seat: number): NPC | null { return this.slots.get(seat)?.proxy ?? null }

  private primarySlot(): CoopGuestSlot | null {
    let best: CoopGuestSlot | null = null
    for (const slot of this.slots.values()) if (slot.proxy && (!best || slot.seat < best.seat)) best = slot
    return best
  }

  /** A guest seat's slot, created for a connected seat; null for any other sender. */
  private slotFor(seat: number): CoopGuestSlot | null {
    const existing = this.slots.get(seat)
    if (existing) return existing
    if (!this.link.isPeer(seat)) return null
    const slot = new CoopGuestSlot(seat)
    this.slots.set(seat, slot)
    return slot
  }

  /** Host scenes route every combat event here (Game's stream, the arena's emit). */
  recordCombatEvent(event: CombatEvent): void {
    for (const slot of this.slots.values()) {
      recordCoopGuestEvent(slot.stats, event, slot.actorIds)
      if (!slot.meritSent) recordCoopGuestSquadSkillXp(slot.squadSkillXp, event, slot.squadIds)
      if (!slot.ready || !this.link.isPeer(slot.seat) || !slot.proxy) continue
      const xpEvent = coopSkillXpFromEvent(event, slot.proxy.combatantId)
      if (xpEvent) this.link.send({ t: 'skillXp', e: xpEvent }, slot.seat)
    }
  }

  /** The host's result was just saved: send the guests' records now rather than on the next poll. */
  notifySettled(): void {
    this.settlementTimer = 1
    this.sendMissionMerit(0)
  }

  /** Once the host's own mission claim is saved, each guest gets its own record and earns by the same rules. */
  private sendMissionMerit(dt: number): void {
    if (!this.port.missionSettlement) return
    const waiting = [...this.slots.values()].filter(slot => slot.ready && !slot.meritSent && this.link.isPeer(slot.seat))
    if (!waiting.length) return
    this.settlementTimer += dt
    if (this.settlementTimer < 1) return
    this.settlementTimer = 0
    const settled = this.port.missionSettlement()
    if (!settled) return
    for (const slot of waiting) {
      slot.meritSent = true
      this.link.send({ t: 'missionMerit', record: { ...settled, stats: { ...slot.stats, survived: Boolean(slot.proxy && !slot.proxy.dead) },
        ...(Object.keys(slot.squadSkillXp).length ? { squadSkillXp: structuredClone(slot.squadSkillXp) } : {}) } }, slot.seat)
    }
  }

  /** `announceEnd` false when the host only moves to another co-op scene (its new launch follows). */
  dispose(announceEnd = true): void {
    if (announceEnd) this.link.send({ t: 'end' })
    for (const off of this.unsubscribe) off()
    for (const slot of this.slots.values()) this.releaseSlot(slot)
  }

  /** Game routes every projectile it creates here so the guests can draw it. */
  onProjectile(origin: THREE.Vector3, direction: THREE.Vector3, speed: number, kind: ProjectileVisualKind, faction: Faction): void {
    if (this.port.projectiles === false || !this.anyReady()) return
    this.fire.push({ from: null, f: [origin.x, origin.y, origin.z, direction.x, direction.y, direction.z, speed, (kind === 'pilum' ? 1 : 0) | (faction === Faction.ENEMY ? 2 : 0)] })
  }

  private anyReady(): boolean {
    for (const slot of this.slots.values()) if (slot.ready) return true
    return false
  }

  /** Called from the Game NPC loop instead of AI for a guest's puppet. */
  updatePuppet(npc: NPC, dt: number, cameraDistance: number): void {
    let owner: CoopGuestSlot | null = null
    for (const slot of this.slots.values()) if (slot.proxy === npc) { owner = slot; break }
    const state = owner?.state
    if (!owner || !state) { npc.updateCoopPuppet(dt, cameraDistance, this.holdFrame(npc)); return }
    const k = smoothing(dt)
    const pos = npc.combatPosition
    this.target.set(state.x, state.y, state.z)
    const far = pos.distanceTo(this.target) > TELEPORT_DISTANCE
    const mount = owner.proxyMount
    if (mount && state.mount) {
      const m = state.mount
      const mp = mount.group.position
      const mountFar = mp.distanceTo(this.target.set(m.x, m.y, m.z)) > TELEPORT_DISTANCE
      mount.setCameraDistance(mp.distanceTo(this.port.camera.position))
      mount.updateCoopPuppet(dt,
        mountFar ? m.x : mp.x + (m.x - mp.x) * k, mountFar ? m.y : mp.y + (m.y - mp.y) * k, mountFar ? m.z : mp.z + (m.z - mp.z) * k,
        mount.group.rotation.y + angleDelta(mount.group.rotation.y, m.yaw) * k, m.pitch, m.speed, m.dead, m.airborne)
    }
    syncMountRider(npc, state.riding ? mount : null)
    const current = npc.group.position
    npc.updateCoopPuppet(dt, cameraDistance, {
      x: far ? state.x : current.x + (state.x - current.x) * k,
      y: far ? state.y : current.y + (state.y - current.y) * k,
      z: far ? state.z : current.z + (state.z - current.z) * k,
      yaw: npc.group.rotation.y + angleDelta(npc.group.rotation.y, state.yaw) * k,
      speed: state.speed, action: state.action, ranged: (state.flags & ACTOR_RANGED) !== 0,
      shieldRaised: (state.flags & ACTOR_SHIELD) !== 0, sprinting: (state.flags & ACTOR_SPRINT) !== 0,
      draw: state.draw, hp: npc.hp, dead: npc.dead,
      meleeStowed: (state.flags & ACTOR_MELEE_STOWED) !== 0, shieldStowed: (state.flags & ACTOR_SHIELD_STOWED) !== 0,
    })
  }

  /** Per-frame bookkeeping after the simulation step. */
  update(dt: number): void {
    this.elapsed += dt
    for (const slot of this.slots.values()) {
      this.syncProxy(slot)
      if (this.port.selfUpdatesPuppets && slot.proxy) {
        this.updatePuppet(slot.proxy, dt, slot.proxy.group.position.distanceTo(this.port.camera.position))
        slot.proxy.fitMountedSeat()
      }
      if (slot.pendingSquad && slot.proxy && this.port.guestSquad !== false) {
        const members = slot.pendingSquad
        slot.pendingSquad = null
        void this.spawnGuestSquad(slot, members)
      }
    }
    this.sendMissionMerit(dt)
    const ready = [...this.slots.values()].filter(slot => slot.ready && this.link.isPeer(slot.seat))
    if (!ready.length) { this.fire = []; return }
    this.snapshotTimer += dt
    if (this.snapshotTimer < SNAPSHOT_INTERVAL) return
    this.snapshotTimer %= SNAPSHOT_INTERVAL
    const world = this.worldView()
    const structures = this.sentStructures()
    const siege = this.siegeWire(SNAPSHOT_INTERVAL)
    const fire = this.fire
    this.fire = []
    for (const slot of ready) {
      this.sendReserves(slot)
      this.sendSpawns(slot, world)
      this.sendRim(slot, world)
      this.sendSpare(slot, world)
      this.sendSnapshot(slot, world)
      this.sendStructures(slot, structures)
      if (siege) this.link.send({ t: 'siege', siege }, slot.seat)
      // A guest's own shots are already on its screen.
      const shots = fire.filter(event => event.from !== slot.seat).map(event => event.f)
      if (shots.length) this.link.send({ t: 'ev', fire: shots }, slot.seat)
    }
  }

  private holdFrame(npc: NPC): Parameters<NPC['updateCoopPuppet']>[2] {
    const p = npc.group.position
    return { x: p.x, y: p.y, z: p.z, yaw: npc.group.rotation.y, speed: 0, action: 'idle', ranged: false, shieldRaised: false, sprinting: false, draw: 0, hp: npc.hp, dead: npc.dead }
  }

  private syncProxy(slot: CoopGuestSlot): void {
    const state = slot.state
    if (!state || !this.link.isPeer(slot.seat)) return
    const key = lookKey(state.look)
    if ((!slot.proxy || key !== slot.lookKey) && !this.lookReady(state.look, key)) return
    if (!slot.proxy || key !== slot.lookKey) {
      const prev = slot.proxy ? {
        hp: slot.proxy.hp,
        maxHp: slot.proxy.maxHp,
        dead: slot.proxy.dead,
        shieldDurability: slot.proxy.shield.captureDurability(),
      } : null
      this.removeProxy(slot, false)
      const npc = NPC.fromNetworkDescriptor(this.port.scene, lookDescriptor(state.look, guestName(slot.seat), state.x, state.z), this.port.combatEmit)
      npc.coopPuppet = true
      npc.coopRemoteCommand = true
      npc.group.position.set(state.x, state.y, state.z)
      if (prev) {
        npc.restoreCoopHealth(prev.hp, Number(state.maxHp) > 0 ? Number(state.maxHp) : prev.maxHp, prev.dead)
        npc.shield.restoreDurability(prev.shieldDurability)
      } else {
        npc.applyCoopMaxHp(Number(state.maxHp))
      }
      slot.proxy = npc
      slot.actorIds.add(npc.combatantId)
      // Followers keep following their guest across a re-created proxy.
      slot.squad.forEach((member, index) => {
        if (member.tacticalOrder === 'follow') member.assignFollowTarget(npc, index, followLocalOffset(index, member.isMounted))
      })
      slot.lookKey = key
      this.port.npcs.push(npc)
      this.port.registerNpc(npc)
    } else {
      slot.proxy.applyCoopMaxHp(Number(state.maxHp))
    }
    if (slot.proxy) slot.proxy.coopBlockingLevel = clampCoopSkillLevel(state.blockingLevel)
    const wanted = state.mount
    if (wanted && (!slot.proxyMount || slot.proxyMount.type !== wanted.type || slot.proxyMount.disposed)) {
      this.removeProxyMount(slot)
      const mount = new Mount(this.port.scene, wanted.type, wanted.x, wanted.z, wanted.y, wanted.variant as 0)
      mount.coopPuppet = true
      slot.proxyMount = mount
      this.port.mounts.push(mount)
      this.port.registerMount(mount)
    } else if (!wanted) this.removeProxyMount(slot)
  }

  private lookReady(look: CoopLook, key: string): boolean {
    const status = this.lookAssets.get(key)
    if (status) return status !== 'loading'
    this.lookAssets.set(key, 'loading')
    const hero = look.hero && look.hero in HERO_ASSETS ? HERO_ASSETS[look.hero] : undefined
    void Promise.all([HumanoidAssetRegistry.preload(), ...(hero ? [HumanoidAssetRegistry.preloadAsset(hero.descriptor)] : []),
      prepareByzantineEquipment([look.melee, look.shield])])
      .then(() => { this.lookAssets.set(key, 'ready') })
      .catch(error => { console.warn('[coop] guest character assets failed', error); this.lookAssets.set(key, 'failed') })
    return false
  }

  private removeProxyMount(slot: CoopGuestSlot): void {
    const mount = slot.proxyMount
    if (!mount) return
    slot.proxyMount = null
    if (slot.proxy?.mount === mount) slot.proxy.dismountFromMount()
    this.port.unregisterMount(mount)
    removeFrom(this.port.mounts, mount)
    mount.dispose()
  }

  private removeProxy(slot: CoopGuestSlot, withMount = true): void {
    if (withMount) this.removeProxyMount(slot)
    const npc = slot.proxy
    if (!npc) return
    slot.proxy = null
    slot.lookKey = ''
    this.port.unregisterNpc(npc)
    removeFrom(this.port.npcs, npc)
    npc.dispose()
  }

  /** A guest left: its body and squad leave the world; its combat record stays for a reconnect. */
  private releaseSlot(slot: CoopGuestSlot): void {
    slot.ready = false
    slot.state = null
    this.removeProxy(slot)
    this.removeGuestSquad(slot)
  }

  private hostAvatarDescriptor(): { d: NpcNetworkDescriptor; key: string } {
    const look = playerLook(this.port)
    const p = this.port.player.position
    return { d: lookDescriptor(look, '主機', p.x, p.z), key: lookKey(look) }
  }

  /** The world every guest sees this tick: host NPCs and mounts, the host's body and every guest puppet. */
  private worldView(): HostWorldView {
    const view: HostWorldView = { npcs: [], mounts: [], actorFrames: [], mountFrames: [], partners: [] }
    const mountId = (mount: Mount | null | undefined): number => mount && !mount.coopPuppet ? this.mountIds.idOf(mount) ?? COOP_NO_ID : COOP_NO_ID
    for (const mount of this.port.mounts) {
      if (mount.coopPuppet || mount.disposed) continue
      const { id } = this.mountIds.ensure(mount)
      view.mounts.push({ id, mount })
      const p = mount.group.position
      view.mountFrames.push({ id, x: p.x, y: p.y, z: p.z, yaw: mount.group.rotation.y, pitch: mount.group.rotation.x, speed: mount.movementSpeed,
        flags: (mount.dead ? MOUNT_DEAD : 0) | (mount.isAirborne ? MOUNT_AIRBORNE : 0) | (mount.group.visible || mount.dead ? 0 : MOUNT_HIDDEN), hp: mount.currentHp })
    }
    const mayHit = this.port.guestMayHit?.()
    for (const npc of this.port.npcs) {
      if (npc.coopPuppet) continue
      const { id } = this.npcIds.ensure(npc)
      const eq = npc.networkEquipment
      view.npcs.push({ id, npc, key: `${eq.melee ?? ''}|${eq.ranged ?? ''}|${eq.shield ?? ''}`, rim: encodeRimAttitude(allegianceRimAttitude(npc)),
        spare: mayHit && !mayHit(npc) ? 1 : 0 })
      const p = npc.group.position
      const action = npc.combatAnimationAction
      let flags = 0
      if (npc.dead) flags |= ACTOR_DEAD
      if (npc.hasActiveRangedWeapon) flags |= ACTOR_RANGED
      if (npc.shield.shieldRaised) flags |= ACTOR_SHIELD | encodeShieldPoseFlags(npc.networkShieldPose)
      if (npc.sprinting) flags |= ACTOR_SPRINT
      if (!npc.group.visible) flags |= ACTOR_HIDDEN
      if (npc.townWeaponsDrawn) flags |= ACTOR_TOWN_ARMED
      if (npc.shield.shieldBroken) flags |= ACTOR_SHIELD_BROKEN
      view.actorFrames.push({ id, x: p.x, y: p.y, z: p.z, yaw: npc.group.rotation.y, speed: npc.isMounted ? npc.mount!.movementSpeed : npc.networkMovementSpeed,
        action, flags, draw: action === 'bowAim' ? 1 : 0, hp: npc.hp, mountId: mountId(npc.mount) })
    }
    if (!this.port.hostBodyHidden) this.addHostAvatarFrame(view, mountId)
    for (const slot of this.slots.values()) {
      const { proxy, state } = slot
      if (!proxy || !state || !this.link.isPeer(slot.seat)) continue
      const own = slot.proxyMount && !slot.proxyMount.disposed ? slot.proxyMount : null
      view.partners.push({ slot, proxy, state, id: this.npcIds.ensure(proxy).id, mountId: own ? this.mountIds.ensure(own).id : null })
    }
    return view
  }

  private addHostAvatarFrame(view: HostWorldView, mountId: (mount: Mount | null | undefined) => number): void {
    const player = this.port.player
    const avatarId = this.npcIds.ensure(this.hostAvatar as NPC).id
    const feet = playerFeet(player)
    const action = player.combatAnimationAction
    view.actorFrames.push({ id: avatarId, x: feet.x, y: feet.y, z: feet.z, yaw: player.facingYaw,
      speed: player.isMounted ? player.currentMount?.movementSpeed ?? 0 : this.playerSpeed(), action,
      flags: playerActionFlags(this.port, action), draw: player.bowDrawRatio, hp: player.hp, mountId: mountId(player.isMounted ? player.currentMount : null) })
  }

  private describeMount(id: number, mount: Mount): SpawnMount {
    const p = mount.group.position
    return { id, type: mount.type, variant: mount.appearanceVariant, x: p.x, y: p.y, z: p.z, yaw: mount.group.rotation.y }
  }

  private describeActor(id: number, npc: NPC, slot: CoopGuestSlot): SpawnActor {
    const d = npc.networkDescriptor, eq = npc.networkEquipment, p = npc.group.position
    return { id, hp: npc.hp, ...(slot.squad.includes(npc) ? { own: true } : {}), ...(this.port.guestTarget?.(npc) ? { target: true } : {}), d: { ...d, x: p.x, z: p.z, y: undefined,
      loadout: { ...d.loadout, meleeWeaponId: eq.melee, rangedWeaponId: eq.ranged, shieldId: eq.shield, mountId: null } } }
  }

  /** Sent once; each body keeps its wire id when it arrives as an ordinary spawn. */
  private sendReserves(slot: CoopGuestSlot): void {
    if (slot.reservesSent || !this.port.reserves) return
    const actors: SpawnActor[] = [], mounts: SpawnMount[] = []
    for (const { npc, mount } of this.port.reserves() ?? []) {
      actors.push(this.describeActor(this.npcIds.ensure(npc).id, npc, slot))
      if (mount) mounts.push(this.describeMount(this.mountIds.ensure(mount).id, mount))
    }
    if (!actors.length) return
    slot.reservesSent = true
    this.link.sendLarge({ t: 'reserve', actors, mounts })
  }

  private sendSpawns(slot: CoopGuestSlot, world: HostWorldView): void {
    const actors: SpawnActor[] = [], mounts: SpawnMount[] = []
    const liveNpcs = new Set<number>(), liveMounts = new Set<number>(), livePartners = new Set<number>(), livePartnerMounts = new Set<number>()
    for (const { id, mount } of world.mounts) {
      liveMounts.add(id)
      if (slot.sentMounts.has(id)) continue
      slot.sentMounts.set(id, mount)
      mounts.push(this.describeMount(id, mount))
    }
    for (const { id, npc, key } of world.npcs) {
      liveNpcs.add(id)
      if (slot.sentNpcs.get(id)?.key === key) continue
      slot.sentNpcs.set(id, { npc, key })
      actors.push(this.describeActor(id, npc, slot))
    }
    const avatar = this.hostAvatarDescriptor()
    const avatarId = this.npcIds.ensure(this.hostAvatar as NPC).id
    if (!this.port.hostBodyHidden && avatar.key !== slot.hostAvatarKey) {
      slot.hostAvatarKey = avatar.key
      actors.push({ id: avatarId, hp: this.port.player.hp, avatar: true, d: avatar.d })
    }
    // The other guests: shown like the host's body, never hittable through this guest's hits.
    for (const partner of world.partners) {
      if (partner.slot === slot) continue
      livePartners.add(partner.id)
      if (partner.mountId !== null) {
        livePartnerMounts.add(partner.mountId)
        const m = partner.state.mount
        if (m && !slot.sentPartnerMounts.has(partner.mountId)) {
          slot.sentPartnerMounts.add(partner.mountId)
          mounts.push({ id: partner.mountId, type: m.type, variant: m.variant, x: m.x, y: m.y, z: m.z, yaw: m.yaw })
        }
      }
      if (slot.sentPartners.get(partner.id) === partner.slot.lookKey) continue
      slot.sentPartners.set(partner.id, partner.slot.lookKey)
      actors.push({ id: partner.id, hp: partner.proxy.hp, partner: true,
        d: lookDescriptor(partner.state.look, guestName(partner.slot.seat), partner.state.x, partner.state.z) })
    }
    const goneNpcs = [...slot.sentNpcs.keys()].filter(id => !liveNpcs.has(id))
    const goneMounts = [...slot.sentMounts.keys()].filter(id => !liveMounts.has(id))
    for (const id of goneNpcs) slot.sentNpcs.delete(id)
    for (const id of goneMounts) slot.sentMounts.delete(id)
    for (const id of [...slot.sentPartners.keys()]) if (!livePartners.has(id)) { slot.sentPartners.delete(id); goneNpcs.push(id) }
    for (const id of [...slot.sentPartnerMounts]) if (!livePartnerMounts.has(id)) { slot.sentPartnerMounts.delete(id); goneMounts.push(id) }
    if (actors.length || mounts.length || goneNpcs.length || goneMounts.length) {
      this.link.send({ t: 'spawn', actors, mounts, goneNpcs, goneMounts }, slot.seat)
    }
  }

  /**
   * Rim attitudes that changed since this guest last heard: Town retaliation and Duel hostility live
   * only on the host, so the guest cannot work them out. Sent after the spawns they refer to.
   */
  private sendRim(slot: CoopGuestSlot, world: HostWorldView): void {
    const updates: CoopRimUpdate[] = []
    const live = new Set<number>()
    for (const { id, rim } of world.npcs) {
      live.add(id)
      if (slot.sentRim.get(id) === rim) continue
      slot.sentRim.set(id, rim)
      updates.push([id, rim])
    }
    for (const id of slot.sentRim.keys()) if (!live.has(id)) slot.sentRim.delete(id)
    if (updates.length) this.link.send({ t: 'rim', a: updates }, slot.seat)
  }

  /**
   * Which world actors the guest's own hits must pass through, sent when that changes: the host's Town
   * protection rules live only on the host, so without this the guest's blade stops on the first ally.
   */
  private sendSpare(slot: CoopGuestSlot, world: HostWorldView): void {
    const updates: CoopSpareUpdate[] = []
    for (const { id, spare } of world.npcs) {
      if ((slot.sentSpare.get(id) ?? 0) === spare) continue
      slot.sentSpare.set(id, spare)
      updates.push([id, spare])
    }
    for (const id of slot.sentSpare.keys()) if (!slot.sentNpcs.has(id)) slot.sentSpare.delete(id)
    if (updates.length) this.link.send({ t: 'spare', a: updates }, slot.seat)
  }

  private sendSnapshot(slot: CoopGuestSlot, world: HostWorldView): void {
    const actors = [...world.actorFrames], mounts = [...world.mountFrames]
    for (const { slot: other, proxy, state, id, mountId } of world.partners) {
      if (other === slot) continue
      actors.push({ id, x: state.x, y: state.y, z: state.z, yaw: state.yaw, speed: state.speed, action: state.action,
        flags: state.flags | (proxy.dead ? ACTOR_DEAD : 0), draw: state.draw, hp: proxy.hp,
        mountId: state.riding && mountId !== null ? mountId : COOP_NO_ID })
      const m = state.mount
      if (m && mountId !== null) {
        mounts.push({ id: mountId, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: m.pitch, speed: m.speed,
          flags: (m.dead ? MOUNT_DEAD : 0) | (m.airborne ? MOUNT_AIRBORNE : 0), hp: other.proxyMount?.currentHp ?? 0 })
      }
    }
    this.link.sendBinary(encodeSnapshot({ time: this.elapsed, guestHp: slot.proxy?.hp ?? -1, guestMaxHp: slot.proxy?.maxHp ?? 0, actors, mounts }), slot.seat)
  }

  /** Every structure a guest may hit, by key: scene structures, siege vehicles and gates. */
  structures(): Map<string, DamageableObstacle> {
    return coopSiegeStructures(this.port.siegeRamps?.() ?? [], this.port.siegeGates?.() ?? new Map(), new Map(this.port.structures?.() ?? []))
  }

  /** Every structure whose HP reaches the guest: the ones it may hit, then the host-only scenery. */
  private sentStructures(): Map<string, DamageableObstacle> {
    const structures = this.structures()
    for (const [key, structure] of this.port.syncedStructures?.() ?? []) structures.set(key, structure)
    return structures
  }

  /** Push the latest siege ramp & gate wire state to every ready guest immediately (e.g. after KeyG gate toggle). */
  flushSiegeNow(): void {
    if (!this.port.siegeRamps && !this.port.siegeGates) return
    const ready = [...this.slots.values()].filter(slot => slot.ready && this.link.isPeer(slot.seat))
    if (!ready.length) return
    this.siegeTimer = 0
    const siege = coopSiegeWire(this.port.siegeRamps?.() ?? [], this.port.siegeGates?.() ?? new Map()) ?? null
    if (!siege) return
    for (const slot of ready) this.link.send({ t: 'siege', siege }, slot.seat)
  }

  private siegeWire(dt: number): ReturnType<typeof coopSiegeWire> | null {
    if (!this.port.siegeRamps && !this.port.siegeGates) return null
    this.siegeTimer += dt
    if (this.siegeTimer < .4) return null
    this.siegeTimer = 0
    return coopSiegeWire(this.port.siegeRamps?.() ?? [], this.port.siegeGates?.() ?? new Map()) ?? null
  }

  private sendStructures(slot: CoopGuestSlot, structures: ReadonlyMap<string, DamageableObstacle>): void {
    const hp: Array<[string, number]> = []
    for (const [key, structure] of structures) {
      const current = structure.currentHp
      if (slot.sentStructureHp.get(key) === current) continue
      slot.sentStructureHp.set(key, current)
      hp.push([key, current])
    }
    if (hp.length) this.link.send({ t: 'structures', hp }, slot.seat)
  }

  private lastPlayerPos = new THREE.Vector3()
  private lastPlayerTime = 0
  private lastPlayerSpeed = 0
  private playerSpeed(): number {
    const p = this.port.player.position
    const dt = this.elapsed - this.lastPlayerTime
    if (dt > 0) this.lastPlayerSpeed = Math.hypot(p.x - this.lastPlayerPos.x, p.z - this.lastPlayerPos.z) / dt
    this.lastPlayerPos.copy(p)
    this.lastPlayerTime = this.elapsed
    return this.lastPlayerSpeed
  }

  private acceptGuestSquad(slot: CoopGuestSlot, value: unknown): void {
    let members: CareerPersonalSquadMember[]
    try { members = parsePersonalSquad({ members: value })?.members ?? [] } catch { return }
    // Only members with a resolved current loadout can deploy, matching HR deployment.
    members = members.filter(member => member.equipment)
    const key = members.map(member => member.id).join(',')
    if (key === slot.squadKey) return
    this.removeGuestSquad(slot)
    slot.squadKey = key
    slot.pendingSquad = members.length ? members : null
  }

  private async spawnGuestSquad(slot: CoopGuestSlot, members: CareerPersonalSquadMember[]): Promise<void> {
    const generation = slot.squadGeneration
    try { await Promise.all(members.map(member => preloadPersonalSquadMember(member, member.characterFaction))) }
    catch (error) { console.warn('[coop] guest squad assets failed', error); return }
    if (generation !== slot.squadGeneration || !this.link.isPeer(slot.seat)) return
    const batch = gameplayNpcSpawns.batch()
    slot.squadBatch = batch
    const taken: { x: number; z: number }[] = []
    members.forEach((member, index) => batch.enqueue(`coop-guest:${slot.seat}:${member.id}`, () => {
      const anchor = slot.proxy?.combatPosition ?? this.port.player.position
      const yaw = slot.proxy?.group.rotation.y ?? 0
      const back = 3 + Math.floor(index / 6) * 2.2, side = (index % 6 - 2.5) * 2.2
      const wanted = { x: anchor.x - Math.sin(yaw) * back + Math.cos(yaw) * side, z: anchor.z - Math.cos(yaw) * back - Math.sin(yaw) * side }
      const spot = guestSquadSpot(wanted, anchor, taken, this.port.guestSquadSpotClear)
      taken.push(spot)
      const placement = { ...spot, yaw }
      const { npc, mount } = spawnPersonalSquadActor(this.port.scene, member, member.characterFaction, placement, this.port.combatEmit)
      // Not the host's 'player-personal' squad: host mission records and commands never claim it.
      npc.combatOwnership = undefined
      npc.coopRemoteCommand = true
      if (mount) { mount.combatOwner = undefined; this.port.mounts.push(mount); this.port.registerMount(mount) }
      this.port.npcs.push(npc)
      this.port.registerNpc(npc)
      slot.squad.push(npc)
      slot.actorIds.add(npc.combatantId)
      slot.squadIds.add(npc.combatantId)
      if (slot.proxy) npc.assignFollowTarget(slot.proxy, index, followLocalOffset(index, npc.isMounted))
    }))
    batch.seal()
  }

  private removeGuestSquad(slot: CoopGuestSlot): void {
    slot.squadGeneration++
    slot.squadBatch?.cancel()
    slot.squadBatch = null
    slot.pendingSquad = null
    slot.squadKey = ''
    for (const npc of slot.squad.splice(0)) {
      const mount = npc.mount
      if (mount) { npc.dismountFromMount(); this.port.unregisterMount(mount); removeFrom(this.port.mounts, mount); mount.dispose() }
      this.port.unregisterNpc(npc)
      removeFrom(this.port.npcs, npc)
      npc.dispose()
    }
  }

  private followGuest(slot: CoopGuestSlot): void {
    const proxy = slot.proxy
    if (!proxy) return
    slot.squad.forEach((npc, index) => { if (!npc.dead) npc.assignFollowTarget(proxy, index, followLocalOffset(index, npc.isMounted)) })
  }

  private applySquadOrder(slot: CoopGuestSlot, order: SquadOrder | undefined): void {
    if (!order || !TACTICAL_ORDERS.has(order.order)) return
    const npc = slot.sentNpcs.get(Number(order.id))?.npc
    const index = npc ? slot.squad.indexOf(npc) : -1
    if (!npc || index < 0 || npc.dead) return
    if (order.order === 'follow') {
      if (slot.proxy) npc.assignFollowTarget(slot.proxy, index, followLocalOffset(index, npc.isMounted))
      return
    }
    npc.setTacticalOrder(order.order)
    const f = order.formation
    if (f && [f.commandId, f.x, f.z, f.yaw].every(Number.isFinite)) {
      const arrival = f.arrivalOrder && TACTICAL_ORDERS.has(f.arrivalOrder) ? f.arrivalOrder : undefined
      npc.assignFormationTarget(guestFormationId(slot.seat, f.commandId), new THREE.Vector3(f.x, f.y ?? 0, f.z),
        new THREE.Vector3(Math.sin(f.yaw), 0, Math.cos(f.yaw)), Number.isFinite(f.speedLimit) ? f.speedLimit : undefined, arrival)
    }
  }

  private applyGuestHit(slot: CoopGuestSlot, message: CoopMessage): void {
    const proxy = slot.proxy
    const damage = Number(message.damage)
    if (!proxy || proxy.dead || !Number.isFinite(damage) || damage <= 0 || damage > COOP_MAX_SINGLE_HIT_DAMAGE) return
    const id = Number(message.id)
    const contactKind = message.contact === 'shield' || message.contact === 'mount' ? message.contact : 'body'
    const method = message.method === 'projectile' || message.method === 'mount-impact' ? message.method : 'melee'
    const context: CombatDamageContext = {
      source: { ...createNpcCombatActorRef(proxy), armorBreakLevel: clampCoopSkillLevel(slot.state?.armorBreakLevel) },
      method, emit: this.port.combatEmit,
      weaponId: typeof message.weaponId === 'string' ? message.weaponId : undefined,
      contact: { kind: contactKind, time: 0 },
      ...(message.attackSource === 'unarmed' ? { attackSource: 'unarmed' as const } : {}),
    }
    if (message.kind === 'structure') {
      const structure = typeof message.key === 'string' ? this.structures().get(message.key) : undefined
      if (!structure || structure.destroyed) return
      if (this.port.applyGuestStructureHit) this.port.applyGuestStructureHit(structure, damage, context, proxy)
      else if (structure.isDamageableBy(resolveStructureAttackerFaction(proxy.faction, this.port.player.characterFaction))) damageObstacle(structure, damage, context)
      return
    }
    if (message.kind === 'mount') {
      const mount = slot.sentMounts.get(id)
      if (!mount || mount.dead || this.port.acceptsGuestHit?.(mount) === false) return
      if (method === 'melee' && proxy.combatPosition.distanceTo(mount.group.position) > COOP_MAX_MELEE_DISTANCE) return
      if (this.port.applyGuestHit) this.port.applyGuestHit(mount, damage, context, proxy)
      else damageMount(mount, damage, context)
      return
    }
    const npc = slot.sentNpcs.get(id)?.npc
    if (!npc || npc.dead || this.port.acceptsGuestHit?.(npc) === false) return
    if (method === 'melee' && proxy.combatPosition.distanceTo(npc.combatPosition) > COOP_MAX_MELEE_DISTANCE) return
    if (contactKind === 'mount' && npc.mount) context.contact = { kind: 'mount', time: 0, mount: npc.mount }
    if (this.port.applyGuestHit) this.port.applyGuestHit(npc, damage, context, proxy)
    else damageNpc(npc, damage, context)
  }

  private showGuestProjectile(slot: CoopGuestSlot, f: FireEvent | undefined): void {
    if (this.port.projectiles === false) return
    if (!Array.isArray(f) || f.length !== 8 || !f.every(Number.isFinite)) return
    const arrow = new ArrowProjectile(this.port.scene, new THREE.Vector3(f[0], f[1], f[2]), new THREE.Vector3(f[3], f[4], f[5]),
      f[6], 0, Faction.PLAYER, false, (f[7] & 1) ? 'pilum' : 'arrow')
    this.port.markVisualArrow(arrow)
    this.port.arrows.push(arrow)
    // The other guests draw it too (a player-side shot).
    this.fire.push({ from: slot.seat, f: [f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7] & 1] })
  }
}

// ─────────────────────────────────────────── Guest ──────────────────────────

/** `pending` is the time since this mirror was last posed; `frame` is the newest snapshot of it. */
interface MirrorActor { npc: NPC; frame: CoopActorFrame | null; track: FrameTrack<CoopActorFrame>; pending: number }
/** Mirrors this close are always posed: the guest's own blade reads them, and they cast shadows into view. */
const MIRROR_ALWAYS_POSED_DISTANCE = 12
const MIRROR_MAX_POSE_STEP = .2
interface MirrorMount { mount: Mount; frame: CoopMountFrame | null; track: FrameTrack<CoopMountFrame> }

/** Guest-side mission bridge; owns every mirrored actor in the guest Game. */
export class CoopGuestMission {
  private readonly actors = new Map<number, MirrorActor>()
  private readonly mountsById = new Map<number, MirrorMount>()
  private readonly mountIdOf = new WeakMap<Mount, number>()
  private readonly reserveMounts = new MirrorReserve<SpawnMount, Mount>(
    spawn => offScene(this.buildMount(spawn)),
    (mount, _announced, spawn) => {
      this.port.scene.add(mount.group)
      mount.relocateUnspawned(spawn.x, spawn.z)
      mount.group.position.y = spawn.y
      this.admitMount(spawn, mount)
    })
  private readonly reserveActors = new MirrorReserve<SpawnActor, NPC>(
    spawn => offScene(NPC.fromNetworkDescriptor(this.port.scene, spawn.d)),
    (npc, announced, spawn) => {
      this.port.scene.add(npc.group)
      npc.relocateUnspawned(spawn.d.x, spawn.d.z, spawn.d.y)
      const { meleeWeaponId, rangedWeaponId, shieldId } = spawn.d.loadout ?? {}, was = announced.d.loadout
      if (was?.meleeWeaponId !== meleeWeaponId || was?.rangedWeaponId !== rangedWeaponId || was?.shieldId !== shieldId) {
        npc.reequipCoopMirror(meleeWeaponId ?? null, rangedWeaponId ?? null, shieldId ?? null)
      }
      this.admitActor(spawn, npc)
    })
  private readonly actorIdOf = new WeakMap<NPC, number>()
  /** The host's rim attitude per wire id; outlives a mirror rebuilt for new equipment. */
  private readonly rimAttitudes = new Map<number, AllegianceRimAttitude>()
  /** Wire ids the host spares from this guest's own hits (its protected allies); outlives a rebuilt mirror. */
  private readonly spared = new Set<number>()
  private sendTimer = 0
  private tick = 0
  private lastPos = new THREE.Vector3()
  private speed = 0
  private hostHp: number | null = null
  private pendingSelfDamageUntil = 0
  private pendingSelfDamageHp = Infinity
  private ended = false
  /** Mirrors of the guest's own squad; the guest's command menu works on this live list. */
  readonly ownSquad: NPC[] = []
  /** Mirrors the host marked as targets for this guest's attacks (arena opponent). */
  readonly targets: NPC[] = []
  /** The host player's body on this screen; the guest's Player collides with it. */
  hostAvatar: NPC | null = null
  /** The other guests' bodies on this screen; the guest's Player collides with them too. */
  readonly partners: NPC[] = []
  private readonly orderKeys = new WeakMap<NPC, string>()
  private readonly unsubscribe: Array<() => void> = []
  private squadMembers: readonly CareerPersonalSquadMember[] = []
  /** The host's siege vehicles and gates on this screen, once the host sends them. */
  private siege: CoopSiegeMirror | null = null
  private snapshotsSinceJoin = 0
  /** The host moment this page shows; every mirror is placed and animated on it. */
  private readonly clock = new SnapshotClock()
  private readonly shownActor: CoopActorFrame = { id: 0, x: 0, y: 0, z: 0, yaw: 0, speed: 0, action: 'idle', flags: 0, draw: 0, hp: 0, mountId: COOP_NO_ID }
  private readonly shownMount: CoopMountFrame = { id: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, flags: 0, hp: 0 }
  private resolveMirrored!: () => void
  /**
   * Settles once the host's whole world as of this guest's join is on this screen (or the mission ended).
   * The host sends a tick's spawns, siege and structures before that tick's snapshot, so a second snapshot
   * proves everything the first world view carried has arrived and been built.
   */
  readonly mirrored = new Promise<void>(resolve => { this.resolveMirrored = resolve })

  constructor(private readonly port: CoopGamePort, private readonly onEnd: (reason: string) => void, private readonly link: CoopSession = coopSession()) {
    if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { coopGuestMission?: CoopGuestMission }).coopGuestMission = this
    this.unsubscribe.push(
      // The host re-announced the scene this page already mirrors: it got there after this page (the Town
      // return loads on both sides at once), so its new host bridge has not heard this guest yet.
      link.on('launch', message => {
        const id = (message.payload as { id?: unknown } | null | undefined)?.id
        if (typeof id === 'string' && id === coopGuestLaunchId() && !this.ended) this.join()
      }),
      link.on('reserve', message => {
        this.reserveMounts.announce((message.mounts as SpawnMount[] | undefined) ?? [])
        this.reserveActors.announce((message.actors as SpawnActor[] | undefined) ?? [])
      }),
      link.on('spawn', message => this.applySpawns(message)),
      link.on('rim', message => this.applyRim(message.a)),
      link.on('spare', message => this.applySpare(message.a)),
      link.on('ev', message => this.applyEvents(message)),
      link.on('end', () => this.end('主機已結束任務')),
      link.on('missionMerit', message => {
        const record = parseCoopMissionMerit(message.record)
        if (!record) return
        // The guest's own award, by the same single-player rules, in its own save.
        const result = commitCoopMissionMerit(record, coopGuestCareerStorage() ?? localStorage)
        showCoopToast('merit' in result ? `任務${record.victory ? '勝利' : '結束'}：你獲得 ${result.merit} 軍功（已存入你自己的角色）` : result.error)
      }),
      link.on('structures', message => this.applyStructures(message.hp)),
      link.on('siege', message => this.applySiege(message.siege)),
      link.on('skillXp', message => this.applySkillXp(message.e)),
      link.onBinary(bytes => this.applySnapshot(bytes)),
      link.onChange(() => { if (!link.peerConnected) this.end('與主機的連線已中斷') }),
    )
    setDamageInterceptor({
      npc: (npc, damage, context) => this.forwardNpcHit(npc, damage, context),
      mount: (mount, damage, context) => this.forwardMountHit(mount, damage, context),
      player: (_player, damage, context) => this.localPlayerDamage(damage, context),
      obstacle: (obstacle, damage, context) => this.forwardStructureHit(obstacle, damage, context),
    })
    this.lastPos.copy(port.player.position)
    this.join()
  }

  /** Re-announces guest readiness to the host (used when a background simulation worker finishes booting after the page). */
  join(): void {
    this.snapshotsSinceJoin = 0
    this.link.send({ t: 'ready' })
    if (this.squadMembers.length) this.link.send({ t: 'guestSquad', members: this.squadMembers })
  }

  /** DEV console: asks the host what it sees of this guest (its proxy, the enemies nearest to it) and logs the answer. */
  debugHost(): void {
    const off = this.link.on('debugGuests', message => { off(); console.log('[coop] host sees', JSON.stringify(message, null, 2)) })
    this.link.send({ t: 'debugGuests' })
    console.log('[coop] asked the host; this guest reports', JSON.stringify(playerFeet(this.port.player)))
  }

  /** Brings the guest's own HR squad into the host's mission. */
  deploySquad(members: readonly CareerPersonalSquadMember[]): void {
    this.squadMembers = members
    if (members.length) this.link.send({ t: 'guestSquad', members })
  }

  /** Follow from the guest's command menu: every own member follows the guest. */
  requestFollow(): boolean {
    if (!this.ownSquad.some(npc => !npc.dead)) return false
    this.ownSquad.forEach((npc, index) => {
      if (npc.dead) return
      npc.assignFollowTarget(this.port.player, index, followLocalOffset(index, npc.isMounted))
      this.orderKeys.set(npc, this.orderKey(npc))
    })
    this.link.send({ t: 'squadFollow' })
    return true
  }

  private orderKey(npc: NPC): string {
    const f = npc.combatFormationCheckpoint
    return `${npc.tacticalOrder}|${f ? `${f.commandId}:${f.position.x.toFixed(1)}:${f.position.z.toFixed(1)}` : ''}`
  }

  /** The local command menu edits mirror orders; forward each change to the real actor on the host. */
  private sendSquadOrders(): void {
    for (const npc of this.ownSquad) {
      const key = this.orderKey(npc)
      if (this.orderKeys.get(npc) === key) continue
      this.orderKeys.set(npc, key)
      const id = this.actorIdOf.get(npc)
      if (id === undefined || npc.dead) continue
      const f = npc.combatFormationCheckpoint
      const order: SquadOrder = { id, order: npc.tacticalOrder,
        ...(f ? { formation: { commandId: f.commandId, x: f.position.x, y: f.position.y, z: f.position.z, yaw: f.position.yaw, speedLimit: f.speedLimit, arrivalOrder: f.arrivalOrder } } : {}) }
      this.link.send({ t: 'order', o: order })
    }
  }

  dispose(): void {
    setDamageInterceptor(null)
    for (const off of this.unsubscribe) off()
    this.reserveActors.dispose()
    this.reserveMounts.dispose()
    this.siege?.dispose()
    this.siege = null
  }

  /** Every structure this guest may hit, by the host's keys. */
  structures(): Map<string, DamageableObstacle> {
    return coopSiegeStructures(this.siege?.ramps ?? [], this.port.siegeGates?.() ?? new Map(), new Map(this.port.structures?.() ?? []))
  }

  private applySiege(value: unknown): void {
    const wire = parseCoopSiegeWire(value)
    if (!wire || !this.port.siegeMirror || this.ended) return
    this.siege ??= new CoopSiegeMirror({ ...this.port.siegeMirror, gates: this.port.siegeGates?.() ?? new Map() })
    this.siege.apply(wire)
  }

  /** How far behind the host's present the mirrors are shown, in host seconds; a played-back player keeps the same distance. */
  get presentationLag(): number | undefined { return this.clock.lag }

  /** DEV console (`coopGuestMission.presentationStats()`): how the mirrors' clock keeps up; `starvedShare` near 0 is smooth. */
  presentationStats(): Record<string, number | undefined> {
    const { host, real, jitter } = this.clock.gaps, c = this.clock
    return { pace: c.rate, delay: c.delay, lag: c.lag, behindNewest: c.latest - c.shown, hostGap: host, realGapMs: real * 1000,
      jitterMs: jitter * 1000, frames: c.frames, starvedShare: c.frames ? c.starved / c.frames : 0 }
  }

  isMirrorMount(mount: Mount): boolean { return this.mountIdOf.has(mount) }
  mirrorMountId(mount: Mount): number | undefined { return this.mountIdOf.get(mount) }
  mirrorMount(id: number): Mount | null {
    const mount = this.mountsById.get(id)?.mount
    return mount && !mount.dead && !mount.disposed ? mount : null
  }

  /** The other players' bodies here: the host's and every other guest's. */
  get peerBodies(): NPC[] { return this.hostAvatar ? [this.hostAvatar, ...this.partners] : [...this.partners] }

  /** Guest replaces the NPC AI loop with this presentation pass. */
  updateWorld(dt: number): void {
    const deadline = performance.now() + NPC_SPAWN_FRAME_BUDGET_MS
    // Horses first: a rider whose horse is missing would be shown on foot.
    if (this.reserveMounts.build(deadline)) this.reserveActors.build(deadline)
    // Mirrors move and animate on the host's clock, so in a slow Worker step their legs slow with their bodies.
    const shown = this.clock.advance(dt, performance.now()), poseDt = dt * Math.min(1, this.clock.rate)
    const camera = this.port.camera.position, inView = this.port.bodyInView
    const tick = ++this.tick
    for (const { mount, track } of this.mountsById.values()) {
      const span = track.bracket(shown, TELEPORT_DISTANCE)
      if (!span) continue
      const frame = blendMountFrame(span.from, span.to, span.t, this.shownMount)
      const p = mount.group.position
      mount.setCameraDistance(p.distanceTo(camera))
      if (mount.riderPlayer && (frame.flags & MOUNT_DEAD) === 0) {
        // Ridden by this page's player, which moves it.
        mount.group.visible = true
        mount.setInFrustum(true)
        continue
      }
      if (!mount.dead) mount.group.visible = (frame.flags & MOUNT_HIDDEN) === 0
      if (inView) {
        const seen = inView(p, 6)
        mount.setInFrustum(seen)
        if (!seen && !mount.dead && (frame.flags & MOUNT_DEAD) === 0) {
          p.set(frame.x, frame.y, frame.z)
          mount.group.rotation.y = frame.yaw
          mount.movementSpeed = frame.speed
          continue
        }
      }
      mount.updateCoopPuppet(poseDt, frame.x, frame.y, frame.z, frame.yaw, frame.pitch, frame.speed,
        (frame.flags & MOUNT_DEAD) !== 0, (frame.flags & MOUNT_AIRBORNE) !== 0)
    }
    for (const [id, actor] of this.actors) {
      const { npc } = actor
      const distance = npc.group.position.distanceTo(camera)
      const span = actor.track.bracket(shown, TELEPORT_DISTANCE)
      if (!span) { npc.updateCoopPuppet(poseDt, distance, this.idle(npc)); continue }
      const frame = blendActorFrame(span.from, span.to, span.t, this.shownActor)
      const mount = frame.mountId !== COOP_NO_ID ? this.mountsById.get(frame.mountId)?.mount ?? null : null
      syncMountRider(npc, mount)
      if (!npc.dead) npc.group.visible = (frame.flags & ACTOR_HIDDEN) === 0
      actor.pending = Math.min(MIRROR_MAX_POSE_STEP, actor.pending + poseDt)
      if (inView) {
        const seen = distance < MIRROR_ALWAYS_POSED_DISTANCE || inView(npc.combatPosition, mount ? 6 : 2.5)
        npc.setCoopSeen(seen, distance)
        const skip = !seen || (distance > 40 ? (id + tick & 3) !== 0 : distance > 20 && (id + tick & 1) !== 0)
        if (skip && !npc.dead && (frame.flags & ACTOR_DEAD) === 0) {
          npc.moveCoopPuppet(frame.x, frame.y, frame.z, frame.yaw, frame.hp, seen)
          continue
        }
      }
      const step = actor.pending
      actor.pending = 0
      npc.updateCoopPuppet(step, distance, {
        x: frame.x, y: frame.y, z: frame.z, yaw: frame.yaw,
        speed: frame.speed, action: frame.action, ranged: (frame.flags & ACTOR_RANGED) !== 0, shieldRaised: (frame.flags & ACTOR_SHIELD) !== 0,
        sprinting: (frame.flags & ACTOR_SPRINT) !== 0, draw: frame.draw, hp: frame.hp, dead: (frame.flags & ACTOR_DEAD) !== 0,
        shieldPose: decodeShieldPoseFlags(frame.flags),
        ...((frame.flags & (ACTOR_MELEE_STOWED | ACTOR_SHIELD_STOWED)) !== 0
          ? { meleeStowed: (frame.flags & ACTOR_MELEE_STOWED) !== 0, shieldStowed: (frame.flags & ACTOR_SHIELD_STOWED) !== 0 } : {}),
        townArmed: (frame.flags & ACTOR_TOWN_ARMED) !== 0,
        shieldBroken: (frame.flags & ACTOR_SHIELD_BROKEN) !== 0,
      })
    }
    this.siege?.update(dt)
    this.sendSquadOrders()
    if (this.port.playerSimulatedByHost) return
    this.applyHostHp()
    this.sendState(dt)
  }

  /** Game routes the guest player's own projectiles here so the host can draw them. */
  onProjectile(origin: THREE.Vector3, direction: THREE.Vector3, speed: number, kind: ProjectileVisualKind): void {
    this.link.send({ t: 'fire', f: [origin.x, origin.y, origin.z, direction.x, direction.y, direction.z, speed, kind === 'pilum' ? 1 : 0] })
  }

  private end(reason: string): void {
    if (this.ended) return
    this.ended = true
    this.resolveMirrored()
    this.onEnd(reason)
  }

  private idle(npc: NPC): Parameters<NPC['updateCoopPuppet']>[2] {
    const p = npc.group.position
    return { x: p.x, y: p.y, z: p.z, yaw: npc.group.rotation.y, speed: 0, action: 'idle', ranged: false, shieldRaised: false, sprinting: false, draw: 0, hp: npc.hp, dead: npc.dead }
  }

  private applySpawns(message: CoopMessage): void {
    for (const id of (message.goneNpcs as number[] | undefined) ?? []) { this.reserveActors.drop(id); this.removeActor(id); this.rimAttitudes.delete(id); this.spared.delete(id) }
    for (const id of (message.goneMounts as number[] | undefined) ?? []) { this.reserveMounts.drop(id); this.removeMount(id) }
    for (const spawn of (message.mounts as SpawnMount[] | undefined) ?? []) {
      if (this.mountsById.has(spawn.id) || this.reserveMounts.arrive(spawn)) continue
      let mount: Mount
      try { mount = this.buildMount(spawn) } catch { continue }
      this.admitMount(spawn, mount)
    }
    for (const spawn of (message.actors as SpawnActor[] | undefined) ?? []) {
      const previous = this.actors.get(spawn.id)
      // A host NPC keeps its ID for life, so a repeated spawn only says its weapons changed.
      // Avatars may change body too, and a corpse has let go of its weapons: both are built anew.
      if (previous && !previous.npc.dead && !spawn.avatar && !spawn.partner) {
        const { meleeWeaponId, rangedWeaponId, shieldId } = spawn.d.loadout ?? {}
        previous.npc.reequipCoopMirror(meleeWeaponId ?? null, rangedWeaponId ?? null, shieldId ?? null)
        continue
      }
      if (!previous && this.reserveActors.arrive(spawn)) continue
      this.removeActor(spawn.id)
      let npc: NPC
      try { npc = NPC.fromNetworkDescriptor(this.port.scene, spawn.d) } catch (error) { console.warn('[coop] could not mirror actor', error); continue }
      this.admitActor(spawn, npc, previous?.track)
    }
  }

  private buildMount(spawn: SpawnMount): Mount {
    return new Mount(this.port.scene, mountTypeFromSave(spawn.type), spawn.x, spawn.z, spawn.y, spawn.variant as 0)
  }

  private admitMount(spawn: SpawnMount, mount: Mount): void {
    mount.coopPuppet = true
    mount.group.rotation.y = spawn.yaw
    this.mountsById.set(spawn.id, { mount, frame: null, track: new FrameTrack<CoopMountFrame>() })
    this.mountIdOf.set(mount, spawn.id)
    this.port.mounts.push(mount)
    this.port.registerMount(mount)
  }

  private admitActor(spawn: SpawnActor, npc: NPC, track = new FrameTrack<CoopActorFrame>()): void {
    const frame = track.newest
    npc.coopPuppet = true
    // The host's body and the other guests keep the puppet rule (ally); world actors show the host's answer.
    if (!spawn.avatar && !spawn.partner) npc.coopRimAttitude = this.rimAttitudes.get(spawn.id) ?? 'neutral'
    if (spawn.hp < npc.maxHp) npc.takeFallDamage(Math.max(0, npc.maxHp - Math.max(1, spawn.hp)))
    if (frame) npc.group.position.set(frame.x, frame.y, frame.z)
    this.actors.set(spawn.id, { npc, frame, track, pending: 0 })
    this.actorIdOf.set(npc, spawn.id)
    if (spawn.target) this.targets.push(npc)
    if (spawn.avatar) this.hostAvatar = npc
    if (spawn.partner) this.partners.push(npc)
    if (spawn.own) {
      // Mirrors start following the guest, like the real members on the host.
      npc.assignFollowTarget(this.port.player, this.ownSquad.length, followLocalOffset(this.ownSquad.length, npc.isMounted))
      this.orderKeys.set(npc, this.orderKey(npc))
      this.ownSquad.push(npc)
    }
    this.port.npcs.push(npc)
    this.port.registerNpc(npc)
  }

  private applyRim(value: unknown): void {
    for (const [id, attitude] of parseCoopRimUpdates(value)) {
      this.rimAttitudes.set(id, attitude)
      const npc = this.actors.get(id)?.npc
      if (npc && npc.coopRimAttitude) npc.coopRimAttitude = attitude
    }
  }

  private applySpare(value: unknown): void {
    for (const [id, spare] of parseCoopSpareUpdates(value)) {
      if (spare) this.spared.add(id)
      else this.spared.delete(id)
    }
  }

  /** Whether this guest's own blade, arrows, fists and charge may strike this mirror (the host's Town rules). */
  canHit(npc: NPC): boolean {
    const id = this.actorIdOf.get(npc)
    return id === undefined || !this.spared.has(id)
  }

  private removeActor(id: number): void {
    const actor = this.actors.get(id)
    if (!actor) return
    this.actors.delete(id)
    removeFrom(this.ownSquad, actor.npc)
    removeFrom(this.targets, actor.npc)
    removeFrom(this.partners, actor.npc)
    if (this.hostAvatar === actor.npc) this.hostAvatar = null
    this.port.unregisterNpc(actor.npc)
    removeFrom(this.port.npcs, actor.npc)
    actor.npc.dispose()
  }

  private removeMount(id: number): void {
    const entry = this.mountsById.get(id)
    if (!entry) return
    this.mountsById.delete(id)
    for (const actor of this.actors.values()) if (actor.npc.mount === entry.mount) actor.npc.dismountFromMount()
    this.port.unregisterMount(entry.mount)
    removeFrom(this.port.mounts, entry.mount)
    entry.mount.dispose()
  }

  private applySnapshot(bytes: Uint8Array): void {
    const snapshot = decodeSnapshot(bytes)
    if (!snapshot) return
    if (this.clock.receive(snapshot.time, performance.now())) {
      for (const frame of snapshot.actors) {
        const actor = this.actors.get(frame.id)
        if (actor) { actor.frame = frame; actor.track.push(frame, snapshot.time) }
      }
      for (const frame of snapshot.mounts) {
        const entry = this.mountsById.get(frame.id)
        if (entry) { entry.frame = frame; entry.track.push(frame, snapshot.time) }
      }
    }
    this.hostHp = snapshot.guestHp >= 0 ? snapshot.guestHp : null
    if (++this.snapshotsSinceJoin >= 2) this.resolveMirrored()
  }

  private applyEvents(message: CoopMessage): void {
    if (this.port.projectiles === false) return
    for (const f of (message.fire as FireEvent[] | undefined) ?? []) {
      if (!Array.isArray(f) || f.length !== 8 || !f.every(Number.isFinite)) continue
      const arrow = new ArrowProjectile(this.port.scene, new THREE.Vector3(f[0], f[1], f[2]), new THREE.Vector3(f[3], f[4], f[5]),
        f[6], 0, (f[7] & 2) ? Faction.ENEMY : Faction.PLAYER, false, (f[7] & 1) ? 'pilum' : 'arrow')
      this.port.markVisualArrow(arrow)
      this.port.arrows.push(arrow)
    }
  }

  private applyHostHp(): void {
    const player = this.port.player
    if (this.hostHp === null || player.dead) return
    const hp = Math.min(player.maxHp, this.hostHp)
    if (hp <= this.pendingSelfDamageHp + 0.5) {
      this.pendingSelfDamageUntil = 0
      this.pendingSelfDamageHp = Infinity
    }
    if (hp < player.hp - 0.05) {
      // Exact host HP: fall damage skips local hero reductions, the host already applied them.
      player.takeFallDamage(player.hp - Math.max(0, hp), this.port.hpBar)
    } else if (hp > player.hp + 0.05) {
      if (performance.now() < this.pendingSelfDamageUntil) return
      player.setHp(hp)
      this.port.hpBar.setFill(player.hpRatio)
    }
  }

  private applySkillXp(value: unknown): void {
    if (!value || typeof value !== 'object') return
    const raw = value as Record<string, unknown>
    const player = this.port.player
    if (player.dead || player.spectatorOnly) return
    if (raw.kind === 'blocking') {
      const blockedImpact = Number(raw.blockedImpact)
      if (Number.isFinite(blockedImpact) && blockedImpact > 0) player.onShieldBlock?.(blockedImpact)
      return
    }
    const targetType = raw.targetType
    if ((targetType !== 'npc' && targetType !== 'mount') || !isSkillProgressionTarget(targetType)) return
    const target = { targetId: 'coop-target', targetType, name: 'Target', allegiance: Faction.ENEMY } as const
    if (raw.kind === 'armorBreak') {
      const blockedImpact = Number(raw.blockedImpact)
      if (!Number.isFinite(blockedImpact) || blockedImpact <= 0) return
      this.port.combatEmit({ type: 'hit_blocked', source: createPlayerCombatActorRef(player), target, method: 'melee', blockedImpact })
      return
    }
    if (raw.kind === 'damage') {
      const appliedDamage = Number(raw.appliedDamage)
      if (!Number.isFinite(appliedDamage) || appliedDamage <= 0) return
      const method: CombatDamageMethod = raw.method === 'projectile' || raw.method === 'mount-impact' ? raw.method : 'melee'
      this.port.combatEmit({
        type: 'damage_applied',
        source: createPlayerCombatActorRef(player),
        target,
        method,
        ...(typeof raw.weaponId === 'string' ? { weaponId: raw.weaponId } : {}),
        ...(raw.attackSource === 'unarmed' || raw.attackSource === 'xongkoro' ? { attackSource: raw.attackSource } : {}),
        requestedDamage: appliedDamage,
        appliedDamage,
      })
    }
  }

  private sendState(dt: number): void {
    const player = this.port.player
    if (player.spectatorOnly) return
    const p = playerFeet(player)
    if (dt > 0) this.speed = this.speed + (Math.hypot(p.x - this.lastPos.x, p.z - this.lastPos.z) / dt - this.speed) * Math.min(1, dt * 10)
    this.lastPos.set(p.x, p.y, p.z)
    this.sendTimer += dt
    if (this.sendTimer < SNAPSHOT_INTERVAL) return
    this.sendTimer %= SNAPSHOT_INTERVAL
    const action = player.combatAnimationAction
    const ownMount = player.isMounted ? player.currentMount : this.port.ownMount
    const state: CoopGuestState = {
      x: p.x, y: p.y, z: p.z, yaw: player.facingYaw, speed: player.isMounted ? player.currentMount?.movementSpeed ?? 0 : this.speed,
      action, flags: playerActionFlags(this.port, action), draw: player.bowDrawRatio, riding: player.isMounted,
      mount: ownMount && !ownMount.disposed && !this.isMirrorMount(ownMount) ? mountState(ownMount) : null,
      look: playerLook(this.port),
      maxHp: player.maxHp,
      blockingLevel: player.blockingLevel,
      armorBreakLevel: player.armorBreakLevel,
      ...(this.port.borrowedMountKey?.() ? { borrowed: this.port.borrowedMountKey()! } : {}),
    }
    this.link.send({ t: 'guest', s: state })
  }

  private forwardNpcHit(npc: NPC, damage: number, context?: CombatDamageContext): DamageResult | undefined {
    const id = this.actorIdOf.get(npc)
    if (id === undefined) return undefined
    // Only the guest's own attacks count; local puppet-vs-puppet contacts are the host's to judge.
    if (context?.source.actorType !== 'player') return this.ignored(npc.combatantId, npcCombatDisplayName(npc), npc.hpRatio, false, damage)
    const contact = context?.contact?.kind ?? 'body'
    if (contact === 'mount') {
      const mount = context?.contact?.mount ?? npc.mount
      if (mount) return this.forwardMountHit(mount, damage, context) ?? undefined
    }
    if (npc.dead) return { hitSuccess: false, requestedDamage: damage, appliedDamage: 0, blockedImpact: 0, targetId: npc.combatantId, targetName: npcCombatDisplayName(npc), killed: false, hpRatio: 0, isMountHit: false, mountDied: false }
    this.link.send({ t: 'hit', kind: 'npc', id, damage, method: context?.method ?? 'melee', contact, weaponId: context?.weaponId,
      attackSource: context?.attackSource ?? context?.contact?.attackSource })
    const blocked = contact === 'shield'
    const applied = blocked ? 0 : Math.min(npc.hp, damage)
    return {
      hitSuccess: true, requestedDamage: damage, appliedDamage: applied, blockedImpact: blocked ? damage : 0, targetId: npc.combatantId,
      targetName: npcCombatDisplayName(npc), killed: false, hpRatio: Math.max(0, (npc.hp - applied) / npc.maxHp), isMountHit: false, mountDied: false,
    }
  }

  private forwardMountHit(mount: Mount, damage: number, context?: CombatDamageContext): DamageResult | undefined {
    const id = this.mountIdOf.get(mount)
    if (id === undefined) return undefined
    if (context?.source.actorType !== 'player') return this.ignored(`mount:${id}`, mount.mountDisplayName, mount.currentHp / mount.maxHp, true, damage)
    if (!mount.dead) this.link.send({ t: 'hit', kind: 'mount', id, damage, method: context?.method ?? 'melee', contact: 'mount', weaponId: context?.weaponId })
    return {
      hitSuccess: !mount.dead, requestedDamage: damage, appliedDamage: mount.dead ? 0 : Math.min(mount.currentHp, damage), blockedImpact: 0,
      targetId: `mount:${id}`, targetName: mount.mountDisplayName, killed: false,
      hpRatio: Math.max(0, (mount.currentHp - damage) / mount.maxHp), isMountHit: true, mountDied: false,
    }
  }

  /** Structures break only on the host; the guest's own hit is a request, its HP comes back from the host. */
  private forwardStructureHit(structure: DamageableObstacle, damage: number, context?: CombatDamageContext): DamageableObstacleHitResult {
    const unchanged = { appliedDamage: 0, remainingHp: structure.currentHp, hpRatio: structure.hpRatio, destroyed: structure.destroyed }
    if (structure.destroyed || context?.source.actorType !== 'player' || !Number.isFinite(damage) || damage <= 0) return unchanged
    let key: string | undefined
    for (const [candidate, value] of this.structures()) if (value === structure) { key = candidate; break }
    if (!key) return unchanged
    this.link.send({ t: 'hit', kind: 'structure', key, damage, method: context.method, weaponId: context.weaponId })
    const applied = Math.min(structure.currentHp, damage)
    return { appliedDamage: applied, remainingHp: structure.currentHp - applied, hpRatio: (structure.currentHp - applied) / structure.maxHp, destroyed: false }
  }

  private applyStructures(value: unknown): void {
    if (!Array.isArray(value)) return
    const structures = this.structures()
    const synced = this.port.syncedStructures?.()
    let changed = false
    for (const entry of value) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !Number.isFinite(entry[1])) continue
      const structure = structures.get(entry[0]) ?? synced?.get(entry[0]), hp = Number(entry[1])
      if (!structure || structure.destroyed) continue
      if (hp <= 0) changed = structure.destroy() || changed
      else if (hp < structure.currentHp) changed = structure.takeDamage(structure.currentHp - hp).appliedDamage > 0 || changed
    }
    if (changed) this.port.onStructuresApplied?.()
  }

  private ignored(targetId: string, targetName: string, hpRatio: number, isMountHit: boolean, damage: number): DamageResult {
    return { hitSuccess: false, requestedDamage: damage, appliedDamage: 0, blockedImpact: 0, targetId, targetName, killed: false, hpRatio, isMountHit, mountDied: false }
  }

  /** Only the guest's own environment hurts it locally; everything else comes from host HP. */
  private localPlayerDamage(damage: number, context?: CombatDamageContext): DamageResult | undefined {
    if (context?.method === 'fall' && !this.port.playerSimulatedByHost) {
      this.pendingSelfDamageUntil = performance.now() + COOP_SELF_DAMAGE_HOLD_MS
      this.pendingSelfDamageHp = Math.max(0, this.port.player.hp - damage)
      this.link.send({ t: 'selfDamage', damage })
      return undefined
    }
    return { hitSuccess: false, requestedDamage: damage, appliedDamage: 0, blockedImpact: 0, targetId: 'player', targetName: 'Player', killed: false, hpRatio: this.port.player.hpRatio, isMountHit: false, mountDied: false }
  }
}
