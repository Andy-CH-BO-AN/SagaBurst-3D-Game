import * as THREE from 'three'
import type { ArmyCommandController, ArmyCommandTarget } from './ArmyCommandController'
import type { ArmyHudCounts, ArmyHudMember, ArmyHudMemberState, ArmyHudRoster, ArmyHudUnitType } from './ArmyCommandHudRoster'
import type { BattleResult } from './BattleController'
import type { BattleFormationKind } from './BattleFormation'
import type { BattleFormationMode } from './BattleFormationRuntime'
import { matchesArmyCommandTarget, squadCommandTarget, type SquadIdentity } from './CommandTarget'
import { FormationController, type FormationCommandResult, type FormationPlacementKind } from './FormationController'
import type { TacticalOrder } from './TacticalOrder'
import type { CampaignFaction } from '../campaign/CampaignConfig'
import type { CampaignGateState } from '../campaign/CampaignGate'
import type { DefenseCampaignRuntimeSnapshot } from '../campaign/DefenseCampaignRuntime'
import type { CaptainEagleCheckpoint } from '../career/CaptainEagleCheckpoint'
import type { BridgeBattleDeployment, CareerMissionOutcome } from '../career/CareerMissionState'
import type { BattleStatsSnapshot } from '../combat/BattleStatsTracker'
import type { CoopMessage, CoopSession } from '../coop/CoopLink'
import type { SkillState } from '../rpg/SkillManager'
import type { DefenseCampaignResult, DefenseCampaignSquadCount } from '../ui/DefenseCampaignHUD'
import type { NPC } from '../world/NPC'

/**
 * Worker <-> Page command, HUD, gate, save, settlement, and return relay for single-player
 * `Game` battles (Custom Battle, Defense Campaign, and Career standalone battlefields >= 300 units).
 *
 * The simulation worker owns every gameplay rule (army commands, formations, siege gates,
 * bridgehead preparation, checkpoints, and victory/defeat settlement); the page forwards player
 * commands, renders the relayed HUD, and is the sole writer to real browser localStorage.
 */

const REPORT_SECONDS = 0.25
const CAMERA_SYNC_SECONDS = 0.1

type RelayCameraPose = [px: number, py: number, pz: number, qx: number, qy: number, qz: number, qw: number]

export type GameRelayOrder = Exclude<TacticalOrder, 'formation'> | 'dismiss' | 'dissolve'

export type GameRelayCareerPlayerState = CaptainEagleCheckpoint['player'] & {
  shieldDurability?: Readonly<Record<string, number>>
  skills?: SkillState
}

export type GameRelaySavePurpose = 'manual' | 'settlement' | 'return'

export interface GameRelaySaveMessage {
  id: number
  raw: string
  purpose: GameRelaySavePurpose
  returnToSergeant?: boolean
  result?: GameRelayResult
}

export type GameRelayCommand =
  | { kind: 'order'; target: ArmyCommandTarget; order: GameRelayOrder }
  | { kind: 'place'; target: ArmyCommandTarget; placement: FormationPlacementKind; point: number[]; forward: number[] }
  | { kind: 'toggleGate' }
  | { kind: 'skipPrep' }
  | { kind: 'sync' }
  | { kind: 'syncSkills'; skills: SkillState }
  | { kind: 'save'; requestId: number; player: GameRelayCareerPlayerState }
  | { kind: 'returnToTown'; requestId: number; skills?: SkillState }

export type GameRelayHud =
  | {
      kind: 'custom'
      vikingAlive: number
      vikingInitial: number
      romanAlive: number
      romanInitial: number
    }
  | {
      kind: 'campaign'
      snapshot: DefenseCampaignRuntimeSnapshot
      defenderAlive: number
      attackerAlive: number
      defenderFaction: CampaignFaction
      reinforcementSpawned: boolean
      gateState: CampaignGateState
      gateUnlocked: boolean
      gateCanOperate: boolean
      squadCounts?: readonly DefenseCampaignSquadCount[]
      deploymentProgress?: { ready: number; total: number }
    }
  | {
      kind: 'bridgehead'
      enemyAlive: number
      deployment: BridgeBattleDeployment
    }
  | {
      kind: 'field'
      ready: boolean
      officialAlive: number
      privateAlive: number
      enemyAlive: number
      pending: number
      counts?: { official: ArmyHudCounts; personal: ArmyHudCounts }
    }

