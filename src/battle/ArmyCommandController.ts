import type { PlayerInput } from '../player/PlayerInput'
import { WeaponWheel } from '../player/WeaponWheel'
import { Faction, NPC } from '../world/NPC'
import type { CharacterFaction } from '../world/CharacterVisuals'
import {
  getUnitPreset,
  type UnitPresetId,
} from './UnitPresetCatalog'
import type { TacticalOrder } from './TacticalOrder'
import { armyHudCountSummary, armyHudUnitSummary, armyHudUnitType, countArmyHudRoster, type ArmyHudRoster } from './ArmyCommandHudRoster'
import { ArmyCommandUI, type ArmyCommandHudEntry, type ArmyCommandHudOrder } from '../ui/ArmyCommandUI'
import type { Vector3 } from 'three'
import type { FormationCommandAssignment, FormationCommandResult, FormationController, FormationPlacementKind } from './FormationController'
import { battleFormationUnavailableLabel, type BattleFormationKind } from './BattleFormation'
import type { InventoryManager } from '../rpg/InventoryManager'
import {
  isSquadCommandTarget,
  matchesArmyCommandTarget,
  squadCommandTarget,
  squadIdFromCommandTarget,
  squadDisplayOrder,
  squadLabel,
  squadShortcutKey,
  type ArmyCommandTarget,
  type CommandGroupingMode,
  type SquadIdentity as SquadId,
} from './CommandTarget'

export type WheelInputMode = 'weapon' | 'command'
export type { ArmyCommandTarget, CommandGroupingMode, SquadId } from './CommandTarget'

export interface ArmyCommandShortcut {
  key: string
  target: ArmyCommandTarget
}

/** Scene-owned authorization is independent of the actor's combat allegiance. */
export interface ArmyCommandAuthority {
  accepts(npc: NPC): boolean
  enabled(): boolean
  /** False for Custom Battle / Defense Campaign relays that do not expose Follow/Dismiss party commands. */
  readonly partyCommands?: boolean
  /** Owns Follow/Dismiss destinations and mission-specific handoff policy. */
  issue?(order: TacticalOrder | 'dismiss', target: ArmyCommandTarget): boolean
  /** Persist direct-order ownership before mutations; Follow/Dismiss are owned by issue. */
  beforeIssue?(order: TacticalOrder, target: ArmyCommandTarget, participants: readonly NPC[],
    assignments?: readonly FormationCommandAssignment[]): boolean
}

const VIKING_SHORTCUTS: readonly ArmyCommandShortcut[] = [
  { key: '1', target: 'viking_berserker' },
  { key: '2', target: 'viking_spearman' },
  { key: '3', target: 'viking_archer' },
  { key: '4', target: 'viking_sword_cavalry' },
  { key: '5', target: 'viking_lancer' },
  { key: '6', target: 'viking_horse_archer' },
  { key: '`', target: 'all' },
]

const ROMAN_SHORTCUTS: readonly ArmyCommandShortcut[] = [
  { key: '1', target: 'roman_heavy_infantry' },
  { key: '2', target: 'roman_spearman' },
  { key: '3', target: 'roman_archer' },
  { key: '4', target: 'roman_javelin_infantry' },
  { key: '5', target: 'roman_sword_cavalry' },
  { key: '6', target: 'roman_lancer' },
  { key: '7', target: 'roman_horse_archer' },
  { key: '`', target: 'all' },
]

const WEDGE_CHARGE_UNAVAILABLE = '錐形陣以攻擊發動衝鋒'

export const SUBMENU_COMMANDS: readonly TacticalOrder[] = ['attack', 'charge', 'defend']
const WHEEL_COMMANDS: readonly TacticalOrder[] = ['attack', 'charge', 'defend', 'formation']

export function getArmyCommandShortcuts(faction: CharacterFaction): readonly ArmyCommandShortcut[] {
  return faction === 'viking' ? VIKING_SHORTCUTS : ROMAN_SHORTCUTS
}

export function getArmyCommandShortcut(faction: CharacterFaction, key: string): ArmyCommandTarget | null {
  return getArmyCommandShortcuts(faction).find(shortcut => shortcut.key === key)?.target ?? null
}

export function getCommandFromSubmenuKey(key: string): TacticalOrder | 'formation' | null {
  switch (key) {
    case '1': return 'attack'
    case '2': return 'charge'
    case '3': return 'defend'
    case '4': return 'formation'
    default: return null
  }
}

const ORDER_LABELS: Record<TacticalOrder, string> = {
  attack: '攻擊',
  defend: '防禦',
  charge: '衝鋒',
  formation: '列陣',
  follow: '跟隨',
}

export function tacticalOrderLabel(order: TacticalOrder | 'mixed'): string {
  return order === 'mixed' ? '混合' : ORDER_LABELS[order]
}

export class ArmyCommandController {
  /** Scene observers receive only accepted commands with actual eligible recipients. */
  onAccepted?: (event: { order: TacticalOrder | 'dismiss'; target: ArmyCommandTarget; participantCount: number; battleKind?: BattleFormationKind }) => void
  onNavigation?: (event: 'selected' | 'back' | 'mode', target?: ArmyCommandTarget) => void
  private readonly faction: CharacterFaction
  private readonly shortcuts: readonly ArmyCommandShortcut[]
  private readonly orders = new Map<ArmyCommandTarget, TacticalOrder | 'mixed'>()
  private readonly formationDesiredCommandByTarget = new Map<ArmyCommandTarget, number>()
  private selectedTarget: ArmyCommandTarget | null = null
  private submenuOpen = false
  /** Formation → 1 集合 / 2 兵陣 / 3 解除陣型, shown inside the open submenu. */
  private formationMenuOpen = false
  private highlightedTarget: ArmyCommandTarget | null = null
  private highlightedCommandIndex = 0
  private readonly seenPresetIds = new Set<UnitPresetId>()
  private readonly seenSquadIds = new Set<SquadId>()
  private readonly groupingMode: CommandGroupingMode
  private rosterSignature = ''
  /** Whether this frame recounted the roster before reading input. */
  private rosterCurrent = true
  private hudContextId = ''
  private hudRosterSnapshot?: ArmyHudRoster
  /** Deployed HUD members of the latest roster sync; null when no roster snapshot constrains membership. */
  private hudVisibleIds: ReadonlySet<string> | null = null
  private allOrder: TacticalOrder | 'mixed' = 'attack'
  private wheelInputMode: WheelInputMode = 'weapon'
  private selectedWeaponId: string | null = null
  private readonly weaponWheel = new WeaponWheel()
  private readonly initialOrder: TacticalOrder

