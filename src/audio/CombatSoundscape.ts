/**
 * CombatSoundscape.ts
 * Web Audio synthesis for the combat sounds the recorded pack lacks: blade whoosh,
 * shield thud, perfect-parry ring, fist thud, pained and dying cries, mount snorts and
 * falls, structure knocks and collapses, the player's headshot / kill confirms, a low-HP
 * heartbeat, axe chops, the player's footsteps by surface, a distant-battle bed of clashes and
 * shouts, and three-layer dynamic music (calm drone, tension ostinato, battle drums).
 * No new audio files.
 *
 * Owned by SoundManager and sharing its AudioContext. Positional voices go through an
 * HRTF panner (so blows behind the camera sound behind it, falling back to an equal-power
 * stereo pan where HRTF is missing) and a distance roll-off around the listener the scene
 * sets each frame; voice counts are capped like the recorded battle impacts.
 */
import type { CharacterFaction } from '../world/CharacterVisuals'
import type { CombatCry, CryVoice, FootstepSurface, MusicIntensity } from '../combat/CombatFeedback'

type VoiceKind = 'cry' | 'block' | 'impact' | 'confirm' | 'step'
const MAX_VOICES: Record<VoiceKind, number> = { cry: 4, block: 4, impact: 6, confirm: 2, step: 2 }
const AMBIENCE_VOLUME = 0.32

/**
 * Recorded clips (CC0 sources in `public/audio/sfx/README.md`; `<id>.wav`) that replace a synthesized
 * voice once loaded; until then, or if one fails to load, the synthesis plays instead.
 */
export const SOUND_SAMPLES = [
  'roman_pain', 'roman_death', 'viking_pain', 'viking_death', 'bandit_pain',
  'horse_pain', 'horse_death', 'eagle_screech', 'parry_ring', 'wood_hit', 'structure_collapse', 'kill_confirm',
  'step_grass', 'step_snow', 'step_sand', 'step_stone', 'step_wood', 'battle_ambience', 'siege_ramp_roll',
] as const
export type SoundSample = typeof SOUND_SAMPLES[number]

/** Playback level of each clip (all are normalised to a -1 dBFS peak) before distance and the SFX bus. */
const SAMPLE_GAIN: Record<SoundSample, number> = {
  roman_pain: 0.45, roman_death: 0.5, viking_pain: 0.42, viking_death: 0.5, bandit_pain: 0.45,
  horse_pain: 0.45, horse_death: 0.65, eagle_screech: 0.45, parry_ring: 0.7, wood_hit: 0.55, structure_collapse: 0.8,
  kill_confirm: 0.65, step_grass: 0.22, step_snow: 0.22, step_sand: 0.2, step_stone: 0.2, step_wood: 0.2,
  battle_ambience: 0.6, siege_ramp_roll: 0.8,
}
const CRY_SAMPLES: Record<CryVoice, Record<CombatCry, SoundSample>> = {
  roman: { pain: 'roman_pain', death: 'roman_death' },
  viking: { pain: 'viking_pain', death: 'viking_death' },
  // One bandit clip serves both; a death plays it lower and slower.
  bandit: { pain: 'bandit_pain', death: 'bandit_pain' },
}
const STEP_SAMPLES: Record<FootstepSurface, SoundSample> = {
  grass: 'step_grass', snow: 'step_snow', sand: 'step_sand', stone: 'step_stone', wood: 'step_wood',
}
/** A little random pitch so a repeated clip never sounds like the same take. */
const vary = (spread = 0.06): number => 1 - spread + Math.random() * spread * 2
/** Positional voices fall silent beyond this distance (m). */
const AUDIBLE_DISTANCE = 45
/** A collapsing building carries further than a blow. */
const COLLAPSE_AUDIBLE_DISTANCE = 90
const MUSIC_VOLUME = 0.11
const SFX_VOLUME = 0.5
const MUSIC_LOOKAHEAD = 0.25
const BEAT = 0.5 // 120 BPM

// D dorian-ish ostinato for the tension / battle layers (Hz).
const D2 = 73.42, E2 = 82.41, F2 = 87.31, A2 = 110, C3 = 130.81, D3 = 146.83
const OSTINATO = [D2, D2, F2, E2, D2, D2, C3 / 2, E2]
const LAYER_GAINS: Record<MusicIntensity, [calm: number, tension: number, battle: number]> = {
  calm: [1, 0, 0],
  tension: [0.55, 1, 0],
  battle: [0.3, 0.8, 1],
}

export interface ListenerPose { x: number; z: number; /** Camera facing as atan2(dx, dz). */ heading: number }

/**
 * A world point heard from the listener: stereo pan (-1 left … +1 right), distance gain, and its
 * unit direction in the listener's frame (`right` +1 on the right, `front` +1 straight ahead).
 */
export interface Spatial { pan: number; gain: number; distance: number; right: number; front: number }

/**
 * Where a sound at (x, z) sits for the listener. `rolloff` is the gain lost per metre: synthesized
 * blows fade fast; recorded impacts, already silenced past LOD1, only soften with distance.
 */
export function spatialFor(listener: ListenerPose, x: number, z: number, rolloff = 0.12, minGain = 0): Spatial {
  const dx = x - listener.x
  const dz = z - listener.z
  const distance = Math.hypot(dx, dz)
  // Heading grows toward the listener's left; pan is +1 on the right. Sounds on the listener are dead ahead.
  const offset = listener.heading - Math.atan2(dx, dz)
  const right = distance < 0.5 ? 0 : Math.sin(offset)
  const front = distance < 0.5 ? 1 : Math.cos(offset)
  const pan = Math.max(-1, Math.min(1, right * 0.85))
  return { pan, gain: Math.max(minGain, 1 / (1 + distance * rolloff)), distance, right, front }
}

