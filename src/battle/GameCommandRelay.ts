import * as THREE from 'three'
import type { ArmyCommandController, ArmyCommandTarget } from './ArmyCommandController'
import type { BattleResult } from './BattleController'
import type { BattleFormationKind } from './BattleFormation'
import type { BattleFormationMode } from './BattleFormationRuntime'
import { FormationController, type FormationCommandResult, type FormationPlacementKind } from './FormationController'
import type { TacticalOrder } from './TacticalOrder'
import type { CampaignFaction } from '../campaign/CampaignConfig'
import type { CampaignGateState } from '../campaign/CampaignGate'
import type { DefenseCampaignRuntimeSnapshot } from '../campaign/DefenseCampaignRuntime'
import type { BattleStatsSnapshot } from '../combat/BattleStatsTracker'
import type { CoopMessage, CoopSession } from '../coop/CoopLink'
import type { DefenseCampaignResult } from '../ui/DefenseCampaignHUD'

/**
 * Worker <-> Page command, HUD, gate, and result relay for single-player `Game` battles
 * (Custom Battle and Defense Campaign >= 300 units).
 *
 * The simulation worker owns every gameplay rule (army commands, formations, siege gates,
 * victory/defeat evaluation); the page forwards player commands and renders the relayed HUD.
 */

const REPORT_SECONDS = 0.25
const CAMERA_SYNC_SECONDS = 0.1

type RelayCameraPose = [px: number, py: number, pz: number, qx: number, qy: number, qz: number, qw: number]

export type GameRelayOrder = Exclude<TacticalOrder, 'formation'> | 'dismiss' | 'dissolve'

export type GameRelayCommand =
  | { kind: 'order'; target: ArmyCommandTarget; order: GameRelayOrder }
  | { kind: 'place'; target: ArmyCommandTarget; placement: FormationPlacementKind; point: number[]; forward: number[] }
  | { kind: 'toggleGate' }
  | { kind: 'sync' }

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
    }

export interface GameRelayReport {
  enabled: boolean
  canAttackCharge: boolean
  formations: Array<[target: ArmyCommandTarget, kind: BattleFormationKind, mode: BattleFormationMode]>
  hud?: GameRelayHud
}

export interface GameRelayHostPort {
  commands(): ArmyCommandController | undefined
  formation(): FormationController | null | undefined
  formationTargets(): readonly ArmyCommandTarget[]
  enabled(): boolean
  canAttackCharge(): boolean
  hud(): GameRelayHud | undefined
  toggleGate(): void
}

/** Worker side: executes page commands on the authoritative Game scene and reports HUD/formation state back. */
export class GameRelayHost {
  private readonly queue: GameRelayCommand[] = []
  private readonly unsubscribe: Array<() => void>
  private elapsed = Infinity
  private cameraPose: RelayCameraPose | null = null
  private lastResult: GameRelayResult | null = null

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

  update(dt: number): void {
    const issued = this.queue.length > 0
    for (const command of this.queue.splice(0)) {
      if (!this.run(command)) this.link.send({ t: 'gameCommandRefused', kind: command.kind })
    }
    this.elapsed += dt
    if (!issued && this.elapsed < REPORT_SECONDS) return
    this.elapsed = 0
    this.report()
  }

  dispose(): void {
    for (const off of this.unsubscribe) off()
  }

  private run(command: GameRelayCommand): boolean {
    if (command.kind === 'sync') {
      if (this.lastResult) this.link.send({ t: 'gameResult', r: this.lastResult })
      return true
    }
    if (command.kind === 'toggleGate') {
      this.port.toggleGate()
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

  private report(): void {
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
    this.link.send({ t: 'gameReport', g: payload })
  }
}

export interface GameRelayGuestHandlers {
  onHud?(hud: GameRelayHud): void
  onNotify?(text: string, durationMs: number): void
  onResult?(result: GameRelayResult): void
  onRefused?(kind: string): void
}

/** Page side: forwards player commands and gate actions to the worker and consumes relayed HUD/results. */
export class GameRelayGuest {
  enabled = true
  canAttackCharge = true
  private formations = new Map<ArmyCommandTarget, { kind: BattleFormationKind; mode: BattleFormationMode }>()
  private readonly unsubscribe: Array<() => void>
  private cameraElapsed = Infinity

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
    ]
    this.send({ kind: 'sync' })
  }

  formationOf(target: ArmyCommandTarget): { kind: BattleFormationKind; mode: BattleFormationMode } | null {
    return this.formations.get(target) ?? null
  }

  issue(target: ArmyCommandTarget, order: GameRelayOrder): void {
    this.send({ kind: 'order', target, order })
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

  private applyReport(message: CoopMessage): void {
    const report = message.g as GameRelayReport | undefined
    if (!report || typeof report !== 'object') return
    this.enabled = Boolean(report.enabled)
    this.canAttackCharge = Boolean(report.canAttackCharge)
    this.formations = new Map((report.formations ?? []).map(([target, kind, mode]) => [target, { kind, mode }]))
    if (report.hud) this.handlers.onHud?.(report.hud)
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