  constructor(
    private readonly npcs: readonly NPC[],
    faction: CharacterFaction,
    private readonly input: PlayerInput,
    private readonly ui: ArmyCommandUI,
    private readonly formation: FormationController | null = null,
    /** `formation` says which Formation entry was confirmed: gather (集合) or battle (兵陣). */
    private readonly onCommandIssued: ((order: TacticalOrder, target?: ArmyCommandTarget, formation?: FormationPlacementKind) => void) | null = null,
    initialOrder: TacticalOrder = 'attack',
    private readonly canIssueOrder: ((order: TacticalOrder) => boolean) | null = null,
    private inventory: InventoryManager | null = null,
    groupingMode: CommandGroupingMode = 'preset',
    private readonly commandsEnabled = true,
    private readonly personalCommands?: { issue(order: TacticalOrder | 'dismiss'): boolean; enabled(): boolean },
    private readonly commandAuthority?: ArmyCommandAuthority,
    private readonly hudRoster?: () => ArmyHudRoster | undefined,
    private readonly campaignFollowEnabled = false,
    private readonly onCampaignFollow?: ((target: ArmyCommandTarget, recipients: readonly NPC[]) => void) | null,
  ) {
    this.faction = faction
    this.shortcuts = getArmyCommandShortcuts(faction)
    this.groupingMode = groupingMode
    this.initialOrder = initialOrder
    this.allOrder = initialOrder
    this.selectedWeaponId = inventory?.equippedMelee?.id ?? null
    for (const shortcut of this.shortcuts) {
      if (shortcut.target !== 'all') this.orders.set(shortcut.target, initialOrder)
    }
    for (const npc of this.npcs) {
      npc.onRespawnCallbacks?.push((respawned) => {
        if (!this._acceptsNpc(respawned) || respawned.dead) return
        const desired = this._desiredOrderForNpc(respawned)
        respawned.setTacticalOrder(desired === 'formation' ? 'defend' : desired)
      })
    }
    this.formation?.setCompletionHandler((commandId, target, participants, status) => {
      this._onFormationCompleted(commandId, target, participants, status)
    })
    if (this.commandAuthority) this.formation?.setParticipantPolicy?.(npc => this._acceptsNpc(npc))
    this.ui?.setOnOfficialSquadLabelChanged?.(() => {
      this._syncRosterSelection()
      if (this.commandsEnabled) this._renderUi()
    })
    this._syncRosterSelection()
    this._renderUi()
  }

  get isSubmenuOpen(): boolean { return this.submenuOpen }
  get selected(): ArmyCommandTarget | null { return this.selectedTarget }
  get isFormationPlacementMode(): boolean { return this.formation?.isPlacementMode ?? false }
  get wheelMode(): WheelInputMode { return this.wheelInputMode }
  get grouping(): CommandGroupingMode { return this.groupingMode }

  /**
   * Read-only target currently shown to the player: the HUD highlight in command mode,
   * or the open submenu / formation-placement target. Null when commands cannot be used
   * or the wheel is in weapon mode. It never changes selectedTarget or highlightedTarget.
   */
  get commandPreviewTarget(): ArmyCommandTarget | null {
    if (!this.commandsEnabled) return null
    if (this.commandAuthority ? !this.commandAuthority.enabled()
      : this.personalCommands && !this.personalCommands.enabled()) return null
    if (this.submenuOpen || this.formation?.isPlacementMode) return this.selectedTarget
    return this.wheelInputMode === 'command' ? this.highlightedTarget : null
  }

  /**
   * Visits NPCs that currently belong to the preview target under the same authority and
   * roster rules used for HUD counts and orders. Dead actors are included so callers can
   * react to death/respawn without re-resolving membership; they receive no orders.
   */
  forEachCommandPreviewMember(visit: (npc: NPC) => void): void {
    const target = this.commandPreviewTarget
    if (!target) return
    const visibleIds = this.hudVisibleIds
    for (const npc of this.npcs) {
      if (!this._acceptsNpc(npc) || !matchesArmyCommandTarget(npc, target)) continue
      if (visibleIds && !visibleIds.has(npc.combatantId)) continue
      visit(npc)
    }
  }

  setInventory(inventory: InventoryManager): void {
    this.close()
    this.inventory = inventory
    this.selectedWeaponId = inventory.equippedMelee?.id ?? null
    this._renderUi()
  }

  close(): void { this.formation?.cancelPlacement(); this._closeSubmenu() }

  /**
   * Returns whether commands owned combat input this frame, including a closing click.
   * Recounting the roster walks the whole army, so a scene may pass `rosterDue: false` between
   * counts; it is ignored while the player is choosing a group, a command or a formation.
   */
  update(rosterDue = true): boolean {
    const wasCapturing = this.submenuOpen || this.isFormationPlacementMode
    this._updateCommands(rosterDue || wasCapturing || this.wheelInputMode === 'command')
    const captured = wasCapturing || this.submenuOpen || this.isFormationPlacementMode
    if (captured) this.input.consumeLeftGesture()
    return captured
  }