/** A direction-only panner for one voice; `aim` moves it to a new direction (smoothed when `at` is given). */
export interface SpatialPanner { node: AudioNode; aim(spatial: Spatial, at?: number): void }

/**
 * An HRTF panner placed one metre from the default AudioListener (origin, facing -Z) in the sound's
 * direction. Distance stays in `Spatial.gain`, so the panner's own roll-off is off. Without
 * PannerNode it falls back to an equal-power stereo pan; with neither, null.
 */
export function createSpatialPanner(ctx: BaseAudioContext, spatial: Spatial): SpatialPanner | null {
  if (typeof ctx.createPanner === 'function') {
    const panner = ctx.createPanner()
    panner.panningModel = 'HRTF'
    panner.distanceModel = 'inverse'
    panner.refDistance = 1
    panner.rolloffFactor = 0
    const aim = (s: Spatial, at?: number) => {
      const x = s.right
      const z = -s.front
      if (panner.positionX) {
        if (at === undefined) {
          panner.positionX.value = x
          panner.positionY.value = 0
          panner.positionZ.value = z
        } else {
          panner.positionX.setTargetAtTime(x, at, 0.1)
          panner.positionZ.setTargetAtTime(z, at, 0.1)
        }
      } else {
        panner.setPosition(x, 0, z)
      }
    }
    aim(spatial)
    return { node: panner, aim }
  }
  if (typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner()
    const aim = (s: Spatial, at?: number) => {
      if (at === undefined) panner.pan.value = s.pan
      else panner.pan.setTargetAtTime(s.pan, at, 0.1)
    }
    aim(spatial)
    return { node: panner, aim }
  }
  return null
}

/** Per-surface step colour: noise band, its width, a low body thump and the crunch length. */
const STEP_TONE: Record<FootstepSurface, { band: number; q: number; thump: number; length: number; level: number }> = {
  grass: { band: 900, q: 0.9, thump: 0.22, length: 0.09, level: 0.32 },
  snow: { band: 2300, q: 1.4, thump: 0.12, length: 0.16, level: 0.36 },
  sand: { band: 1600, q: 0.8, thump: 0.12, length: 0.12, level: 0.3 },
  stone: { band: 3000, q: 2.2, thump: 0.3, length: 0.05, level: 0.28 },
  wood: { band: 650, q: 2.5, thump: 0.5, length: 0.08, level: 0.3 },
}

export class CombatSoundscape {
  private noise: AudioBuffer | null = null
  private sfxBus: GainNode | null = null
  private musicBus: GainNode | null = null
  private layers: GainNode[] = []
  private drone: OscillatorNode[] = []
  private musicOn = false
  private musicTarget: MusicIntensity = 'calm'
  private nextBeatTime = 0
  private beatIndex = 0
  private heartbeat = false
  private nextHeartbeat = 0
  private readonly voices: Record<VoiceKind, number> = { cry: 0, block: 0, impact: 0, confirm: 0, step: 0 }
  private readonly samples = new Map<SoundSample, AudioBuffer>()
  private ambienceBus: GainNode | null = null
  private ambienceBed: AudioBufferSourceNode | null = null
  private ambienceLevel = 0
  private nextAmbienceEvent = 0
  private rumbleAt: { x: number; z: number } | null = null
  private rumbleLevel = 0
  private rumble: { gain: GainNode; pan: SpatialPanner | null; source: AudioBufferSourceNode; creak: OscillatorNode | null } | null = null
  /** Whether the running ambience bed is the recorded battle loop (which carries its own clashes and shouts). */
  private ambienceRecorded = false
  private listener: ListenerPose = { x: 0, z: 0, heading: 0 }

  constructor(private readonly context: () => AudioContext | null) {}

  /** Pan and gain for a recorded one-shot at a world point; null before the context runs. */
  spatial(x: number, z: number): Spatial {
    return spatialFor(this.listener, x, z, 0.02, 0.4)
  }

  /** A decoded clip from SoundManager; synthesized voices give way to it from the next play. */
  setSample(id: SoundSample, buffer: AudioBuffer): void { this.samples.set(id, buffer) }

  setListener(x: number, z: number, heading: number): void {
    this.listener.x = x
    this.listener.z = z
    this.listener.heading = heading
  }

  // ── One-shots ──

  /** Blade cutting air; heavier weapons sweep lower and longer. */
  playWhoosh(heavy = false): void {
    const ctx = this.ready()
    if (!ctx) return
    const t = ctx.currentTime
    const length = heavy ? 0.32 : 0.2
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = 1.4
    filter.frequency.setValueAtTime(heavy ? 280 : 450, t)
    filter.frequency.exponentialRampToValueAtTime(heavy ? 1100 : 2100, t + length * 0.45)
    filter.frequency.exponentialRampToValueAtTime(heavy ? 380 : 700, t + length)
    const gain = this.envelope(ctx, t, 0.02, length, heavy ? 0.5 : 0.38)
    this.noiseSource(ctx, t, length).connect(filter).connect(gain).connect(this.sfxBus!)
  }

