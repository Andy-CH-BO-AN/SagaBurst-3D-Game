/**
 * CombatSoundscape.ts
 * Web Audio synthesis for the combat sounds the recorded pack lacks: blade whoosh,
 * shield thud, perfect-parry ring, fist thud, pained and dying cries, mount snorts and
 * falls, structure knocks and collapses, the player's headshot / kill confirms, a low-HP
 * heartbeat, and three-layer dynamic music (calm drone, tension ostinato, battle drums).
 * No new audio files.
 *
 * Owned by SoundManager and sharing its AudioContext. Positional voices use an
 * equal-power stereo pan and distance roll-off around the listener the scene sets
 * each frame; voice counts are capped like the recorded battle impacts.
 */
import type { CharacterFaction } from '../world/CharacterVisuals'
import type { CombatCry, MusicIntensity } from '../combat/CombatFeedback'

type VoiceKind = 'cry' | 'block' | 'impact' | 'confirm'
const MAX_VOICES: Record<VoiceKind, number> = { cry: 4, block: 4, impact: 6, confirm: 2 }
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
  private readonly voices: Record<VoiceKind, number> = { cry: 0, block: 0, impact: 0, confirm: 0 }
  private listener: ListenerPose = { x: 0, z: 0, heading: 0 }

  constructor(private readonly context: () => AudioContext | null) {}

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

  /** A short pained grunt or a falling death cry; Viking voices sit a little lower. */
  playCry(cry: CombatCry, faction: CharacterFaction, x: number, z: number): void {
    const ctx = this.ready()
    if (!ctx || this.full('cry')) return
    const out = this.positional(ctx, x, z)
    if (!out) return
    const t = ctx.currentTime
    const death = cry === 'death'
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

  /** A wounded mount: a harsh breathy snort over a low grunt (fits horse, cat and bird alike). */
  playMountPain(x: number, z: number): void {
    const ctx = this.ready()
    if (!ctx || this.full('cry')) return
    const out = this.positional(ctx, x, z)
    if (!out) return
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

  /** A mount going down: a last snort, then its body hitting the ground. */
  playMountFall(x: number, z: number): void {
    const ctx = this.ready()
    if (!ctx || this.full('impact')) return
    const out = this.positional(ctx, x, z)
    if (!out) return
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
    const t = ctx.currentTime
    const s = Math.min(1, Math.max(0.25, strength))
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
    if (this.heartbeat) {
      if (this.nextHeartbeat < t) this.nextHeartbeat = t + 0.05
      while (this.nextHeartbeat < t + MUSIC_LOOKAHEAD) {
        this.thump(ctx, this.nextHeartbeat, 0.55)
        this.thump(ctx, this.nextHeartbeat + 0.16, 0.38)
        this.nextHeartbeat += 0.82
      }
    }
  }

  /** Scene exit: silence music and heartbeat; the shared context stays with SoundManager. */
  stop(): void {
    this.heartbeat = false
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

  /** Pan and distance gain for a world point; null when it is out of earshot. */
  private positional(ctx: AudioContext, x: number, z: number, range = AUDIBLE_DISTANCE): AudioNode | null {
    const dx = x - this.listener.x
    const dz = z - this.listener.z
    const distance = Math.hypot(dx, dz)
    if (distance > range) return null
    const gain = ctx.createGain()
    gain.gain.value = 1 / (1 + distance * 0.12)
    // Heading grows toward the listener's left; pan is +1 on the right.
    const relative = this.listener.heading - Math.atan2(dx, dz)
    const pan = distance < 0.5 ? 0 : Math.sin(relative)
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner()
      panner.pan.value = Math.max(-1, Math.min(1, pan * 0.85))
      gain.connect(panner).connect(this.sfxBus!)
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
