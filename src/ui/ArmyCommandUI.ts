import type { CharacterFaction } from '../world/CharacterVisuals'
import type { TacticalOrder } from '../battle/TacticalOrder'
import { getUnitPreset } from '../battle/UnitPresetCatalog'
import type { WheelInputMode } from '../battle/ArmyCommandController'
import {
  isSquadCommandTarget,
  squadIdFromCommandTarget,
  squadLabel,
  type ArmyCommandTarget,
  type CommandGroupingMode,
} from '../battle/CommandTarget'

export type ArmyCommandHudOrder = TacticalOrder | 'mixed' | 'returning' | 'training' | 'reserve'

export interface ArmyCommandHudEntry {
  key: string
  target: ArmyCommandTarget
  label: string
  order: ArmyCommandHudOrder
  side: 'left' | 'right'
  summary?: string
  units?: { icons: string; description: string }
}

const ORDER_LABELS: Record<ArmyCommandHudOrder, string> = {
  attack: '攻擊',
  defend: '防禦',
  charge: '衝鋒',
  formation: '列陣',
  follow: '跟隨',
  mixed: '混合',
  returning: '返營',
  training: '訓練',
  reserve: '待命',
}

export type SquadLabelResolver = (target: ArmyCommandTarget) => string | undefined
export type OfficialSquadLabelOption = string | SquadLabelResolver

export function armyCommandTargetLabel(
  target: ArmyCommandTarget | null,
  officialSquadLabel?: OfficialSquadLabelOption,
): string {
  if (target === 'all') return '全軍命令'
  if (target === null) return '命令'
  if (typeof officialSquadLabel === 'function') {
    const resolved = officialSquadLabel(target)
    if (resolved) return resolved
  } else if (target === 'squad:1' && officialSquadLabel) {
    return officialSquadLabel
  }
  if (isSquadCommandTarget(target)) return squadLabel(squadIdFromCommandTarget(target))
  return getUnitPreset(target).nameZh
}

/** Army command HUD. It never owns input or mutates NPC state. */
export class ArmyCommandUI {
  private readonly root: HTMLElement
  private readonly targetsLeft?: HTMLElement
  private readonly targets: HTMLElement
  private readonly commands: HTMLElement
  private readonly feedback: HTMLElement
  private readonly wheelHint: HTMLElement
  private officialSquadLabel: OfficialSquadLabelOption | undefined
  private labelOptionVersion = 0
  private onOfficialSquadLabelChanged: (() => void) | null = null

  getLabelOptionVersion(): number { return this.labelOptionVersion ?? 0 }
  setOnOfficialSquadLabelChanged(cb: (() => void) | null): void { this.onOfficialSquadLabelChanged = cb }

  setOfficialSquadLabel(label?: OfficialSquadLabelOption): boolean {
    if (this.officialSquadLabel === label) return false
    this.officialSquadLabel = label
    this.labelOptionVersion = (this.labelOptionVersion ?? 0) + 1
    this.onOfficialSquadLabelChanged?.()
    return true
  }

  getOfficialSquadLabel(): OfficialSquadLabelOption | undefined { return this.officialSquadLabel }

  resolveSquadLabel(target: ArmyCommandTarget): string | undefined {
    if (typeof this.officialSquadLabel === 'function') {
      return this.officialSquadLabel(target)
    }
    if (target === 'squad:1' && typeof this.officialSquadLabel === 'string') {
      return this.officialSquadLabel
    }
    return undefined
  }

  private feedbackTimer: number | null = null
  private townHudObserver: ResizeObserver | null = null

