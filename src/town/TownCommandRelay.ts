import * as THREE from 'three'
import type { ArmyCommandController, ArmyCommandTarget } from '../battle/ArmyCommandController'
import type { ArmyHudMember, ArmyHudMemberState, ArmyHudRoster, ArmyHudUnitType } from '../battle/ArmyCommandHudRoster'
import type { BattleFormationKind } from '../battle/BattleFormation'
import type { BattleFormationMode } from '../battle/BattleFormationRuntime'
import { matchesArmyCommandTarget, squadCommandTarget, type SquadIdentity } from '../battle/CommandTarget'
import { FormationController, type FormationCommandResult, type FormationPlacementKind } from '../battle/FormationController'
import type { TacticalOrder } from '../battle/TacticalOrder'
import type { ActiveCareerMission, CareerMissionResult } from '../career/CareerMissionState'
import type { CareerProfile } from '../career/CareerProfile'
import type { FourGateHudSource } from '../career/FourGateDefenseHudModel'
import type { PersonalSquadSkillXp } from '../career/PersonalSquadSkills'
import type { CoopMessage, CoopSession } from '../coop/CoopLink'
import type { HorseAppearanceVariant } from '../world/HorseAssetRegistry'
import type { NPC } from '../world/NPC'
import type { SkyPreset } from '../world/Sky'
import { sharedSkyPreset } from '../world/Weather'

/**
 * The player's command menu runs in the page that draws the battle; the battle itself runs in a worker.
 * Menu choices travel to the worker's own command controller, so every rule stays the single-player one,
 * and the army's roster, orders and the siege score travel back.
 */

const REPORT_SECONDS = .25
const CAMERA_SYNC_SECONDS = .1

type RelayCameraPose = [px: number, py: number, pz: number, qx: number, qy: number, qz: number, qw: number]

export interface RelayMissionResult {
  missionId: string
  faction: CareerProfile['faction']
  missionKind: ActiveCareerMission['kind']
  result: CareerMissionResult
  duelTutorialCareerId?: string
  duelFailureReason?: ActiveCareerMission['duelFailureReason']
  personalSkillXp?: PersonalSquadSkillXp
}

export interface RelayMissionBanner {
  title: string
  detail?: string
}

export interface RelayFinaleHud {
  clock: string
  playerKills: number
  squadKills: number
  aliveSquad: number
  frozen: boolean
  notice?: string
}

export type RelaySavePurpose = 'manual' | 'settlement' | 'return' | 'exitHome' | 'retirementComplete'

interface RelaySaveMessage {
  id: number
  raw: string
  purpose: RelaySavePurpose
  returnToSergeant?: boolean
  missionResult?: RelayMissionResult
}

/** What the page's equipment menu asks of the player's own mounts. */
export type RelayMountRequest =
  | { do: 'activate'; id: string }
  | { do: 'release'; id: string }
  | { do: 'dismiss' }
  | { do: 'appearance'; variant: HorseAppearanceVariant }
export interface RelayMountState {
  activeId: string | null
  selectedId: string | null
  loadingId: string | null
  status: string
  appearance?: HorseAppearanceVariant
  outing: NonNullable<ActiveCareerMission['mountState']>
}

type RelayOrder = Exclude<TacticalOrder, 'formation'> | 'dismiss' | 'dissolve'
type RelayCommand =
  | { kind: 'order'; target: ArmyCommandTarget; order: RelayOrder }
  | { kind: 'place'; target: ArmyCommandTarget; placement: FormationPlacementKind; point: number[]; forward: number[] }
  | { kind: 'start' }
  /** The page's player clicked in: the four-gate preparation countdown may start. */
  | { kind: 'begin' }
  /** The page's sky; the worker plays a Town mission by its weather (`Weather.ts`). */
  | { kind: 'weather'; sky: SkyPreset }
  /** The page just started listening: it needs everyone, not changes. */
  | { kind: 'sync' }
  | { kind: 'save'; requestId: number }
  | { kind: 'exitHome'; requestId: number }
  | { kind: 'returnToTown'; requestId: number }
  | { kind: 'mount'; request: RelayMountRequest }