  /** Blade on shield: a wooden thud with a short metallic ring from the boss. */
  playShieldBlock(x: number, z: number, strength: number): void {
    const ctx = this.ready()
    if (!ctx || this.full('block')) return
    const out = this.positional(ctx, x, z)
    if (!out) return
    const t = ctx.currentTime
    const s = Math.min(1, Math.max(0.2, strength))
    this.track('block', 0.35)
    const thud = ctx.createOscillator()
    thud.type = 'sine'
    thud.frequency.setValueAtTime(150, t)
    thud.frequency.exponentialRampToValueAtTime(55, t + 0.14)
    thud.connect(this.envelope(ctx, t, 0.004, 0.18, 0.9 * s)).connect(out)
    thud.start(t)
    thud.stop(t + 0.2)
    const ring = ctx.createOscillator()
    ring.type = 'triangle'
    ring.frequency.value = 740 + Math.random() * 160
    ring.connect(this.envelope(ctx, t, 0.002, 0.3, 0.16 * s)).connect(out)
    ring.start(t)
    ring.stop(t + 0.32)
    const crack = ctx.createBiquadFilter()
    crack.type = 'highpass'
    crack.frequency.value = 1800
    this.noiseSource(ctx, t, 0.05).connect(crack).connect(this.envelope(ctx, t, 0.001, 0.05, 0.5 * s)).connect(out)
  }

  /** A pained grunt or a dying cry in the victim's voice; the synthesized fallback pitches Vikings lower. */
  playCry(cry: CombatCry, voiceOf: CryVoice, x: number, z: number): void {
    const ctx = this.ready()
    if (!ctx || this.full('cry')) return
    const out = this.positional(ctx, x, z)
    if (!out) return
    const death = cry === 'death'
    const clip = CRY_SAMPLES[voiceOf][cry]
    const banditDeath = voiceOf === 'bandit' && death
    const played = this.playSample(ctx, clip, out, 1, banditDeath ? 0.82 * vary(0.03) : vary())
    if (played) { this.track('cry', played); return }
    const faction: CharacterFaction = voiceOf === 'viking' ? 'viking' : 'roman'
    const t = ctx.currentTime
    const length = death ? 0.62 + Math.random() * 0.2 : 0.2 + Math.random() * 0.08
    this.track('cry', length + 0.05)
    const base = (faction === 'viking' ? 112 : 132) * (0.9 + Math.random() * 0.2)
    const voice = ctx.createOscillator()
    voice.type = 'sawtooth'
    voice.frequency.setValueAtTime(base * (death ? 1.35 : 1.2), t)
    voice.frequency.exponentialRampToValueAtTime(base * (death ? 0.62 : 0.85), t + length)
    // "ah" → "uh" formants through two band-pass filters.
    const mix = this.envelope(ctx, t, death ? 0.03 : 0.012, length, death ? 0.55 : 0.42)
    for (const [from, to, q] of [[760, 560, 6], [1250, 1000, 8]] as const) {
      const formant = ctx.createBiquadFilter()
      formant.type = 'bandpass'
      formant.Q.value = q
      formant.frequency.setValueAtTime(from, t)
      formant.frequency.linearRampToValueAtTime(to, t + length)
      voice.connect(formant).connect(mix)
    }
    const breath = ctx.createBiquadFilter()
    breath.type = 'bandpass'
    breath.frequency.value = 1500
    breath.Q.value = 0.8
    this.noiseSource(ctx, t, length).connect(breath).connect(this.envelope(ctx, t, 0.01, length, 0.12)).connect(mix)
    mix.connect(out)
    voice.start(t)
    voice.stop(t + length + 0.02)
  }

  /** Perfect parry: a bright, inharmonic steel ring over the shield thud. */
  playParry(x: number, z: number): void {
    const ctx = this.ready()
    if (!ctx || this.full('block')) return
    const out = this.positional(ctx, x, z)
    if (!out) return
    const played = this.playSample(ctx, 'parry_ring', out, 1, vary(0.04))
    if (played) { this.track('block', played); return }
    const t = ctx.currentTime
    this.track('block', 0.7)
    for (const [frequency, peak, length] of [[1870, 0.32, 0.65], [2950, 0.18, 0.45], [4410, 0.08, 0.25]] as const) {
      const ring = ctx.createOscillator()
      ring.type = 'sine'
      ring.frequency.setValueAtTime(frequency * (0.98 + Math.random() * 0.04), t)
      ring.connect(this.envelope(ctx, t, 0.002, length, peak)).connect(out)
      ring.start(t)
      ring.stop(t + length + 0.02)
    }
    const scrape = ctx.createBiquadFilter()
    scrape.type = 'highpass'
    scrape.frequency.value = 3200
    this.noiseSource(ctx, t, 0.08).connect(scrape).connect(this.envelope(ctx, t, 0.001, 0.08, 0.45)).connect(out)
  }

  /** Bare fist on a body: a dull low thud with a short slap; `volume` follows the target LOD. */
  playPunch(volume = 1): void {
    const ctx = this.ready()
    if (!ctx || this.full('impact')) return
    const t = ctx.currentTime
    this.track('impact', 0.2)
    const level = Math.min(1, Math.max(0, volume))
    const thud = ctx.createOscillator()
    thud.type = 'sine'
    thud.frequency.setValueAtTime(130 + Math.random() * 30, t)
    thud.frequency.exponentialRampToValueAtTime(48, t + 0.1)
    thud.connect(this.envelope(ctx, t, 0.003, 0.14, 0.75 * level)).connect(this.sfxBus!)
    thud.start(t)
    thud.stop(t + 0.16)
    const slap = ctx.createBiquadFilter()
    slap.type = 'bandpass'
    slap.frequency.value = 1100
    slap.Q.value = 0.9
    this.noiseSource(ctx, t, 0.05).connect(slap).connect(this.envelope(ctx, t, 0.001, 0.05, 0.4 * level)).connect(this.sfxBus!)
  }