  private _updateCommands(rosterDue: boolean): void {
    if (this.commandAuthority ? !this.commandAuthority.enabled() : this.personalCommands && !this.personalCommands.enabled()) {
      this.ui.setEnabled(false)
      this.close()
      return
    }
    if (this.personalCommands || this.commandAuthority) this.ui.setEnabled(this.commandsEnabled)
    if (!this.commandsEnabled) {
      let step: -1 | 0 | 1
      while ((step = this.input.consumeWheelStep()) !== 0) this._cycleWeapon(step)
      return
    }
    const rosterChanged = rosterDue && this._syncRosterSelection()
    this.rosterCurrent = rosterDue
    if (rosterChanged && !this.submenuOpen && !this.formation?.isPlacementMode) {
      this._renderUi()
    }

    if (this.formation?.isPlacementMode) {
      this.formation.updatePlacement()
      for (const key of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']) {
        this._consumeDigit(key)
      }
      while (this.input.consumeWheelStep() !== 0) {
        // Do not let stale wheel navigation leak out of placement mode.
      }

      const qBack = this.input.consumeKeyPress('KeyQ')
      const backquoteBack = this.input.consumeKeyPress('Backquote')
      const goBack = qBack || backquoteBack
      const confirmedByKey = this.input.consumeKeyE()
      const confirmedByClick = this.input.consumeLeftClick()
      const confirmedByMiddle = this.input.consumeMiddleClick()
      const confirmed = confirmedByKey || confirmedByClick || confirmedByMiddle

      if (goBack) {
        this.formation.cancelPlacement()
        this.onNavigation?.('back', this.selectedTarget ?? undefined)
        this._renderUi()
      } else if (confirmed) {
        const target = this.selectedTarget
        if (!target) return
        if (this._acceptPlacement(target, this.formation.placingKind, this.formation.confirmPlacement(this._claimPlacement(target)))) {
          this._closeSubmenu()
        } else {
          this.ui.showFeedback('無法在此處列陣')
        }
      }
      return
    }

    if (this.submenuOpen && this.formationMenuOpen) {
      this._updateFormationMenu()
      return
    }

    if (this.submenuOpen) {
      const qBack = this.input.consumeKeyPress('KeyQ')
      const backquoteBack = this.input.consumeKeyPress('Backquote')
      if (qBack || backquoteBack) {
        this.onNavigation?.('back', this.selectedTarget ?? undefined)
        while (this.input.consumeWheelStep() !== 0) {
          // Returning from a submenu discards wheel movement from that page.
        }
        for (const key of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']) {
          this._consumeDigit(key)
        }
        this.input.consumeMiddleClick()
        this._closeSubmenu()
        return
      }

      let wheelChanged = false
      let wheelStep: -1 | 0 | 1
      while ((wheelStep = this.input.consumeWheelStep()) !== 0) {
        if (this.wheelInputMode === 'command') this._moveCommandHighlight(wheelStep)
        else this._cycleWeapon(wheelStep)
        wheelChanged = true
      }
      if (wheelChanged) this._renderUi()

      if (this.input.consumeMiddleClick()) {
        this._selectHighlightedCommand()
        return
      }

      let commandKey: string | null = null
      for (const key of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']) {
        if (!this._consumeDigit(key)) continue
        if (commandKey === null && Number(key) >= 1 && Number(key) <= this._maxSubmenuCommands()) commandKey = key
      }
      if (commandKey !== null) {
        this.highlightedCommandIndex = Number(commandKey) - 1
        if (commandKey === '5') {
          if (this._hasPartyCommands() || this.campaignFollowEnabled) {
            this._issue('follow')
            return
          }
        }
        if (commandKey === '6' && (this.personalCommands || this.commandAuthority)) {
          this._issue('dismiss')
          return
        }
        const command = getCommandFromSubmenuKey(commandKey)
        if (command === 'formation') {
          this._openFormationMenu()
        } else if (command) {
          this._issue(command)
        }
      }
      return
    }

    if (this.input.consumeKeyPress('KeyQ')) {
      this.wheelInputMode = this.wheelInputMode === 'weapon' ? 'command' : 'weapon'
      this.onNavigation?.('mode')
      while (this.input.consumeWheelStep() !== 0) {
        // A queued step from the old mode must not act in the new mode.
      }
      this._renderUi()
    } else {
      let wheelChanged = false
      let wheelStep: -1 | 0 | 1
      while ((wheelStep = this.input.consumeWheelStep()) !== 0) {
        if (this.wheelInputMode === 'command') this._moveTargetHighlight(wheelStep)
        else this._cycleWeapon(wheelStep)
        wheelChanged = true
      }
      if (wheelChanged) this._renderUi()
    }

    if (this.input.consumeMiddleClick()) {
      if (this.highlightedTarget) this._openSubmenu(this.highlightedTarget)
      return
    }

    for (const shortcut of this._availableShortcuts()) {
      if (!this._consumeShortcutKey(shortcut.key)) continue
      this._openSubmenu(shortcut.target)
      return
    }
  }

  private _claimPlacement(target: ArmyCommandTarget): Parameters<FormationController['confirmPlacement']>[0] {
    return (participants, assignments) => this.commandAuthority?.beforeIssue?.('formation', target, participants, assignments) ?? true
  }

  private _acceptPlacement(target: ArmyCommandTarget, kind: FormationPlacementKind, result: FormationCommandResult): boolean {
    if (!result.accepted) return false
    for (const npc of result.participants) npc.releaseOutpostRampartGarrison?.()
    this._setFormationDesiredOrders(target, result.participants, result.commandId)
    this.onCommandIssued?.('formation', target, kind)
    const battle = kind !== 'gather' ? this.formation?.battleFormationOf(target)?.kind : undefined
    if (result.participants.length) this.onAccepted?.({ order: 'formation', target, participantCount: result.participants.length, battleKind: battle })
    this.ui.showFeedback(`${this._targetLabel(target)} → ${battle === 'testudo' ? '龜甲陣' : battle === 'circle' ? '圓陣' : battle === 'wedge' ? '錐形陣' : '集合'}`)
    return true
  }