type WireMember = [id: string, squadId: SquadIdentity, state: ArmyHudMemberState, order: TacticalOrder | null, unitType: ArmyHudUnitType | null]
type WireChange = [index: number, state: ArmyHudMemberState, order: TacticalOrder | null]
interface ArmyReport {
  context: number
  /** Everyone, when the army itself changed; otherwise only `changes`. */
  members?: WireMember[]
  changes: WireChange[]
  formations: Array<[target: ArmyCommandTarget, kind: BattleFormationKind, mode: BattleFormationMode]>
  labels: Array<[target: ArmyCommandTarget, label: string]>
  enabled: boolean
  /** Personal soldiers still on standby take field orders now (four-gate defense), not only Follow. */
  standbyOrders?: boolean
  activeMission?: boolean
  hud?: FourGateHudSource
  missionBanner?: RelayMissionBanner
  finaleHud?: RelayFinaleHud
  mounts?: RelayMountState
}

export interface CommandRelayHostPort {
  commands(): ArmyCommandController | undefined
  formation(): FormationController | undefined
  roster(): ArmyHudRoster
  enabled(): boolean
  standbyOrders?(): boolean
  targetLabel(target: ArmyCommandTarget): string | undefined
  hud(): FourGateHudSource | undefined
  missionBanner?(): RelayMissionBanner | undefined
  finaleHud?(): RelayFinaleHud | undefined
  startBattle(): void
  playerEntered?(): void
  /** The page's sky. */
  weather?(sky: SkyPreset): void
  hasActiveMission?(): boolean
  settledResult?(): RelayMissionResult | undefined
  saveManual?(): { ok: boolean; raw?: string }
  saveExitHome?(): { ok: boolean; raw?: string }
  mounts?(): RelayMountState | undefined
  requestMount?(request: RelayMountRequest): void
  returnToTown?(): { ok: boolean; raw?: string; returnToSergeant?: boolean }
}

/** Battle side: carries out the page's commands and reports the army back. */
export class CommandRelayHost {
  private readonly queue: RelayCommand[] = []
  private readonly unsubscribe: Array<() => void>
  private contextId: string | null = null
  private context = 0
  private sent: ArmyHudMember[] = []
  private elapsed = Infinity
  private nextSaveId = 1
  private cameraPose: RelayCameraPose | null = null

  constructor(private readonly port: CommandRelayHostPort, private readonly link: CoopSession) {
    this.unsubscribe = [
      link.on('armyCommand', message => { this.queue.push(message.c as RelayCommand) }),
      link.on('relayCamera', message => {
        const pose = message.c
        if (Array.isArray(pose) && pose.length === 7 && pose.every(n => typeof n === 'number' && Number.isFinite(n))) {
          this.cameraPose = pose as RelayCameraPose
        }
      }),
    ]
  }

  /** Apply the page camera's latest pose so frustum culling and occlusion match single-player. */
  applyCamera(camera: THREE.Camera): boolean {
    if (!this.cameraPose) return false
    const [px, py, pz, qx, qy, qz, qw] = this.cameraPose
    camera.position.set(px, py, pz)
    camera.quaternion.set(qx, qy, qz, qw)
    camera.updateMatrixWorld()
    return true
  }

  /** Call where the scene reads its own command menu, so orders reach the same frame the menu would. */
  update(dt: number): void {
    const issued = this.queue.length > 0
    for (const command of this.queue.splice(0)) {
      if (!this.run(command)) this.link.send({ t: 'armyCommandRefused', kind: command.kind })
    }
    this.elapsed += dt
    if (!issued && this.elapsed < REPORT_SECONDS) return
    this.elapsed = 0
    this.report(issued)
  }

  /** Push a durably staged CareerProfile JSON from the worker to the page for real localStorage persistence. */
  publishSave(raw: string, purpose: RelaySavePurpose,
    options?: { id?: number; returnToSergeant?: boolean; missionResult?: RelayMissionResult }): void {
    const payload: RelaySaveMessage = {
      id: options?.id ?? this.nextSaveId++,
      raw,
      purpose,
      ...(options?.returnToSergeant ? { returnToSergeant: true } : {}),
      ...(options?.missionResult ? { missionResult: options.missionResult } : {}),
    }
    this.link.sendLarge({ t: 'relaySave', s: payload })
  }

  dispose(): void { for (const off of this.unsubscribe) off() }

