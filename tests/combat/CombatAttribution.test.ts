
import { CareerSkillSaveScheduler } from '../../src/career/CareerSkillSaveScheduler'
import * as THREE from 'three'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { ShieldBashState } from '../../src/combat/ShieldBash'
import { Game } from '../../src/Game'
import { createCareerDuelMission } from '../../src/career/CareerDuelState'
import { claimCareerMission, createCareerProfile } from '../../src/career/CareerProfile'
import { BattleStatsTracker } from '../../src/combat/BattleStatsTracker'
import { CombatEventStream, type CombatDamageContext } from '../../src/combat/CombatAttribution'
import { damageNpc, damageObstacle, damagePlayer } from '../../src/combat/DamageRouter'
import { MountArmor } from '../../src/combat/MountArmor'
import { isHeadshotContact, traceCombatSegment, ShieldCollider, ShieldState, WeaponSweep } from '../../src/combat/ShieldBlocking'
import { punchEventsBetween, type FistStrike } from '../../src/combat/UnarmedCombat'
import { Player } from '../../src/player/Player'
import { SkillManager } from '../../src/rpg/SkillManager'
import { WEAPONS } from '../../src/rpg/WeaponDatabase'
import { TownEquipment } from '../../src/town/TownEquipment'
import { TownScene } from '../../src/town/TownScene'
import { DamageableObstacle } from '../../src/world/DamageableObstacle'
import type { Mount } from '../../src/world/Mount'
import { Faction, NPC } from '../../src/world/NPC'
import { PursuitBlockList } from '../../src/navigation/PursuitBlockList'
import { createCombatEventRecorder } from '../helpers/combatEventRecorder'

function eventHarness() { return createCombatEventRecorder(onTestFinished) }

function mockNpc(options: {
  id?: string
  hp?: number
  maxHp?: number
  shieldId?: string | null
  faction?: Faction
  characterFaction?: 'viking' | 'roman'
  presetId?: string
  tier?: number
  mount?: Pick<NonNullable<NPC['mount']>, 'type' | 'dead'>
  squadId?: number
  position?: THREE.Vector3
  shield?: ShieldState
} = {}): NPC {
  let hp = options.hp ?? options.maxHp ?? 200
  const maxHp = options.maxHp ?? hp
  let dead = false
  let mount = options.mount ?? null

  return {
    combatantId: options.id ?? 'npc-target',
    name: options.id ?? 'NPC Target',
    faction: options.faction ?? Faction.ENEMY,
    characterFaction: options.characterFaction ?? 'roman',
    presetId: options.presetId ?? 'roman_heavy_infantry',
    // Combat display labels derive their rank from the canonical characterTier.
    characterTier: options.tier,
    tier: options.tier,
    generatedAsCavalry: false,
    squadId: options.squadId,
    shieldId: options.shieldId ?? null,
    shield: options.shield,
    maxHp,
    combatPosition: options.position ?? new THREE.Vector3(0.5, 0, 0),
    group: { position: options.position ?? new THREE.Vector3(0.5, 0, 0) },
    get hp() { return hp },
    get hpRatio() { return maxHp > 0 ? hp / maxHp : 0 },
    get dead() { return dead },
    get isMounted() { return mount !== null && !mount.dead },
    get mount() { return mount },
    set mount(value) { mount = value },
    takeDamage(amount: number) {
      if (dead) return false
      hp = Math.max(0, hp - amount)
      if (hp <= 0) { dead = true; mount = null }
      return true
    },
    takeFallDamage(amount: number) {
      if (dead) return false
      hp = Math.max(0, hp - amount)
      if (hp <= 0) { dead = true; mount = null }
      return true
    },
    dismountFromMount: vi.fn(() => { mount = null }),
  } as unknown as NPC
}

function mockPlayer(hp = 200): Player {
  let currentHp = hp
  let dead = false
  return {
    characterFaction: 'viking',
    spectatorOnly: false,
    isMounted: false,
    currentMount: null,
    targetable: true,
    position: new THREE.Vector3(),
    get hp() { return currentHp },
    get hpRatio() { return currentHp / hp },
    get dead() { return dead },
    takeDamage(amount: number) {
      if (dead) return false
      currentHp = Math.max(0, currentHp - amount)
      if (currentHp <= 0) dead = true
      return true
    },
    dismountFromMount: vi.fn(),
  } as unknown as Player
}

