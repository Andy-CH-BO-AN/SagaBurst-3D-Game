/**
 * UiSounds.ts
 * Synthesized interface and mode sounds that live outside any one scene: button clicks,
 * purchase coins, result stingers (victory / defeat / draw), promotion fanfare, countdown
 * ticks with a start horn, and an arena crowd cheer. Recorded clips (`public/audio/sfx`) replace
 * the victory and defeat stingers, purchase coins, countdown ticks, start horn and crowd once
 * loaded; until then, or if one fails, the synthesis plays.
 *
 * One shared AudioContext, created on the first user gesture so autoplay policy never
 * queues a burst of sounds. Every call is fail-safe: without Web Audio nothing plays.
 */

import { publicAssetUrl } from '../assets/publicAssetUrl'

export type Stinger = 'victory' | 'defeat' | 'draw' | 'promotion' | 'purchase'
export type CountdownCue = 'tick' | 'final' | 'go'
export type CountdownPhase = 'counting' | 'started' | 'other'

const UI_VOLUME = 0.42
/** Ticks sound for the last seconds only; a 10 s race countdown stays quiet until then. */
const AUDIBLE_TICKS = 3

/**
 * Turns a per-frame countdown into cues: a tick as each of the last three whole seconds
 * begins, a higher tick on the last one, and `go` once, only when counting gives way to the
 * start (a pause or a cancelled countdown is silent).
 */
export class CountdownCues {
  private lastSecond: number | null = null
  private counting = false

  update(phase: CountdownPhase, remaining: number): CountdownCue | null {
    if (phase === 'counting') {
      this.counting = true
      const second = Math.ceil(remaining)
      if (second === this.lastSecond) return null
      this.lastSecond = second
      if (second < 1 || second > AUDIBLE_TICKS) return null
      return second === 1 ? 'final' : 'tick'
    }
    const started = this.counting && phase === 'started'
    this.counting = false
    this.lastSecond = null
    return started ? 'go' : null
  }
}

let ctx: AudioContext | null = null
let bus: GainNode | null = null
let noise: AudioBuffer | null = null
let installed = false

type UiClip = 'victory_horns' | 'defeat_horn' | 'coins' | 'countdown_tick' | 'race_start_horn' | 'crowd_cheer'
/** Each clip's level on the UI bus (clips are normalised to a -1 dBFS peak). */
const CLIP_GAIN: Record<UiClip, number> = {
  victory_horns: 0.9, defeat_horn: 0.9, coins: 0.6, countdown_tick: 0.7, race_start_horn: 0.9, crowd_cheer: 0.8,
}
const clips = new Map<UiClip, AudioBuffer>()

function loadClips(c: AudioContext): void {
  for (const id of Object.keys(CLIP_GAIN) as UiClip[]) {
    void fetch(publicAssetUrl(`audio/sfx/${id}.wav`))
      .then(response => response.ok ? response.arrayBuffer() : Promise.reject(new Error(id)))
      .then(data => c.decodeAudioData(data))
      .then(buffer => { clips.set(id, buffer) })
      .catch(() => { /* synthesis stands in */ })
  }
}

/** Plays a loaded clip; false sends the caller to its synthesized version. */
function clip(c: AudioContext, id: UiClip, t: number, rate = 1): boolean {
  const buffer = clips.get(id)
  if (!buffer) return false
  const source = c.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = rate
  const level = c.createGain()
  level.gain.value = CLIP_GAIN[id]
  source.connect(level).connect(bus!)
  source.start(t)
  return true
}

function context(): AudioContext | null {
  if (!ctx || ctx.state !== 'running' || !bus) return null
  return ctx
}