  private run(command: RelayCommand): boolean {
    if (command.kind === 'start') { this.port.startBattle(); return true }
    if (command.kind === 'begin') { this.port.playerEntered?.(); return true }
    if (command.kind === 'weather') {
      const sky = sharedSkyPreset(command.sky)
      if (!sky) return false
      this.port.weather?.(sky)
      return true
    }
    if (command.kind === 'sync') {
      this.contextId = null
      const settled = this.port.settledResult?.()
      if (settled) this.link.send({ t: 'relayMissionResult', r: settled })
      return true
    }
    if (command.kind === 'mount') { this.port.requestMount?.(command.request); return true }
    if (command.kind === 'save') {
      const saved = this.port.saveManual?.()
      if (saved?.ok && saved.raw) this.publishSave(saved.raw, 'manual', { id: command.requestId })
      else this.link.send({ t: 'relaySaveFailed', id: command.requestId, purpose: 'manual' })
      return true
    }
    if (command.kind === 'exitHome') {
      const saved = this.port.saveExitHome?.()
      if (saved?.ok && saved.raw) this.publishSave(saved.raw, 'exitHome', { id: command.requestId })
      else this.link.send({ t: 'relaySaveFailed', id: command.requestId, purpose: 'exitHome' })
      return true
    }
    if (command.kind === 'returnToTown') {
      const returned = this.port.returnToTown?.()
      if (returned?.ok && returned.raw) this.publishSave(returned.raw, 'return', { id: command.requestId, returnToSergeant: returned.returnToSergeant })
      else this.link.send({ t: 'relaySaveFailed', id: command.requestId, purpose: 'return' })
      return true
    }
    const commands = this.port.commands()
    if (!commands || !this.port.enabled()) return false
    if (command.kind === 'order') return commands.commandFrom(command.target, command.order)
    return commands.placeFrom(command.target, command.placement, new THREE.Vector3(...command.point), new THREE.Vector3(...command.forward))
  }

  /** `all`: after a command, every order goes out, so the page never keeps one it only assumed. */
  private report(all: boolean): void {
    const roster = this.port.roster(), formation = this.port.formation()
    const changed = roster.contextId !== this.contextId || roster.members.length !== this.sent.length
    if (changed) { this.contextId = roster.contextId; this.context++ }
    const changes: WireChange[] = []
    if (!changed) roster.members.forEach((member, index) => {
      const before = this.sent[index]
      if (all || before.state !== member.state || before.order !== member.order) changes.push([index, member.state, member.order ?? null])
    })
    this.sent = [...roster.members]
    const squads = [...new Set(roster.members.map(member => member.squadId))]
    const targets: ArmyCommandTarget[] = ['all', ...squads.map(squadCommandTarget)]
    const report: ArmyReport = {
      context: this.context, changes, enabled: this.port.enabled(),
      ...(this.port.standbyOrders?.() ? { standbyOrders: true } : {}),
      ...(this.port.hasActiveMission ? { activeMission: this.port.hasActiveMission() } : {}),
      ...(changed ? { members: roster.members.map((m): WireMember => [m.id, m.squadId, m.state, m.order ?? null, m.unitType ?? null]) } : {}),
      formations: targets.flatMap(target => {
        const live = formation?.battleFormationOf(target)
        return live ? [[target, live.kind, live.mode] as ArmyReport['formations'][number]] : []
      }),
      labels: targets.flatMap(target => { const label = this.port.targetLabel(target); return label ? [[target, label] as [ArmyCommandTarget, string]] : [] }),
      hud: this.port.hud(),
      missionBanner: this.port.missionBanner?.(),
      finaleHud: this.port.finaleHud?.(),
      mounts: this.port.mounts?.(),
    }
    this.link.send({ t: 'army', a: report })
  }
}

export interface CommandRelayGuestMissionHandlers {
  onMounts?(state: RelayMountState): void
  onPersistSave?(raw: string, returnToSergeant: boolean): boolean
  onManualSaveResult?(ok: boolean): void
  onExitHomeResult?(ok: boolean): void
  onMissionResult?(payload: RelayMissionResult): void
  onReturnedToTown?(): void
  onRetirementCompleted?(): void
  onSaveRetryNeeded?(purpose: 'settlement' | 'return' | 'retirementComplete', retry: () => void): void
}

/** Page side: what the worker last said about the army, and the way to command it. */
export class CommandRelayGuest {
  /** Live list of the mirrors that stand for the commanded soldiers. */
  readonly actors: NPC[] = []
  enabled = false
  private standbyOrders = false
  activeMission = false
  hud?: FourGateHudSource
  missionBanner?: RelayMissionBanner
  finaleHud?: RelayFinaleHud
  private readonly members = new Map<string, ArmyHudMember>()
  private order: string[] = []
  private context = -1
  private formations = new Map<ArmyCommandTarget, { kind: BattleFormationKind; mode: BattleFormationMode }>()
  private labels = new Map<ArmyCommandTarget, string>()
  private snapshot: ArmyHudRoster = { contextId: 'relay', members: [] }
  private readonly unsubscribe: Array<() => void>
  private nextRequestId = 1
  private cameraElapsed = Infinity