export type GameRelayResult =
  | {
      kind: 'custom'
      result: Exclude<BattleResult, null>
      stats?: BattleStatsSnapshot
    }
  | {
      kind: 'campaign'
      outcome: DefenseCampaignResult
      allowObserve: boolean
      stats?: BattleStatsSnapshot
      showSquadStats: boolean
      campaignProgressRaw?: string
      careerMeritAwarded?: number
    }
  | {
      kind: 'field'
      outcome: CareerMissionOutcome
      merit: number
      stats: BattleStatsSnapshot
      captureGuardCount?: number
    }

type WireMember = [id: string, squadId: SquadIdentity, state: ArmyHudMemberState, order: TacticalOrder | null, unitType: ArmyHudUnitType | null]
type WireChange = [index: number, state: ArmyHudMemberState, order: TacticalOrder | null]

export interface GameRelayReport {
  enabled: boolean
  canAttackCharge: boolean
  formations: Array<[target: ArmyCommandTarget, kind: BattleFormationKind, mode: BattleFormationMode]>
  hud?: GameRelayHud
  rosterContext?: number
  members?: WireMember[]
  changes?: WireChange[]
  labels?: Array<[target: ArmyCommandTarget, label: string]>
}

export interface GameRelayHostPort {
  commands(): ArmyCommandController | undefined
  formation(): FormationController | null | undefined
  formationTargets(): readonly ArmyCommandTarget[]
  enabled(): boolean
  canAttackCharge(): boolean
  hud(): GameRelayHud | undefined
  toggleGate(): void
  skipPreparation?(): void
  roster?(): ArmyHudRoster | undefined
  targetLabel?(target: ArmyCommandTarget): string | undefined
  initialPlayerState?(): GameRelayCareerPlayerState | undefined
  settledResult?(): GameRelayResult | undefined
  syncSkills?(skills: SkillState): void
  saveManual?(player: GameRelayCareerPlayerState): { ok: boolean; raw?: string }
  returnToTown?(): { ok: boolean; raw?: string; returnToSergeant?: boolean }
}

/** Worker side: executes page commands on the authoritative Game scene and reports HUD/formation/save state back. */
export class GameRelayHost {
  private readonly queue: GameRelayCommand[] = []
  private readonly unsubscribe: Array<() => void>
  private elapsed = Infinity
  private cameraPose: RelayCameraPose | null = null
  private lastResult: GameRelayResult | null = null
  private contextId: string | null = null
  private rosterContext = 0
  private sentMembers: ArmyHudMember[] = []
  private nextSaveId = 1

  constructor(private readonly port: GameRelayHostPort, private readonly link: CoopSession) {
    this.unsubscribe = [
      link.on('gameCommand', message => {
        if (message.c && typeof message.c === 'object') this.queue.push(message.c as GameRelayCommand)
      }),
      link.on('relayCamera', message => {
        const pose = message.c
        if (Array.isArray(pose) && pose.length === 7 && pose.every(n => typeof n === 'number' && Number.isFinite(n))) {
          this.cameraPose = pose as RelayCameraPose
        }
      }),
    ]
  }

  /** Apply the page camera's latest pose so frustum culling matches what the player sees. */
  applyCamera(camera: THREE.Camera): boolean {
    if (!this.cameraPose) return false
    const [px, py, pz, qx, qy, qz, qw] = this.cameraPose
    camera.position.set(px, py, pz)
    camera.quaternion.set(qx, qy, qz, qw)
    camera.updateMatrixWorld()
    return true
  }

  requestReportNow(): void {
    this.elapsed = Infinity
  }

  sendNotify(text: string, durationMs = 2000): void {
    this.link.send({ t: 'gameNotify', text, durationMs })
  }

  publishResult(result: GameRelayResult): void {
    this.lastResult = result
    this.link.send({ t: 'gameResult', r: result })
    this.elapsed = Infinity
  }

  /** Push a durably staged CareerProfile JSON from the worker to the page for real localStorage persistence. */
  publishSave(
    raw: string,
    purpose: GameRelaySavePurpose,
    options?: { id?: number; returnToSergeant?: boolean; result?: GameRelayResult },
  ): void {
    if (options?.result) this.lastResult = options.result
    const payload: GameRelaySaveMessage = {
      id: options?.id ?? this.nextSaveId++,
      raw,
      purpose,
      ...(options?.returnToSergeant ? { returnToSergeant: true } : {}),
      ...(options?.result ? { result: options.result } : {}),
    }
    this.link.sendLarge({ t: 'gameRelaySave', s: payload })
    this.elapsed = Infinity
  }

  update(dt: number): void {
    const issued = this.queue.length > 0
    for (const command of this.queue.splice(0)) {
      if (!this.run(command)) this.link.send({ t: 'gameCommandRefused', kind: command.kind })
    }
    this.elapsed += dt
    if (!issued && this.elapsed < REPORT_SECONDS) return
    this.elapsed = 0
    this.report(issued)
  }