/** First gesture creates (or resumes) the context; later calls only resume it. */
function unlock(): void {
  try {
    if (!ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return
      ctx = new AudioCtx()
      bus = ctx.createGain()
      bus.gain.value = UI_VOLUME
      bus.connect(ctx.destination)
      const data = new Float32Array(ctx.sampleRate)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      noise = ctx.createBuffer(1, data.length, ctx.sampleRate)
      noise.copyToChannel(data, 0)
      loadClips(ctx)
    }
    if (ctx?.state === 'suspended') void ctx.resume().catch(() => {})
  } catch {
    // Audio is optional.
  }
}

/**
 * Wire the shared context to user gestures and give every enabled button a soft click.
 * Idempotent; call once at startup.
 */
export function installUiSounds(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('pointerdown', unlock, { capture: true })
  window.addEventListener('keydown', unlock, { capture: true })
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('button, [role="button"]') : null
    if (!target || (target as HTMLButtonElement).disabled || target.getAttribute('aria-disabled') === 'true') return
    playUiClick()
  }, { capture: true })
}

function envelope(c: AudioContext, t: number, attack: number, length: number, peak: number): GainNode {
  const gain = c.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length)
  return gain
}

function tone(c: AudioContext, t: number, type: OscillatorType, frequency: number, length: number, peak: number,
  attack = 0.01, out: AudioNode = bus!): void {
  const osc = c.createOscillator()
  osc.type = type
  osc.frequency.value = frequency
  osc.connect(envelope(c, t, attack, length, peak)).connect(out)
  osc.start(t)
  osc.stop(t + length + 0.02)
}

/** A brass-like note: two detuned saws through a low-pass that opens with the attack. */
function brass(c: AudioContext, t: number, frequency: number, length: number, peak: number): void {
  const filter = c.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(frequency * 2, t)
  filter.frequency.linearRampToValueAtTime(frequency * 6, t + 0.08)
  filter.frequency.exponentialRampToValueAtTime(frequency * 2.5, t + length)
  const level = envelope(c, t, 0.04, length, peak)
  filter.connect(level).connect(bus!)
  for (const detune of [-7, 7]) {
    const osc = c.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.value = frequency
    osc.detune.value = detune
    osc.connect(filter)
    osc.start(t)
    osc.stop(t + length + 0.02)
  }
}

function drum(c: AudioContext, t: number, frequency: number, level: number): void {
  const osc = c.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(frequency * 1.8, t)
  osc.frequency.exponentialRampToValueAtTime(frequency, t + 0.06)
  osc.connect(envelope(c, t, 0.003, 0.4, level)).connect(bus!)
  osc.start(t)
  osc.stop(t + 0.42)
}

function noiseBurst(c: AudioContext, t: number, length: number, filterType: BiquadFilterType, frequency: number, q: number,
  peak: number, attack = 0.002): void {
  const source = c.createBufferSource()
  source.buffer = noise
  source.loop = true
  const filter = c.createBiquadFilter()
  filter.type = filterType
  filter.frequency.value = frequency
  filter.Q.value = q
  source.connect(filter).connect(envelope(c, t, attack, length, peak)).connect(bus!)
  source.start(t, Math.random() * 0.5, length + 0.02)
}

/** A soft wooden tick for any enabled button. */
export function playUiClick(): void {
  const c = context()
  if (!c) return
  const t = c.currentTime
  tone(c, t, 'sine', 1150, 0.05, 0.22, 0.002)
  noiseBurst(c, t, 0.02, 'highpass', 3500, 0.7, 0.12)
}

