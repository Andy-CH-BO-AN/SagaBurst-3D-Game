/**
 * CombatFeedback.ts
 * Presentation decisions for one settled combat event: which impact effect to spawn,
 * how the local player's damage number and hit marker read, and whether the player
 * should see a hurt flash. Pure data; the scene owns rendering, DOM and audio.
 *
 * Like CombatFeel, nothing here can change damage, HP, attribution or merit.
 */
import type { CombatEvent } from './CombatAttribution'
import type { CharacterFaction } from '../world/CharacterVisuals'
import { PLAYER_ACTOR_ID } from '../camera/CombatFeel'
import { WEAPONS } from '../rpg/WeaponDatabase'
import { Faction } from './CombatFaction'

// ── Player preferences (independent of the hit-stop / shake toggle) ──

const BLOOD_KEY = 'sagaburst_blood_mist_v1'
const MUSIC_KEY = 'sagaburst_dynamic_music_v1'

function readFlag(key: string): boolean {
  try {
    return globalThis.localStorage?.getItem(key) !== '0'
  } catch {
    return true
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    globalThis.localStorage?.setItem(key, value ? '1' : '0')
  } catch {
    // Storage may be unavailable; the choice still applies to this session.
  }
}

let bloodMist = readFlag(BLOOD_KEY)
let dynamicMusic = readFlag(MUSIC_KEY)

/** Blood mist on body hits; off swaps it for plain sparks. On by default. */
export function isBloodMistEnabled(): boolean { return bloodMist }
export function setBloodMistEnabled(value: boolean): void { bloodMist = value; writeFlag(BLOOD_KEY, value) }
/** Calm / tension / battle music layers. On by default. */
export function isDynamicMusicEnabled(): boolean { return dynamicMusic }
export function setDynamicMusicEnabled(value: boolean): void { dynamicMusic = value; writeFlag(MUSIC_KEY, value) }

// ── Impact effects ──

export type ImpactKind = 'spark' | 'blood' | 'dust' | 'chips'