  dispose(): void {
    for (const off of this.unsubscribe) off()
  }

  private run(command: GameRelayCommand): boolean {
    if (command.kind === 'sync') {
      this.contextId = null
      const initialPlayer = this.port.initialPlayerState?.()
      if (initialPlayer) this.link.send({ t: 'gamePlayerRestore', p: initialPlayer })
      const settled = this.lastResult ?? this.port.settledResult?.()
      if (settled) this.link.send({ t: 'gameResult', r: settled })
      return true
    }
    if (command.kind === 'toggleGate') {
      this.port.toggleGate()
      return true
    }
    if (command.kind === 'skipPrep') {
      this.port.skipPreparation?.()
      return true
    }
    if (command.kind === 'syncSkills') {
      if (command.skills && typeof command.skills === 'object') this.port.syncSkills?.(command.skills)
      return true
    }
    if (command.kind === 'save') {
      if (command.player.skills) this.port.syncSkills?.(command.player.skills)
      const saved = this.port.saveManual?.(command.player)
      if (saved?.ok && saved.raw) this.publishSave(saved.raw, 'manual', { id: command.requestId })
      else this.link.send({ t: 'gameSaveFailed', id: command.requestId, purpose: 'manual' })
      return true
    }
    if (command.kind === 'returnToTown') {
      if (command.skills) this.port.syncSkills?.(command.skills)
      const returned = this.port.returnToTown?.()
      if (returned?.ok && returned.raw) {
        this.publishSave(returned.raw, 'return', { id: command.requestId, returnToSergeant: returned.returnToSergeant })
      } else {
        this.link.send({ t: 'gameSaveFailed', id: command.requestId, purpose: 'return' })
      }
      return true
    }
    const commands = this.port.commands()
    if (!commands || !this.port.enabled()) return false
    if (command.kind === 'order') return commands.commandFrom(command.target, command.order)
    if (!Array.isArray(command.point) || command.point.length !== 3 || !Array.isArray(command.forward) || command.forward.length !== 3) {
      return false
    }
    return commands.placeFrom(
      command.target,
      command.placement,
      new THREE.Vector3(command.point[0], command.point[1], command.point[2]),
      new THREE.Vector3(command.forward[0], command.forward[1], command.forward[2]),
    )
  }

  private report(all: boolean): void {
    const formation = this.port.formation()
    const formations: GameRelayReport['formations'] = []
    if (formation) {
      for (const target of this.port.formationTargets()) {
        const live = formation.battleFormationOf(target)
        if (live) formations.push([target, live.kind, live.mode])
      }
    }
    const payload: GameRelayReport = {
      enabled: this.port.enabled(),
      canAttackCharge: this.port.canAttackCharge(),
      formations,
      hud: this.port.hud(),
    }
    const roster = this.port.roster?.()
    if (roster) {
      const changed = roster.contextId !== this.contextId || roster.members.length !== this.sentMembers.length
      if (changed) {
        this.contextId = roster.contextId
        this.rosterContext++
      }
      const changes: WireChange[] = []
      if (!changed) {
        roster.members.forEach((member, index) => {
          const before = this.sentMembers[index]
          if (all || before.state !== member.state || before.order !== member.order) {
            changes.push([index, member.state, member.order ?? null])
          }
        })
      }
      this.sentMembers = [...roster.members]
      const squads = [...new Set(roster.members.map(member => member.squadId))]
      const targets: ArmyCommandTarget[] = ['all', ...squads.map(squadCommandTarget)]
      payload.rosterContext = this.rosterContext
      if (changed) {
        payload.members = roster.members.map((m): WireMember => [m.id, m.squadId, m.state, m.order ?? null, m.unitType ?? null])
      }
      payload.changes = changes
      if (this.port.targetLabel) {
        payload.labels = targets.flatMap(target => {
          const label = this.port.targetLabel!(target)
          return label ? [[target, label] as [ArmyCommandTarget, string]] : []
        })
      }
    }
    this.link.send({ t: 'gameReport', g: payload })
  }
}

export interface GameRelayGuestHandlers {
  mirrors?(): readonly NPC[]
  onHud?(hud: GameRelayHud): void
  onReport?(): void
  onNotify?(text: string, durationMs: number): void
  onResult?(result: GameRelayResult): void
  onRefused?(kind: string): void
  onRestorePlayer?(player: GameRelayCareerPlayerState): void
  onPersistSave?(raw: string, returnToSergeant: boolean): boolean
  onManualSaveResult?(ok: boolean): void
  onReturnedToTown?(): void
  onSaveRetryNeeded?(purpose: 'settlement' | 'return', retry: () => void): void
}

