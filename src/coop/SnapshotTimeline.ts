/**
 * Where on the host's clock a guest shows the host's world.
 *
 * Snapshots arrive when the host gets round to sending them: every 50 ms on a LAN, or once per Worker
 * step in a Worker battle, where a crowded step takes 70–130 ms and rarely the same twice. Chasing the
 * newest snapshot makes every body lunge when one lands and stall before the next. Instead the guest
 * shows a moment slightly in the past, between two snapshots it already holds, and lets that moment run
 * at the host's own pace: bodies move evenly and their animations keep the same tempo as their steps.
 */
import type { CoopActorFrame, CoopMountFrame } from './CoopProtocol'
import { angleDelta } from './CoopProtocol'

/**
 * Snapshot intervals the shown moment stays behind the newest one, on average. Half an interval is used up
 * by the time the next one is due; the rest, and the jitter term below, cover a late arrival.
 */
const BUFFER_INTERVALS = .75
/** Arrival jitter covered on top, in multiples of its running average. */
const JITTER_COVER = 2
/** Real seconds covered on top for a snapshot that lands just after a frame was drawn and waits for the next. */
const FRAME_COVER = .02
const MIN_DELAY = .03
const MAX_DELAY = .5
/** Further than this from where it should be, the shown moment jumps instead of catching up. */
const RESYNC_SECONDS = 1
/**
 * How hard the shown moment leans toward its target, as a share of the host's pace. It may slow down much
 * more than it speeds up: easing off is barely visible, while running into the newest snapshot freezes
 * every body until the next one lands.
 */
const MAX_CATCH_UP = .25
const MAX_EASE_OFF = .75
/** Share of the delay left before the newest snapshot at which the shown moment starts to brake. */
const HEADROOM = .5
/** Real seconds over which the shown moment works off its distance from the target: slow enough not to wobble with each arrival. */
const CATCH_UP_SECONDS = .5
const MIN_RATE = .05
const MAX_RATE = 2
const AVERAGE = .1

export class SnapshotClock {
  private shownTime = Number.NaN
  private latestTime = Number.NaN
  private lastArrival = 0
  /** Running averages: host seconds between snapshots, real seconds between their arrivals. */
  private hostGap = .05
  private realGap = .05
  /** Running average of how far an arrival strays from the usual gap, in real seconds. */
  private jitter = 0
  private samples = 0
  /** Host seconds that pass per real second: 1 on a LAN, the Worker's pace in a Worker battle. */
  rate = 1
  /** Drawn frames, and those that had to brake for want of a newer snapshot (every mirror slowed): for tuning. */
  frames = 0
  starved = 0

  /** The host moment shown now; NaN before the first snapshot. */
  get shown(): number { return this.shownTime }
  get latest(): number { return this.latestTime }
  /** Running averages for tuning: host and real seconds between snapshots, arrival jitter. */
  get gaps(): { host: number; real: number; jitter: number } { return { host: this.hostGap, real: this.realGap, jitter: this.jitter } }

  /** How far behind the newest snapshot the shown moment aims to stay, in host seconds. */
  get delay(): number {
    return Math.min(MAX_DELAY, Math.max(MIN_DELAY, this.hostGap * BUFFER_INTERVALS + (this.jitter * JITTER_COVER + FRAME_COVER) * this.rate))
  }

  /**
   * How far, on average, the shown moment trails the host's present, in host seconds: the delay behind the
   * newest snapshot plus half a gap for the time since it arrived. Undefined before the first snapshot.
   */
  get lag(): number | undefined {
    return Number.isFinite(this.shownTime) ? this.delay + this.hostGap / 2 : undefined
  }

  /** A snapshot stamped `time` (host seconds) arrived at `now` (ms). False for one older than the newest. */
  receive(time: number, now: number): boolean {
    if (!Number.isFinite(time)) return false
    if (!Number.isFinite(this.latestTime) || time < this.latestTime - RESYNC_SECONDS) {
      // First snapshot, or the host's clock started over (a new scene): start again from here.
      this.latestTime = time
      this.shownTime = time - this.delay - this.hostGap / 2
      this.lastArrival = now
      this.samples = 0
      return true
    }
    if (time <= this.latestTime) return false
    const hostGap = Math.min(MAX_DELAY, time - this.latestTime)
    const realGap = Math.min(MAX_DELAY, Math.max(0, now - this.lastArrival) / 1000)
    this.latestTime = time
    this.lastArrival = now
    if (this.samples++ === 0) {
      this.hostGap = hostGap
      this.realGap = Math.max(1e-3, realGap)
    } else {
      this.jitter += (Math.abs(realGap - this.realGap) - this.jitter) * AVERAGE
      this.hostGap += (hostGap - this.hostGap) * AVERAGE
      this.realGap += (realGap - this.realGap) * AVERAGE
    }
    this.rate = Math.min(MAX_RATE, Math.max(MIN_RATE, this.hostGap / Math.max(1e-3, this.realGap)))
    return true
  }

