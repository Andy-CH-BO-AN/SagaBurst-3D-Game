import type { CareerProfile } from '../../career/CareerProfile'
import { CAREER_STORAGE_KEY, CareerProfileStore } from '../../career/CareerProfileStore'
import { commanderFourGateHeroAssetIds } from '../../career/CommanderFourGateDefenseRoster'
import type { CoopMessage } from '../../coop/CoopLink'
import { COOP_PROTOCOL_VERSION } from '../../coop/CoopProtocol'
import { HERO_ASSETS } from '../../world/HeroAssetCatalog'
import { HumanoidAssetRegistry } from '../../world/HumanoidAssetRegistry'

export const WORKER_BATTLE_LAUNCH_ID = 'worker-battle'
const GUEST_LAUNCH_KEY = 'sagaburst_coop_guest_launch'
const COOP_LINK_KEY = 'sagaburst_coop_link'

export interface WorkerBattleGateInput {
  profile: Pick<CareerProfile, 'activeMission'> | null | undefined
  townEntry: boolean
  search: string
  hasCoopLink: boolean
  hasGuestLaunch: boolean
  hasWindowCoop: boolean
  supportsWorker: boolean
}

/** Single-player four-gate & full-siege missions run their simulation in a Web Worker by default. */
export function shouldLaunchWorkerBattle(input: WorkerBattleGateInput): boolean {
  if (!input.supportsWorker || !input.townEntry) return false
  if (input.hasCoopLink || input.hasGuestLaunch || input.hasWindowCoop) return false
  if (input.profile?.activeMission?.kind !== 'commander-four-gate-defense') return false
  const query = new URLSearchParams(input.search)
  if (query.has('noworkerbattle') || query.has('careerQa')) return false
  return true
}

/** Strip `activeMission` from the Career save copy used to build the page's mirror Town scene. */
export function buildWorkerBattlePeaceLocal(local: Record<string, string>): Record<string, string> {
  const peace = { ...local }
  const raw = peace[CAREER_STORAGE_KEY]
  if (!raw) return peace
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const target = (parsed && typeof parsed === 'object' && parsed.profile && typeof parsed.profile === 'object'
      ? parsed.profile : parsed) as Record<string, unknown> | null
    if (target && 'activeMission' in target) {
      delete target.activeMission
      peace[CAREER_STORAGE_KEY] = JSON.stringify(parsed)
    }
  } catch { /* Keep raw bytes untouched if unparseable. */ }
  return peace
}

interface ActiveWorkerSession {
  worker: Worker
  missionId: string
  started: Promise<void>
  onProgress?: (text: string) => void
  lastProgress?: string
}

let activeSession: ActiveWorkerSession | null = null

export function isWorkerBattleActive(): boolean {
  return activeSession !== null
}

export function terminateWorkerBattle(): void {
  if (!activeSession) return
  try { activeSession.worker.terminate() } catch { /* ignore */ }
  activeSession = null
}

export function setWorkerBattleProgressHandler(handler: ((text: string) => void) | undefined): void {
  if (!activeSession) return
  activeSession.onProgress = handler
  if (handler && activeSession.lastProgress) handler(activeSession.lastProgress)
}

export async function preloadWorkerBattleHeroAssets(): Promise<void> {
  if (!activeSession) return
  const ids = commanderFourGateHeroAssetIds(activeSession.missionId)
  await Promise.all(ids.map(id => HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[id].descriptor)))
}

export async function waitForWorkerBattleReady(): Promise<void> {
  if (!activeSession) return
  await activeSession.started
}

function snapshotStorage(storage: Storage): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key !== null) out[key] = storage.getItem(key) ?? ''
  }
  return out
}

function hasExternalGuestLaunch(): boolean {
  const raw = sessionStorage.getItem(GUEST_LAUNCH_KEY)
  if (raw === null) return false
  try {
    const parsed = JSON.parse(raw) as { id?: unknown }
    if (parsed?.id === WORKER_BATTLE_LAUNCH_ID) return false
  } catch { /* Treat malformed launch marker as external. */ }
  return true
}

/**
 * Called at top-level startup before `coopSession().init()`.
 * When the stored Career is in a single-player four-gate defense, spins up the simulation worker,
 * installs the in-page `window.sagaburstCoop` postMessage bridge, and parks the peace launch payload.
 */