/** Page side: forwards player commands, gate/prep keys, and save/return requests to the worker. */
export class GameRelayGuest {
  readonly actors: NPC[] = []
  enabled = true
  canAttackCharge = true
  private formations = new Map<ArmyCommandTarget, { kind: BattleFormationKind; mode: BattleFormationMode }>()
  private readonly members = new Map<string, ArmyHudMember>()
  private order: string[] = []
  private rosterContext = -1
  private labels = new Map<ArmyCommandTarget, string>()
  private snapshot: ArmyHudRoster = { contextId: 'game-relay', members: [] }
  private readonly unsubscribe: Array<() => void>
  private cameraElapsed = Infinity
  private nextRequestId = 1
  private playerRestored = false

  constructor(private readonly link: CoopSession, private readonly handlers: GameRelayGuestHandlers) {
    this.unsubscribe = [
      link.on('gameReport', message => this.applyReport(message)),
      link.on('gameCommandRefused', message => this.handlers.onRefused?.(String(message.kind ?? ''))),
      link.on('gameNotify', message => {
        if (typeof message.text === 'string') {
          const duration = typeof message.durationMs === 'number' && Number.isFinite(message.durationMs) ? message.durationMs : 2000
          this.handlers.onNotify?.(message.text, duration)
        }
      }),
      link.on('gameResult', message => {
        if (message.r && typeof message.r === 'object') this.handlers.onResult?.(message.r as GameRelayResult)
      }),
      link.on('gamePlayerRestore', message => {
        if (this.playerRestored || !message.p || typeof message.p !== 'object') return
        this.playerRestored = true
        this.handlers.onRestorePlayer?.(message.p as GameRelayCareerPlayerState)
      }),
      link.on('gameRelaySave', message => {
        const save = message.s as GameRelaySaveMessage | undefined
        if (!save || typeof save.raw !== 'string') return
        this.persistWorkerSave(save)
      }),
      link.on('gameSaveFailed', message => {
        const purpose = message.purpose as GameRelaySavePurpose | undefined
        if (purpose === 'manual') this.handlers.onManualSaveResult?.(false)
        else if (purpose === 'return') this.handlers.onSaveRetryNeeded?.('return', () => this.requestReturnToTown())
      }),
    ]
    this.send({ kind: 'sync' })
  }

  get roster(): ArmyHudRoster { return this.snapshot }
  readonly targetLabel = (target: ArmyCommandTarget): string | undefined => this.labels.get(target)
  accepts(npc: NPC): boolean { return this.members.get(npc.combatantId)?.state === 'deployed' }

  formationOf(target: ArmyCommandTarget): { kind: BattleFormationKind; mode: BattleFormationMode } | null {
    return this.formations.get(target) ?? null
  }

  issue(target: ArmyCommandTarget, order: GameRelayOrder): void {
    this.send({ kind: 'order', target, order })
    if (order === 'dismiss' || order === 'dissolve' || this.formations.has(target)) return
    for (const member of this.members.values()) {
      if (member.state === 'deployed' && matchesArmyCommandTarget(member, target)) member.order = order
    }
  }

  place(
    target: ArmyCommandTarget,
    placement: FormationPlacementKind,
    aim: { point: THREE.Vector3; forward: THREE.Vector3 },
    forms?: BattleFormationKind,
  ): void {
    if (forms) this.formations.set(target, { kind: forms, mode: 'hold' })
    this.send({ kind: 'place', target, placement, point: aim.point.toArray(), forward: aim.forward.toArray() })
  }

  toggleGate(): void {
    this.send({ kind: 'toggleGate' })
  }

  skipPreparation(): void {
    this.send({ kind: 'skipPrep' })
  }

  syncSkills(skills: SkillState): void {
    this.send({ kind: 'syncSkills', skills })
  }

  requestSave(player: GameRelayCareerPlayerState): void {
    this.send({ kind: 'save', requestId: this.nextRequestId++, player })
  }

  requestReturnToTown(skills?: SkillState): void {
    this.send({ kind: 'returnToTown', requestId: this.nextRequestId++, ...(skills ? { skills } : {}) })
  }

  syncCamera(camera: THREE.Camera, dt: number): void {
    this.cameraElapsed += dt
    if (this.cameraElapsed < CAMERA_SYNC_SECONDS) return
    this.cameraElapsed = 0
    const p = camera.position
    const q = camera.quaternion
    this.link.send({ t: 'relayCamera', c: [p.x, p.y, p.z, q.x, q.y, q.z, q.w] })
  }