function sourceContext(
  stream: CombatEventStream,
  overrides: Partial<CombatDamageContext> = {},
): CombatDamageContext {
  return {
    source: {
      actorId: 'attacker',
      actorType: 'npc',
      allegiance: Faction.PLAYER,
      characterFaction: 'viking',
      presetId: 'viking_archer',
      squadId: 3,
    },
    method: 'melee',
    emit: stream.emit,
    ...overrides,
  }
}

/** The Player surface Game's melee caller reads. Fist sampling, its queue drain and weapon hit frames belong to
 * Player and their owners; here the queued jabs drain like the real queue and the hit frame is open. */
type MeleeCallerPlayer = Pick<Player, 'dead' | 'spectatorOnly' | 'isMounted' | 'currentMount' | 'position' | 'combatPosition'
  | 'characterFaction' | 'heroAssetId' | 'armorBreakLevel' | 'hasShield' | 'consumeFistStrikes' | 'isHitFrame'
  | 'isLanceThrustActive' | 'updatePrevLanceTip' | 'markHitProcessed' | 'weaponSweep' | 'consumeShieldBashImpact'>

/** Four jabs from the origin toward +Z, reaching z = .85; queued as one large-dt frame would leave them. */
function meleeCallerPlayer(): MeleeCallerPlayer {
  const queued = punchEventsBetween(0, 1.6, false).map(() => ({ from: new THREE.Vector3(0, 1, .4), to: new THREE.Vector3(0, 1, .85) }))
  return {
    dead: false, spectatorOnly: false, isMounted: false, currentMount: null, position: new THREE.Vector3(),
    combatPosition: new THREE.Vector3(), characterFaction: 'roman', heroAssetId: null, armorBreakLevel: 1, hasShield: false,
    consumeFistStrikes: () => queued.splice(0), isHitFrame: () => true, isLanceThrustActive: true,
    updatePrevLanceTip() {}, markHitProcessed() {}, weaponSweep: new WeaponSweep(), consumeShieldBashImpact: () => false,
  }
}

/** The enemy HUD Game shows after its latest landed hit. */
function shownEnemyHud() {
  const hud: { shown?: { name: string; hpRatio: number } } = {}
  return { hud, _showEnemyHud: (name: string, hpRatio: number) => { hud.shown = { name, hpRatio } } }
}

/** A training dummy within fist reach; only the real Game caller decides whether the queued jabs land. */
function trainingDummyMeleeHarness() {
  let hp = 100
  const position = new THREE.Vector3(0, 0, 1)
  const receiver = {
    group: { position }, combatPosition: position, isMounted: false,
    damageTarget: { targetId: 'punch-target', targetType: 'npc' as const, name: 'target' },
    receiveDamage(amount: number) { const before = hp; hp = Math.max(0, hp - amount); return before - hp },
  }
  const { stream, events } = eventHarness()
  const game = Object.assign(Object.create(Game.prototype) as { _checkPlayerMeleeHits(): void }, {
    player: meleeCallerPlayer(), controlMode: 'player', inventoryManager: { activeMelee: undefined },
    npcGrid: { getNearbyInto: () => [] }, combatMountGrid: { getNearbyInto: () => [] },
    trainingGround: { dummies: [receiver] }, obstacles: [], skillManager: new SkillManager(),
    soundManager: { playPunchHit() {} }, combatEvents: stream, damageNumbers: { spawn() {} }, _showEnemyHud() {},
  })
  return { game, hp: () => hp, events }
}

