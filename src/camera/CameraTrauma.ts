/**
 * CameraTrauma.ts
 * Trauma-based camera shake: impacts add trauma, trauma decays linearly, and the
 * shake angle grows with trauma² so light hits stay subtle while heavy ones snap.
 * Offsets are rotations only; the gameplay aim ray never moves.
 */

export interface CameraShakeOffsets {
  yaw: number
  pitch: number
  roll: number
}

const MAX_YAW = 0.032
const MAX_PITCH = 0.028
const MAX_ROLL = 0.04
/** Trauma lost per second: a full-strength shake settles in about 0.6 s. */
const DECAY_PER_SECOND = 1.7
const NOISE_SPEED = 24

/** Smooth, deterministic pseudo-noise in [-1, 1] from two incommensurate sines. */
function shakeNoise(time: number, phase: number): number {
  return Math.sin(time * NOISE_SPEED + phase) * 0.62 + Math.sin(time * NOISE_SPEED * 1.93 + phase * 2.7) * 0.38
}

export class CameraTrauma {
  private trauma = 0
  private time = 0

  get level(): number { return this.trauma }

  add(amount: number): void {
    if (!(amount > 0) || !Number.isFinite(amount)) return
    this.trauma = Math.min(1, this.trauma + amount)
  }

  clear(): void { this.trauma = 0 }

  update(dt: number, out: CameraShakeOffsets): CameraShakeOffsets {
    if (dt > 0 && Number.isFinite(dt)) {
      this.time += dt
      this.trauma = Math.max(0, this.trauma - DECAY_PER_SECOND * dt)
    }
    const shake = this.trauma * this.trauma
    out.yaw = MAX_YAW * shake * shakeNoise(this.time, 0.3)
    out.pitch = MAX_PITCH * shake * shakeNoise(this.time, 2.1)
    out.roll = MAX_ROLL * shake * shakeNoise(this.time, 4.4)
    return out
  }
}
