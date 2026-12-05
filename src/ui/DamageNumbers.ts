/**
 * DamageNumbers.ts
 * Manages floating 3D-projected DOM damage numbers and short combat words.
 * Numbers are tiered by style: normal (gold), heavy (larger orange), charge
 * (largest, with a pop), self (red, damage taken by the player).
 */
import * as THREE from 'three'
import type { DamageNumberStyle } from '../combat/CombatFeedback'

interface DamageItem {
  element: HTMLDivElement
  worldPos: THREE.Vector3
  life: number
  maxLife: number
  /** Scale at birth; decays to 1 with a short overshoot. */
  pop: number
}

const STYLE_LIFE: Record<DamageNumberStyle | 'label', number> = { normal: 0.8, heavy: 0.95, charge: 1.1, self: 0.8, label: 1.0 }
const STYLE_POP: Record<DamageNumberStyle | 'label', number> = { normal: 1, heavy: 1.35, charge: 1.6, self: 1, label: 1.4 }

export class DamageNumbers {
  private container: HTMLElement
  private items: DamageItem[] = []
  /** Styles announced by settled combat events this frame, keyed by rounded amount. */
  private readonly pendingStyles = new Map<number, DamageNumberStyle>()

  // ── Reusable temporary vectors (P-1: avoid per-frame GC pressure) ──
  private readonly _tmpOffset = new THREE.Vector3()
  private readonly _tmpProject = new THREE.Vector3()


  constructor() {
    this.container = document.getElementById('damage-container')!
  }

  /**
   * Combat events settle before their caller spawns the number; this tags the number of the
   * same amount spawned in the same frame. Unclaimed styles expire at the next update.
   */
  prepareStyle(amount: number, style: DamageNumberStyle): void {
    this.pendingStyles.set(Math.round(amount), style)
  }

  /**
   * Spawn a new floating damage number at world location
   */
  spawn(amount: number, worldPos: THREE.Vector3, style?: DamageNumberStyle): void {
    const rounded = Math.round(amount)
    const resolved = style ?? this.pendingStyles.get(rounded) ?? 'normal'
    this.pendingStyles.delete(rounded)
    this.add(`-${rounded}`, `damage-number damage-number--${resolved}`, worldPos, resolved, 1.2)
  }

  /** A short word ("擊殺", "格擋") floating a little higher than the numbers. */
  spawnLabel(text: string, worldPos: THREE.Vector3, variant: string): void {
    this.add(text, `damage-number damage-label damage-label--${variant}`, worldPos, 'label', 2.4)
  }

  private add(text: string, className: string, worldPos: THREE.Vector3, style: DamageNumberStyle | 'label', lift: number): void {
    const el = document.createElement('div')
    el.className = className
    el.textContent = text

    // Random slight offset so numbers don't stack perfectly
    this._tmpOffset.set(
      (Math.random() - 0.5) * 0.6,
      (Math.random() - 0.5) * 0.4 + lift,
      (Math.random() - 0.5) * 0.6
    )
    const pos = worldPos.clone().add(this._tmpOffset)

    this.container.appendChild(el)
    this.items.push({
      element: el,
      worldPos: pos,
      life: STYLE_LIFE[style],
      maxLife: STYLE_LIFE[style],
      pop: STYLE_POP[style],
    })
  }

  update(dt: number, camera: THREE.Camera): void {
    this.pendingStyles.clear()
    const widthHalf = window.innerWidth / 2
    const heightHalf = window.innerHeight / 2

    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i]
      item.life -= dt

      if (item.life <= 0) {
        item.element.remove()
        this.items.splice(i, 1)
        continue
      }

      // Float upward in world space
      item.worldPos.y += dt * 1.5

      // Project 3D world position to 2D normalized device coordinates (NDC)
      const proj = this._tmpProject.copy(item.worldPos).project(camera)

      // Behind camera check
      if (proj.z > 1) {
        item.element.style.display = 'none'
        continue
      } else {
        item.element.style.display = 'block'
      }

      const x = (proj.x * widthHalf) + widthHalf
      const y = -(proj.y * heightHalf) + heightHalf

      const alpha = item.life / item.maxLife
      const age = item.maxLife - item.life
      // Pop in big, then settle (pixelfx damage-number: 1 + a·e^(-22t)·cos(30t)).
      const pop = 1 + (item.pop - 1) * Math.exp(-22 * age) * Math.cos(30 * age)
      item.element.style.left = `${x}px`
      item.element.style.top = `${y}px`
      item.element.style.opacity = `${Math.min(1, alpha * 1.6)}`
      item.element.style.transform = `translate(-50%, -50%) scale(${(0.8 + (1 - alpha) * 0.4) * pop})`
    }
  }

  clear(): void {
    for (const item of this.items) item.element.remove()
    this.items.length = 0
    this.pendingStyles.clear()
  }
}
