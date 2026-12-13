/**
 * VitalHud.ts
 * Writers for the mount and shield rows of the bottom-left vital stack
 * (`#vital-bars` in index.html). HP and stamina keep their own
 * HpBar / StaminaBar writers; all four rows share one icon + label + bar look.
 */

export interface MountVitalSource {
  readonly displayName: string
  readonly armorImpactMax: number
  readonly armorImpactRemaining: number
  readonly currentHp: number
  readonly maxHp: number
}

const percent = (ratio: number): string => `${Math.max(0, Math.min(1, ratio)) * 100}%`

/** Mount row: name on the left, armour on the right, HP in the bar. */
export class MountVitalHud {
  private readonly root: HTMLElement | null
  private readonly name: HTMLElement | null
  private readonly armor: HTMLElement | null
  private readonly fill: HTMLElement | null

  constructor() {
    const doc = typeof document === 'undefined' ? null : document
    this.root = doc?.getElementById('mount-hud') ?? null
    this.name = doc?.getElementById('mount-name') ?? null
    this.armor = doc?.getElementById('mount-armor') ?? null
    this.fill = doc?.getElementById('mount-hp-fill') ?? null
  }

  /** Writes the mount's name, armour and HP (or an explicit HP ratio) and shows the row. */
  show(mount: MountVitalSource, hpRatio = mount.currentHp / mount.maxHp): void {
    this.write(mount, hpRatio)
    this.root?.classList.add('visible')
  }

  /** Shows the row for a live ridden mount, otherwise hides it. */
  sync(mount: MountVitalSource | null, visible: boolean): void {
    this.root?.classList.toggle('visible', visible)
    if (visible && mount) this.write(mount, mount.currentHp / mount.maxHp)
  }

  setHp(ratio: number): void {
    if (this.fill) this.fill.style.width = percent(ratio)
  }

  hide(): void {
    this.root?.classList.remove('visible')
  }

  private write(mount: MountVitalSource, hpRatio: number): void {
    const name = `坐騎：${mount.displayName}`
    if (this.name && this.name.textContent !== name) this.name.textContent = name
    const armor = mount.armorImpactMax > 0 ? `護甲 ${Math.ceil(mount.armorImpactRemaining)}/${mount.armorImpactMax}` : ''
    if (this.armor && this.armor.textContent !== armor) this.armor.textContent = armor
    this.setHp(hpRatio)
  }
}

export interface ShieldVitalSource {
  readonly shieldImpactMax: number
  readonly shieldImpactRemaining: number
  readonly shieldBroken: boolean
}

/** Shield row: durability in the bar; hidden while dead or without a shield. */
export class ShieldVitalHud {
  private readonly root: HTMLElement | null
  private readonly value: HTMLElement | null
  private readonly fill: HTMLElement | null

  constructor() {
    const doc = typeof document === 'undefined' ? null : document
    this.root = doc?.getElementById('shield-hud') ?? null
    this.value = doc?.getElementById('shield-value') ?? null
    this.fill = doc?.getElementById('shield-fill') ?? null
  }

  update(shield: ShieldVitalSource, dead: boolean): void {
    if (!this.root) return
    const hidden = dead || shield.shieldImpactMax === 0
    if (this.root.hidden !== hidden) this.root.hidden = hidden
    if (hidden) return
    const broken = shield.shieldBroken
    this.root.classList.toggle('broken', broken)
    const text = broken ? '已破損' : `${shield.shieldImpactRemaining}/${shield.shieldImpactMax}`
    if (this.value && this.value.textContent !== text) this.value.textContent = text
    if (this.fill) this.fill.style.width = broken ? '0%' : percent(shield.shieldImpactRemaining / shield.shieldImpactMax)
  }
}