  /** Runs an order chosen in another view's menu, by this menu's own rules. Whether anyone took it up. */
  commandFrom(target: ArmyCommandTarget, order: Exclude<TacticalOrder, 'formation'> | 'dismiss' | 'dissolve'): boolean {
    this.close()
    if (order === 'dissolve') return this._dissolveFormation(target)
    this.selectedTarget = target
    const accepted = this._issue(order)
    this.close()
    return accepted
  }

  /** The same for a formation placed in another view. */
  placeFrom(target: ArmyCommandTarget, kind: FormationPlacementKind, point: Vector3, forward: Vector3): boolean {
    this.close()
    if (!this.formation || this.canIssueOrder && !this.canIssueOrder('formation')) return false
    const accepted = this._acceptPlacement(target, kind, this.formation.placeAt(target, kind, point, forward, this._claimPlacement(target)))
    this._renderUi()
    return accepted
  }

  private _dissolveFormation(target: ArmyCommandTarget): boolean {
    if (!this.formation?.dissolveBattleFormation(target)) return false
    this._clearFormationDesiredOrders(target)
    this._setDesiredOrder(target, 'defend')
    this.ui.showFeedback(`${this._targetLabel(target)} → 解除陣型`)
    return true
  }

  private _openSubmenu(target: ArmyCommandTarget): void {
    if (!this.rosterCurrent) {
      this._syncRosterSelection()
      this.rosterCurrent = true
      if (!this._wheelTargets().includes(target)) { this._renderUi(); return }
    }
    this.selectedTarget = target
    if (target !== 'all') this.highlightedTarget = target
    this.highlightedCommandIndex = 0
    this.submenuOpen = true
    this.onNavigation?.('selected', target)
    this._renderUi()
  }

  private _maxSubmenuCommands(): number {
    if (this._hasPartyCommands()) return 6
    if (this.campaignFollowEnabled) return 5
    return 4
  }

  private _selectHighlightedCommand(): void {
    const commands: readonly (TacticalOrder | 'dismiss')[] =
      this._hasPartyCommands()
        ? [...WHEEL_COMMANDS, 'follow', 'dismiss']
        : this.campaignFollowEnabled
          ? [...WHEEL_COMMANDS, 'follow']
          : WHEEL_COMMANDS
    const command = commands[this.highlightedCommandIndex]
    if (!command) return
    if (command === 'formation') {
      this._openFormationMenu()
      return
    }
    this._issue(command)
  }

  private _openFormationMenu(): void {
    if (this.canIssueOrder && !this.canIssueOrder('formation')) return
    if (!this.formation || !this.selectedTarget) return
    if (this.commandAuthority && !this._hasCommandRecipients(this.selectedTarget)) { this._closeSubmenu(); return }
    this.formationMenuOpen = true
    this.highlightedCommandIndex = 0
    this._renderUi()
  }