/** Career field fight: an ally stands in the same strike lane in front of a bandit; only the real Game caller decides targets. */
function careerBanditMeleeHarness() {
  const ally = mockNpc({ id: 'field-ally', faction: Faction.PLAYER, hp: 200, position: new THREE.Vector3(0, 0, 1) })
  const bandit = mockNpc({ id: 'recruit-bandit-1', faction: Faction.BANDIT, hp: 40, position: new THREE.Vector3(0, 0, 1) })
  const player = meleeCallerPlayer()
  const inventoryManager: { activeMelee: (typeof WEAPONS)[string] | undefined } = { activeMelee: undefined }
  const { stream, events } = eventHarness()
  const { hud, _showEnemyHud } = shownEnemyHud()
  const game = Object.assign(Object.create(Game.prototype) as { _checkPlayerMeleeHits(): void }, {
    player, controlMode: 'player', inventoryManager, felineMissionId: 'recruit-bandits-01',
    careerProfile: { activeMission: { phase: 'ENGAGING' } },
    npcGrid: { getNearbyInto: () => [ally, bandit] }, combatMountGrid: { getNearbyInto: () => [] },
    obstacles: [], skillManager: new SkillManager(), combatEvents: stream, damageNumbers: { spawn() {} }, _showEnemyHud,
    soundManager: { playPunchHit() {}, playLanceImpact() {}, playSwordHit() {} },
  })
  return { game, player, inventoryManager, ally, bandit, events, hud }
}