  constructor(faction: CharacterFaction, townHud?: HTMLElement) {
    this.root = document.createElement('div')
    this.root.id = 'army-command-hud'
    this.root.dataset.faction = faction
    this.root.dataset.layout = 'town'
    this.targetsLeft = document.createElement('div')
    this.targetsLeft.className = 'army-command-targets army-command-targets-left'
    if (townHud) {
      const updateTop = () => {
        const bottom = townHud.getBoundingClientRect().bottom
        // 左上資訊面板被隱藏（四門守城戰改用置中比分板）時，指令列上移至頂端，不留空白。
        if (bottom > 0) this.root.style.setProperty('--town-command-top', `${bottom + 18}px`)
        else if (townHud.isConnected && townHud.style.display === 'none') this.root.style.setProperty('--town-command-top', '18px')
      }
      updateTop()
      this.townHudObserver = new ResizeObserver(updateTop)
      this.townHudObserver.observe(townHud)
    } else {
      this.root.style.setProperty('--town-command-top', '18px')
    }
    this.targets = document.createElement('div')
    this.targets.className = 'army-command-targets'
    this.commands = document.createElement('div')
    this.commands.className = 'army-command-commands'
    this.feedback = document.createElement('div')
    this.feedback.className = 'army-command-feedback'
    this.wheelHint = document.createElement('div')
    this.wheelHint.className = 'army-command-wheel-hint'
    this.root.append(this.targetsLeft, this.targets, this.commands, this.feedback)
    document.getElementById('hud')?.appendChild(this.root)
  }

  dispose(): void {
    if (this.feedbackTimer !== null) window.clearTimeout(this.feedbackTimer)
    this.townHudObserver?.disconnect()
    this.onOfficialSquadLabelChanged = null
    this.root.remove()
  }

  setEnabled(enabled: boolean): void { this.root.hidden = !enabled; this.root.style.display = enabled ? '' : 'none' }

  render(
    entries: readonly ArmyCommandHudEntry[],
    submenuOpen: boolean,
    selectedTarget: ArmyCommandTarget | null,
    highlightedTarget: ArmyCommandTarget | null = null,
    highlightedCommandIndex = 0,
    wheelMode: WheelInputMode = 'weapon',
    selectedWeaponName = '',
    groupingMode: CommandGroupingMode = 'preset',
    personalCommands = false,
    campaignFollowEnabled = false,
    /** Greys out [2] 衝鋒 with this reason (a wedge charges on its own from Attack). */
    chargeUnavailableReason: string | null = null,
  ): void {
    this.root.dataset.mode = (submenuOpen || wheelMode === 'command') ? 'active' : 'compact'
    this.wheelHint.textContent = wheelMode === 'command'
      ? `滾輪選令 · [Q] ${submenuOpen ? '返回' : '切回武器'}`
      : `[Q] ${submenuOpen ? '返回' : '指揮'}${selectedWeaponName ? ` · ${selectedWeaponName}` : ''}`
    this.targets.classList.toggle('hidden', submenuOpen)
    this.targetsLeft?.classList.toggle('hidden', submenuOpen)
    this.commands.classList.toggle('visible', submenuOpen)

    if (!submenuOpen) {
      const allEntry = entries.find(entry => entry.key === '`')
      const ordered = [
        ...(allEntry ? [allEntry] : []),
        ...entries.filter(entry => entry.key !== '`'),
      ]
      const groupingText = groupingMode === 'squad'
        ? '命令分組：小隊'
        : '命令分組：兵種'
      if (this.targetsLeft && ordered.length > 1) {
        const split = Math.ceil(ordered.length / 2)
        this._renderEntries(this.targetsLeft, ordered.slice(0, split), highlightedTarget)
        const leftTitle = document.createElement('div')
        leftTitle.className = 'army-command-panel-title'
        leftTitle.textContent = groupingText
        this.targetsLeft.prepend(leftTitle)
        this.targetsLeft.hidden = false

        this._renderEntries(this.targets, ordered.slice(split), highlightedTarget)
        const rightTitle = document.createElement('div')
        rightTitle.className = 'army-command-panel-title'
        rightTitle.textContent = groupingText
        this.targets.prepend(rightTitle)
        this.targets.appendChild(this.wheelHint)
      } else {
        if (this.targetsLeft) {
          this.targetsLeft.replaceChildren()
          this.targetsLeft.hidden = true
        }
        this._renderEntries(this.targets, ordered, highlightedTarget)
        const grouping = document.createElement('div')
        grouping.className = 'army-command-panel-title'
        grouping.textContent = groupingText
        this.targets.prepend(grouping)
        this.targets.appendChild(this.wheelHint)
      }
      this.commands.replaceChildren()
      return
    }

    this.commands.replaceChildren()
    const title = document.createElement('div')
    title.className = 'army-command-panel-title'
    title.textContent = armyCommandTargetLabel(selectedTarget, this.officialSquadLabel)
    this.commands.appendChild(title)

    const actions: Array<[string, string, TacticalOrder | 'dismiss']> = [
      ['1', '攻擊', 'attack'],
      ['2', '衝鋒', 'charge'],
      ['3', '防禦', 'defend'],
      ['4', '列陣', 'formation'],
    ]
    if (personalCommands) {
      actions.push(['5', 'Follow me · 跟隨', 'follow'], ['6', 'Dismiss · 收隊', 'dismiss'])
    } else if (campaignFollowEnabled) {
      actions.push(['5', 'Follow me · 跟隨', 'follow'])
    }
    actions.forEach(([key, label, order], index) => {
      const row = document.createElement('div')
      row.className = `army-command-entry army-command-action ${order}`
      row.classList.toggle('highlighted', index === highlightedCommandIndex)
      const commandLabel = document.createElement('span')
      commandLabel.className = 'army-command-label'
      commandLabel.textContent = `[${key}]`
      const disabledReason = order === 'charge' ? chargeUnavailableReason : null
      row.classList.toggle('disabled', disabledReason !== null)
      if (disabledReason !== null) row.style.opacity = '0.45'
      const state = document.createElement('span')
      state.className = `army-command-order ${order}`
      state.textContent = disabledReason !== null ? `${label}（${disabledReason}）` : label
      row.append(commandLabel, state)
      this.commands.appendChild(row)
    })

    const back = document.createElement('div')
    back.className = 'army-command-back-hint'
    back.textContent = '[Q] / [`] 上一頁'
    this.commands.appendChild(back)
    this.commands.appendChild(this.wheelHint)
  }