  dispose(): void {
    for (const off of this.unsubscribe) off()
  }

  private send(c: GameRelayCommand): void {
    this.link.send({ t: 'gameCommand', c })
  }

  private persistWorkerSave(save: GameRelaySaveMessage): void {
    const ok = this.handlers.onPersistSave?.(save.raw, Boolean(save.returnToSergeant)) ?? false
    this.link.send({ t: 'gameSaveAck', id: save.id, ok })
    if (save.purpose === 'manual') {
      this.handlers.onManualSaveResult?.(ok)
      return
    }
    if (save.purpose === 'settlement') {
      if (ok) {
        if (save.result) this.handlers.onResult?.(save.result)
      } else {
        this.handlers.onSaveRetryNeeded?.('settlement', () => this.persistWorkerSave(save))
      }
      return
    }
    if (save.purpose === 'return') {
      if (ok) this.handlers.onReturnedToTown?.()
      else this.handlers.onSaveRetryNeeded?.('return', () => this.persistWorkerSave(save))
    }
  }

  private applyReport(message: CoopMessage): void {
    const report = message.g as GameRelayReport | undefined
    if (!report || typeof report !== 'object') return
    this.enabled = Boolean(report.enabled)
    this.canAttackCharge = Boolean(report.canAttackCharge)
    this.formations = new Map((report.formations ?? []).map(([target, kind, mode]) => [target, { kind, mode }]))
    if (report.rosterContext !== undefined) {
      let valid = true
      if (report.members) {
        this.rosterContext = report.rosterContext
        this.members.clear()
        this.order = report.members.map(([id, squadId, state, order, unitType]) => {
          this.members.set(id, { id, squadId, state, order: order ?? undefined, unitType: unitType ?? undefined })
          return id
        })
      } else if (report.rosterContext !== this.rosterContext) {
        valid = false
      }
      if (valid) {
        for (const [index, state, order] of report.changes ?? []) {
          const member = this.members.get(this.order[index])
          if (member) {
            member.state = state
            member.order = order ?? undefined
          }
        }
        this.snapshot = { contextId: `game-relay:${this.rosterContext}`, members: [...this.members.values()] }
        if (report.labels) this.labels = new Map(report.labels)
        this.actors.length = 0
        for (const npc of this.handlers.mirrors?.() ?? []) {
          const member = this.members.get(npc.combatantId)
          if (!member) continue
          if (typeof member.squadId === 'number' || member.squadId === 'personal') npc.setCommandSquad(member.squadId)
          this.actors.push(npc)
        }
      }
    }
    if (report.hud) this.handlers.onHud?.(report.hud)
    this.handlers.onReport?.()
  }
}

/** Page-side formation controller: shows placement ghost locally while the worker owns every battle formation. */
export class GameRelayedFormationController extends FormationController {
  relay?: GameRelayGuest
  private target: ArmyCommandTarget | null = null

  override beginPlacement(target: ArmyCommandTarget, kind: FormationPlacementKind = 'gather'): void {
    this.target = target
    super.beginPlacement(target, kind)
  }

  override confirmPlacement(): FormationCommandResult {
    const aim = this.placementAim
    const target = this.target
    if (!aim || !target || !this.relay) return { accepted: false, count: 0, commandId: null, participants: [] }
    const able = this.placingKind === 'gather' ? null : this.battleAvailability(target)
    this.relay.place(target, this.placingKind, aim, able && 'kind' in able ? able.kind : undefined)
    this.cancelPlacement()
    return { accepted: true, count: 0, commandId: null, participants: [] }
  }

  override battleFormationOf(target: ArmyCommandTarget): { kind: BattleFormationKind; mode: BattleFormationMode } | null {
    return this.relay?.formationOf(target) ?? null
  }

  override commandBattleFormation(
    target: ArmyCommandTarget,
    order: 'attack' | 'charge' | 'defend' | 'follow',
  ): 'accepted' | 'dissolved' | 'none' {
    const live = this.battleFormationOf(target)
    if (!live) return 'none'
    // Caller continues with a normal charge order; returning 'dissolved' prevents double-sending.
    if (order === 'charge') return 'dissolved'
    this.relay?.issue(target, order)
    return 'accepted'
  }

  override dissolveBattleFormation(target: ArmyCommandTarget): boolean {
    if (!this.battleFormationOf(target)) return false
    this.relay?.issue(target, 'dissolve')
    return true
  }

  override updateCompletion(): void {}
}