  /**
   * A wounded mount. A horse squeals with its recording; other mounts (cats, eagles) get a
   * harsh breathy snort over a low grunt that fits any animal.
   */
  playMountPain(x: number, z: number, horse = false): void {
    const ctx = this.ready()
    if (!ctx || this.full('cry')) return
    const out = this.positional(ctx, x, z)
    if (!out) return
    const played = horse ? this.playSample(ctx, 'horse_pain', out, 1, vary()) : 0
    if (played) { this.track('cry', played); return }
    const t = ctx.currentTime
    const length = 0.3 + Math.random() * 0.1
    this.track('cry', length + 0.05)
    const snort = ctx.createBiquadFilter()
    snort.type = 'bandpass'
    snort.Q.value = 2.2
    snort.frequency.setValueAtTime(520, t)
    snort.frequency.exponentialRampToValueAtTime(300, t + length)
    this.noiseSource(ctx, t, length).connect(snort).connect(this.envelope(ctx, t, 0.01, length, 0.6)).connect(out)
    const grunt = ctx.createOscillator()
    grunt.type = 'sawtooth'
    grunt.frequency.setValueAtTime(95 + Math.random() * 20, t)
    grunt.frequency.exponentialRampToValueAtTime(60, t + length)
    const tone = ctx.createBiquadFilter()
    tone.type = 'lowpass'
    tone.frequency.value = 420
    grunt.connect(tone).connect(this.envelope(ctx, t, 0.02, length, 0.3)).connect(out)
    grunt.start(t)
    grunt.stop(t + length + 0.02)
  }

  /** A mount going down: a last snort (a horse's recorded neigh), then its body hitting the ground. */
  playMountFall(x: number, z: number, horse = false): void {
    const ctx = this.ready()
    if (!ctx || this.full('impact')) return
    const out = this.positional(ctx, x, z)
    if (!out) return
    const played = horse ? this.playSample(ctx, 'horse_death', out, 1, vary(0.04)) : 0
    if (played) { this.track('impact', played); return }
    const t = ctx.currentTime
    this.track('impact', 0.9)
    const snort = ctx.createBiquadFilter()
    snort.type = 'bandpass'
    snort.Q.value = 1.6
    snort.frequency.setValueAtTime(600, t)
    snort.frequency.exponentialRampToValueAtTime(220, t + 0.45)
    this.noiseSource(ctx, t, 0.45).connect(snort).connect(this.envelope(ctx, t, 0.02, 0.45, 0.5)).connect(out)
    this.knock(ctx, out, t + 0.38, 70, 28, 0.42, 1)
    const dirt = ctx.createBiquadFilter()
    dirt.type = 'lowpass'
    dirt.frequency.value = 380
    this.noiseSource(ctx, t + 0.38, 0.4).connect(dirt).connect(this.envelope(ctx, t + 0.38, 0.005, 0.4, 0.6)).connect(out)
  }

  /** Weapon or ram on a palisade, wall or gate: a wooden knock with splintering grit. */
  playStructureHit(x: number, z: number, strength: number): void {
    const ctx = this.ready()
    if (!ctx || this.full('impact')) return
    const out = this.positional(ctx, x, z)
    if (!out) return
    const s = Math.min(1, Math.max(0.25, strength))
    const played = this.playSample(ctx, 'wood_hit', out, 0.5 + 0.5 * s, vary())
    if (played) { this.track('impact', played); return }
    const t = ctx.currentTime
    this.track('impact', 0.3)
    this.knock(ctx, out, t, 210 + Math.random() * 40, 120, 0.22, 0.85 * s)
    const grit = ctx.createBiquadFilter()
    grit.type = 'bandpass'
    grit.frequency.value = 900
    grit.Q.value = 1.2
    this.noiseSource(ctx, t, 0.12).connect(grit).connect(this.envelope(ctx, t, 0.002, 0.12, 0.5 * s)).connect(out)
  }

  /** A structure giving way: cracking timber, then a long rumble of falling debris. */
  playStructureCollapse(x: number, z: number): void {
    const ctx = this.ready()
    if (!ctx || this.full('impact')) return
    const out = this.positional(ctx, x, z, COLLAPSE_AUDIBLE_DISTANCE)
    if (!out) return
    const played = this.playSample(ctx, 'structure_collapse', out, 1, vary(0.04))
    if (played) { this.track('impact', played); return }
    const t = ctx.currentTime
    this.track('impact', 1.9)
    const crack = ctx.createBiquadFilter()
    crack.type = 'highpass'
    crack.frequency.value = 1400
    this.noiseSource(ctx, t, 0.18).connect(crack).connect(this.envelope(ctx, t, 0.001, 0.18, 0.55)).connect(out)
    for (const [delay, frequency, level] of [[0.12, 90, 1], [0.42, 140, 0.6], [0.7, 75, 0.8], [1.05, 120, 0.45]] as const) {
      this.knock(ctx, out, t + delay, frequency, frequency * 0.45, 0.35, level)
    }
    const rumble = ctx.createBiquadFilter()
    rumble.type = 'lowpass'
    rumble.frequency.setValueAtTime(520, t + 0.1)
    rumble.frequency.exponentialRampToValueAtTime(140, t + 1.8)
    this.noiseSource(ctx, t + 0.1, 1.7).connect(rumble).connect(this.envelope(ctx, t + 0.1, 0.08, 1.7, 0.75)).connect(out)
  }

  /** The player's arrow found a head: a crisp, high knock that cuts through the battle. */
  playHeadshot(): void {
    const ctx = this.ready()
    if (!ctx || this.full('confirm')) return
    const t = ctx.currentTime
    this.track('confirm', 0.3)
    const tock = ctx.createOscillator()
    tock.type = 'triangle'
    tock.frequency.setValueAtTime(1500, t)
    tock.frequency.exponentialRampToValueAtTime(820, t + 0.07)
    tock.connect(this.envelope(ctx, t, 0.001, 0.12, 0.5)).connect(this.sfxBus!)
    tock.start(t)
    tock.stop(t + 0.14)
    const ping = ctx.createOscillator()
    ping.type = 'sine'
    ping.frequency.value = 2640
    ping.connect(this.envelope(ctx, t + 0.02, 0.002, 0.22, 0.16)).connect(this.sfxBus!)
    ping.start(t + 0.02)
    ping.stop(t + 0.26)
  }