/** Result and reward stingers. */
export function playStinger(kind: Stinger): void {
  const c = context()
  if (!c) return
  const t = c.currentTime + 0.05
  // D major / D minor in Hz.
  const D3 = 146.83, F3 = 174.61, A3 = 220, D4 = 293.66, Fs4 = 369.99, A4 = 440, D5 = 587.33
  if (kind === 'victory' && clip(c, 'victory_horns', t)) return
  if (kind === 'defeat' && clip(c, 'defeat_horn', t)) return
  if (kind === 'purchase' && clip(c, 'coins', t)) return
  switch (kind) {
    case 'victory':
      // Rising horn call over war drums, resolving on a held D major chord.
      drum(c, t, 70, 0.9)
      brass(c, t, D4, 0.22, 0.3)
      brass(c, t + 0.2, Fs4, 0.22, 0.3)
      brass(c, t + 0.4, A4, 0.22, 0.32)
      drum(c, t + 0.6, 70, 0.9)
      for (const note of [D4, Fs4, A4, D5]) brass(c, t + 0.6, note, 1.4, 0.2)
      noiseBurst(c, t + 0.6, 0.5, 'highpass', 5000, 0.5, 0.06)
      break
    case 'defeat':
      // A slow falling minor line over a low drone.
      tone(c, t, 'sawtooth', D3 / 2, 2.2, 0.08, 0.3)
      brass(c, t, A3, 0.6, 0.22)
      brass(c, t + 0.55, F3, 0.6, 0.2)
      brass(c, t + 1.1, D3, 1.2, 0.22)
      drum(c, t + 1.1, 55, 0.8)
      break
    case 'draw':
      brass(c, t, A3, 0.5, 0.2)
      brass(c, t + 0.45, A3, 0.9, 0.18)
      drum(c, t + 0.45, 60, 0.6)
      break
    case 'promotion':
      // A bright ascending call capped by a bell.
      for (const [i, note] of [D4, A4, D5].entries()) brass(c, t + i * 0.16, note, 0.3 + i * 0.25, 0.24)
      tone(c, t + 0.5, 'sine', D5 * 2, 1.6, 0.16, 0.005)
      tone(c, t + 0.5, 'sine', D5 * 2 * 2.76, 0.8, 0.05, 0.005)
      drum(c, t + 0.5, 75, 0.7)
      break
    case 'purchase':
      // Two coins landing on a counter.
      for (const [delay, frequency] of [[0, 2350], [0.09, 3150]] as const) {
        tone(c, t + delay, 'sine', frequency, 0.35, 0.2, 0.002)
        tone(c, t + delay, 'sine', frequency * 2.4, 0.15, 0.06, 0.002)
      }
      break
  }
}

/** Countdown ticks (higher on the last second) and the start horn. */
export function playCountdownCue(cue: CountdownCue): void {
  const c = context()
  if (!c) return
  const t = c.currentTime
  if (cue === 'go') {
    if (clip(c, 'race_start_horn', t)) return
    brass(c, t, 220, 0.7, 0.32)
    brass(c, t, 330, 0.7, 0.2)
    drum(c, t, 65, 0.9)
    return
  }
  // The last second's drum is struck higher and tighter.
  if (clip(c, 'countdown_tick', t, cue === 'final' ? 1.35 : 1)) return
  tone(c, t, 'triangle', cue === 'final' ? 1320 : 880, 0.12, 0.3, 0.002)
}

/** An arena crowd roaring: a swelling band of voices with scattered whistles. */
export function playCrowdCheer(): void {
  const c = context()
  if (!c) return
  const t = c.currentTime
  if (clip(c, 'crowd_cheer', t)) return
  noiseBurst(c, t, 2.4, 'bandpass', 700, 0.7, 0.32, 0.4)
  noiseBurst(c, t + 0.1, 2.0, 'bandpass', 1800, 1.2, 0.12, 0.35)
  for (let i = 0; i < 4; i++) {
    const start = t + 0.3 + Math.random() * 1.2
    const whistle = c.createOscillator()
    whistle.type = 'sine'
    const base = 1800 + Math.random() * 900
    whistle.frequency.setValueAtTime(base, start)
    whistle.frequency.linearRampToValueAtTime(base * 1.35, start + 0.25)
    whistle.connect(envelope(c, start, 0.03, 0.35, 0.05)).connect(bus!)
    whistle.start(start)
    whistle.stop(start + 0.4)
  }
}
