/**
 * Mission hand-off between the host page and its guests.
 *
 * Host: every Career combat launch is announced with the launch config and a
 * copy of the host's saves, so each guest can build the identical scene.
 * Guest: the announcement is parked in sessionStorage and the page reloads into
 * it. While it runs, game saves live only in memory and the guest's own
 * sessionStorage is backed up, then restored when the guest leaves.
 */
import type { CareerCombatLaunch } from '../career/CaptainBattleLaunch'
import type { CareerPersonalSquadMember } from '../career/CareerPersonalSquad'
import { cloneCareerProfile, createCareerProfile, type CareerProfile } from '../career/CareerProfile'
import { resolveCareerHeroAsset } from '../career/CareerPlayerProfile'
import type { HeroAssetId } from '../world/HeroAssetCatalog'
import { normalizeSkillState, type SkillState, type SkillStateInput } from '../rpg/SkillManager'
import { CAREER_STORAGE_KEY, CareerProfileStore } from '../career/CareerProfileStore'
import { DEFENSE_CAMPAIGN_PROGRESS_STORAGE_KEY } from '../campaign/CampaignProgress'
import { installGameStorageOverride, MemoryStorage } from '../save/GameStorage'
import { SAVE_KEY } from '../save/SaveManager'
import { COOP_GUEST_QUICK_START_KEY, COOP_GUEST_SESSION_CAREER_KEY, coopGuestSessionCareerStorage, loadCoopGuestSessionCareer, readCoopGuestQuickStart } from './CoopGuestQuickStart'
import { coopSession, type CoopMessage } from './CoopLink'
import { COOP_PROTOCOL_VERSION } from './CoopProtocol'

const GUEST_LAUNCH_KEY = 'sagaburst_coop_guest_launch'
const GUEST_SESSION_BACKUP_KEY = 'sagaburst_coop_session_backup'
const GUEST_RESTORE_KEY = 'sagaburst_coop_session_restore'
/**
 * Host: the scene announced as soon as the host started loading it (JSON `{ scene, id }`); the scene
 * re-announces under that id once it is ready. Kept in sessionStorage so a battlefield's Town return
 * survives the page reload.
 */
const HOST_PENDING_SCENE_KEY = 'sagaburst_coop_town_return'
const COOP_SESSION_KEYS = new Set([GUEST_LAUNCH_KEY, GUEST_SESSION_BACKUP_KEY, GUEST_RESTORE_KEY, HOST_PENDING_SCENE_KEY, 'sagaburst_coop_link', COOP_GUEST_QUICK_START_KEY, COOP_GUEST_SESSION_CAREER_KEY])
const SHARED_LOCAL_KEYS = [CAREER_STORAGE_KEY, SAVE_KEY, DEFENSE_CAMPAIGN_PROGRESS_STORAGE_KEY]

/** The host scene the guests mirror: a Game battlefield, the Career Town, a duel arena, an Arena Squad Trial or a prison break. */
export type CoopSceneKind = 'game' | 'town' | 'arena' | 'trial' | 'prison'
const COOP_SCENES: ReadonlySet<string> = new Set<CoopSceneKind>(['game', 'town', 'arena', 'trial', 'prison'])

export interface CoopLaunchPayload {
  scene: CoopSceneKind
  id: string
  version: number
  /** Battlefield launch config; only for scene 'game'. */
  config?: CareerCombatLaunch
  local: Record<string, string | null>
  session: Record<string, string>
}

function sessionEntries(storage: Storage): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key && !COOP_SESSION_KEYS.has(key)) out[key] = storage.getItem(key) ?? ''
  }
  return out
}

function replaceSessionEntries(storage: Storage, entries: Record<string, string>): void {
  for (const key of Object.keys(sessionEntries(storage))) storage.removeItem(key)
  for (const [key, value] of Object.entries(entries)) storage.setItem(key, value)
}