  /**
   * The player's blow took a life: a low, muffled weight under the death cry. The final blow
   * that clears the fight, already slowed on screen, rings longer and deeper.
   */
  playKillConfirm(finalBlow = false): void {
    const ctx = this.ready()
    if (!ctx || this.full('confirm')) return
    const t = ctx.currentTime
    const length = finalBlow ? 1.6 : 0.35
    // The recorded boom carries an ordinary kill; the final blow drops it lower under the tolling fifth.
    const played = this.playSample(ctx, 'kill_confirm', this.sfxBus!, finalBlow ? 1.2 : 1, finalBlow ? 0.75 : vary(0.03))
    if (played && !finalBlow) { this.track('confirm', played); return }
    this.track('confirm', length)
    const body = ctx.createOscillator()
    body.type = 'sine'
    body.frequency.setValueAtTime(finalBlow ? 110 : 150, t)
    body.frequency.exponentialRampToValueAtTime(finalBlow ? 32 : 55, t + length * 0.6)
    body.connect(this.envelope(ctx, t, 0.004, length, finalBlow ? 0.9 : 0.55)).connect(this.sfxBus!)
    body.start(t)
    body.stop(t + length + 0.02)
    if (!finalBlow) return
    // A dark tolling fifth (D–A) that lets the slowed moment hang.
    for (const [frequency, peak] of [[D3, 0.16], [A2 * 2, 0.1]] as const) {
      const toll = ctx.createOscillator()
      toll.type = 'triangle'
      toll.frequency.value = frequency
      toll.connect(this.envelope(ctx, t + 0.05, 0.03, length, peak)).connect(this.sfxBus!)
      toll.start(t + 0.05)
      toll.stop(t + length + 0.1)
    }
  }

  /** Axe bite: a heavy, woody chop layered over the recorded blade hit. */
  playChop(x: number, z: number): void {
    const ctx = this.ready()
    if (!ctx || this.full('impact')) return
    const out = this.positional(ctx, x, z)
    if (!out) return
    const t = ctx.currentTime
    this.track('impact', 0.25)
    this.knock(ctx, out, t, 180 + Math.random() * 30, 70, 0.2, 0.7)
    const bite = ctx.createBiquadFilter()
    bite.type = 'bandpass'
    bite.frequency.value = 1300
    bite.Q.value = 1.6
    this.noiseSource(ctx, t, 0.07).connect(bite).connect(this.envelope(ctx, t, 0.001, 0.07, 0.45)).connect(out)
  }

  /** One footfall of the player; `weight` (0–1) grows with speed so a sprint lands harder. */
  playFootstep(surface: FootstepSurface, weight = 0.5): void {
    const ctx = this.ready()
    if (!ctx || this.full('step')) return
    const tone = STEP_TONE[surface]
    const t = ctx.currentTime
    const w = 0.6 + 0.4 * Math.min(1, Math.max(0, weight))
    const clip = STEP_SAMPLES[surface]
    const played = this.playSample(ctx, clip, this.sfxBus!, w, vary(0.08))
    if (played) { this.track('step', Math.min(played, 0.4)); return }
    this.track('step', tone.length + 0.05)
    const crunch = ctx.createBiquadFilter()
    crunch.type = 'bandpass'
    crunch.frequency.value = tone.band * (0.9 + Math.random() * 0.2)
    crunch.Q.value = tone.q
    this.noiseSource(ctx, t, tone.length).connect(crunch).connect(this.envelope(ctx, t, 0.004, tone.length, tone.level * w)).connect(this.sfxBus!)
    const thump = ctx.createOscillator()
    thump.type = 'sine'
    thump.frequency.setValueAtTime(surface === 'wood' ? 140 : 95, t)
    thump.frequency.exponentialRampToValueAtTime(50, t + 0.06)
    thump.connect(this.envelope(ctx, t, 0.002, 0.08, tone.thump * w)).connect(this.sfxBus!)
    thump.start(t)
    thump.stop(t + 0.1)
  }

  /** A raptor's cry: a raspy, falling whistle with a fast flutter; `volume` follows distance. */
  playEagleScreech(volume = 1): void {
    const ctx = this.ready()
    if (!ctx || this.full('cry')) return
    const level = Math.min(1, Math.max(0, volume))
    const played = this.playSample(ctx, 'eagle_screech', this.sfxBus!, level, vary())
    if (played) { this.track('cry', played); return }
    const t = ctx.currentTime
    const length = 0.55 + Math.random() * 0.25
    this.track('cry', length + 0.05)
    const voice = ctx.createOscillator()
    voice.type = 'sawtooth'
    const top = 2500 + Math.random() * 500
    voice.frequency.setValueAtTime(top * 0.85, t)
    voice.frequency.linearRampToValueAtTime(top, t + 0.06)
    voice.frequency.exponentialRampToValueAtTime(top * 0.62, t + length)
    const flutter = ctx.createOscillator()
    const depth = ctx.createGain()
    flutter.frequency.value = 28
    depth.gain.value = 140
    flutter.connect(depth).connect(voice.frequency)
    const beak = ctx.createBiquadFilter()
    beak.type = 'bandpass'
    beak.frequency.value = 2300
    beak.Q.value = 2.5
    voice.connect(beak).connect(this.envelope(ctx, t, 0.02, length, 0.4 * level)).connect(this.sfxBus!)
    const rasp = ctx.createBiquadFilter()
    rasp.type = 'highpass'
    rasp.frequency.value = 3800
    this.noiseSource(ctx, t, length).connect(rasp).connect(this.envelope(ctx, t, 0.02, length, 0.12 * level)).connect(this.sfxBus!)
    voice.start(t)
    flutter.start(t)
    voice.stop(t + length + 0.02)
    flutter.stop(t + length + 0.02)
  }

