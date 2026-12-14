import { afterEach, describe, expect, it, vi } from 'vitest'
import { consumeCoopGuestLaunch, coopGuestCareerStorage, coopGuestOwnSquad, coopGuestPlayerSource, listenForCoopLaunch, releaseCoopGuestHeldLaunch, type CoopLaunchPayload } from '../../src/coop/CoopLaunch'
import { fullQuickStart, writeCoopGuestQuickStart } from '../../src/coop/CoopGuestQuickStart'
import { coopSession } from '../../src/coop/CoopLink'
import { CareerProfileStore } from '../../src/career/CareerProfileStore'
import { COOP_PROTOCOL_VERSION } from '../../src/coop/CoopProtocol'
import { installGameStorageOverride } from '../../src/save/GameStorage'
import { coopBridgeDouble } from '../helpers/coopBridgeDouble'
import { MemoryStorage } from '../helpers/memoryStorage'

const globals = globalThis as unknown as { localStorage?: Storage; sessionStorage?: Storage; window?: unknown; document?: unknown }
const double = coopBridgeDouble('guest')

afterEach(() => {
  installGameStorageOverride(null)
  delete globals.localStorage; delete globals.sessionStorage; delete globals.window; delete globals.document
})

describe('Co-op guest without a Career save', () => {
  it('holds the host scene until the guest picks its start, then plays that character, commands its squad and keeps Town changes across scenes', async () => {
    const assign = vi.fn()
    globals.window = { sagaburstCoop: double.bridge, location: { pathname: '/', search: '', assign } }
    globals.document = {}
    globals.localStorage = new MemoryStorage()
    globals.sessionStorage = new MemoryStorage()
    await coopSession().join('10.0.0.2')
    double.hub({ event: 'welcome', role: 'guest', seat: 1, peers: [0] })
    listenForCoopLaunch()
    const launch: CoopLaunchPayload = { id: 'town-1', version: COOP_PROTOCOL_VERSION, scene: 'town', local: {}, session: {} }

    // The host is already in its Town: nothing to play yet, so the page stays on the picker.
    double.receive(0, { t: 'launch', payload: launch })
    expect(assign).not.toHaveBeenCalled()

    expect(writeCoopGuestQuickStart(sessionStorage, fullQuickStart('viking'))).toBe(true)
    releaseCoopGuestHeldLaunch()
    expect(assign).toHaveBeenCalledTimes(1)

    // The reloaded page joins the host's Town as the picked character, with no save of its own written.
    expect(consumeCoopGuestLaunch(true)).toEqual({ scene: 'town' })
    const character = coopGuestPlayerSource(null)!.read()
    expect(character).toMatchObject({ faction: 'viking', rank: 'commander', selectedMountId: 'snow-leopard' })
    expect(coopGuestOwnSquad()).toHaveLength(30)
    expect(coopGuestOwnSquad()[0]).toMatchObject({ characterTier: 5, heavyCavalry: true, visualAssetId: 'viking-heavy-hero-t5' })

    // Town services write that character like a save; the host's next scene reloads the page and keeps it.
    const store = new CareerProfileStore(coopGuestCareerStorage()!)
    expect(store.save({ ...store.loadChecked().profile!, availableMerit: 1234 })).toBe(true)
    sessionStorage.setItem('sagaburst_coop_guest_launch', JSON.stringify({ ...launch, id: 'game-2' }))
    consumeCoopGuestLaunch(true)
    expect(coopGuestPlayerSource(null)!.read()).toMatchObject({ faction: 'viking', availableMerit: 1234 })
    expect(localStorage.length).toBe(0)
  })

})