  constructor(private readonly link: CoopSession, private readonly mirrors: () => readonly NPC[],
    onReport: () => void, onRefused: (kind: string) => void,
    private readonly missionHandlers?: CommandRelayGuestMissionHandlers) {
    this.unsubscribe = [
      link.on('army', message => { this.apply(message); onReport() }),
      link.on('armyCommandRefused', message => onRefused(String(message.kind))),
      link.on('relaySave', message => {
        const save = message.s as RelaySaveMessage | undefined
        if (!save || typeof save.raw !== 'string') return
        this.persistWorkerSave(save)
      }),
      link.on('relaySaveFailed', message => {
        const purpose = message.purpose as RelaySavePurpose | undefined
        if (purpose === 'manual') this.missionHandlers?.onManualSaveResult?.(false)
        else if (purpose === 'exitHome') this.missionHandlers?.onExitHomeResult?.(false)
        else if (purpose === 'return') this.missionHandlers?.onSaveRetryNeeded?.('return', () => this.requestReturnToTown())
      }),
      link.on('relayMissionResult', message => {
        const payload = message.r as RelayMissionResult | undefined
        if (payload) this.missionHandlers?.onMissionResult?.(payload)
      }),
    ]
    this.send({ kind: 'sync' })
  }

  get roster(): ArmyHudRoster { return this.snapshot }
  /** Stable, so the menu can hold it. */
  readonly targetLabel = (target: ArmyCommandTarget): string | undefined => this.labels.get(target)
  formationOf(target: ArmyCommandTarget): { kind: BattleFormationKind; mode: BattleFormationMode } | null { return this.formations.get(target) ?? null }
  accepts(npc: NPC): boolean {
    const state = this.members.get(npc.combatantId)?.state
    return state === 'deployed' || state === 'reserve' && this.standbyOrders
  }

  issue(target: ArmyCommandTarget, order: RelayOrder): void {
    this.send({ kind: 'order', target, order })
    // Shown at once; the worker's next report has the last word.
    if (order === 'dismiss' || order === 'dissolve' || this.formations.has(target)) return
    for (const member of this.members.values()) if (member.state === 'deployed' && matchesArmyCommandTarget(member, target)) member.order = order
  }

  place(target: ArmyCommandTarget, placement: FormationPlacementKind, aim: { point: THREE.Vector3; forward: THREE.Vector3 }, forms?: BattleFormationKind): void {
    if (forms) this.formations.set(target, { kind: forms, mode: 'hold' })
    this.send({ kind: 'place', target, placement, point: aim.point.toArray(), forward: aim.forward.toArray() })
  }

  startBattle(): void { this.send({ kind: 'start' }) }

  playerEntered(): void { this.send({ kind: 'begin' }) }

  shareWeather(sky: SkyPreset): void { this.send({ kind: 'weather', sky }) }

  requestSave(): void {
    this.send({ kind: 'save', requestId: this.nextRequestId++ })
  }

  requestExitHome(): void {
    this.send({ kind: 'exitHome', requestId: this.nextRequestId++ })
  }

  requestMount(request: RelayMountRequest): void { this.send({ kind: 'mount', request }) }

  requestReturnToTown(): void {
    this.send({ kind: 'returnToTown', requestId: this.nextRequestId++ })
  }

  /** Send the page camera pose to the simulation worker at a light cadence so offscreen culling matches view. */
  syncCamera(camera: THREE.Camera, dt: number): void {
    this.cameraElapsed += dt
    if (this.cameraElapsed < CAMERA_SYNC_SECONDS) return
    this.cameraElapsed = 0
    const p = camera.position, q = camera.quaternion
    this.link.send({ t: 'relayCamera', c: [p.x, p.y, p.z, q.x, q.y, q.z, q.w] })
  }

  dispose(): void { for (const off of this.unsubscribe) off() }

  private send(c: RelayCommand): void { this.link.send({ t: 'armyCommand', c }) }

