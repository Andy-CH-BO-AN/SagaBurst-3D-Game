import { describe, expect, it } from 'vitest'
import { createCareerProfile, promoteCareer } from '../src/career/CareerProfile'
import { CAREER_STORAGE_KEY, CareerProfileStore } from '../src/career/CareerProfileStore'
import type { CoopMessage, CoopSession } from '../src/coop/CoopLink'
import { MemoryStorage } from '../src/save/GameStorage'
import { CommandRelayGuest, CommandRelayHost, type RelayMissionResult, type RelayPlayerState } from '../src/town/TownCommandRelay'
import { grantStarter } from '../src/town/TownRules'

function createLinkedPair(): { host: CoopSession; guest: CoopSession } {
  const hostListeners = new Map<string, Set<(message: CoopMessage, from: number) => void>>()
  const guestListeners = new Map<string, Set<(message: CoopMessage, from: number) => void>>()
  const subscribe = (map: Map<string, Set<(message: CoopMessage, from: number) => void>>, type: string,
    fn: (message: CoopMessage, from: number) => void): (() => void) => {
    let set = map.get(type)
    if (!set) { set = new Set(); map.set(type, set) }
    set.add(fn)
    return () => set!.delete(fn)
  }
  const deliver = (map: Map<string, Set<(message: CoopMessage, from: number) => void>>, message: CoopMessage, from: number): void => {
    for (const fn of map.get(message.t) ?? []) fn(structuredClone(message), from)
  }
  const host = {
    on: (type: string, fn: (message: CoopMessage, from: number) => void) => subscribe(hostListeners, type, fn),
    send: (message: CoopMessage) => deliver(guestListeners, message, 0),
    sendLarge: (message: CoopMessage) => deliver(guestListeners, message, 0),
  } as unknown as CoopSession
  const guest = {
    on: (type: string, fn: (message: CoopMessage, from: number) => void) => subscribe(guestListeners, type, fn),
    send: (message: CoopMessage) => deliver(hostListeners, message, 1),
  } as unknown as CoopSession
  return { host, guest }
}

function commanderProfileRaw(): string {
  let profile = grantStarter(createCareerProfile('roman'), 'gladius_rusty')
  profile.totalMerit = 100000
  profile.availableMerit = 100000
  while (profile.rank !== 'commander') {
    const promoted = promoteCareer(profile)
    if (!promoted) throw new Error('Failed to promote test profile to commander')
    profile = promoted
  }
  const mem = new MemoryStorage()
  expect(new CareerProfileStore(mem).save(profile)).toBe(true)
  return mem.getItem(CAREER_STORAGE_KEY)!
}

const samplePlayer: RelayPlayerState = {
  hp: 62,
  stamina: 44,
  dead: false,
  position: { x: 12.5, y: 1.2, z: -8.5, yaw: 1.1 },
  ammo: 9,
  shieldImpact: 15,
}

describe('TownCommandRelay mission save and settlement', () => {
  it('saves manual mission progress to page storage and restores player state once on reload sync', () => {
    const { host: hostLink, guest: guestLink } = createLinkedPair()
    const workerStorage = new MemoryStorage({ [CAREER_STORAGE_KEY]: commanderProfileRaw() })
    const pageStorage = new MemoryStorage()
    let savedPlayer: RelayPlayerState | undefined
    let allowSave = true

    const host = new CommandRelayHost({
      commands: () => undefined,
      formation: () => undefined,
      roster: () => ({ contextId: 'siege', members: [] }),
      enabled: () => true,
      targetLabel: () => undefined,
      hud: () => undefined,
      startBattle: () => {},
      hasActiveMission: () => true,
      initialPlayerState: () => savedPlayer,
      saveManual: player => {
        if (!allowSave) return { ok: false }
        savedPlayer = structuredClone(player)
        return { ok: true, raw: workerStorage.getItem(CAREER_STORAGE_KEY)! }
      },
    }, hostLink)

    const manualResults: boolean[] = []
    const guest = new CommandRelayGuest(guestLink, () => [], () => {}, () => {}, {
      onPersistSave: raw => { pageStorage.setItem(CAREER_STORAGE_KEY, raw); return true },
      onManualSaveResult: ok => manualResults.push(ok),
    })

    host.update(0.25)
    expect(guest.activeMission).toBe(true)

    guest.requestSave(samplePlayer)
    host.update(0.25)
    expect(manualResults).toEqual([true])
    expect(new CareerProfileStore(pageStorage).loadChecked().profile?.rank).toBe('commander')

    allowSave = false
    guest.requestSave({ ...samplePlayer, hp: 10 })
    host.update(0.25)
    expect(manualResults).toEqual([true, false])
    expect(savedPlayer?.hp).toBe(62)

    const restored: RelayPlayerState[] = []
    const reloadedGuest = new CommandRelayGuest(guestLink, () => [], () => {}, () => {}, {
      onRestorePlayer: player => restored.push(player),
    })
    host.update(0.25)
    host.update(0.25)
    expect(restored).toEqual([samplePlayer])

    reloadedGuest.dispose()
    guest.dispose()
    host.dispose()
  })

  it('retries failed settlement persistence without re-settling and completes town return with sergeant flag', () => {
    const { host: hostLink, guest: guestLink } = createLinkedPair()
    const settledRaw = commanderProfileRaw()
    const returnedRaw = commanderProfileRaw()
    let returnCalls = 0

    const host = new CommandRelayHost({
      commands: () => undefined,
      formation: () => undefined,
      roster: () => ({ contextId: 'siege', members: [] }),
      enabled: () => false,
      targetLabel: () => undefined,
      hud: () => undefined,
      startBattle: () => {},
      hasActiveMission: () => false,
      returnToTown: () => {
        returnCalls++
        return { ok: true, raw: returnedRaw, returnToSergeant: true }
      },
    }, hostLink)

    let failNextPersist = true
    const persisted: Array<{ raw: string; returnToSergeant: boolean }> = []
    const shownResults: RelayMissionResult[] = []
    let retrySettlement: (() => void) | null = null
    let returned = false

    const guest = new CommandRelayGuest(guestLink, () => [], () => {}, () => {}, {
      onPersistSave: (raw, returnToSergeant) => {
        if (failNextPersist) { failNextPersist = false; return false }
        persisted.push({ raw, returnToSergeant })
        return true
      },
      onMissionResult: payload => shownResults.push(payload),
      onSaveRetryNeeded: (purpose, retry) => { if (purpose === 'settlement') retrySettlement = retry },
      onReturnedToTown: () => { returned = true },
    })

    const missionResult: RelayMissionResult = {
      missionId: 'siege-1',
      faction: 'roman',
      missionKind: 'commander-four-gate-defense',
      result: {
        outcome: 'victory',
        claimed: true,
        stats: { damageDealt: 120, damageTaken: 30, kills: 2, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0, survived: true },
        merit: { damage: 12, kills: 20, contribution: 100, total: 132 },
      },
    }

    host.publishSave(settledRaw, 'settlement', { missionResult })
    expect(shownResults).toHaveLength(0)
    expect(persisted).toHaveLength(0)
    expect(retrySettlement).not.toBeNull()

    retrySettlement!()
    expect(persisted).toEqual([{ raw: settledRaw, returnToSergeant: false }])
    expect(shownResults).toEqual([missionResult])

    guest.requestReturnToTown()
    host.update(0.25)
    expect(returnCalls).toBe(1)
    expect(returned).toBe(true)
    expect(persisted).toHaveLength(2)
    expect(persisted[1]).toEqual({ raw: returnedRaw, returnToSergeant: true })

    guest.dispose()
    host.dispose()
  })
})
