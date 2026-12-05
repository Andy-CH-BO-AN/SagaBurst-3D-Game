/**
 * CombatHitFeedbackUI.ts
 * Screen-space combat feedback for the local player: a hit marker around the
 * crosshair (hit / heavy / kill / blocked), a red hurt vignette, and an arc on the
 * screen edge pointing toward whoever struck the player.
 */
import type { HitMarker } from '../combat/CombatFeedback'

const MARKER_SECONDS: Record<HitMarker, number> = { hit: 0.16, heavy: 0.24, kill: 0.42, blocked: 0.2 }
const HURT_DECAY_PER_SECOND = 1.6
const DIRECTION_SECONDS = 1.1

export class CombatHitFeedbackUI {
  private readonly root: HTMLDivElement
  private readonly marker: HTMLDivElement
  private readonly vignette: HTMLDivElement
  private readonly arc: HTMLDivElement
  private markerLeft = 0
  private markerTotal = 1
  private hurt = 0
  private arcLeft = 0
  /** World-space yaw of the direction to the attacker, `atan2(dx, dz)`. */
  private arcWorldYaw = 0

  constructor(parent: HTMLElement = document.getElementById('hud') ?? document.body) {
    this.root = document.createElement('div')
    this.root.className = 'combat-hit-feedback'
    this.root.setAttribute('aria-hidden', 'true')
    this.vignette = document.createElement('div')
    this.vignette.className = 'combat-hurt-vignette'
    this.arc = document.createElement('div')
    this.arc.className = 'combat-hurt-arc'
    this.marker = document.createElement('div')
    this.marker.className = 'combat-hit-marker'
    for (let i = 0; i < 4; i++) this.marker.appendChild(document.createElement('i'))
    this.root.append(this.vignette, this.arc, this.marker)
    parent.appendChild(this.root)
  }

  showMarker(kind: HitMarker): void {
    // A kill or heavy hit is never replaced by a lighter marker while it is still showing.
    const current = this.markerLeft > 0 ? this.marker.dataset.kind as HitMarker | undefined : undefined
    if (current && MARKER_SECONDS[current] > MARKER_SECONDS[kind]) return
    this.marker.dataset.kind = kind
    this.markerLeft = this.markerTotal = MARKER_SECONDS[kind]
  }

  /** `worldYaw` is the direction from the player to the attacker, if known. */
  showHurt(strength: number, worldYaw?: number): void {
    this.hurt = Math.min(1, Math.max(this.hurt, strength))
    if (worldYaw !== undefined) {
      this.arcWorldYaw = worldYaw
      this.arcLeft = DIRECTION_SECONDS
    }
  }

  /** `viewHeading` is the camera's facing as `atan2(dx, dz)`, the same convention as the attacker yaw. */
  update(dt: number, viewHeading: number, lowHealth: boolean): void {
    this.markerLeft = Math.max(0, this.markerLeft - dt)
    const m = this.markerLeft / this.markerTotal
    this.marker.style.opacity = m > 0 ? `${Math.min(1, m * 2)}` : '0'
    // Ticks start pushed out and snap toward the crosshair.
    this.marker.style.setProperty('--spread', `${6 + 6 * m}px`)

    this.hurt = Math.max(0, this.hurt - HURT_DECAY_PER_SECOND * dt)
    const floor = lowHealth ? 0.22 + 0.08 * Math.sin(performance.now() / 180) : 0
    this.vignette.style.opacity = `${Math.max(this.hurt, floor)}`

    this.arcLeft = Math.max(0, this.arcLeft - dt)
    if (this.arcLeft > 0) {
      // Screen angle: 0 = up (in front of the camera), clockwise positive. Heading grows toward
      // the viewer's left, so an attacker on the right has a smaller heading than the view.
      const relative = viewHeading - this.arcWorldYaw
      this.arc.style.opacity = `${Math.min(1, this.arcLeft / DIRECTION_SECONDS * 1.5)}`
      this.arc.style.transform = `translate(-50%, -50%) rotate(${relative}rad)`
    } else {
      this.arc.style.opacity = '0'
    }
  }

  clear(): void {
    this.markerLeft = this.hurt = this.arcLeft = 0
    this.marker.style.opacity = this.vignette.style.opacity = this.arc.style.opacity = '0'
  }

  dispose(): void {
    this.root.remove()
  }
}