/** Validates the peer-supplied payload shape; contents are re-validated by the normal save parsers. */
export function parseCoopLaunchPayload(value: unknown): CoopLaunchPayload | null {
  if (!value || typeof value !== 'object') return null
  const p = value as Partial<CoopLaunchPayload>
  if (typeof p.id !== 'string' || p.version !== COOP_PROTOCOL_VERSION) return null
  if (typeof p.scene !== 'string' || !COOP_SCENES.has(p.scene)) return null
  if (p.scene === 'game' ? !p.config || typeof p.config !== 'object' : p.config !== undefined) return null
  if (!p.local || typeof p.local !== 'object' || !p.session || typeof p.session !== 'object') return null
  const local: Record<string, string | null> = {}
  for (const key of SHARED_LOCAL_KEYS) {
    const raw = (p.local as Record<string, unknown>)[key]
    local[key] = typeof raw === 'string' ? raw : null
  }
  const session: Record<string, string> = {}
  for (const [key, raw] of Object.entries(p.session)) {
    if (typeof raw === 'string' && key.startsWith('sagaburst') && !COOP_SESSION_KEYS.has(key)) session[key] = raw
  }
  return { id: p.id, version: p.version, scene: p.scene, ...(p.config ? { config: p.config } : {}), local, session }
}

// ── Host ──────────────────────────────────────────────────────────────────

let hostLaunch: CoopLaunchPayload | null = null
let hostListening = false
/** Host: in a scene without co-op (Career tutorial); the guests stay in the last announced Town on their own. */
let hostAway = false

function takePendingScene(): { scene: string; id: string } | null {
  try {
    const raw = sessionStorage.getItem(HOST_PENDING_SCENE_KEY)
    sessionStorage.removeItem(HOST_PENDING_SCENE_KEY)
    const parsed = raw ? JSON.parse(raw) as unknown : null
    if (parsed && typeof parsed === 'object' && typeof (parsed as { scene?: unknown }).scene === 'string'
      && typeof (parsed as { id?: unknown }).id === 'string') return parsed as { scene: string; id: string }
  } catch { /* A corrupt marker only costs the guests one extra reload. */ }
  return null
}

/** Host: record the mission the guests should join, and send it to every guest that is there. */
export function announceCoopLaunch(config: CareerCombatLaunch): void { announceCoopScene('game', config) }

/** Host: every guest follows into this scene (Town and arenas are announced by their entry). */
export function announceCoopScene(scene: CoopSceneKind, config?: CareerCombatLaunch): void {
  const link = coopSession()
  if (!link.isHost) return
  const pending = takePendingScene()
  const local: Record<string, string | null> = {}
  for (const key of SHARED_LOCAL_KEYS) local[key] = localStorage.getItem(key)
  hostAway = false
  hostLaunch = {
    // A scene the guests already started loading alongside the host keeps that id: they stay put.
    id: pending?.scene === scene && scene !== 'game' ? pending.id : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    version: COOP_PROTOCOL_VERSION, scene, ...(config ? { config: structuredClone(config) } : {}), local, session: sessionEntries(sessionStorage),
  }
  if (!hostListening) {
    hostListening = true
    // A guest that (re)joins or reloads says hello; give it the running mission.
    link.on('hello', (_message, from) => {
      if (hostLaunch) link.send({ t: 'launch', payload: hostLaunch }, from)
      if (hostAway) link.send({ t: 'hostAway' }, from)
    })
    // A guest Town that finished loading while the host is away runs its services on its own.
    link.on('ready', (_message, from) => { if (hostAway) link.send({ t: 'hostAway' }, from) })
  }
  // Every guest in the room follows.
  link.send({ t: 'launch', payload: hostLaunch })
}

/**
 * Host: about to build this scene. The guests start loading it now, in parallel with the host, from the
 * saves just written; the scene re-announces under the same id once it is ready, so they do not reload again.
 */
export function announceCoopSceneEarly(scene: Exclude<CoopSceneKind, 'game'>): void {
  if (!coopSession().isHost) return
  announceCoopScene(scene)
  try { if (hostLaunch) sessionStorage.setItem(HOST_PENDING_SCENE_KEY, JSON.stringify({ scene, id: hostLaunch.id })) }
  catch (error) { console.warn('[coop] could not keep the pending scene id', error) }
}

/** Host: leaving a mission for the Town; the guests follow now, from the return save just written. */
export function announceCoopTownReturn(): void { announceCoopSceneEarly('town') }

/**
 * Host: entering a scene without co-op (the Career tutorial). The guests stay in the Town they are in and
 * keep its services on their own saves until the host announces its next scene.
 */
export function announceCoopHostAway(): void {
  const link = coopSession()
  if (!link.isHost) return
  try { sessionStorage.removeItem(HOST_PENDING_SCENE_KEY) } catch { /* nothing pending */ }
  // Guests elsewhere (or none yet) wait in the host's Town, built from the save the tutorial starts from.
  if (hostLaunch?.scene !== 'town') announceCoopScene('town')
  hostAway = true
  link.send({ t: 'hostAway' })
}