  /**
   * Formation page:
   * - Melee infantry: 1 集合, 2 龜甲陣, 3 圓陣, 4 解除陣型.
   * - Other units (cavalry / unavailable): 1 集合, 2 兵陣 (or greyed out with reason), 3 解除陣型.
   */
  renderFormationMenu(target: ArmyCommandTarget,
    options: { infantry?: boolean; battle: { enabled: boolean; label: string; reason?: string }; dissolve: boolean },
    highlightedIndex = 0): void {
    this.root.dataset.mode = 'active'
    this.targets.classList.add('hidden')
    this.targetsLeft?.classList.add('hidden')
    this.commands.classList.add('visible')
    this.commands.replaceChildren()
    const title = document.createElement('div')
    title.className = 'army-command-panel-title'
    title.textContent = `${armyCommandTargetLabel(target, this.officialSquadLabel).replace('命令', '')} — 列陣`
    this.commands.appendChild(title)
    const rows: Array<[string, string, boolean, string | undefined]> = options.infantry
      ? [
          ['1', '集合', true, undefined],
          ['2', '龜甲陣', true, undefined],
          ['3', '圓陣', true, undefined],
          ['4', '解除陣型', options.dissolve, options.dissolve ? undefined : '目前沒有兵陣'],
        ]
      : [
          ['1', '集合', true, undefined],
          ['2', options.battle.label, options.battle.enabled, options.battle.reason],
          ['3', '解除陣型', options.dissolve, options.dissolve ? undefined : '目前沒有兵陣'],
        ]
    rows.forEach(([key, label, enabled, reason], index) => {
      const row = document.createElement('div')
      row.className = 'army-command-entry army-command-action formation'
      row.classList.toggle('highlighted', index === highlightedIndex)
      row.classList.toggle('disabled', !enabled)
      if (!enabled) row.style.opacity = '0.45'
      const commandLabel = document.createElement('span')
      commandLabel.className = 'army-command-label'
      commandLabel.textContent = `[${key}]`
      const state = document.createElement('span')
      state.className = 'army-command-order formation'
      state.textContent = reason ? `${label}（${reason}）` : label
      row.append(commandLabel, state)
      this.commands.appendChild(row)
    })
    const back = document.createElement('div')
    back.className = 'army-command-back-hint'
    back.textContent = '[Q] / [`] 上一頁'
    this.commands.appendChild(back)
    this.commands.appendChild(this.wheelHint)
  }

