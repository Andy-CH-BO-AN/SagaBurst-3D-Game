import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { CoopGuestMission, CoopHostMission, coopSkillXpFromEvent, type CoopGamePort } from '../../src/coop/CoopMission'
import { decodeSnapshot, encodeSnapshot, parseCoopRimUpdates, parseCoopSpareUpdates } from '../../src/coop/CoopProtocol'
import { Faction } from '../../src/combat/CombatFaction'
import type { CombatEvent } from '../../src/combat/CombatAttribution'
import { damageNpc, damagePlayer } from '../../src/combat/DamageRouter'
import { ShieldState } from '../../src/combat/ShieldBlocking'
import { connectedCoopSession } from '../helpers/coopBridgeDouble'

/** An empty battlefield: only the host Player fields the snapshot and avatar read, and the mission result. */
function battlefield(): CoopGamePort {
  const player = {
    position: new Vector3(4, 1, 9), combatAnimationAction: 'idle', facingYaw: 0, isMounted: false, currentMount: null, bowDrawRatio: 0,
    hp: 80, dead: false, isAiming: false, shield: { shieldRaised: false }, characterFaction: 'viking', heroAssetId: null, characterTier: 2,
  }
  return {
    player, npcs: [], mounts: [], camera: { position: new Vector3() },
    equippedWeapons: () => ({ melee: null, ranged: null, shield: null }), weaponsDrawn: () => ({ melee: true, shield: true }),
    missionSettlement: () => ({ missionId: 'host-mission-1', kind: 'captain-outpost-defense', victory: true }),
  } as unknown as CoopGamePort
}