describe('Combat attribution foundation', () => {
  it('keeps the real player melee damage caller locked during Commander Last Stand preparation', () => {
    const h = trainingDummyMeleeHarness()
    let phase: 'deployment' | 'assault' = 'deployment'
    Object.assign(h.game, {
      defenseCampaignConfig: { careerCommanderOutpost: {} },
      defenseCampaignRuntime: { getSnapshot: () => ({ activePhase: phase }) },
      commanderOutpostDeploymentBatch: { ready: true },
    })
    h.game._checkPlayerMeleeHits()
    expect(h.hp()).toBe(100)
    expect(h.events).toEqual([])
    phase = 'assault'
    h.game._checkPlayerMeleeHits()
    // Every jab crossed in one large frame lands separately.
    expect(h.hp()).toBe(80)
    expect(h.events.filter(event => event.type === 'damage_applied')).toHaveLength(4)
  })

  it('Career field unarmed and Hunting Spear melee damage and kill a bandit behind an unharmed ally', () => {
    const h = careerBanditMeleeHarness()
    h.game._checkPlayerMeleeHits()
    expect(h.bandit.hp).toBe(20)
    expect(h.ally.hp).toBe(200)
    expect(h.hud.shown).toEqual({ name: expect.any(String), hpRatio: .5 })

    h.inventoryManager.activeMelee = WEAPONS.hunting_spear
    h.player.weaponSweep.capture(new THREE.Vector3(0, 1, .2), new THREE.Vector3(0, 1, .6))
    h.player.weaponSweep.capture(new THREE.Vector3(0, 1, .6), new THREE.Vector3(0, 1, 1.4))
    h.game._checkPlayerMeleeHits()
    expect(h.bandit.dead).toBe(true)
    expect(h.ally.hp).toBe(200)
    const hits = h.events.filter(event => event.type === 'damage_applied' || event.type === 'actor_killed')
    expect(hits.every(event => event.source.actorType === 'player' && event.target.targetId === 'recruit-bandit-1')).toBe(true)
    expect(hits.filter(event => event.type === 'damage_applied')).toHaveLength(5)
    expect(hits.filter(event => event.type === 'actor_killed')).toHaveLength(1)
  })

  it('attributes player death with actual damage and never double-counts it', () => {
    const { events, stream } = eventHarness()
    const player = mockPlayer(5)
    const hpBar = { setFill: vi.fn() }

    const result = damagePlayer(player, 25, hpBar, null, sourceContext(stream))

    expect(result.appliedDamage).toBe(5)
    expect(result.killed).toBe(true)
    expect(events.map(event => event.type)).toEqual(['damage_applied', 'actor_killed'])
    expect(events[1]).toMatchObject({ target: { targetId: 'player', targetType: 'player' } })

    damagePlayer(player, 25, hpBar, null, sourceContext(stream))
    expect(events).toHaveLength(2)
  })

  it('attributes mount damage to the rider target without turning mount death into an actor kill', () => {
    const { events, stream } = eventHarness()
    const npc = mockNpc({ id: 'mounted-target', hp: 200 })
    const mount = {
      currentHp: 5,
      maxHp: 100,
      dead: false,
      displayName: '戰馬', mountDisplayName: '戰馬坐騎',
      group: { uuid: 'mount-target' },
      takeDamage(amount: number) {
        if (this.dead) return false
        this.currentHp = Math.max(0, this.currentHp - amount)
        if (this.currentHp <= 0) this.dead = true
        return true
      },
    }
    npc.mount = mount as unknown as NonNullable<NPC['mount']>

    const result = damageNpc(npc, 50, sourceContext(stream, { contact: { kind: 'mount', time: .1 } }))

    expect(result.isMountHit).toBe(true)
    expect(result.targetName).toBe('戰馬')
    expect(result.hpRatio).toBe(0)
    expect(result.appliedDamage).toBe(5)
    expect(result.killed).toBe(true)
    expect(result.mountDied).toBe(true)
    expect(npc.dismountFromMount).toHaveBeenCalledOnce()
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: 'damage_applied',
      target: {
        targetType: 'mount',
        ownerActorId: 'mounted-target',
      },
      appliedDamage: 5,
    })
  })

  it('measures headshots from each body\'s own head bone, so a short soldier and a seated rider are not judged by one height', () => {
    const body = (headY: number) => {
      const position = new THREE.Vector3()
      const head = { parent: null, updateWorldMatrix() {}, matrixWorld: new THREE.Matrix4().makeTranslation(0, headY, 0) } as unknown as THREE.Object3D
      return { group: { position } as THREE.Object3D, combatPosition: position, isMounted: false, headHitNode: head }
    }
    const short = body(1.5), rider = body(0.6)
    expect(isHeadshotContact(short, 1.62)).toBe(true)
    expect(isHeadshotContact(short, 1.35)).toBe(false)
    // Above a seated rider's skull is empty air, not a head.
    expect(isHeadshotContact(rider, 0.7)).toBe(true)
    expect(isHeadshotContact(rider, 1.6)).toBe(false)
    // The body box ends at the skull top: a 2 m hero's head is hit, the air over a rider is not.
    const hero = body(1.8), contact = { kind: 'body', time: 0 } as const
    const shotAt = (y: number) => [new THREE.Vector3(-2, y, 0), new THREE.Vector3(2, y, 0)] as const
    expect(traceCombatSegment(hero, ...shotAt(1.95), { ...contact })).toBe(true)
    expect(traceCombatSegment(rider, ...shotAt(1.2), { ...contact })).toBe(false)
    expect(traceCombatSegment(rider, ...shotAt(0.5), { ...contact })).toBe(true)
  })

  it('protects the player mount from NPC projectiles without protecting a rider body hit', () => {
    const { stream } = eventHarness(), player = mockPlayer(), armor = new MountArmor('SNOW_LEOPARD')
    const mount = { armor, currentHp: 500, maxHp: 500, dead: false,
      displayName: '重甲雪豹', group: { uuid: 'leopard-target' },
      takeDamage(this: { currentHp: number; dead: boolean }, amount: number) { this.currentHp -= amount; return true },
    } as unknown as Mount
    player.currentMount = mount
    const context = sourceContext(stream, { method: 'projectile', weaponId: 'bow_t5', contact: { kind: 'mount', mount, time: 0 } })
    expect(damagePlayer(player, 90, { setFill: vi.fn() }, null, context)).toMatchObject({ appliedDamage: 0, blockedImpact: 1, isMountHit: true })
    expect(armor.remaining).toBe(49)
    expect(damagePlayer(player, 90, { setFill: vi.fn() }, null, { ...context, contact: { kind: 'body', time: 0 } })).toMatchObject({ appliedDamage: 90, blockedImpact: 0, isMountHit: false })
    // A head-band arrow doubles on the player exactly as on an NPC.
    expect(damagePlayer(player, 40, { setFill: vi.fn() }, null, { ...context, contact: { kind: 'body', time: 0, headshot: true } })).toMatchObject({ appliedDamage: 80, isMountHit: false })
    expect(armor.remaining).toBe(49)
    expect(mount.currentHp).toBe(500)
  })

  it('emits structure damage and destruction exactly once using applied damage', () => {
    const { events, stream } = eventHarness()
    const gate = new DamageableObstacle({
      kind: 'gate',
      maxHp: 5,
      root: { uuid: 'gate', parent: null, visible: true, removeFromParent: vi.fn() } as unknown as THREE.Object3D,
      ownerFaction: 'roman',
    })
    const context = sourceContext(stream, { method: 'siege' })

    const first = damageObstacle(gate, 50, context)

    expect(first.appliedDamage).toBe(5)
    expect(first.destroyed).toBe(true)
    expect(events.map(event => event.type)).toEqual([
      'structure_damaged',
      'structure_destroyed',
    ])
    expect(events[0]).toMatchObject({
      requestedDamage: 50,
      appliedDamage: 5,
      target: { structureKind: 'gate' },
    })

    damageObstacle(gate, 50, context)
    expect(events).toHaveLength(2)
  })

  it('routes T5 shield impact and seventh-axe break overflow only at an authoritative contact', () => {
    const { events, stream } = eventHarness(), shield = new ShieldState()
    shield.equip('commander_shield_t5')
    const npc = mockNpc({ hp: 200, shield }), initial = shield.shieldImpactRemaining
    // Only the visibility scalar is needed; no scene or collision geometry is created.
    const pivot: Pick<THREE.Object3D, 'visible'> = { visible: true }
    npc.shieldCollider = new ShieldCollider(pivot as THREE.Object3D, shield)
    const contact = sourceContext(stream, { weaponId: 'axe_t5', contact: { kind: 'shield', time: 0 } })
    expect(initial).toBe(96)
    for (let hit = 0; hit < 6; hit++) {
      expect(damageNpc(npc, 50, contact)).toMatchObject({ appliedDamage: 0, blockedImpact: 15 })
    }
    expect(shield.shieldImpactRemaining).toBe(6)
    expect(shield.active).toBe(true)
    expect(pivot.visible).toBe(true)
    expect(damageNpc(npc, 50, contact)).toMatchObject({ appliedDamage: 30, blockedImpact: 6 })
    expect(shield.shieldBroken).toBe(true)
    expect(pivot.visible).toBe(false)
    expect(events.filter(event => event.type === 'hit_blocked')).toHaveLength(7)
    expect(npc.hp).toBe(170)
    expect(damageNpc(npc, 50, contact)).toMatchObject({ appliedDamage: 50, blockedImpact: 0 })
    shield.reset(); npc.shieldCollider.refreshVisibility()
    expect(shield.shieldImpactRemaining).toBe(initial)
    expect(pivot.visible).toBe(true)
  })

})