  /**
   * Moves the shown moment on by `dt` real seconds, drawn at `now` (ms), and returns it. It aims a steady
   * `lag` behind the host's present as estimated from the newest arrival, so the aim glides between arrivals
   * instead of jumping at each one.
   */
  advance(dt: number, now: number): number {
    if (!Number.isFinite(this.shownTime)) return this.shownTime
    // Glide on from the newest snapshot at the host's pace, but never more than one interval past it:
    // a snapshot that is late, or a host that just slowed down, then holds the aim short of the newest.
    const since = Math.max(0, now - this.lastArrival) / 1000
    const target = this.latestTime + Math.min(this.hostGap, since * this.rate) - (this.delay + this.hostGap / 2)
    const error = target - this.shownTime
    if (Math.abs(error) > RESYNC_SECONDS) {
      this.shownTime = target
      return this.shownTime
    }
    const lean = Math.min(MAX_CATCH_UP, Math.max(-MAX_EASE_OFF, error / (CATCH_UP_SECONDS * this.rate)))
    // Closing in on the newest snapshot (it is late, or the host just slowed down): brake in proportion to
    // what is left, so bodies slow down instead of running on and standing still.
    const left = this.latestTime - this.shownTime
    const brake = Math.min(1, Math.max(0, left / Math.max(1e-3, HEADROOM * this.delay)))
    this.shownTime = Math.min(this.latestTime, this.shownTime + Math.max(0, dt) * this.rate * (1 + lean) * brake)
    this.frames++
    if (brake < 1) this.starved++
    return this.shownTime
  }
}

/** The last few snapshots of one body, oldest first, with the host time of each. */
export class FrameTrack<T extends { x: number; z: number }> {
  private f0: T | null = null
  private f1: T | null = null
  private f2: T | null = null
  private t0 = 0
  private t1 = 0
  private t2 = 0

  get newest(): T | null { return this.f2 }

  push(frame: T, time: number): void {
    if (this.f2 && time < this.t2) {
      // The host's clock started over: older frames are from another timeline.
      this.f0 = this.f1 = this.f2 = null
    } else if (this.f2 && time === this.t2) {
      this.f2 = frame
      return
    }
    this.f0 = this.f1; this.t0 = this.t1
    this.f1 = this.f2; this.t1 = this.t2
    this.f2 = frame; this.t2 = time
  }

  /**
   * The two frames around host moment `time` and how far between them it is (0..1). Before the oldest
   * frame it holds the oldest; past the newest it holds the newest. A jump longer than `teleport` metres
   * shows the later frame at once.
   */
  bracket(time: number, teleport: number): { from: T; to: T; t: number } | null {
    const newest = this.f2
    if (!newest) return null
    let from: T, to: T, t0: number, t1: number
    if (this.f1 && time >= this.t1) { from = this.f1; to = newest; t0 = this.t1; t1 = this.t2 }
    else if (this.f0 && this.f1 && time >= this.t0) { from = this.f0; to = this.f1; t0 = this.t0; t1 = this.t1 }
    else return { from: this.f0 ?? this.f1 ?? newest, to: this.f0 ?? this.f1 ?? newest, t: 0 }
    const t = t1 > t0 ? Math.min(1, Math.max(0, (time - t0) / (t1 - t0))) : 1
    if (Math.abs(to.x - from.x) + Math.abs(to.z - from.z) > teleport) return { from: to, to, t: 0 }
    return { from, to, t }
  }
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const lerpAngle = (a: number, b: number, t: number): number => a + angleDelta(a, b) * t

/** One body at a moment between two snapshots: place, heading and speed blend; the rest is the earlier frame's until the later one is reached. */
export function blendActorFrame(from: CoopActorFrame, to: CoopActorFrame, t: number, out: CoopActorFrame): CoopActorFrame {
  const discrete = t >= 1 ? to : from
  out.id = to.id
  out.x = lerp(from.x, to.x, t); out.y = lerp(from.y, to.y, t); out.z = lerp(from.z, to.z, t)
  out.yaw = lerpAngle(from.yaw, to.yaw, t)
  out.speed = lerp(from.speed, to.speed, t)
  out.draw = lerp(from.draw, to.draw, t)
  out.action = discrete.action
  out.flags = discrete.flags
  out.hp = discrete.hp
  out.mountId = discrete.mountId
  return out
}

export function blendMountFrame(from: CoopMountFrame, to: CoopMountFrame, t: number, out: CoopMountFrame): CoopMountFrame {
  const discrete = t >= 1 ? to : from
  out.id = to.id
  out.x = lerp(from.x, to.x, t); out.y = lerp(from.y, to.y, t); out.z = lerp(from.z, to.z, t)
  out.yaw = lerpAngle(from.yaw, to.yaw, t)
  out.pitch = lerpAngle(from.pitch, to.pitch, t)
  out.speed = lerp(from.speed, to.speed, t)
  out.flags = discrete.flags
  out.hp = discrete.hp
  return out
}