export async function prepareWorkerBattleIfNeeded(townEntryKey: string): Promise<boolean> {
  if (activeSession) return true
  const profile = new CareerProfileStore(localStorage).loadChecked().profile
  const allowed = shouldLaunchWorkerBattle({
    profile,
    townEntry: sessionStorage.getItem(townEntryKey) === '1',
    search: window.location.search,
    hasCoopLink: sessionStorage.getItem(COOP_LINK_KEY) !== null,
    hasGuestLaunch: hasExternalGuestLaunch(),
    hasWindowCoop: Boolean((window as unknown as { sagaburstCoop?: unknown }).sagaburstCoop),
    supportsWorker: typeof Worker !== 'undefined',
  })
  if (!allowed || !profile?.activeMission) {
    // A battle this tab ran earlier leaves its launch behind; startup would take it for a lost co-op room
    // and clear the tab's way back into the town.
    if (sessionStorage.getItem(GUEST_LAUNCH_KEY) !== null && !hasExternalGuestLaunch()) sessionStorage.removeItem(GUEST_LAUNCH_KEY)
    return false
  }

  const local = snapshotStorage(localStorage)
  const session = snapshotStorage(sessionStorage)
  const peaceLocal = buildWorkerBattlePeaceLocal(local)
  sessionStorage.setItem(GUEST_LAUNCH_KEY, JSON.stringify({
    id: WORKER_BATTLE_LAUNCH_ID,
    version: COOP_PROTOCOL_VERSION,
    scene: 'town',
    local: peaceLocal,
    session,
  }))

  const worker = new Worker(new URL('./TownBattleWorker.ts', import.meta.url), { type: 'module' })
  const heard = new Set<(frame: string | Uint8Array) => void>()
  const heardPosts = new Set<(message: CoopMessage, from: number) => void>()
  let resolveReady!: () => void
  let rejectReady!: (error: Error) => void
  let resolveStarted!: () => void
  let rejectStarted!: (error: Error) => void
  const ready = new Promise<void>((res, rej) => { resolveReady = res; rejectReady = rej })
  const started = new Promise<void>((res, rej) => { resolveStarted = res; rejectStarted = rej })

  const state: ActiveWorkerSession = { worker, missionId: profile.activeMission.id, started }
  activeSession = state

  worker.onerror = event => {
    const err = new Error(event.message || 'Worker 執行失敗')
    rejectReady(err)
    rejectStarted(err)
  }
  worker.onmessage = event => {
    const data = event.data as { frame?: string | Uint8Array; message?: CoopMessage; ready?: boolean; started?: boolean; progress?: string; error?: string }
    if (data.frame !== undefined) {
      let frame = data.frame
      if (typeof frame === 'string' && frame.startsWith('0{"t":"launch"')) {
        try {
          const msg = JSON.parse(frame.slice(1)) as { payload?: { id?: string } }
          if (msg.payload) msg.payload.id = WORKER_BATTLE_LAUNCH_ID
          frame = `0${JSON.stringify(msg)}`
        } catch { /* pass original */ }
      }
      for (const fn of heard) fn(frame)
      return
    }
    if (data.message) {
      for (const fn of heardPosts) fn(data.message, 0)
      return
    }
    if (data.progress) {
      state.lastProgress = data.progress
      state.onProgress?.(data.progress)
      return
    }
    if (data.ready) { resolveReady(); return }
    if (data.started) { resolveStarted(); return }
    if (data.error) {
      const err = new Error(data.error)
      rejectReady(err)
      rejectStarted(err)
    }
  }

  const link = { role: 'guest' as const, status: 'connected' as const, address: 'worker', port: 0, error: null, seat: 1, peers: [0] }
  ;(window as unknown as { sagaburstCoop: unknown }).sagaburstCoop = {
    status: async () => link,
    host: async () => link,
    join: async () => link,
    leave: async () => { terminateWorkerBattle() },
    onState: () => () => {},
    onMessage: (fn: (frame: string | Uint8Array) => void) => { heard.add(fn); return () => heard.delete(fn) },
    onPost: (fn: (message: CoopMessage, from: number) => void) => { heardPosts.add(fn); return () => heardPosts.delete(fn) },
    send(frame: string | Uint8Array) {
      if (typeof frame === 'string') worker.postMessage({ frame: `1${frame.slice(1)}` })
      else { frame[0] = 1; worker.postMessage({ frame }) }
    },
  }
  window.addEventListener('pagehide', () => terminateWorkerBattle(), { once: true })

  await ready
  worker.postMessage({ start: { local, session } })
  return true
}