describe('Co-op host mission seats', () => {
  it('gives each guest in the scene its own snapshot and one merit record, and nothing to a guest still loading', async () => {
    const { session, sent, receive } = await connectedCoopSession('host', [1, 2, 3])
    const host = new CoopHostMission(battlefield(), session)
    try {
      // Seat 3 is in the room but has not built its scene (no 'ready') yet.
      for (const seat of [1, 2]) receive(seat, { t: 'ready' })
      host.update(1.1)
      host.update(1.1)
      const merits = sent.filter(frame => frame.message?.t === 'missionMerit')
      expect(merits.map(frame => frame.to)).toEqual([1, 2])
      expect(merits[0].message!.record).toMatchObject({ missionId: 'host-mission-1', victory: true, stats: { survived: false } })
      const snapshots = sent.filter(frame => frame.bytes)
      expect([...new Set(snapshots.map(frame => frame.to))]).toEqual([1, 2])
      // No puppet yet: each guest keeps its own HP rather than another seat's.
      expect(decodeSnapshot(snapshots[0].bytes!)?.guestHp).toBe(-1)
      expect(sent.some(frame => frame.to === 3 || frame.to === 'all')).toBe(false)
    } finally { host.dispose(false) }
  })

  it('tells a guest when a host resident turns hostile, once per change, as a presentation attitude', async () => {
    const { session, sent, receive } = await connectedCoopSession('host', [1])
    // A peaceful armed Town resident: only the fields the host snapshot and rim attitude read.
    const resident = {
      coopPuppet: false, dead: false, hp: 100, faction: Faction.TOWN, hostileToPlayer: false,
      group: { position: new Vector3(2, 0, 3), rotation: { y: 0 }, visible: true },
      networkEquipment: { melee: 'sword_t1', ranged: null, shield: null }, networkDescriptor: { loadout: {} },
      combatAnimationAction: 'idle', hasActiveRangedWeapon: false, shield: { shieldRaised: false }, sprinting: false,
      isMounted: false, mount: null, networkMovementSpeed: 0,
    }
    const port = battlefield()
    port.npcs.push(resident as never)
    const host = new CoopHostMission(port, session)
    const rimSent = () => sent.filter(frame => frame.message?.t === 'rim').map(frame => ({ to: frame.to, a: parseCoopRimUpdates(frame.message!.a) }))
    try {
      receive(1, { t: 'ready' })
      host.update(1.1)
      const spawned = sent.find(frame => frame.message?.t === 'spawn')!.message!.actors as Array<{ id: number; avatar?: boolean }>
      const id = spawned.find(actor => !actor.avatar)!.id
      // Peaceful: plain, not the puppet's ally colour the guest would otherwise give every mirror.
      expect(rimSent()).toEqual([{ to: 1, a: [[id, 'neutral']] }])
      host.update(0.1)
      expect(rimSent()).toHaveLength(1)
      // Town retaliation lives only on the host; the guest learns it from this message alone.
      resident.hostileToPlayer = true
      host.update(0.1)
      expect(rimSent().at(-1)).toEqual({ to: 1, a: [[id, 'hostile']] })
      expect(rimSent()).toHaveLength(2)
    } finally { host.dispose(false) }
  })

  it("tells a guest which world actors its own hits pass through, by the host's rule, once per change", async () => {
    const { session, sent, receive } = await connectedCoopSession('host', [1])
    // An armed defender of the host's Town in the four-gate siege: the host refuses the guest's hits on it.
    const defender = {
      coopPuppet: false, dead: false, hp: 100, faction: Faction.TOWN, hostileToPlayer: false,
      group: { position: new Vector3(2, 0, 3), rotation: { y: 0 }, visible: true },
      networkEquipment: { melee: 'sword_t1', ranged: null, shield: null }, networkDescriptor: { loadout: {} },
      combatAnimationAction: 'idle', hasActiveRangedWeapon: false, shield: { shieldRaised: false }, sprinting: false,
      isMounted: false, mount: null, networkMovementSpeed: 0,
    }
    let defending = true
    const port = { ...battlefield(), guestMayHit: () => (npc: unknown) => !(defending && npc === defender) } as CoopGamePort
    port.npcs.push(defender as never)
    const host = new CoopHostMission(port, session)
    const spareSent = () => sent.filter(frame => frame.message?.t === 'spare').map(frame => ({ to: frame.to, a: parseCoopSpareUpdates(frame.message!.a) }))
    try {
      receive(1, { t: 'ready' })
      host.update(1.1)
      const spawned = sent.find(frame => frame.message?.t === 'spawn')!.message!.actors as Array<{ id: number; avatar?: boolean }>
      const id = spawned.find(actor => !actor.avatar)!.id
      expect(spareSent()).toEqual([{ to: 1, a: [[id, 1]] }])
      host.update(0.1)
      expect(spareSent()).toHaveLength(1)
      // The siege is over: the guest may strike that resident again (and start the Town's hostility).
      defending = false
      host.update(0.1)
      expect(spareSent()).toEqual([{ to: 1, a: [[id, 1]] }, { to: 1, a: [[id, 0]] }])
    } finally { host.dispose(false) }
  })

  it('extracts direct proxy skill XP (damage, armorBreak, blocking) while excluding guest squad and structures', () => {
    const proxyId = 'npc:guest-1'
    const dmg: CombatEvent = {
      type: 'damage_applied',
      source: { actorId: proxyId, actorType: 'npc', allegiance: Faction.PLAYER, characterFaction: 'roman' },
      target: { targetId: 'npc:enemy-1', targetType: 'npc', name: 'Raider', allegiance: Faction.ENEMY },
      method: 'melee', weaponId: 'sword_t2', requestedDamage: 40, appliedDamage: 32,
    }
    expect(coopSkillXpFromEvent(dmg, proxyId)).toEqual({
      kind: 'damage', method: 'melee', weaponId: 'sword_t2', appliedDamage: 32, targetType: 'npc',
    })

    const squadDmg: CombatEvent = { ...dmg, source: { ...dmg.source, actorId: 'npc:guest-squad-1' } }
    expect(coopSkillXpFromEvent(squadDmg, proxyId)).toBeNull()

    const structureDmg: CombatEvent = {
      ...dmg,
      target: { targetId: 'structure:gate', targetType: 'structure', name: 'Gate', structureKind: 'gate' },
    }
    expect(coopSkillXpFromEvent(structureDmg, proxyId)).toBeNull()

    const armorBreak: CombatEvent = {
      type: 'hit_blocked',
      source: { actorId: proxyId, actorType: 'npc', allegiance: Faction.PLAYER, characterFaction: 'roman' },
      target: { targetId: 'npc:enemy-1', targetType: 'npc', name: 'Raider', allegiance: Faction.ENEMY },
      method: 'melee', weaponId: 'axe_t2', blockedImpact: 12,
    }
    expect(coopSkillXpFromEvent(armorBreak, proxyId)).toEqual({ kind: 'armorBreak', blockedImpact: 12, targetType: 'npc' })

    const blocking: CombatEvent = {
      type: 'hit_blocked',
      source: { actorId: 'npc:enemy-1', actorType: 'npc', allegiance: Faction.ENEMY, characterFaction: 'viking' },
      target: { targetId: proxyId, targetType: 'npc', name: '隊友 1', allegiance: Faction.PLAYER },
      method: 'melee', blockedImpact: 15,
    }
    expect(coopSkillXpFromEvent(blocking, proxyId)).toEqual({ kind: 'blocking', blockedImpact: 15 })
  })

  it('forwards host skillXp to guest combatEmit/onShieldBlock and suppresses fall HP bounce from stale snapshots', async () => {
    const { session, sent, receive, receiveBinary } = await connectedCoopSession('guest', [0])
    const emitted: CombatEvent[] = []
    let blockedSum = 0
    const player = {
      position: new Vector3(0, 1, 0), facingYaw: 0, combatAnimationAction: 'idle', bowDrawRatio: 0,
      isMounted: false, currentMount: null, isAiming: false, dead: false, spectatorOnly: false,
      characterFaction: 'roman', heroAssetId: null, characterTier: 1,
      hp: 100, maxHp: 100, get hpRatio() { return this.hp / this.maxHp },
      blockingLevel: 12, armorBreakLevel: 8,
      shield: { shieldRaised: false },
      setHp(v: number) { this.hp = v },
      takeFallDamage(amount: number) { this.hp = Math.max(0, this.hp - amount); return true },
      onShieldBlock(impact: number) { blockedSum += impact },
    }
    const port = {
      player, npcs: [], mounts: [], camera: { position: new Vector3() }, ownMount: null,
      hpBar: { setFill() {} },
      combatEmit: (e: CombatEvent) => emitted.push(e),
      equippedWeapons: () => ({ melee: 'sword_t1', ranged: null, shield: 'shield_t1' }),
      weaponsDrawn: () => ({ melee: true, shield: true }),
    } as unknown as CoopGamePort
    const guest = new CoopGuestMission(port, () => {}, session)
    try {
      receive(0, { t: 'skillXp', e: { kind: 'damage', method: 'melee', weaponId: 'sword_t1', appliedDamage: 25, targetType: 'npc' } })
      receive(0, { t: 'skillXp', e: { kind: 'armorBreak', blockedImpact: 10, targetType: 'npc' } })
      receive(0, { t: 'skillXp', e: { kind: 'blocking', blockedImpact: 14 } })
      expect(emitted).toHaveLength(2)
      expect(emitted[0]).toMatchObject({ type: 'damage_applied', appliedDamage: 25, source: { actorType: 'player' } })
      expect(emitted[1]).toMatchObject({ type: 'hit_blocked', blockedImpact: 10, source: { actorType: 'player' } })
      expect(blockedSum).toBe(14)

      // Fall self-damage suppresses stale higher guestHp snapshot from bouncing HP back up.
      damagePlayer(player as never, 30, port.hpBar, null, {
        source: { actorId: 'player', actorType: 'player', allegiance: Faction.PLAYER, characterFaction: 'roman' },
        method: 'fall',
      })
      expect(sent.some(frame => frame.message?.t === 'selfDamage' && frame.message.damage === 30)).toBe(true)
      player.hp = 70
      receiveBinary(0, encodeSnapshot({ time: 1, guestHp: 100, guestMaxHp: 100, actors: [], mounts: [] }))
      guest.updateWorld(0.016)
      expect(player.hp).toBe(70)
    } finally { guest.dispose() }
  })

  it("reports the host's world mirrored only after a later snapshot proves the first world view arrived", async () => {
    const { session, receiveBinary } = await connectedCoopSession('guest', [0])
    // The guest only touches its Player's position at construction; the join handshake is the contract here.
    const guest = new CoopGuestMission({ player: { position: new Vector3() } } as unknown as CoopGamePort, () => {}, session)
    let mirrored = false
    void guest.mirrored.then(() => { mirrored = true })
    const snapshot = () => receiveBinary(0, encodeSnapshot({ time: 0, guestHp: -1, guestMaxHp: 0, actors: [], mounts: [] }))
    try {
      snapshot()
      await Promise.resolve()
      // The first world view's siege and structures follow its snapshot.
      expect(mirrored).toBe(false)
      snapshot()
      await Promise.resolve()
      expect(mirrored).toBe(true)
    } finally { guest.dispose() }
  })

  it('applies coopBlockingLevel and armorBreakLevel in DamageRouter shield absorption', () => {
    const shield = new ShieldState()
    shield.equip('commander_shield_t5')
    let hp = 200
    const proxy = {
      combatantId: 'npc:proxy-1', name: '隊友 1', faction: Faction.PLAYER, characterFaction: 'roman' as const,
      dead: false, get hp() { return hp }, maxHp: 200, get hpRatio() { return hp / 200 },
      coopBlockingLevel: 50, // 50% overflow reduction
      shield,
      takeDamage(amount: number) { hp = Math.max(0, hp - amount); return true },
      takeFallDamage(amount: number) { hp = Math.max(0, hp - amount); return true },
    }
    const res = damageNpc(proxy as never, 100, {
      source: { actorId: 'npc:enemy', actorType: 'npc', allegiance: Faction.ENEMY, characterFaction: 'viking', armorBreakLevel: 20 },
      method: 'melee', weaponId: 'sword_t1', contact: { kind: 'shield', time: 0 },
    })
    // Full block (impact 12 <= shield 96), armorBreak 20 => 20% penetration => 20; coopBlockingLevel 50 => 50% reduction => 10.
    expect(res.blockedImpact).toBeGreaterThan(0)
    expect(res.appliedDamage).toBe(10)
  })
})