// ── Guest ─────────────────────────────────────────────────────────────────

let guestLaunchId: string | null = null
let guestOwnSquad: CareerPersonalSquadMember[] = []
let guestOwnProfile: CareerProfile | null = null
/** Where the guest's own career lives: its Career save, or this tab's co-op character; null when it has neither. */
let guestCareerStorage: Storage | null = null
/**
 * The character this guest plays: its own save, or a fresh recruit of the host's faction when this
 * computer has no readable Career save. Never the host's own character.
 */
let guestCharacter: CareerProfile | null = null
let guestScene: CoopSceneKind | null = null

export function isCoopGuestLaunch(): boolean { return guestLaunchId !== null }
/** The host launch this guest page mirrors, or null outside co-op. */
export function coopGuestLaunchId(): string | null { return guestLaunchId }
/** The host scene this guest page mirrors, or null outside co-op. */
export function coopGuestScene(): CoopSceneKind | null { return guestScene }

/** A scene's source for the player character, separate from the profile that builds the world. */
export interface CoopPlayerSource {
  read(): CareerProfile
  /** Equipment / mount changes stay in this page: the guest's own save is never written by them. */
  commit(next: CareerProfile): boolean
  /** Skill progress is the guest's own: it is written (skills only) into the guest's own save. */
  commitSkills(skills: SkillState): boolean
}

/** Per skill, the further of the two (level, then XP): a save never loses progress made elsewhere. */
export function mergeSkillProgress(saved: SkillStateInput | undefined, gained: SkillState): SkillState {
  const out = normalizeSkillState(gained)
  const prior = normalizeSkillState(saved)
  for (const id of Object.keys(out) as (keyof SkillState)[]) {
    const a = out[id], b = prior[id]
    if (b.level > a.level || b.level === a.level && b.xp > a.xp) out[id] = { ...b }
  }
  return out
}

/**
 * Co-op guest: writes its skill progress into its own Career save. Only `skills` changes; the rest of
 * the guest's save (merit, equipment, missions) is left exactly as it is. False outside a guest page, when
 * this computer has no Career save, or when that save now belongs to another career.
 */
export function commitCoopGuestSkills(skills: SkillState): boolean {
  if (!guestLaunchId || !guestCareerStorage || !guestCharacter) return false
  const store = new CareerProfileStore(guestCareerStorage)
  const latest = store.loadChecked().profile
  if (!latest || latest.tutorial?.careerId !== guestCharacter.tutorial?.careerId) return false
  const next = cloneCareerProfile(latest)
  next.skills = mergeSkillProgress(latest.skills, skills)
  if (!store.save(next)) return false
  if (guestOwnProfile) guestOwnProfile = next
  return true
}

/**
 * The guest's own career storage for Town services and awards: its Career save, or this tab's co-op character
 * (picked in the quick start). Null outside a guest page or when the guest has neither.
 */
export function coopGuestCareerStorage(): Storage | null { return guestLaunchId ? guestCareerStorage : null }

/**
 * Co-op guest: its own character (faction look, hero/tier, HP, skills, equipment, mounts) from its own
 * save, inside the host's world. The host's current mission/race state is carried over so mission
 * rules (unarmed duel, race lock) still apply to it; the guest's own mount outing state is not.
 * A guest without a readable Career save plays a fresh recruit whose progress stays in this page.
 * Null outside a co-op guest page.
 */
export function coopGuestPlayerSource(host: CareerProfile | null | undefined): CoopPlayerSource | null {
  if (!guestLaunchId || !guestCharacter) return null
  const ownSave = guestCareerStorage !== null
  let working = cloneCareerProfile(guestCharacter)
  working.activeMission = host?.activeMission ? { ...structuredClone(host.activeMission), mountState: undefined } : undefined
  working.activeOutpostMission = host?.activeOutpostMission ? structuredClone(host.activeOutpostMission) : undefined
  working.activeRace = host?.activeRace ? structuredClone(host.activeRace) : undefined
  return {
    read: () => working,
    commit: next => { working = next; return true },
    commitSkills: skills => {
      // The working copy follows at once (max HP reads it); the save is retried on the next flush if it fails.
      working = { ...cloneCareerProfile(working), skills: normalizeSkillState(skills) }
      // Without a save of its own there is nothing to write: the progress lives in this page only.
      return ownSave ? commitCoopGuestSkills(skills) : true
    },
  }
}