/** Plain runtime ports; no actor constructor, model, scene, skeleton or mixer. */
interface TownFistEntry {
  melee(): void
  hitFieldNpc: (target: NPC, damage: number, method: 'melee') => void
  hitResident: (target: NPC, damage: number, method: 'melee') => void
  hitBattlefieldMount: (target: Mount, damage: number, method: 'melee') => void
  skills: SkillManager
  profile: ReturnType<typeof createCareerProfile>
}

it('Career melee → NPC 傷害 → CombatEvent → 單挑統計、軍功與徒手 XP，四拳各計一次且不套用舊長槍', () => {
  const target = mockNpc({ id: 'boxing-target', hp: 20, position: new THREE.Vector3(0, 0, 1) })
  Object.setPrototypeOf(target, NPC.prototype)
  Object.assign(target, { equipmentVisualLOD: { currentLevel: 0 }, retaliateAgainstPlayer() {} })
  const player = Object.assign(Object.create(Player.prototype), {
    group: { position: new THREE.Vector3(), matrixWorld: new THREE.Matrix4(), updateWorldMatrix() {} },
    isDead: false, spectatorOnly: false, visualFaction: 'roman', currentMount: null, isMounted: false, shieldBash: new ShieldBashState(),
    pendingFistStrikes: punchEventsBetween(0, 1.6, false).map(() => ({
      from: new THREE.Vector3(0, 1, .4), to: new THREE.Vector3(0, 1, .85),
    })),
  }) as Player
  const profile = createCareerProfile('roman')
  Object.assign(profile.inventory!.quantities, Object.fromEntries(['steel_lance'].map(id => [id, 1]))); profile.ownedWeapons = ['steel_lance'];
  profile.equipment = { melee: 'steel_lance' }
  profile.activeMission = createCareerDuelMission(profile, 'roman_archer', 1, 'boxing-target', 'captain', 'boxing-chain')!
  profile.activeMission.phase = 'ENGAGING'
  const inventory = new TownEquipment(() => profile, () => true)
  inventory.sheathAll()
  const { stream, events } = eventHarness()
  const tracker = new BattleStatsTracker(stream)
  onTestFinished(() => tracker.dispose())
  const town = Object.assign(Object.create(TownScene.prototype) as TownFistEntry, {
    profile, inventory, player, skills: new SkillManager(), residents: [], mounts: [], combatMounts: [],
    world: { obstacles: [] }, event: { hostile: false }, defense: { active: false },
    mission: { events: stream, isRetirementEvacuating: () => false }, runtimeCombatActors: () => [target],
    isProtectedTownAlly: () => false, squadRefitSafety: { note() {} },
    careerSkillSave: new CareerSkillSaveScheduler({ save: () => true, timers: { set: () => 0, clear() {} } }), damageNumbers: { spawn() {} }, showCombatTarget() {},
  })
  town.melee(); town.melee()
  expect(target.hp).toBe(0)
  const damages = events.filter(event => event.type === 'damage_applied')
  expect(damages).toHaveLength(4)
  expect(damages.every(event => event.requestedDamage === 5 && event.appliedDamage === 5
    && event.weaponId === 'unarmed' && event.attackSource === 'unarmed')).toBe(true)
  expect(events.filter(event => event.type === 'actor_killed')).toHaveLength(1)
  expect(town.skills.skillState.unarmed.xp).toBe(40)
  expect(town.skills.skillState.oneHanded.xp).toBe(0)
  expect(town.skills.skillState.twoHanded.xp).toBe(0)
  expect(town.skills.skillState.mountedImpact.xp).toBe(0)
  const snapshot = tracker.snapshot([], player)
  expect(snapshot.player).toMatchObject({ damageDealt: 20, kills: 1 })
  const claimed = claimCareerMission(town.profile, 'boxing-chain', 'victory', snapshot.player)
  expect(claimed.meritAwarded).toBe(9)
  expect(claimed.profile.totalMerit).toBe(9)
})