  /**
   * The siege ramp being pushed: grinding wheels and creaking timber at `at`, `level` 0–1 with
   * its speed; null stops it. Call every frame while a ramp may move.
   */
  setSiegeRumble(at: { x: number; z: number } | null, level: number): void {
    this.rumbleAt = at ? { x: at.x, z: at.z } : null
    this.rumbleLevel = at ? Math.min(1, Math.max(0, level)) : 0
  }

  /** Distant-battle bed, 0 (off) to 1: a low roar of the crowd with clashes and shouts on top. */
  setAmbience(level: number): void { this.ambienceLevel = Math.min(1, Math.max(0, level)) }

  // ── Continuous layers ──

  setHeartbeat(active: boolean): void { this.heartbeat = active }

  setMusicEnabled(enabled: boolean): void {
    if (enabled === this.musicOn) return
    this.musicOn = enabled
    const ctx = this.context()
    if (!ctx || !this.musicBus) return
    this.musicBus.gain.setTargetAtTime(enabled ? MUSIC_VOLUME : 0, ctx.currentTime, 0.6)
  }

  setMusicIntensity(intensity: MusicIntensity): void { this.musicTarget = intensity }

  /** Call once per frame: crossfades layers and schedules the next beats and heartbeats. */
  update(): void {
    const ctx = this.ready()
    if (!ctx) return
    const t = ctx.currentTime
    if (this.musicOn) {
      if (this.layers.length === 0) this.startMusic(ctx)
      const gains = LAYER_GAINS[this.musicTarget]
      this.layers.forEach((layer, index) => layer.gain.setTargetAtTime(gains[index], t, index === 2 ? 0.35 : 1.2))
      if (this.nextBeatTime < t) this.nextBeatTime = t + 0.05
      while (this.nextBeatTime < t + MUSIC_LOOKAHEAD) {
        this.scheduleBeat(ctx, this.nextBeatTime, this.beatIndex++)
        this.nextBeatTime += BEAT
      }
    }
    this.updateAmbience(ctx, t)
    this.updateRumble(ctx, t)
    if (this.heartbeat) {
      if (this.nextHeartbeat < t) this.nextHeartbeat = t + 0.05
      while (this.nextHeartbeat < t + MUSIC_LOOKAHEAD) {
        this.thump(ctx, this.nextHeartbeat, 0.55)
        this.thump(ctx, this.nextHeartbeat + 0.16, 0.38)
        this.nextHeartbeat += 0.82
      }
    }
  }

  /** Scene exit: silence music, heartbeat and the battle bed; the shared context stays with SoundManager. */
  stop(): void {
    this.heartbeat = false
    this.ambienceLevel = 0
    try { this.ambienceBed?.stop() } catch { /* already stopped */ }
    this.rumbleAt = null
    this.rumbleLevel = 0
    if (this.rumble) {
      try { this.rumble.source.stop(); this.rumble.creak?.stop() } catch { /* already stopped */ }
      this.rumble.gain.disconnect()
      this.rumble = null
    }
    this.ambienceBed = null
    this.ambienceBus?.disconnect()
    this.ambienceBus = null
    this.musicTarget = 'calm'
    const ctx = this.context()
    for (const osc of this.drone) {
      try { osc.stop() } catch { /* already stopped */ }
    }
    this.drone = []
    for (const layer of this.layers) layer.disconnect()
    this.layers = []
    if (ctx && this.musicBus) this.musicBus.gain.setValueAtTime(this.musicOn ? MUSIC_VOLUME : 0, ctx.currentTime)
  }

  // ── Internals ──

  private ready(): AudioContext | null {
    const ctx = this.context()
    // A suspended context would queue these sounds and burst them all on unlock.
    if (!ctx || ctx.state !== 'running') return null
    if (!this.sfxBus) {
      this.sfxBus = ctx.createGain()
      this.sfxBus.gain.value = SFX_VOLUME
      this.sfxBus.connect(ctx.destination)
      this.musicBus = ctx.createGain()
      this.musicBus.gain.value = this.musicOn ? MUSIC_VOLUME : 0
      this.musicBus.connect(ctx.destination)
      const data = new Float32Array(ctx.sampleRate)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      this.noise = ctx.createBuffer(1, data.length, ctx.sampleRate)
      this.noise.copyToChannel(data, 0)
    }
    return ctx
  }