  renderPlacement(target: ArmyCommandTarget, kind: 'gather' | 'battle' | 'circle' = 'gather'): void {
    this.root.dataset.mode = 'active'
    this.targets.classList.add('hidden')
    this.targetsLeft?.classList.add('hidden')
    this.commands.classList.add('visible')
    this.commands.replaceChildren()

    const title = document.createElement('div')
    title.className = 'army-command-panel-title'
    const kindLabel = kind === 'circle' ? '圓陣' : kind === 'battle' ? '兵陣' : '集合'
    title.textContent = `${armyCommandTargetLabel(target, this.officialSquadLabel).replace('命令', '')} — ${kindLabel}位置`
    this.commands.appendChild(title)

    for (const label of ['中央準星：選擇位置', '[E] / [左鍵] / [中鍵] 確認']) {
      const row = document.createElement('div')
      row.className = 'army-command-entry army-command-placement'
      const text = document.createElement('span')
      text.className = 'army-command-label'
      text.textContent = label
      row.appendChild(text)
      this.commands.appendChild(row)
    }

    const back = document.createElement('div')
    back.className = 'army-command-back-hint'
    back.textContent = '[Q] / [`] 上一頁'
    this.commands.appendChild(back)
    this.commands.appendChild(this.wheelHint)
  }

  showFeedback(message: string): void {
    this.feedback.textContent = message
    this.feedback.classList.add('visible')
    if (this.feedbackTimer !== null) window.clearTimeout(this.feedbackTimer)
    this.feedbackTimer = window.setTimeout(() => {
      this.feedback.classList.remove('visible')
      this.feedbackTimer = null
    }, 1600)
  }

  private _renderEntries(
    container: HTMLElement,
    entries: readonly ArmyCommandHudEntry[],
    highlightedTarget: ArmyCommandTarget | null,
  ): void {
    container.replaceChildren()
    for (const entry of entries) {
      const row = document.createElement('div')
      row.className = 'army-command-entry'
      row.classList.toggle('highlighted', entry.target === highlightedTarget)
      const label = document.createElement('span')
      if (this.root.dataset.layout !== 'town' && entry.units && entry.units.icons.split(' ').length > 4) row.classList.add('army-command-entry-wide')
      label.className = 'army-command-label'
      const name = this.resolveSquadLabel(entry.target) ?? entry.label
      const heading = document.createElement('span')
      heading.className = 'army-command-name-row'
      const text = document.createElement('span')
      text.className = 'army-command-name'
      text.textContent = `[${entry.key}] ${name}`
      heading.append(text)
      if (entry.units?.icons) {
        const icons = document.createElement('span')
        icons.className = 'army-command-unit-icons'
        icons.textContent = entry.units.icons
        icons.title = entry.units.description
        icons.setAttribute('role', 'img'); icons.setAttribute('aria-label', entry.units.description)
        heading.append(icons)
      }
      label.append(heading)
      if (entry.summary) {
        const summary = document.createElement('span')
        summary.className = 'army-command-summary'; summary.textContent = entry.summary
        label.append(summary)
      }
      row.title = `${name}${entry.units?.description ? ` · ${entry.units.description}` : ''}${entry.summary ? ` · ${entry.summary}` : ''}`
      row.setAttribute('aria-label', `${row.title} · ${ORDER_LABELS[entry.order]}`)
      const order = document.createElement('span')
      order.className = `army-command-order ${entry.order}`
      order.textContent = ORDER_LABELS[entry.order]
      row.append(label, order)
      container.appendChild(row)
    }
    if (highlightedTarget !== null && container.scrollHeight > container.clientHeight) {
      container.querySelector('.highlighted')?.scrollIntoView({ block: 'nearest' })
    }
  }
}