export interface ImpactSpec {
  kind: ImpactKind
  /** 0–1; scales particle count and speed. */
  strength: number
  /** Spawn at the target's feet instead of chest height. */
  atFeet: boolean
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** Impact detail follows the target's character LOD: full at LOD0, trimmed at LOD1, none at LOD2. */
export type ImpactDetail = 'full' | 'reduced' | 'none'
export function impactDetailForLod(lod: number): ImpactDetail {
  return lod <= 0 ? 'full' : lod === 1 ? 'reduced' : 'none'
}

/** Up to two layered impacts per event (e.g. a lance charge throws blood and dust). */
export function impactsFor(event: CombatEvent, blood = isBloodMistEnabled()): ImpactSpec[] {
  switch (event.type) {
    case 'hit_blocked':
      return [{ kind: 'spark', strength: 0.45 + 0.55 * clamp01(event.blockedImpact / 60), atFeet: false }]
    case 'damage_applied': {
      if (event.appliedDamage <= 0) return []
      if (event.method === 'fall') return [{ kind: 'dust', strength: 0.6, atFeet: true }]
      if (event.target.targetType === 'training') return [{ kind: 'chips', strength: 0.3 + 0.5 * clamp01(event.appliedDamage / 120), atFeet: false }]
      const strength = 0.3 + 0.7 * clamp01(event.appliedDamage / 120)
      const body: ImpactSpec = blood ? { kind: 'blood', strength, atFeet: false } : { kind: 'spark', strength: strength * 0.6, atFeet: false }
      if (event.method === 'mount-impact' || event.attackSource === 'xongkoro') return [body, { kind: 'dust', strength: 0.5 + 0.5 * strength, atFeet: true }]
      return [body]
    }
    case 'actor_killed':
      // The body hits the ground; mounts throw a bigger cloud.
      return [{ kind: 'dust', strength: event.target.targetType === 'mount' ? 1 : 0.55, atFeet: true }]
    case 'structure_damaged':
      return structureImpactsFor(event.appliedDamage, false)
    case 'structure_destroyed':
      return structureImpactsFor(1, true)
  }
}

/** Wood and stone chips for a structure hit; a destroyed structure also throws a dust cloud. */
export function structureImpactsFor(appliedDamage: number, destroyed: boolean): ImpactSpec[] {
  if (destroyed) return [{ kind: 'chips', strength: 1, atFeet: false }, { kind: 'dust', strength: 1, atFeet: true }]
  return appliedDamage > 0 ? [{ kind: 'chips', strength: 0.4 + 0.6 * clamp01(appliedDamage / 120), atFeet: false }] : []
}

// ── Local player's own read: damage number tier, hit marker, hurt flash ──

export type DamageNumberStyle = 'normal' | 'heavy' | 'charge' | 'self'
export type HitMarker = 'hit' | 'heavy' | 'kill' | 'blocked'

/** Damage at or above this reads as a heavy hit. */
export const HEAVY_HIT_DAMAGE = 60

export interface PlayerFeedback {
  marker?: HitMarker
  /** Style for the floating number of this exact amount. */
  numberStyle?: DamageNumberStyle
  /** Red screen flash, 0–1, plus the actor that struck the player for the direction arc. */
  hurt?: { strength: number; fromActorId?: string }
  /** A short floating word above the target ("擊殺"). */
  label?: string
}

export function playerFeedbackFor(event: CombatEvent, playerId = PLAYER_ACTOR_ID): PlayerFeedback | null {
  const byPlayer = event.source.actorId === playerId
  const toPlayer = event.target.targetId === playerId
  if (toPlayer) {
    if (event.type === 'hit_blocked' && event.parried) return { marker: 'blocked', label: '完美格擋' }
    // A fall is credited to whoever unhorsed the player, but the hurt has no direction to point at.
    if (event.type !== 'damage_applied' || event.appliedDamage <= 0) return null
    const directional = !byPlayer && event.method !== 'fall'
    return {
      hurt: { strength: 0.35 + 0.65 * clamp01(event.appliedDamage / 60), ...(directional ? { fromActorId: event.source.actorId } : {}) },
      numberStyle: 'self',
    }
  }
  if (!byPlayer) return null
  switch (event.type) {
    case 'damage_applied': {
      if (event.appliedDamage <= 0) return null
      const charge = event.method === 'mount-impact' || event.attackSource === 'xongkoro'
        || (event.method === 'melee' && event.source.isMounted === true && event.appliedDamage >= HEAVY_HIT_DAMAGE)
      const heavy = event.appliedDamage >= HEAVY_HIT_DAMAGE
      if (event.headshot) return { marker: 'heavy', numberStyle: 'heavy', label: '爆頭' }
      return { marker: heavy || charge ? 'heavy' : 'hit', numberStyle: charge ? 'charge' : heavy ? 'heavy' : 'normal' }
    }
    case 'hit_blocked':
      return { marker: 'blocked', label: event.parried ? '被格開' : '格擋' }
    case 'actor_killed':
      return event.target.targetType === 'training' ? null : { marker: 'kill', label: '擊殺' }
    case 'structure_damaged':
      return event.appliedDamage > 0 ? { marker: 'hit' } : null
    case 'structure_destroyed':
      return { marker: 'kill', label: '摧毀' }
  }
}

// ── Voice ──

export type CombatCry = 'pain' | 'death'

/** A pained grunt or a death cry for a humanoid target; mounts and structures stay silent here. */
export function cryFor(event: CombatEvent): { cry: CombatCry; voice: CryVoice } | null {
  const humanoid = event.target.targetType === 'npc' || event.target.targetType === 'player'
  if (!humanoid || !event.target.characterFaction) return null
  const voice = cryVoiceFor(event.target.allegiance, event.target.characterFaction)
  if (event.type === 'actor_killed') return { cry: 'death', voice }
  if (event.type === 'damage_applied' && event.appliedDamage >= 8 && event.contactKind !== 'shield') {
    return { cry: 'pain', voice }
  }
  return null
}

/** Whose voice a cry is in: bandits are a scruffier lot than either army's soldiers. */
export type CryVoice = CharacterFaction | 'bandit'
export function cryVoiceFor(allegiance: Faction | undefined, faction: CharacterFaction): CryVoice {
  return allegiance === Faction.BANDIT ? 'bandit' : faction
}

// ── Synthesized combat cues ──

/**
 * `headshot` and `kill` confirm the local player's own blow and play unpositioned;
 * the rest sound where they happen.
 */
export type CombatCue = 'parry' | 'headshot' | 'kill' | 'mountPain' | 'mountFall' | 'structureHit' | 'structureCollapse'
export const CONFIRM_CUES: ReadonlySet<CombatCue> = new Set(['headshot', 'kill'])

/**
 * Axes bite with a heavy chop layered over the recorded blade hit; every other melee
 * weapon (swords, daggers, lances, fists) keeps the recording alone.
 */
export function meleeChopFor(event: CombatEvent): boolean {
  if (event.type !== 'damage_applied' || event.method !== 'melee' || event.appliedDamage <= 0 || event.contactKind === 'shield') return false
  return event.weaponId !== undefined && WEAPONS[event.weaponId]?.animationKind === 'axe'
}

/** Below this a mount takes the blow without a snort, like the humanoid pain threshold. */
const MOUNT_PAIN_DAMAGE = 8

export function combatCuesFor(event: CombatEvent, playerId = PLAYER_ACTOR_ID): CombatCue[] {
  const byPlayer = event.source.actorId === playerId
  switch (event.type) {
    case 'hit_blocked':
      return event.parried ? ['parry'] : []
    case 'damage_applied': {
      const cues: CombatCue[] = []
      if (event.headshot && byPlayer) cues.push('headshot')
      if (event.target.targetType === 'mount' && event.method !== 'fall') {
        if (event.mountKilled) cues.push('mountFall', ...(byPlayer ? ['kill' as const] : []))
        else if (event.appliedDamage >= MOUNT_PAIN_DAMAGE) cues.push('mountPain')
      }
      return cues
    }
    case 'actor_killed':
      return byPlayer && event.target.targetType !== 'training' && event.target.targetId !== playerId ? ['kill'] : []
    case 'structure_damaged':
      return event.appliedDamage > 0 ? ['structureHit'] : []
    case 'structure_destroyed':
      return ['structureCollapse']
  }
}

// ── Battlefield ambience ──

/** Each clash adds this much battle energy; the energy halves every AMBIENCE_HALF_LIFE seconds. */
export const AMBIENCE_HALF_LIFE = 3
/** Energy at which the distant-battle bed reaches full level (≈ a dozen clashes in a few seconds). */
const AMBIENCE_FULL_ENERGY = 14
/** Clashes farther than this from the camera are beyond earshot of the battle bed. */
export const AMBIENCE_RADIUS = 220

/** A blow, block or death anywhere in earshot feeds the distant-battle bed; structures and falls do not. */
export function ambienceWeightFor(event: CombatEvent): number {
  switch (event.type) {
    case 'damage_applied': return event.appliedDamage > 0 && event.method !== 'fall' && event.method !== 'siege' ? 1 : 0
    case 'hit_blocked': return 1
    case 'actor_killed': return 1.5
    default: return 0
  }
}

export function decayAmbienceEnergy(energy: number, dt: number): number {
  return energy * Math.pow(0.5, dt / AMBIENCE_HALF_LIFE)
}

/** 0 (silent) to 1 (full battle bed); a single skirmish stays faint. */
export function ambienceLevelFor(energy: number): number {
  return clamp01((energy - 1) / (AMBIENCE_FULL_ENERGY - 1))
}

// ── Footsteps ──

export type FootstepSurface = 'grass' | 'snow' | 'sand' | 'stone' | 'wood'

/** Below this ground speed (m/s) the player is standing or shuffling: no steps. */
const FOOTSTEP_MIN_SPEED = 1.2

/** Ground speed of a full sprint (Player walk 8 m/s × sprint 2). */
export const FOOTSTEP_SPRINT_SPEED = 16

/** Seconds between steps at a ground speed: a walk (8 m/s) paces ≈ 0.46 s, a sprint ≈ 0.3 s. */
/** Faster than any run: a teleport, respawn or fall, not a stride. */
const FOOTSTEP_MAX_SPEED = 30
/** Feet this far above the terrain stand on a walkway, rampart, ramp or bridge deck. */
const RAISED_FOOTING = 0.6

export function footstepInterval(speed: number): number | null {
  if (!(speed >= FOOTSTEP_MIN_SPEED) || speed > FOOTSTEP_MAX_SPEED) return null
  return Math.min(0.55, Math.max(0.26, 0.62 - speed * 0.02))
}

/** The scene's open ground, or planks once the feet stand clear of the terrain. */
export function footingSurface(ground: FootstepSurface, feetY: number, terrainY: number): FootstepSurface {
  return feetY - terrainY > RAISED_FOOTING ? 'wood' : ground
}

// ── Dynamic music ──

export type MusicIntensity = 'calm' | 'tension' | 'battle'

/** Hostiles within this range count toward the music state. */
export const MUSIC_ENEMY_RADIUS = 40
/** Battle layer holds this long after the player last traded blows. */
export const MUSIC_BATTLE_HOLD_SECONDS = 6

/**
 * Battle when the player traded blows recently or a crowd of hostiles is close;
 * tension when any hostile is within range; calm otherwise.
 */
export function musicIntensityFor(nearbyHostiles: number, secondsSincePlayerCombat: number): MusicIntensity {
  if (secondsSincePlayerCombat < MUSIC_BATTLE_HOLD_SECONDS || nearbyHostiles >= 6) return 'battle'
  return nearbyHostiles > 0 ? 'tension' : 'calm'
}

/** Below this HP ratio the player hears a heartbeat. */
export const LOW_HP_HEARTBEAT_RATIO = 0.3