  private updateRumble(ctx: AudioContext, t: number): void {
    const spatial = this.rumbleAt ? spatialFor(this.listener, this.rumbleAt.x, this.rumbleAt.z, 0.04) : null
    const target = spatial && spatial.distance < 120 ? this.rumbleLevel * spatial.gain * 0.7 : 0
    if (!this.rumble) {
      if (target <= 0) return
      const gain = ctx.createGain()
      gain.gain.value = 0
      const pan = spatial ? createSpatialPanner(ctx, spatial) : null
      if (pan) gain.connect(pan.node).connect(this.sfxBus!)
      else gain.connect(this.sfxBus!)
      const recorded = this.samples.get('siege_ramp_roll')
      if (recorded) {
        // The recorded wheels-and-timber loop.
        const source = ctx.createBufferSource()
        source.buffer = recorded
        source.loop = true
        const level = ctx.createGain()
        level.gain.value = SAMPLE_GAIN.siege_ramp_roll
        source.connect(level).connect(gain)
        source.start(t, Math.random() * recorded.duration)
        this.rumble = { gain, pan, source, creak: null }
      } else {
        // Wheels grinding on earth: looped noise kept low.
        const source = ctx.createBufferSource()
        source.buffer = this.noise
        source.loop = true
        const ground = ctx.createBiquadFilter()
        ground.type = 'lowpass'
        ground.frequency.value = 220
        source.connect(ground).connect(gain)
        source.start()
        // Timber creak: a narrow band swept slowly up and down.
        const creak = ctx.createOscillator()
        creak.frequency.value = 0.7
        const sweep = ctx.createGain()
        sweep.gain.value = 160
        const wood = ctx.createBiquadFilter()
        wood.type = 'bandpass'
        wood.frequency.value = 480
        wood.Q.value = 9
        const woodLevel = ctx.createGain()
        woodLevel.gain.value = 0.5
        creak.connect(sweep).connect(wood.frequency)
        source.connect(wood).connect(woodLevel).connect(gain)
        creak.start()
        this.rumble = { gain, pan, source, creak }
      }
    }
    this.rumble.gain.gain.setTargetAtTime(target, t, 0.25)
    if (this.rumble.pan && spatial) this.rumble.pan.aim(spatial, t)
  }

  private updateAmbience(ctx: AudioContext, t: number): void {
    if (!this.ambienceBus) {
      if (this.ambienceLevel <= 0) return
      this.ambienceBus = ctx.createGain()
      this.ambienceBus.gain.value = 0
      this.ambienceBus.connect(ctx.destination)
      const recorded = this.samples.get('battle_ambience')
      this.ambienceRecorded = !!recorded
      if (recorded) {
        // The recorded battle loop, started at a random point so repeat visits don't open the same way.
        const bed = ctx.createBufferSource()
        bed.buffer = recorded
        bed.loop = true
        const bedLevel = ctx.createGain()
        bedLevel.gain.value = SAMPLE_GAIN.battle_ambience
        bed.connect(bedLevel).connect(this.ambienceBus)
        bed.start(t, Math.random() * recorded.duration)
        this.ambienceBed = bed
      }
    }
    if (!this.ambienceBed) {
      // The crowd roar: looped noise through a low band, breathing slowly.
      const roar = ctx.createBiquadFilter()
      roar.type = 'bandpass'
      roar.frequency.value = 420
      roar.Q.value = 0.6
      const bed = ctx.createBufferSource()
      bed.buffer = this.noise
      bed.loop = true
      const bedLevel = ctx.createGain()
      bedLevel.gain.value = 0.5
      bed.connect(roar).connect(bedLevel).connect(this.ambienceBus)
      bed.start()
      this.ambienceBed = bed
      this.nextAmbienceEvent = t
    }
    this.ambienceBus.gain.setTargetAtTime(this.ambienceLevel * AMBIENCE_VOLUME, t, 1.2)
    if (this.ambienceLevel <= 0.02 || this.ambienceRecorded) return
    // Clashes and shouts arrive faster as the fighting grows (≈ 1 → 6 per second).
    while (this.nextAmbienceEvent < t + MUSIC_LOOKAHEAD) {
      const when = Math.max(t, this.nextAmbienceEvent)
      if (Math.random() < 0.7) this.distantClash(ctx, when)
      else this.distantShout(ctx, when)
      this.nextAmbienceEvent = when + (0.15 + Math.random() * 0.7) / (0.25 + this.ambienceLevel)
    }
  }

  /** Steel on steel far off: a dull inharmonic ring with the highs lost to distance. */
  private distantClash(ctx: AudioContext, t: number): void {
    const air = ctx.createBiquadFilter()
    air.type = 'lowpass'
    air.frequency.value = 1800 + Math.random() * 1400
    const pan = ctx.createStereoPanner?.()
    if (pan) pan.pan.value = Math.random() * 1.6 - 0.8
    const level = this.envelope(ctx, t, 0.002, 0.25, 0.12 + Math.random() * 0.18)
    air.connect(level)
    if (pan) level.connect(pan).connect(this.ambienceBus!)
    else level.connect(this.ambienceBus!)
    for (const ratio of [1, 2.76]) {
      const ring = ctx.createOscillator()
      ring.type = 'triangle'
      ring.frequency.value = (900 + Math.random() * 900) * ratio
      ring.connect(air)
      ring.start(t)
      ring.stop(t + 0.27)
    }
  }

  /** A far-off battle cry: a muffled voice rising then falling. */
  private distantShout(ctx: AudioContext, t: number): void {
    const length = 0.5 + Math.random() * 0.5
    const voice = ctx.createOscillator()
    voice.type = 'sawtooth'
    const base = 110 + Math.random() * 60
    voice.frequency.setValueAtTime(base, t)
    voice.frequency.linearRampToValueAtTime(base * 1.25, t + length * 0.35)
    voice.frequency.linearRampToValueAtTime(base * 0.9, t + length)
    const formant = ctx.createBiquadFilter()
    formant.type = 'bandpass'
    formant.frequency.value = 650
    formant.Q.value = 3
    const air = ctx.createBiquadFilter()
    air.type = 'lowpass'
    air.frequency.value = 1200
    const pan = ctx.createStereoPanner?.()
    if (pan) pan.pan.value = Math.random() * 1.6 - 0.8
    const level = this.envelope(ctx, t, 0.08, length, 0.1 + Math.random() * 0.1)
    voice.connect(formant).connect(air).connect(level)
    if (pan) level.connect(pan).connect(this.ambienceBus!)
    else level.connect(this.ambienceBus!)
    voice.start(t)
    voice.stop(t + length + 0.02)
  }