/** Assets the guest's own character needs before its scene builds the Player (hero body, gear, mount). */
export function coopGuestCharacterAssets(): { hero: HeroAssetId | null; equipmentIds: string[]; mountId: string | null } | null {
  if (!guestLaunchId || !guestCharacter) return null
  const equipment = guestCharacter.equipment
  return { hero: resolveCareerHeroAsset(guestCharacter) ?? null,
    equipmentIds: [equipment?.melee, equipment?.ranged, equipment?.shield].filter((id): id is string => Boolean(id)),
    mountId: guestCharacter.selectedMountId ?? null }
}

/** The guest's own HR personal squad (read-only from its own Career save); the guest commands only these. */
export function coopGuestOwnSquad(): readonly CareerPersonalSquadMember[] { return guestOwnSquad }

/** Guest without a Career save that has not picked its start yet: the host's latest launch waits for the pick. */
let heldLaunch: CoopLaunchPayload | null = null
const heldLaunchListeners = new Set<() => void>()

/** True when this computer has no readable Career save: the guest plays a character built for co-op. */
export function coopGuestHasNoCareerSave(): boolean {
  try { return new CareerProfileStore(localStorage).loadChecked().profile === null } catch { return true }
}

/** A guest that must pick its start before it can follow the host (no Career save, no pick in this tab). */
export function coopGuestNeedsQuickStart(): boolean {
  return coopGuestHasNoCareerSave() && readCoopGuestQuickStart(sessionStorage) === null
}

/** Guest picker: whether a host scene is waiting for the pick, and a callback when that changes. */
export function coopGuestHeldLaunch(): boolean { return heldLaunch !== null }
export function onCoopGuestHeldLaunch(listener: () => void): () => void {
  heldLaunchListeners.add(listener)
  return () => { heldLaunchListeners.delete(listener) }
}

/** Guest picker: the pick was saved, so follow the host scene that waited for it (if any). */
export function releaseCoopGuestHeldLaunch(): void {
  const payload = heldLaunch
  heldLaunch = null
  if (payload) stageCoopGuestLaunch(payload)
}

function stageCoopGuestLaunch(payload: CoopLaunchPayload): void {
  try {
    if (sessionStorage.getItem(GUEST_SESSION_BACKUP_KEY) === null) {
      sessionStorage.setItem(GUEST_SESSION_BACKUP_KEY, JSON.stringify(sessionEntries(sessionStorage)))
    }
    sessionStorage.setItem(GUEST_LAUNCH_KEY, JSON.stringify(payload))
  } catch (error) { console.warn('[coop] could not stage mission', error); return }
  document.exitPointerLock?.()
  window.location.assign(window.location.pathname + window.location.search)
}

/** Guest: park the host's mission and reload into it (ignores the mission already running). */
export function listenForCoopLaunch(): () => void {
  return coopSession().on('launch', (message: CoopMessage) => {
    const payload = parseCoopLaunchPayload(message.payload)
    if (!payload || payload.id === guestLaunchId || !coopSession().isGuest) return
    // Outside a host scene, a guest with nothing to play waits on its picker; the newest launch replaces an older one.
    if (!guestLaunchId && coopGuestNeedsQuickStart()) {
      heldLaunch = payload
      for (const listener of heldLaunchListeners) listener()
      return
    }
    stageCoopGuestLaunch(payload)
  })
}

/**
 * Guest bootstrap, before any other startup routing: finishes a pending exit
 * (after the old page's pagehide writes) or returns the staged mission and
 * switches this page to the host's saves.
 */