/** Where the fist pursuit asked locomotion to move this frame; `maxDistance` is its straight-line stop cap. */
interface MoveIntent { direction: THREE.Vector3; maxDistance: number }

/** A plain NPC state on the real prototype at the origin, on foot, with no fall pending. Facing, foot physics and
 * stepping are the locomotion boundary: the step only records its intent. No model, rig, mixer or scene. */
function unarmedNpc(state: Record<string, unknown> = {}) {
  const moves: MoveIntent[] = []
  const npc = Object.assign(Object.create(NPC.prototype), {
    group: { position: new THREE.Vector3() }, mount: null, rig: {}, pendingFall: { active: false }, mountedOrbitActive: true,
    pursuitBlockedTargets: new PursuitBlockList<NPC>(),
    _faceDirection() {}, _updateFootPhysics() {},
    _navigationPath: { clear() {} }, _tmpMoveDir: new THREE.Vector3(), _tmpNavigationTarget: new THREE.Vector3(),
    _movementObstacleRadius: () => .4, _movementObstacleHeight: () => 1.8, _clearObstacleDetour() {}, _clearNavigationPath() {},
    _moveByDirection(direction: THREE.Vector3, _speed: number, _dt: number, _sprint: boolean, maxDistance: number) {
      moves.push({ direction: direction.clone(), maxDistance })
    },
    ...state,
  }) as NPC
  return { npc, moves }
}

/** Fist animation port: which combos were started or cancelled, and the strikes each frame samples. */
function fistAnimator(busy: boolean, frames: FistStrike[][] = []) {
  const animator = { busy, started: [] as string[], cancelled: 0,
    start(clip: string) { this.started.push(clip) }, cancel() { this.cancelled++ }, setLocomotion() {},
    update: () => ({ fists: frames.shift() ?? [] }) }
  return animator
}

const duelPlayer = (z: number) => ({ dead: false, targetable: true, isMounted: false,
  combatPosition: new THREE.Vector3(0, 0, z), group: { position: new THREE.Vector3(0, 0, z) } }) as Player