  private persistWorkerSave(save: RelaySaveMessage): void {
    const ok = this.missionHandlers?.onPersistSave?.(save.raw, Boolean(save.returnToSergeant)) ?? false
    this.link.send({ t: 'relaySaveAck', id: save.id, ok })
    if (save.purpose === 'manual') {
      this.missionHandlers?.onManualSaveResult?.(ok)
      return
    }
    if (save.purpose === 'exitHome') {
      this.missionHandlers?.onExitHomeResult?.(ok)
      return
    }
    if (save.purpose === 'settlement') {
      if (ok) {
        if (save.missionResult) this.missionHandlers?.onMissionResult?.(save.missionResult)
      } else {
        this.missionHandlers?.onSaveRetryNeeded?.('settlement', () => this.persistWorkerSave(save))
      }
      return
    }
    if (save.purpose === 'retirementComplete') {
      if (ok) this.missionHandlers?.onRetirementCompleted?.()
      else this.missionHandlers?.onSaveRetryNeeded?.('retirementComplete', () => this.persistWorkerSave(save))
      return
    }
    if (save.purpose === 'return') {
      if (ok) this.missionHandlers?.onReturnedToTown?.()
      else this.missionHandlers?.onSaveRetryNeeded?.('return', () => this.persistWorkerSave(save))
    }
  }

  private apply(message: CoopMessage): void {
    const report = message.a as ArmyReport
    if (report.members) {
      this.context = report.context
      this.members.clear()
      this.order = report.members.map(([id, squadId, state, order, unitType]) => {
        this.members.set(id, { id, squadId, state, order: order ?? undefined, unitType: unitType ?? undefined })
        return id
      })
    } else if (report.context !== this.context) return
    for (const [index, state, order] of report.changes) {
      const member = this.members.get(this.order[index])
      if (member) { member.state = state; member.order = order ?? undefined }
    }
    this.snapshot = { contextId: `relay:${this.context}`, members: [...this.members.values()] }
    this.formations = new Map(report.formations.map(([target, kind, mode]) => [target, { kind, mode }]))
    this.labels = new Map(report.labels)
    this.enabled = report.enabled
    this.standbyOrders = report.standbyOrders === true
    if (report.activeMission !== undefined) this.activeMission = report.activeMission
    this.hud = report.hud
    this.missionBanner = report.missionBanner
    this.finaleHud = report.finaleHud
    if (report.mounts) this.missionHandlers?.onMounts?.(report.mounts)
    this.actors.length = 0
    for (const npc of this.mirrors()) {
      const member = this.members.get(npc.combatantId)
      if (!member) continue
      // The host regroups soldiers after they were created; the mirror follows its list. This includes the
      // named squads (personal, civilians): a mirror without its squad never answers that squad's menu.
      npc.setCommandSquad(member.squadId)
      this.actors.push(npc)
    }
  }
}

/** The page's formation controller only aims: the worker owns every formation that comes of it. */
export class RelayedFormationController extends FormationController {
  relay?: CommandRelayGuest
  private target: ArmyCommandTarget | null = null

  override beginPlacement(target: ArmyCommandTarget, kind: FormationPlacementKind = 'gather'): void {
    this.target = target
    super.beginPlacement(target, kind)
  }

  override confirmPlacement(): FormationCommandResult {
    const aim = this.placementAim, target = this.target
    if (!aim || !target) return { accepted: false, count: 0, commandId: null, participants: [] }
    const able = this.placingKind === 'gather' ? null : this.battleAvailability(target)
    this.relay!.place(target, this.placingKind, aim, able && 'kind' in able ? able.kind : undefined)
    this.cancelPlacement()
    return { accepted: true, count: 0, commandId: null, participants: [] }
  }

  override battleFormationOf(target: ArmyCommandTarget): { kind: BattleFormationKind; mode: BattleFormationMode } | null {
    return this.relay?.formationOf(target) ?? null
  }

  override commandBattleFormation(target: ArmyCommandTarget, order: 'attack' | 'charge' | 'defend' | 'follow'): 'accepted' | 'dissolved' | 'none' {
    const live = this.battleFormationOf(target)
    if (!live) return 'none'
    // The caller goes on to issue this one as a normal charge; sending it here too would double it.
    if (order === 'charge') return 'dissolved'
    this.relay!.issue(target, order)
    return 'accepted'
  }

  override dissolveBattleFormation(target: ArmyCommandTarget): boolean {
    if (!this.battleFormationOf(target)) return false
    this.relay!.issue(target, 'dissolve')
    return true
  }

  override updateCompletion(): void {}
}