export function consumeCoopGuestLaunch(asGuest = true): { scene: CoopSceneKind; config?: CareerCombatLaunch } | null {
  // A staged mission on a page that is no longer a guest (left the room, link lost) is dropped like a finished exit.
  if (sessionStorage.getItem(GUEST_RESTORE_KEY) !== null || !asGuest && sessionStorage.getItem(GUEST_LAUNCH_KEY) !== null) {
    let backup: Record<string, string> = {}
    try {
      const parsed = JSON.parse(sessionStorage.getItem(GUEST_SESSION_BACKUP_KEY) ?? '{}') as unknown
      if (parsed && typeof parsed === 'object') backup = parsed as Record<string, string>
    } catch { backup = {} }
    // A missing or corrupt backup still clears the host's session entries.
    replaceSessionEntries(sessionStorage, backup)
    for (const key of [GUEST_LAUNCH_KEY, GUEST_SESSION_BACKUP_KEY, GUEST_RESTORE_KEY]) sessionStorage.removeItem(key)
    return null
  }
  let payload: CoopLaunchPayload | null = null
  try { payload = parseCoopLaunchPayload(JSON.parse(sessionStorage.getItem(GUEST_LAUNCH_KEY) ?? 'null')) } catch { payload = null }
  if (!payload) return null
  // Read before the override: the guest's own save is never written during co-op.
  try { guestOwnProfile = new CareerProfileStore(localStorage).loadChecked().profile }
  catch { guestOwnProfile = null }
  guestOwnSquad = guestOwnProfile?.personalSquad?.members.map(member => structuredClone(member)) ?? []
  replaceSessionEntries(sessionStorage, payload.session)
  const hostStorage = new MemoryStorage(payload.local)
  installGameStorageOverride(hostStorage)
  // No save of its own: the start picked in this tab, else a fresh recruit of the host's faction; never the host's character.
  let hostFaction: CareerProfile['faction'] | undefined
  try { hostFaction = new CareerProfileStore(hostStorage).loadChecked().profile?.faction } catch { hostFaction = undefined }
  const sessionCareer = guestOwnProfile ? null : coopGuestQuickStartCharacter()
  guestCareerStorage = guestOwnProfile ? localStorage : sessionCareer ? coopGuestSessionCareerStorage(sessionStorage) : null
  guestCharacter = guestOwnProfile ?? sessionCareer ?? createCareerProfile(hostFaction ?? 'roman')
  // The guest commands its own HR squad: from its save, or the squad of this tab's co-op character.
  if (!guestOwnProfile) guestOwnSquad = guestCharacter.personalSquad?.members.map(member => structuredClone(member)) ?? []
  guestLaunchId = payload.id
  guestScene = payload.scene
  return { scene: payload.scene, ...(payload.config ? { config: payload.config } : {}) }
}

/** The character picked in this tab's quick start, or null without a usable pick. */
function coopGuestQuickStartCharacter(): CareerProfile | null {
  try { return loadCoopGuestSessionCareer(sessionStorage) }
  catch (error) { console.warn('[coop] quick start could not be built', error); return null }
}

/** Guest: leave the co-op mission; the next page restores this page's own session data. */
export function exitCoopGuestMission(): void {
  sessionStorage.removeItem(GUEST_LAUNCH_KEY)
  sessionStorage.setItem(GUEST_RESTORE_KEY, '1')
  window.location.assign(window.location.pathname)
}

/** Guest: leave the room itself (the link closes first), then restore this page's own session like any other exit. */
export async function leaveCoopGuestRoom(): Promise<void> {
  try { await coopSession().leave() } catch (error) { console.warn('[coop] leave failed', error) }
  exitCoopGuestMission()
}

/** Worker-relay page: leave the mirrored mission for single-player Town or main menu without restoring stale backup session. */
export function exitRelayedGuestToPage(destination: 'town' | 'home', townEntryKey?: string): void {
  sessionStorage.removeItem(GUEST_LAUNCH_KEY)
  sessionStorage.removeItem(GUEST_SESSION_BACKUP_KEY)
  sessionStorage.removeItem(GUEST_RESTORE_KEY)
  if (townEntryKey) {
    if (destination === 'town') sessionStorage.setItem(townEntryKey, '1')
    else sessionStorage.removeItem(townEntryKey)
  }
  window.location.assign(window.location.pathname)
}

export function showCoopGuestEnd(reason: string): void {
  if (document.getElementById('coop-guest-end')) return
  document.exitPointerLock?.()
  const overlay = document.createElement('section')
  overlay.id = 'coop-guest-end'
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;display:grid;place-items:center;background:rgba(10,8,6,.72);color:#f1e6d2;font:16px/1.6 system-ui'
  const box = document.createElement('div')
  box.style.cssText = 'display:flex;flex-direction:column;gap:14px;align-items:center;padding:28px 36px;border:1px solid #8a6a3a;border-radius:10px;background:#1d1812'
  const text = document.createElement('p')
  text.style.margin = '0'
  text.textContent = `${reason}。`
  const button = document.createElement('button')
  button.className = 'town-button'
  button.textContent = '返回連線等待畫面'
  button.onclick = () => exitCoopGuestMission()
  box.append(text, button)
  overlay.append(box)
  document.body.append(overlay)
}