  /**
   * Plays a loaded clip through `out` at its catalogue gain × `volume`; returns how long it sounds
   * (0 when the clip is not loaded, so the caller falls back to synthesis).
   */
  private playSample(ctx: AudioContext, id: SoundSample, out: AudioNode, volume: number, rate = 1): number {
    const buffer = this.samples.get(id)
    if (!buffer) return 0
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    const level = ctx.createGain()
    level.gain.value = SAMPLE_GAIN[id] * Math.max(0, volume)
    source.connect(level).connect(out)
    source.start()
    return buffer.duration / rate
  }

  private full(kind: VoiceKind): boolean { return this.voices[kind] >= MAX_VOICES[kind] }

  private track(kind: VoiceKind, seconds: number): void {
    this.voices[kind]++
    setTimeout(() => { this.voices[kind]-- }, seconds * 1000)
  }

  /** A pitched body blow falling from `from` to `to` Hz. */
  private knock(ctx: AudioContext, out: AudioNode, t: number, from: number, to: number, length: number, level: number): void {
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(to, t + length * 0.5)
    osc.connect(this.envelope(ctx, t, 0.003, length, level)).connect(out)
    osc.start(t)
    osc.stop(t + length + 0.02)
  }

  private noiseSource(ctx: AudioContext, t: number, seconds: number): AudioBufferSourceNode {
    const source = ctx.createBufferSource()
    source.buffer = this.noise
    // The buffer holds one second; longer rumbles loop it rather than stop at its end.
    source.loop = true
    const offset = Math.random() * 0.5
    source.start(t, offset, seconds + 0.02)
    return source
  }

  /** Attack then exponential release to silence over `length`. */
  private envelope(ctx: AudioContext, t: number, attack: number, length: number, peak: number): GainNode {
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length)
    return gain
  }

  /** Direction and distance gain for a world point; null when it is out of earshot. */
  private positional(ctx: AudioContext, x: number, z: number, range = AUDIBLE_DISTANCE): AudioNode | null {
    const spatial = spatialFor(this.listener, x, z)
    if (spatial.distance > range) return null
    const gain = ctx.createGain()
    gain.gain.value = spatial.gain
    const panner = createSpatialPanner(ctx, spatial)
    if (panner) {
      gain.connect(panner.node).connect(this.sfxBus!)
    } else {
      gain.connect(this.sfxBus!)
    }
    return gain
  }

  private startMusic(ctx: AudioContext): void {
    for (let i = 0; i < 3; i++) {
      const layer = ctx.createGain()
      layer.gain.value = 0
      layer.connect(this.musicBus!)
      this.layers.push(layer)
    }
    // Calm: a detuned drone on D and A through a slowly breathing low-pass.
    const pad = ctx.createBiquadFilter()
    pad.type = 'lowpass'
    pad.frequency.value = 520
    pad.Q.value = 0.7
    const lfo = ctx.createOscillator()
    const lfoDepth = ctx.createGain()
    lfo.frequency.value = 0.07
    lfoDepth.gain.value = 180
    lfo.connect(lfoDepth).connect(pad.frequency)
    pad.connect(this.layers[0])
    for (const [frequency, detune] of [[D2, -6], [D2, 7], [A2, 0], [D3, 3]] as const) {
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.value = frequency
      osc.detune.value = detune
      const level = ctx.createGain()
      level.gain.value = frequency > A2 ? 0.12 : 0.22
      osc.connect(level).connect(pad)
      osc.start()
      this.drone.push(osc)
    }
    lfo.start()
    this.drone.push(lfo)
  }

  private scheduleBeat(ctx: AudioContext, t: number, index: number): void {
    // Tension: plucked low strings on every beat.
    const note = OSTINATO[index % OSTINATO.length]
    const string = ctx.createOscillator()
    string.type = 'sawtooth'
    string.frequency.value = note
    const tone = ctx.createBiquadFilter()
    tone.type = 'lowpass'
    tone.frequency.setValueAtTime(900, t)
    tone.frequency.exponentialRampToValueAtTime(220, t + 0.4)
    string.connect(tone).connect(this.envelope(ctx, t, 0.01, 0.45, 0.5)).connect(this.layers[1])
    string.start(t)
    string.stop(t + 0.48)
    // Battle: war drums — low hit on 1 and 3 of each bar, toms between, a rattle on the last eighth.
    const step = index % 4
    this.drum(ctx, t, step === 0 || step === 2 ? 62 : 95, step === 0 ? 1 : 0.6)
    if (step === 3) this.drum(ctx, t + BEAT / 2, 120, 0.45)
    if (index % 8 === 7) {
      const snare = ctx.createBiquadFilter()
      snare.type = 'bandpass'
      snare.frequency.value = 2400
      this.noiseSource(ctx, t + BEAT / 2, 0.12).connect(snare).connect(this.envelope(ctx, t + BEAT / 2, 0.003, 0.12, 0.45)).connect(this.layers[2])
    }
  }

  private drum(ctx: AudioContext, t: number, frequency: number, level: number): void {
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(frequency * 1.8, t)
    osc.frequency.exponentialRampToValueAtTime(frequency, t + 0.06)
    osc.connect(this.envelope(ctx, t, 0.003, 0.32, level)).connect(this.layers[2])
    osc.start(t)
    osc.stop(t + 0.34)
  }

  private thump(ctx: AudioContext, t: number, level: number): void {
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(70, t)
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.12)
    osc.connect(this.envelope(ctx, t, 0.005, 0.16, level)).connect(this.sfxBus!)
    osc.start(t)
    osc.stop(t + 0.18)
  }
}