  /**
   * Melee infantry: 1 集合, 2 龜甲陣, 3 圓陣, 4 解除陣型.
   * Other groups: 1 集合, 2 兵陣 (wedge or greyed out with reason), 3 解除陣型.
   */
  private _updateFormationMenu(): void {
    const formation = this.formation
    const target = this.selectedTarget
    if (!formation || !target) { this._closeSubmenu(); return }
    if (this.input.consumeKeyPress('KeyQ') || this.input.consumeKeyPress('Backquote')) {
      this.onNavigation?.('back', target)
      for (const key of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']) this._consumeDigit(key)
      while (this.input.consumeWheelStep() !== 0) {
        // Leaving the page discards its wheel movement.
      }
      this.input.consumeMiddleClick()
      this.formationMenuOpen = false
      this.highlightedCommandIndex = 3
      this._renderUi()
      return
    }
    const availability = formation.battleAvailability(target)
    const infantry = 'kind' in availability && availability.kind === 'testudo'
    const maxChoice = infantry ? 4 : 3
    let wheelStep: -1 | 0 | 1
    let wheelChanged = false
    while ((wheelStep = this.input.consumeWheelStep()) !== 0) {
      this.highlightedCommandIndex = Math.max(0, Math.min(maxChoice - 1, this.highlightedCommandIndex + wheelStep))
      wheelChanged = true
    }
    if (wheelChanged) this._renderUi()
    let choice: number | null = this.input.consumeMiddleClick() ? this.highlightedCommandIndex + 1 : null
    for (const key of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']) {
      if (this._consumeDigit(key) && choice === null && Number(key) >= 1 && Number(key) <= maxChoice) choice = Number(key)
    }
    if (choice === null) return
    this.highlightedCommandIndex = choice - 1
    if (choice === maxChoice) {
      if (!this._dissolveFormation(target)) { this.ui.showFeedback('目前沒有兵陣可解除'); return }
      this._closeSubmenu()
      return
    }
    const kind: FormationPlacementKind = choice === 1 ? 'gather' : (infantry && choice === 3 ? 'circle' : 'battle')
    if (kind !== 'gather' && 'unavailable' in availability) {
      this.ui.showFeedback(battleFormationUnavailableLabel(availability.unavailable))
      return
    }
    this.formationMenuOpen = false
    formation.beginPlacement(target, kind)
    this.ui.renderPlacement(target, kind)
  }

  private _moveTargetHighlight(direction: -1 | 1): void {
    const targets = this._wheelTargets()
    if (targets.length === 0) return
    const currentIndex = Math.max(0, targets.indexOf(this.highlightedTarget ?? targets[0]))
    const nextIndex = Math.max(0, Math.min(targets.length - 1, currentIndex + direction))
    this.highlightedTarget = targets[nextIndex]
  }

  private _moveCommandHighlight(direction: -1 | 1): void {
    this.highlightedCommandIndex = Math.max(
      0,
      Math.min(this._maxSubmenuCommands() - 1, this.highlightedCommandIndex + direction),
    )
  }

  private _cycleWeapon(direction: -1 | 1): void {
    if (!this.inventory) return
    const selected = this.weaponWheel.cycle(this.inventory, direction)
    if (selected) this.selectedWeaponId = selected
  }

  private _consumeShortcutKey(key: string): boolean {
    if (key === '`') return this.input.consumeKeyPress('Backquote')
    return this._consumeDigit(key)
  }

  private _consumeDigit(key: string): boolean {
    const digitPressed = this.input.consumeKeyPress(`Digit${key}`)
    const numpadPressed = this.input.consumeKeyPress(`Numpad${key}`)
    return digitPressed || numpadPressed
  }

  private _issue(order: TacticalOrder | 'dismiss'): boolean {
    const target = this.selectedTarget
    if (!target) return false
    if (this.commandAuthority && !this.commandAuthority.enabled()) { this.close(); return false }

    if (order !== 'dismiss' && order !== 'follow' && this.canIssueOrder && !this.canIssueOrder(order)) {
      this.ui.showFeedback(this.personalCommands ? '先下令「跟隨」，讓私兵跟上你。' : '部署階段：敵軍尚未進場')
      this._closeSubmenu()
      return false
    }

    if (order === 'charge') {
      const reason = this._chargeUnavailableReason(target)
      if (reason) { this.ui.showFeedback(`${this._targetLabel(target)}：${reason}`); return false }
    }

    // A live battle formation takes Attack / Charge / Defend / Follow as its own movement.
    // A testudo ordered to Charge breaks up ('dissolved') and the order goes on as a normal charge.
    const battle = order !== 'dismiss' && order !== 'formation' ? this.formation?.battleFormationOf(target) : null
    if (battle && order !== 'dismiss' && order !== 'formation'
      && this.formation!.commandBattleFormation(target, order) === 'accepted') {
      this._setDesiredOrder(target, order)
      this.onCommandIssued?.(order, target)
      const count = this.npcs.filter(npc => !npc.dead && this._acceptsNpc(npc) && matchesArmyCommandTarget(npc, target)).length
      if (count) this.onAccepted?.({ order, target, participantCount: count })
      const label = order === 'attack' ? '結陣推進' : order === 'defend' ? '結陣固守' : '結陣跟隨'
      this.ui.showFeedback(`${this._targetLabel(target)} → ${label}`)
      this._closeSubmenu()
      return true
    }
    if (this._hasPartyCommands() && (order === 'follow' || order === 'dismiss')) {
      const participantCount = this.npcs.filter(npc => !npc.dead && this._acceptsNpc(npc) && matchesArmyCommandTarget(npc, target)).length
      const accepted = this.commandAuthority
        ? this.commandAuthority.issue?.(order, target) ?? false
        : this.personalCommands!.issue(order)
      if (!accepted) {
        this._closeSubmenu()
        return false
      }
      this._clearFormationDesiredOrders(target)
      this._setDesiredOrder(target, order === 'dismiss' ? 'defend' : order)
      if (participantCount) this.onAccepted?.({ order, target, participantCount })
      this.ui.showFeedback(`${this._targetLabel(target)} → ${order === 'follow' ? '跟隨' : '收隊'}`)
      this._closeSubmenu()
      return true
    }

    if (this.campaignFollowEnabled && order === 'follow') {
      const recipients = this.npcs.filter(npc => !npc.dead && this._acceptsNpc(npc) && matchesArmyCommandTarget(npc, target))
      for (const npc of recipients) npc.releaseOutpostRampartGarrison?.()
      this._clearFormationDesiredOrders(target)
      this._setDesiredOrder(target, 'follow')
      this.onCampaignFollow?.(target, recipients)
      this.onCommandIssued?.('follow', target)
      if (recipients.length) this.onAccepted?.({ order, target, participantCount: recipients.length })
      this.ui.showFeedback(`${this._targetLabel(target)} → 跟隨`)
      this._closeSubmenu()
      return true
    }

    if (order === 'dismiss') return false
    // Career authority can retain living but returning (non-commandable) NPCs.
    // Do not claim an order succeeded when every recipient is currently ineligible.
    if (this.commandAuthority && !this._hasCommandRecipients(target)) {
      this._closeSubmenu()
      return false
    }
    const participants = this.npcs.filter(npc => !npc.dead && this._acceptsNpc(npc) && matchesArmyCommandTarget(npc, target))
    if (this.commandAuthority?.beforeIssue && !this.commandAuthority.beforeIssue(order, target, participants)) {
      this._closeSubmenu()
      return false
    }
    this._clearFormationDesiredOrders(target)
    this._setDesiredOrder(target, order)

    for (const npc of participants) {
      // Player Attack takes over Outpost duty only after authorization/save succeeds.
      // Town's native Attack station policy remains owned by its scene.
      if ((order !== 'attack' && order !== 'defend') || !npc.holdsRampartPosition
        || order === 'attack' && npc.isOutpostRampartGarrisonActive) npc.releaseOutpostRampartGarrison?.()
      npc.clearFollowTarget?.()
      npc.setTacticalOrder(order)
    }

    this.onCommandIssued?.(order, target)
    if (participants.length) this.onAccepted?.({ order, target, participantCount: participants.length })
    this.ui.showFeedback(`${this._targetLabel(target)} → ${ORDER_LABELS[order]}`)
    this._closeSubmenu()
    return true
  }

  postUpdate(): void {
    if (!this.commandsEnabled) return
    this.formation?.updateCompletion()
    this._settleFinishedCharges()
  }

  /** A charged group whose every live member has spent the charge is shown, and respawns, as Attack. */
  private _settleFinishedCharges(): void {
    for (const [target, order] of this.orders) {
      if (order !== 'charge') continue
      let attacking = false, charging = false
      for (const npc of this.npcs) {
        if (npc.dead || !this._acceptsNpc(npc) || !matchesArmyCommandTarget(npc, target)) continue
        if (npc.tacticalOrder === 'attack') attacking = true
        else if (npc.tacticalOrder === 'charge') { charging = true; break }
      }
      if (attacking && !charging) {
        this.orders.set(target, 'attack')
        this.allOrder = this._resolveAllOrder()
      }
    }
  }

  private _setDesiredOrder(target: ArmyCommandTarget | null, order: TacticalOrder): void {
    if (!target) return
    if (target === 'all') {
      for (const key of this.orders.keys()) this.orders.set(key, order)
      this.allOrder = order
      return
    }

    this.orders.set(target, order)
    this._syncOverlappingOrderState(target, order)
    this.allOrder = this._resolveAllOrder()
  }

  private _setFormationDesiredOrders(
    target: ArmyCommandTarget | null,
    participants: readonly NPC[],
    commandId: number | null,
  ): void {
    if (!target || commandId === null) return
    this._clearFormationDesiredOrders(target)

    if (target === 'all') {
      for (const [commandTarget, currentOrder] of this.orders) {
        const hasParticipant = participants.some(npc => matchesArmyCommandTarget(npc, commandTarget))
        if (hasParticipant) {
          this.orders.set(commandTarget, 'formation')
          this.formationDesiredCommandByTarget.set(commandTarget, commandId)
        } else if (currentOrder === 'formation') {
          // A group with no live participant did not join this command. Do not
          // leave it cached as formation for HUD/respawn after the command ends.
          this.orders.set(commandTarget, 'defend')
        }
      }
    } else {
      this.orders.set(target, 'formation')
      this._syncOverlappingOrderState(target, 'formation')
      this.formationDesiredCommandByTarget.set(target, commandId)
    }
    this.allOrder = this._resolveAllOrder()
  }

  private _onFormationCompleted(
    commandId: number,
    target: ArmyCommandTarget,
    participants: readonly NPC[],
    status: 'completed' | 'abandoned',
  ): void {
    const tracked = [...this.formationDesiredCommandByTarget.values()].some(id => id === commandId)
    if (status === 'completed') {
      for (const npc of participants) {
        if (!npc.dead && npc.formationCommandId === commandId) npc.setTacticalOrder('defend')
      }
    }
    for (const [commandTarget, desiredCommandId] of [...this.formationDesiredCommandByTarget]) {
      if (desiredCommandId !== commandId) continue
      this.orders.set(commandTarget, 'defend')
      this.formationDesiredCommandByTarget.delete(commandTarget)
    }
    this.allOrder = this._resolveAllOrder()
    if (status === 'completed' && tracked) {
      this.ui.showFeedback(`${this._targetLabel(target)} → 防禦`)
    }
    this._renderUi()
  }

  private _clearFormationDesiredOrders(target: ArmyCommandTarget): void {
    if (target === 'all') {
      this.formationDesiredCommandByTarget.clear()
      return
    }

    for (const commandTarget of [...this.formationDesiredCommandByTarget.keys()]) {
      if (this._targetsOverlap(commandTarget, target)) {
        this.formationDesiredCommandByTarget.delete(commandTarget)
      }
    }
  }

  private _resolveAllOrder(): TacticalOrder | 'mixed' {
    const values = this._availableShortcuts()
      .filter(shortcut => shortcut.target !== 'all')
      .map(shortcut => this.orders.get(shortcut.target) ?? this.initialOrder)
    if (values.length === 0) return this.initialOrder
    return values.every(order => order === values[0]) ? values[0] : 'mixed'
  }

  private _closeSubmenu(): void {
    const previousTarget = this.selectedTarget
    if (previousTarget && previousTarget !== 'all') {
      this.highlightedTarget = previousTarget
    }
    this.submenuOpen = false
    this.formationMenuOpen = false
    this.selectedTarget = null
    this.highlightedCommandIndex = 0
    this._syncRosterSelection()
    this._renderUi()
  }

  private _renderUi(): void {
    if (!this.commandsEnabled) { this.ui.setEnabled(false); return }
    const ownedWeapons = this.inventory?.inventoryStacks.filter(({ item, quantity }) =>
      quantity > 0 && this.inventory?.isEquipped(item.id),
    ) ?? []
    const selectedWeapon = ownedWeapons.find(({ item }) => item.id === this.selectedWeaponId)?.item
      ?? ownedWeapons.find(({ item }) => item.id === this.inventory?.equippedMelee?.id)?.item
      ?? ownedWeapons[0]?.item
    if (this.submenuOpen && this.formationMenuOpen && this.formation && this.selectedTarget) {
      const availability = this.formation.battleAvailability(this.selectedTarget)
      const infantry = 'kind' in availability && availability.kind === 'testudo'
      this.ui.renderFormationMenu(this.selectedTarget, {
        infantry,
        battle: 'kind' in availability
          ? { enabled: true, label: availability.kind === 'testudo' ? '龜甲陣' : '兵陣 · 錐形陣' }
          : { enabled: false, label: '兵陣', reason: battleFormationUnavailableLabel(availability.unavailable) },
        dissolve: this.formation.battleFormationOf(this.selectedTarget) !== null,
      }, this.highlightedCommandIndex)
      return
    }
    this.ui.render(
      this._hudEntries(),
      this.submenuOpen,
      this.selectedTarget,
      this.highlightedTarget,
      this.highlightedCommandIndex,
      this.wheelInputMode,
      selectedWeapon?.name ?? '',
      this.groupingMode,
      this._hasPartyCommands(),
      this.campaignFollowEnabled,
      this._chargeUnavailableReason(this.selectedTarget),
    )
  }

  /** A wedge opens into a charge by itself on Attack, so it has no separate Charge order. */
  private _chargeUnavailableReason(target: ArmyCommandTarget | null): string | null {
    return target && this.formation?.battleFormationOf(target)?.kind === 'wedge' ? WEDGE_CHARGE_UNAVAILABLE : null
  }

  private _availableShortcuts(): readonly ArmyCommandShortcut[] {
    if (this.groupingMode === 'squad') {
      return [
        ...[...this.seenSquadIds]
          .sort((a, b) => squadDisplayOrder(a) - squadDisplayOrder(b))
          .map(squadId => ({ key: squadShortcutKey(squadId), target: squadCommandTarget(squadId) })),
        { key: '`', target: 'all' as const },
      ]
    }

    return this.shortcuts.filter(shortcut =>
      shortcut.target === 'all' || this.seenPresetIds.has(shortcut.target as UnitPresetId),
    )
  }

  private _wheelTargets(): ArmyCommandTarget[] {
    const unitTargets = this._availableShortcuts()
      .filter(shortcut => shortcut.target !== 'all')
      .map(shortcut => shortcut.target)
    return ['all', ...unitTargets]
  }

  private _syncRosterSelection(): boolean {
    const snapshot = this.hudRoster?.()
    this.hudRosterSnapshot = snapshot
    const context = snapshot?.contextId ?? ''
    if (context !== this.hudContextId) {
      // Mission ID and accepted IDs are part of context; a new roster may have the
      // same size and squad:1 as the last mission without sharing its order/UI state.
      this.formation?.cancelPlacement()
      this.submenuOpen = false
      this.selectedTarget = null
      this.highlightedTarget = null
      this.highlightedCommandIndex = 0
      this.seenPresetIds.clear()
      this.seenSquadIds.clear()
      this.orders.clear()
      for (const shortcut of this.shortcuts) {
        if (shortcut.target !== 'all') this.orders.set(shortcut.target, this.initialOrder)
      }
      this.formationDesiredCommandByTarget.clear()
      this.allOrder = this.initialOrder
      this.rosterSignature = ''
      this.hudContextId = context
    }

    const previousOrders = new Map(this.orders)
    if (this.commandAuthority || snapshot) { this.seenPresetIds.clear(); this.seenSquadIds.clear() }
    if (snapshot) for (const member of snapshot.members) {
      // Reserve HR members may be selected for Follow, but are not field soldiers.
      if (member.state === 'exited') continue
      this.seenSquadIds.add(member.squadId)
      const target = squadCommandTarget(member.squadId)
      if (!this.orders.has(target)) this.orders.set(target, this.initialOrder)
    }
    const visibleIds = snapshot ? new Set(snapshot.members
      .filter(member => member.state !== 'reserve' && member.state !== 'exited').map(member => member.id)) : null
    this.hudVisibleIds = visibleIds
    for (const npc of this.npcs) {
      if (!this._acceptsNpc(npc) || visibleIds && !visibleIds.has(npc.combatantId)) continue
      if (npc.presetId) {
        this.seenPresetIds.add(npc.presetId)
        if (!this.orders.has(npc.presetId)) this.orders.set(npc.presetId, this.initialOrder)
      }
      if (npc.squadId) {
        this.seenSquadIds.add(npc.squadId)
        const target = squadCommandTarget(npc.squadId)
        if (!this.orders.has(target)) this.orders.set(target, npc.squadId === 'personal' ? npc.tacticalOrder : this.initialOrder)
      }
    }
    // Career HUD reflects live/checkpoint commands, including restored secondary squads.
    // A dispatch-only caller may omit orders; in that case retain the controller's cache.
    for (const squadId of this.seenSquadIds) {
      const memberOrders = snapshot
        ? snapshot.members.filter(member => member.squadId === squadId && !['dead', 'exited', 'reserve'].includes(member.state))
          .map(member => member.order).filter((order): order is TacticalOrder => Boolean(order))
        : squadId === 'personal' ? this.npcs.filter(npc => this._acceptsNpc(npc) && npc.squadId === squadId && !npc.dead)
          .map(npc => npc.tacticalOrder).filter((order): order is TacticalOrder => Boolean(order)) : []
      if (memberOrders.length) this.orders.set(squadCommandTarget(squadId),
        memberOrders.every(order => order === memberOrders[0]) ? memberOrders[0] : 'mixed')
    }

    const available = this._availableShortcuts()
    const signature = `${context}:${this.ui?.getLabelOptionVersion?.() ?? 0}:${snapshot?.members.map(member => `${member.id}:${member.state}:${member.unitType ?? ''}`).join('|') ?? ''}:${this.groupingMode}:${available
      .map(shortcut => this.groupingMode === 'squad'
        ? `${shortcut.target}:${this._targetCountSummary(shortcut.target)}:${this._unitSummary(shortcut.target).description}` : shortcut.target)
      .join('|')}`
    const targets = this._wheelTargets()
    let changed = signature !== this.rosterSignature
      || [...this.orders].some(([target, order]) => previousOrders.get(target) !== order)
    this.rosterSignature = signature

    if (!this.highlightedTarget || !targets.includes(this.highlightedTarget)) {
      // Keep the first actual unit highlighted by default, while allowing
      // scrolling upward from it to reach ALL.
      const firstUnitTarget = available.find(shortcut => shortcut.target !== 'all')?.target
      this.highlightedTarget = firstUnitTarget ?? 'all'
      changed = true
    }
    this.allOrder = this._resolveAllOrder()
    return changed
  }

  private _hudEntries(): ArmyCommandHudEntry[] {
    this.allOrder = this._resolveAllOrder()
    return this._availableShortcuts().map(shortcut => {
      const isAll = shortcut.target === 'all'
      return {
        key: shortcut.key,
        target: shortcut.target,
        label: this._targetLabel(shortcut.target),
        order: this._hudOrder(shortcut.target),
        side: isAll || Number(shortcut.key) <= (this.groupingMode === 'squad' ? 4 : (this.faction === 'viking' ? 3 : 4)) ? 'left' : 'right',
        units: this.groupingMode === 'squad' && !isAll ? this._unitSummary(shortcut.target) : undefined,
        summary: this.groupingMode === 'squad' ? this._targetCountSummary(shortcut.target) : undefined,
      }
    })
  }

  private _unitSummary(target: ArmyCommandTarget) {
    return armyHudUnitSummary(this.hudRosterSnapshot?.members ?? this.npcs.filter(npc => this._acceptsNpc(npc) && npc.squadId).map(npc => ({
      id: npc.combatantId, squadId: npc.squadId!, state: npc.dead ? 'dead' as const : 'deployed' as const, unitType: armyHudUnitType(npc),
    })), target)
  }

  /** Scene-owned return/training lifecycles override stale combat command caches. */
  private _hudOrder(target: ArmyCommandTarget): ArmyCommandHudOrder {
    const desired = target === 'all' ? this.allOrder : this.orders.get(target) ?? this.initialOrder
    if (!this.hudRosterSnapshot || this.groupingMode !== 'squad') return desired
    const counts = countArmyHudRoster(this.hudRosterSnapshot, target)
    if (counts.returning > 0) return counts.returning + counts.training === counts.alive ? 'returning' : 'mixed'
    if (counts.training > 0) return counts.training === counts.alive ? 'training' : 'mixed'
    if (counts.total === 0 && counts.reserve > 0) return 'reserve'
    if (target === 'all') {
      // Reserve-only HR groups have no field order and must not make the active
      // army's status mixed merely because their old cached order differs.
      const orders = this._availableShortcuts().filter(shortcut => shortcut.target !== 'all'
        && countArmyHudRoster(this.hudRosterSnapshot!, shortcut.target).total > 0)
        .map(shortcut => this._hudOrder(shortcut.target))
      if (orders.length) return orders.every(order => order === orders[0]) ? orders[0] : 'mixed'
    }
    return desired
  }

  private _targetLabel(target: ArmyCommandTarget | null): string {
    if (target === null) return '命令'
    if (target === 'all') return '全軍'
    const custom = this.ui?.resolveSquadLabel?.(target)
    if (custom) return custom
    if (isSquadCommandTarget(target)) return squadLabel(squadIdFromCommandTarget(target))
    return getUnitPreset(target).nameZh
  }

  private _targetCountSummary(target: ArmyCommandTarget): string {
    if (this.hudRosterSnapshot) {
      const counts = countArmyHudRoster(this.hudRosterSnapshot, target)
      return `${armyHudCountSummary(counts)}${target === 'squad:personal' && counts.reserve ? ` · 待命 ${counts.reserve}` : ''}`
    }
    let total = 0
    let alive = 0
    for (const npc of this.npcs) {
      if (!this._acceptsNpc(npc) || !matchesArmyCommandTarget(npc, target)) continue
      total++
      if (!npc.dead) alive++
    }
    return `${alive}/${total}`
  }

  getDesiredOrderForNpc(npc: NPC): TacticalOrder {
    return this._desiredOrderForNpc(npc)
  }

  private _desiredOrderForNpc(npc: NPC): TacticalOrder {
    const preferredTargets: ArmyCommandTarget[] = []
    const squadTarget = npc.squadId ? squadCommandTarget(npc.squadId) : null
    if (this.groupingMode === 'squad') {
      if (squadTarget) preferredTargets.push(squadTarget)
      if (npc.presetId) preferredTargets.push(npc.presetId)
    } else {
      if (npc.presetId) preferredTargets.push(npc.presetId)
      if (squadTarget) preferredTargets.push(squadTarget)
    }

    for (const target of preferredTargets) {
      const desired = this.orders.get(target)
      if (desired && desired !== 'mixed') return desired
    }
    return this.initialOrder
  }

  private _syncOverlappingOrderState(target: ArmyCommandTarget, order: TacticalOrder): void {
    if (target === 'all') return
    const affected = this.npcs.filter(npc =>
      this._acceptsNpc(npc) && matchesArmyCommandTarget(npc, target),
    )

    if (isSquadCommandTarget(target)) {
      const presetIds = new Set(
        affected.map(npc => npc.presetId).filter((id): id is UnitPresetId => Boolean(id)),
      )
      for (const presetId of presetIds) {
        const members = this.npcs.filter(npc => this._acceptsNpc(npc) && npc.presetId === presetId)
        this.orders.set(
          presetId,
          members.every(npc => matchesArmyCommandTarget(npc, target)) ? order : 'mixed',
        )
      }
      return
    }

    const squadIds = new Set(
      affected.map(npc => npc.squadId).filter((id): id is SquadId => Boolean(id)),
    )
    for (const squadId of squadIds) {
      const squadTarget = squadCommandTarget(squadId)
      const members = this.npcs.filter(npc => this._acceptsNpc(npc) && npc.squadId === squadId)
      this.orders.set(
        squadTarget,
        members.every(npc => matchesArmyCommandTarget(npc, target)) ? order : 'mixed',
      )
    }
  }

  private _targetsOverlap(a: ArmyCommandTarget, b: ArmyCommandTarget): boolean {
    if (a === 'all' || b === 'all') return true
    return this.npcs.some(npc =>
      this._acceptsNpc(npc)
      && matchesArmyCommandTarget(npc, a)
      && matchesArmyCommandTarget(npc, b),
    )
  }

  private _acceptsNpc(npc: NPC): boolean {
    if (npc.coopRemoteCommand) return false
    return this.commandAuthority ? this.commandAuthority.accepts(npc) : npc.faction === Faction.PLAYER
  }

  private _hasCommandRecipients(target: ArmyCommandTarget): boolean {
    return this.npcs.some(npc => !npc.dead && this._acceptsNpc(npc) && matchesArmyCommandTarget(npc, target))
  }

  private _hasPartyCommands(): boolean { return Boolean(this.personalCommands || (this.commandAuthority && this.commandAuthority.partyCommands !== false)) }

}