type UnarmedDuelEntry = { updateUnarmedDuel(dt: number, player: Player, obstacles: [], distance: number, hit: (damage: number, isPlayer: boolean) => void): void }

it('空手 Duel NPC 四連拳播放中玩家退出拳距：繼續逼近，不取消、不重啟連拳，也不重複傷害', () => {
  // The running combo still swings a jab that reaches z = 2.9: on a target 3 m away it must not land, since the
  // 0.8m fist reach is measured from this NPC, not from the target it chases.
  const animator = fistAnimator(true, [[{ from: new THREE.Vector3(0, 1, .7), to: new THREE.Vector3(0, 1, 2.9) }]])
  const hit = vi.fn()
  const { npc, moves } = unarmedNpc({ animator })
  const entry = npc as unknown as UnarmedDuelEntry
  const player = duelPlayer(3)
  entry.updateUnarmedDuel(.2, player, [], 0, hit)
  expect(moves).toHaveLength(1)
  expect(moves[0].direction.z).toBeGreaterThan(.99) // Toward the player while the combo is still playing.
  expect({ started: animator.started, cancelled: animator.cancelled }).toEqual({ started: [], cancelled: 0 })
  expect(hit).not.toHaveBeenCalled()
  // Inside punch range mid-combo, the NPC holds and the running combo is neither restarted nor stacked.
  player.combatPosition.set(0, 0, .5)
  entry.updateUnarmedDuel(.2, player, [], 0, hit)
  expect(moves).toHaveLength(1)
  expect(animator.started).toEqual([])
})

it('protects HR mounts from the real Town damage caller during defense preparation', () => {
    const targetMount = {
      id: 'personal-horse',
      dead: false,
      disposed: false,
      currentHp: 100,
      maxHp: 100,
      group: { position: new THREE.Vector3(0, 0, 0) },
    } as any

    const attackerNpc = {
      combatantId: 'attacker-1',
      combatOwnership: 'player-personal',
      faction: Faction.PLAYER,
      meleeWeaponId: 'sword_iron',
    } as any

    const mockTown = {
      retirementFinale: null,
      fourGateCombatHeld: false,
      isRetirementEvacuating: () => false,
      defense: { phase: 'PREPARING' },
      personalSquad: { mounts: [targetMount] },
      canHitTownMount: () => true,
    }

    // 1. During PREPARING phase, personalSquad mount is protected
    const hitBattlefieldMount = (TownScene.prototype as any).hitBattlefieldMount
    hitBattlefieldMount.call(mockTown, targetMount, 25, 'melee', attackerNpc, undefined)
    expect(targetMount.currentHp).toBe(100)

  })

it('scales combat damage by formation multiplier (testudo 0.7, circle 0.5) without reducing fall damage', () => {
  const seat = (kind: 'testudo' | 'circle' | 'wedge') => ({
    commandId: 1,
    kind,
    shieldPose: null,
    meleeOnly: false,
    rampart: false,
    sprint: false,
    contact: false,
    target: null,
    velocity: { x: 0, z: 0 },
  })
  const source: CombatDamageContext['source'] = {
    actorId: 'attacker',
    actorType: 'npc',
    allegiance: Faction.ENEMY,
    characterFaction: 'viking',
    isMounted: false,
  }
  const testudoNpc = mockNpc({ maxHp: 200 })
  testudoNpc.battleFormation = seat('testudo')
  expect(damageNpc(testudoNpc, 100, { source, method: 'melee' }).appliedDamage).toBeCloseTo(70)

  const circleNpc = mockNpc({ maxHp: 200 })
  circleNpc.battleFormation = seat('circle')
  expect(damageNpc(circleNpc, 100, { source, method: 'projectile' }).appliedDamage).toBeCloseTo(50)
  // Fall damage is never reduced by formation.
  expect(damageNpc(circleNpc, 40, { source, method: 'fall' }).appliedDamage).toBeCloseTo(40)

  const wedgeNpc = mockNpc({ maxHp: 200 })
  wedgeNpc.battleFormation = seat('wedge')
  expect(damageNpc(wedgeNpc, 100, { source, method: 'melee' }).appliedDamage).toBeCloseTo(100)
})
