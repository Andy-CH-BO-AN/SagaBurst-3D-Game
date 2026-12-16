import { Box3, Euler, Vector3, type AnimationAction, type AnimationClip, type AnimationMixer, type Group, type Object3D } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { careerCommanderLoadout } from '../../src/career/CareerCommanderEquipment'
import { Faction } from '../../src/combat/CombatFaction'
import { chooseReversibleWeaponMode } from '../../src/combat/ReversibleWeaponMode'
import { ShieldState } from '../../src/combat/ShieldBlocking'
import { PursuitBlockList } from '../../src/navigation/PursuitBlockList'
import type { OutpostLayeredNavigation } from '../../src/navigation/OutpostLayeredNavigation'
import { TownLayeredNavigation } from '../../src/navigation/TownLayeredNavigation'
import { Player } from '../../src/player/Player'
import { WEAPONS } from '../../src/rpg/WeaponDatabase'
import { CharacterCombatAnimator, meleeActionTimeScale } from '../../src/world/CharacterCombatAnimator'
import { type EquipmentPoseState } from '../../src/world/CharacterEquipmentPose'
import type { CharacterRig, HumanoidAnimationController, HumanoidAnimationPlayOptions, HumanoidAnimationState } from '../../src/world/CharacterVisuals'
import type { EquipmentGripFrames } from '../../src/world/EquipmentAttachmentContract'
import { DamageableObstacle } from '../../src/world/DamageableObstacle'
import { MixerController } from '../../src/world/HumanoidAssetRegistry'
import { AIState, AIType, NPC } from '../../src/world/NPC'
import { RampartDuty } from '../../src/battle/RampartDuty'
import { axeRecoveryWeight } from '../../src/world/SwordAttachmentContract'
import type { ObstacleData } from '../../src/world/Terrain'

/** Clip and update requests the animator made to its external animation boundary. */
interface AnimationRecord {
  lastPlay?: { clip: HumanoidAnimationState } & HumanoidAnimationPlayOptions
  readonly updates: { dt: number; cameraDistance?: number }[]
  seeks: number
}

/** Real animator constructor; only the clip/pose controller and attachment markers are doubled. */
function combatAnimator(getMeleeTiming?: HumanoidAnimationController['getMeleeTiming'], weapon: 'lance' | 'axe' = 'lance') {
  const state: Partial<EquipmentPoseState> = {}
  const attachment: Record<string, unknown> = weapon === 'lance'
    ? { equipmentAttachmentOwned: 'lance' }
    : { swordAttachmentOwned: true, meleeAnimationKind: 'axe' }
  const meleePivot = { visible: true, userData: attachment, position: new Vector3(), rotation: new Euler() }
  const bowPivot = { visible: false, userData: {}, position: new Vector3(), rotation: new Euler() }
  const record: AnimationRecord = { updates: [], seeks: 0 }
  const animation = {
    setEquipmentState: (update: Partial<EquipmentPoseState>) => Object.assign(state, update),
    play: (clip, options) => { record.lastPlay = { clip, ...options }; return true },
    seek: () => { record.seeks++; return true },
    has: () => true,
    setBowLocomotion: () => {},
    update: (dt, cameraDistance) => { record.updates.push({ dt, cameraDistance }) },
    getDuration: () => undefined, stop: () => {},
    getMeleeTiming,
  } satisfies HumanoidAnimationController
  // Imported-rig path only: no bones, mixer or Object3D. Grip frames mark
  // equipment-owned hand poses, so procedural arm rotation is never reached.
  const rig: Pick<CharacterRig, 'animation' | 'equipmentGripFrames'> & { right: { handSocket: Pick<Object3D, 'userData'> } } = {
    animation, equipmentGripFrames: {} as EquipmentGripFrames, right: { handSocket: { userData: {} } },
  }
  const animator = new CharacterCombatAnimator(rig as unknown as CharacterRig, meleePivot as unknown as Group, bowPivot as unknown as Group)
  return { animator, animation: record, state, attachment, meleePivot }
}


function trimmedAxeAnimator(attackFadeInSeconds?: number) {
  // Exercise the real registry conversion with data only: no clips or mixers.
  const controller = new MixerController([], [], [], [{
    clip: 'axeAttack2H', source: 'Meshy', sourceClip: 'axeAttack2H', loop: false,
    duration: .48, meleeCycleSeconds: .48, attackFadeInSeconds,
    events: { activeStart: .12, hit: .18, activeEnd: .24, actionComplete: .48 },
  }])
  return { controller, ...combatAnimator(state => controller.getMeleeTiming(state), 'axe') }
}

describe('Combat animator imported melee clock', () => {
  it('finishes an unseen change of action only for whoever reads the pose, or once the body is seen', () => {
    const clips = ['swordSlash', 'axeAttack1H', 'bowRelease'].map(name => ({ name, duration: 1, tracks: [] }) as unknown as AnimationClip)
    const mixer = {
      getRoot: () => ({ traverse() {} }), update() {},
      clipAction: (clip: AnimationClip) => {
        const action: Record<string, unknown> = { timeScale: 1, getClip: () => clip, isScheduled: () => false, stop() {} }
        for (const step of ['reset', 'setLoop', 'fadeIn', 'fadeOut', 'play', 'setEffectiveWeight']) action[step] = () => action
        return action as unknown as AnimationAction
      },
    } as unknown as AnimationMixer
    const controller = new MixerController([mixer], [clips])
    let dressed = 0
    controller.equipmentLayers = [{ apply: () => { dressed++ }, restore() {}, stop() {} }] as unknown as MixerController['equipmentLayers']
    controller.play('swordSlash')
    controller.setUnseen(true)
    const before = dressed
    controller.play('axeAttack1H', { loop: false })
    controller.play('swordSlash', { loop: false })
    expect([dressed, controller.owesPose]).toEqual([before, true])
    controller.settleOwedPose()
    controller.settleOwedPose()
    expect([dressed, controller.owesPose]).toEqual([before + 1, false])
    controller.play('bowRelease', { loop: false })
    controller.setUnseen(false)
    expect([dressed, controller.owesPose]).toEqual([before + 2, false])
  })

  it('leaves an unseen swing alone only until just before it may hit, then until it ends', () => {
    const { animator } = trimmedAxeAnimator(.06)
    expect(animator.quietSwingSeconds).toBe(0)
    animator.start('axeAttack2H')
    expect(animator.quietSwingSeconds).toBeCloseTo(.12)
    animator.update(.1, 100)
    expect(animator.quietSwingSeconds).toBeCloseTo(.02)
    animator.update(.05, 100)
    expect(animator.quietSwingSeconds).toBe(0)
    animator.update(.13, 100)
    expect([animator.swingHasLanded, animator.quietSwingSeconds]).toEqual([true, expect.closeTo(.2)])
  })

  it('keeps the weapon cycle and emits one hit when a fast distant swing crosses contact and completion together', () => {
    const { animator, animation, controller } = trimmedAxeAnimator(.06)
    // The recovery clock remains clamped when one update skips its entire window.
    expect(axeRecoveryWeight('axeAttack2H', .42, true)).toBe(0)
    expect(axeRecoveryWeight('axeAttack2H', .45, true)).toBeCloseTo(.5)
    expect(axeRecoveryWeight('axeAttack2H', 2, true)).toBe(1)
    expect(axeRecoveryWeight('axeAttack2H', 2)).toBe(0)
    expect(axeRecoveryWeight('axeAttack1H', 2, true)).toBe(0)
    expect(controller.getMeleeTiming('axeAttack2H')).toEqual({
      duration: .48, activeStart: .12, hit: .18, activeEnd: .24, clipTimeScale: 1, attackFadeInSeconds: .06,
    })
    // A .54s weapon cycle at 2.25x hero speed must finish in .24s, not .48s.
    const timeScale = meleeActionTimeScale('axeAttack2H', WEAPONS.axe_t5, 2.25)
    expect(timeScale).toBe(2)
    expect(animator.start('axeAttack2H', timeScale)).toBe(true)
    expect(animation.lastPlay).toEqual({ clip: 'axeAttack2H', fadeSeconds: .03, loop: false, timeScale: 2 })
    expect(animator.update(.059, 100).hitActiveStarted).toBe(false)
    expect(animator.meleeHitActive).toBe(false)
    // Source .175s is active, but must not use the legacy .17s fallback hit.
    expect(animator.update(.0285, 100).hitActiveStarted).toBe(false)
    expect(animator.meleeHitActive).toBe(true)
    expect(animator.busy).toBe(true)
    expect(animator.update(.1525, 100)).toEqual({
      hitActiveStarted: true, projectileRelease: false, actionCompleted: true, fists: [],
    })
    expect(animation.updates).toContainEqual({ dt: .1525, cameraDistance: 0 })
    expect(animator.busy).toBe(false)
    expect(animator.meleeHitActive).toBe(false)
    expect(animator.update(1, 100)).toEqual({
      hitActiveStarted: false, projectileRelease: false, actionCompleted: false, fists: [],
    })
  })
})



interface SelectionTarget { position: Vector3; isDead: boolean; isPlayer: boolean; npc?: NPC }

interface SelectionActor {
  characterFaction: NPC['characterFaction']
  faction: Faction
  specialCombatProfile?: 'maki-ranger'
  holdsRampartFirePosition: boolean
  /** NPC.targetsPlayer: an enemy targets the Player; a Town actor without a combat owner does not. */
  targetsPlayer: boolean
  holdsRampartPosition?: boolean
  _activeNavigationWorld?: { townNav?: TownLayeredNavigation; outpostNav?: Pick<OutpostLayeredNavigation, 'getNavLayer'> }
  combatPosition: Vector3
  rangedWeaponId: string
  meleeWeaponId: string | null
  meleeAttackRadius: number
  shieldId: string | null
  readonly hasActiveShield: boolean
  readonly hasActiveRangedWeapon: boolean
  readonly rangedProjectileSpeed: number
  assignedSiegeObstacle: ObstacleData | null
  _tmpRangedOrigin: Vector3
  _tmpRangedLosTarget: Vector3
  _tmpRangedArcPrevious: Vector3
  _tmpRangedArcPoint: Vector3
  shield: ShieldState
  shieldPivot: { visible: boolean }
  shieldCollider: { refreshVisibility(): void }
  tacticalOrder: string
  mount?: { flight: object } | null
  eaglePilot?: { canUseMelee: boolean }
  arrows: number
  rangedActive: boolean
  maxRangedAttackDistance: number
  bowArrowReleased: boolean
  animator: { busy: boolean; cancel(): void; setEquipment(...args: unknown[]): void; setShieldRaised(raised: boolean): void }
  bowVisual: { hideArrow(): void }
  swordPivot: { visible: boolean }
  bowPivot: { visible: boolean }
  attackTimer: number
  attackHitProcessed: boolean
  meleeApproachLimit: number
  meleeApproachTarget: object | null
  pendingLanceChargeSpeed: number
  state: AIState
  _cancelEquipmentCombatState(): void
  _restoreCombatReadyRangedVisual(): void
  _switchToMelee(cancelAnimation?: boolean): void
  _refreshActiveShield(): void
  _isRangedMeleeThreat(position: Vector3): boolean
  _usesReversibleRangedSwitch(): boolean
  _findRangedTrajectoryBlocker(target: Vector3, obstacles: ObstacleData[]): ObstacleData | null
  _traceRangedTrajectoryBlocker(target: Vector3, obstacles: ObstacleData[]): ObstacleData | null
  _isAttackableObstacle(obstacle: ObstacleData | null): boolean
  _isRampartMeleeThreat(position: Vector3): boolean
}
interface SelectionMethods extends Pick<SelectionActor, '_cancelEquipmentCombatState' | '_switchToMelee' | '_isRampartMeleeThreat' | '_isRangedMeleeThreat' | '_refreshActiveShield' | '_usesReversibleRangedSwitch' | '_restoreCombatReadyRangedVisual' | '_findRangedTrajectoryBlocker' | '_traceRangedTrajectoryBlocker' | '_isAttackableObstacle'> {
  _selectRangedMeleeMode(this: SelectionActor, target: SelectionTarget | null,
    player: Player, nearby: readonly NPC[], obstacles: ObstacleData[]): void
}
// The existing decision entry needs state and narrow animation/visibility boundaries only.
// Its production cancellation and mode-switch methods run without constructing an actor.
const methods = NPC.prototype as unknown as SelectionMethods
function selection(overrides: Partial<SelectionActor> = {}) {
  const actor = {
    characterFaction: 'roman', faction: Faction.ENEMY, targetsPlayer: true, holdsRampartFirePosition: false, combatPosition: new Vector3(), rangedWeaponId: 'recurve_longbow',
    meleeWeaponId: 'steel_sword', meleeAttackRadius: 1.8, shieldId: null, shieldPivot: { visible: false }, tacticalOrder: 'attack',
    shieldCollider: { refreshVisibility() { actor.shieldPivot.visible = actor.hasActiveShield && !actor.shield.shieldBroken } },
    assignedSiegeObstacle: null, _isAttackableObstacle: methods._isAttackableObstacle,
    _tmpRangedOrigin: new Vector3(), _tmpRangedLosTarget: new Vector3(),
    _tmpRangedArcPrevious: new Vector3(), _tmpRangedArcPoint: new Vector3(),
    _rangedPathBounds: new Box3(), _rangedPathObstacles: [], _traceRangedTrajectoryBlocker: methods._traceRangedTrajectoryBlocker,
    arrows: 12, rangedActive: true, maxRangedAttackDistance: 30,
    bowArrowReleased: false, animator: { busy: false, cancel: vi.fn(), setEquipment: vi.fn(), setShieldRaised: vi.fn() }, bowVisual: { hideArrow: vi.fn() },
    swordPivot: { visible: false }, bowPivot: { visible: true }, attackTimer: 2,
    attackHitProcessed: true, meleeApproachLimit: 3, meleeApproachTarget: {}, pendingLanceChargeSpeed: 15,
    state: AIState.ATTACK, _cancelEquipmentCombatState: methods._cancelEquipmentCombatState,
    _switchToMelee: methods._switchToMelee, _restoreCombatReadyRangedVisual: methods._restoreCombatReadyRangedVisual,
    _refreshActiveShield: methods._refreshActiveShield, _isRangedMeleeThreat: methods._isRangedMeleeThreat,
    _usesReversibleRangedSwitch: methods._usesReversibleRangedSwitch,
    _isRampartMeleeThreat: methods._isRampartMeleeThreat,
    _findRangedTrajectoryBlocker: vi.fn(() => null), ...overrides,
  } as SelectionActor
  Object.defineProperties(actor, {
    hasActiveShield: Object.getOwnPropertyDescriptor(NPC.prototype, 'hasActiveShield')!,
    hasActiveRangedWeapon: Object.getOwnPropertyDescriptor(NPC.prototype, 'hasActiveRangedWeapon')!,
    rangedProjectileSpeed: Object.getOwnPropertyDescriptor(NPC.prototype, 'rangedProjectileSpeed')!,
  })
  actor.shield = new ShieldState(() => actor.hasActiveShield)
  actor.shield.equip(actor.shieldId)
  const targetPosition = new Vector3(0, 0, 20)
  const target: SelectionTarget = { position: targetPosition, isDead: false, isPlayer: false,
    npc: { faction: Faction.PLAYER, dead: false, combatPosition: targetPosition } as NPC }
  const player = { faction: Faction.PLAYER, dead: true, combatPosition: new Vector3(0, 0, 100) }
  const select = (nearby: readonly NPC[] = [], selected: SelectionTarget | null = target, obstacles: ObstacleData[] = []) =>
    methods._selectRangedMeleeMode.call(actor, selected, player as Player, nearby, obstacles)
  return { actor, target, player, select }
}


describe('Reversible NPC weapon choice', () => {
  it('keeps the active weapon inside the 6-9 m hysteresis band and re-equips ranged only for a live target in bow range', () => {
    const mode = (rangedActive: boolean, threat: number, target: number | null = 20, arrows = 12) =>
      chooseReversibleWeaponMode(arrows, rangedActive, threat ** 2, target === null ? null : target ** 2, 30)
    // Shooting continues until a threat closes to 6 m.
    expect(mode(true, Infinity)).toBe('ranged')
    expect(mode(true, 6.01)).toBe('ranged')
    expect(mode(true, 6)).toBe('melee')
    // Melee holds through 8.99 m and re-equips the bow from 9 m.
    expect(mode(false, 7)).toBe('melee')
    expect(mode(false, 8.99)).toBe('melee')
    expect(mode(false, 9)).toBe('ranged')
    expect(mode(false, Infinity, 30)).toBe('ranged')
    expect(mode(false, Infinity, 30.01)).toBe('melee')
    expect(mode(false, Infinity, null)).toBe('melee')
    // An empty quiver never keeps or re-equips the bow.
    expect(mode(true, Infinity, 20, 0)).toBe('melee')
    expect(mode(false, Infinity, 20, 0)).toBe('melee')
  })

  it('applies the chosen mode to a shielded Commander, keeps ammunition and shield damage, and skips the threat scan without ammunition', () => {
    const loadout = careerCommanderLoadout('viking')
    const h = selection({ shieldId: loadout.shieldId, meleeWeaponId: loadout.meleeWeaponId,
      rangedWeaponId: loadout.rangedWeaponId!, tacticalOrder: 'defend' })
    const pivots = () => [h.actor.swordPivot.visible, h.actor.bowPivot.visible, h.actor.shieldPivot.visible]
    expect(h.actor.shield.absorb(20, 2)).toEqual({ damage: 20, blockedImpact: 0 })
    const hostile = { faction: Faction.PLAYER, dead: false, combatPosition: new Vector3(0, 0, 4) } as NPC
    h.select([hostile])
    expect(h.actor).toMatchObject({ rangedActive: false, arrows: 12, state: AIState.CHASE, attackTimer: 0, attackHitProcessed: false,
      bowArrowReleased: false, pendingLanceChargeSpeed: 0, meleeApproachLimit: Infinity, meleeApproachTarget: null })
    expect(pivots()).toEqual([true, false, true])
    expect(h.actor.shield.shieldRaised).toBe(true)
    expect(h.actor.animator.cancel).toHaveBeenCalled()
    expect(h.actor.bowVisual.hideArrow).toHaveBeenCalledOnce()
    expect(h.actor.shield.absorb(20, 2).blockedImpact).toBe(2)
    const damaged = h.actor.shield.shieldImpactRemaining
    hostile.combatPosition.z = 12
    h.select([hostile])
    expect(h.actor.hasActiveRangedWeapon).toBe(true)
    expect(pivots()).toEqual([false, true, false])
    expect(h.actor.shield.shieldRaised).toBe(false)
    hostile.combatPosition.z = 4
    h.select([hostile])
    expect(h.actor.shield.active).toBe(true)
    expect(h.actor.shield.shieldImpactRemaining).toBe(damaged)
    expect(h.actor.arrows).toBe(12)
    // Melee with an empty quiver returns before iterating its neighborhood.
    h.actor.arrows = 0
    hostile.combatPosition.z = 12
    const nearby = [hostile]
    const iterate = vi.spyOn(nearby, Symbol.iterator)
    h.select(nearby)
    expect(h.actor.rangedActive).toBe(false)
    expect(iterate).not.toHaveBeenCalled()
  })

  it('ignores peaceful, dead and below-rampart threats until a live hostile reaches the deck', () => {
    const townNav = new TownLayeredNavigation({
      decks: [{ id: 'test-deck', gateId: 'north', box: new Box3(),
        surface: { startX: 0, startZ: 0, startY: 6, topY: 6, dirX: 0, dirZ: 1, length: 30, landing: 0, halfWidth: 2, mounted: true } }],
      ramps: [], corners: [], lengths: [], perimeter: 0, wallSpans: [],
    })
    // A Town defender with the (non-hostile) commander standing beside him on the deck keeps his bow.
    const town = selection({ faction: Faction.TOWN, targetsPlayer: false, holdsRampartFirePosition: true,
      combatPosition: new Vector3(0, 6, 0), _activeNavigationWorld: { townNav } })
    town.player.dead = false
    town.player.combatPosition.set(0, 6, 1)
    town.select()
    expect(town.actor.rangedActive).toBe(true)
    const h = selection({ specialCombatProfile: 'maki-ranger', holdsRampartFirePosition: true,
      combatPosition: new Vector3(0, 6, 0), _activeNavigationWorld: { townNav } })
    h.target.position.set(0, 0, 5)
    h.player.dead = false
    h.player.combatPosition.set(0, 0, 2)
    h.select([
      { faction: Faction.ENEMY, dead: false, combatPosition: new Vector3(0, 6, 1) },
      { faction: Faction.PLAYER, dead: true, combatPosition: new Vector3(0, 6, 1) },
      { faction: Faction.PLAYER, dead: false, combatPosition: new Vector3(0, 0, 1) },
    ] as NPC[])
    expect(h.actor.rangedActive).toBe(true)
    expect(h.actor.animator.cancel).not.toHaveBeenCalled()
    h.target.position.y = 6
    h.select()
    expect(h.actor.rangedActive).toBe(false)
    expect(h.actor.arrows).toBe(12)
  })

  it('keeps a player-commanded wall defender shooting a visible hostile beyond a closer enemy below', () => {
    const h = selection({ tacticalOrder: 'defend', combatPosition: new Vector3(0, 5, 0), targetsPlayer: false,
      _activeNavigationWorld: { outpostNav: { getNavLayer: () => 'rampart_left' } },
      _findRangedTrajectoryBlocker: methods._findRangedTrajectoryBlocker })
    h.target.position.set(0, 0, 0)
    const below = h.target.npc!
    const shootable = { faction: Faction.PLAYER, dead: false, combatPosition: new Vector3(0, 5, 18) } as NPC
    // NPC's own getters feed RampartDuty (the policy is tested below); other wall-state fields are plain data.
    const actor = Object.assign(h.actor, {
      aiType: AIType.RANGED, isMounted: false, mount: null, isTownRampartGarrisonActive: false, holdsRampartPosition: false,
      rampartDuty: new RampartDuty(), holdsRampartFirePosition: false, targetsPlayer: false, missionCombatTarget: undefined, _cachedTargetIsPlayer: false,
      _pursuitTargetAllowed: NPC.prototype['_pursuitTargetAllowed'], pursuitBlockedTargets: new PursuitBlockList<NPC>(),
      _cachedTargetNpc: below, _rangedTargetCandidates: [] as NPC[],
      _rangedTargetEligible: [] as NPC[], _rangedTargetEligibleDistSq: [] as number[], _rangedTargetEligibleOrder: [] as number[],
      _clearObstacleDetour() {}, _clearNavigationPath() {}, _clearSiegeFallback() {},
    })
    const targeting = NPC.prototype as unknown as {
      _findTarget(this: typeof actor, player: Player, npcs: NPC[]): SelectionTarget | null
      _trySwitchToVisibleRangedTarget(this: typeof actor, player: Player, npcs: NPC[], grid: null, obstacles: ObstacleData[]): boolean
      _isTargetInDefendRange(this: typeof actor, position: Vector3): boolean
    }
    const player = h.player as Player
    const wallState = (name: 'standsOnOutpostRampart' | 'holdsRampartFirePosition') => Reflect.get(NPC.prototype, name, actor) as boolean
    expect(wallState('standsOnOutpostRampart')).toBe(true)
    Object.assign(actor, { standsOnOutpostRampart: true })
    actor.holdsRampartFirePosition = wallState('holdsRampartFirePosition')
    expect(actor.holdsRampartFirePosition).toBe(true)
    // The nearest hostile is the one below, yet it is outside bow reach; the visible one is chosen instead.
    expect(targeting._findTarget.call(actor, player, [below, shootable])?.npc).toBe(below)
    expect(targeting._isTargetInDefendRange.call(actor, below.combatPosition)).toBe(false)
    expect(targeting._trySwitchToVisibleRangedTarget.call(actor, player, [below, shootable], null, [])).toBe(true)
    expect(actor._cachedTargetNpc).toBe(shootable)
    // The target already held is not a replacement candidate, and the one below is still out of reach.
    expect(targeting._trySwitchToVisibleRangedTarget.call(actor, player, [below, shootable], null, [])).toBe(false)
    expect(targeting._isTargetInDefendRange.call(actor, shootable.combatPosition)).toBe(true)
    h.select([below], { position: shootable.combatPosition, isDead: false, isPlayer: false, npc: shootable })
    expect(actor.rangedActive).toBe(true)
    expect(actor.arrows).toBe(12)
    actor.tacticalOrder = 'attack'
    expect(wallState('holdsRampartFirePosition')).toBe(false)
    actor.tacticalOrder = 'defend'
    actor.aiType = AIType.MELEE
    expect(wallState('holdsRampartFirePosition')).toBe(false)
    actor.aiType = AIType.RANGED
    actor._activeNavigationWorld = { outpostNav: { getNavLayer: () => 'ground' } }
    expect(wallState('standsOnOutpostRampart')).toBe(false)
  })

  it('resumes shooting its assigned siege target after a hostile retreats without allowing unrelated blockers', () => {
    const h = selection({ shieldId: 'scutum_t2', _findRangedTrajectoryBlocker: methods._findRangedTrajectoryBlocker })
    // Plain lifecycle boundary only: no scene, render objects or obstacle builder.
    const root: Pick<Object3D, 'parent'> = { parent: null }
    const gate: ObstacleData = { box: new Box3(new Vector3(-1, -1, 3), new Vector3(1, 3, 5)), isBarricade: true,
      damageable: new DamageableObstacle({ kind: 'gate', maxHp: 100, root: root as Object3D }) }
    const target = { position: gate.box.getCenter(new Vector3()), isDead: gate.damageable!.destroyed, isPlayer: false }
    h.actor.assignedSiegeObstacle = gate
    expect(h.actor._findRangedTrajectoryBlocker(target.position, [gate])).toBe(gate)
    h.select([], target, [gate])
    expect(h.actor.hasActiveRangedWeapon).toBe(true)
    expect(h.actor.shield.active).toBe(false)
    expect([h.actor.swordPivot.visible, h.actor.bowPivot.visible]).toEqual([false, true])
    expect(h.actor.arrows).toBe(12)
    expect(h.actor.animator.cancel).not.toHaveBeenCalled()
    // A real close enemy behind the closed gate intentionally still triggers melee readiness.
    const hostile = { faction: Faction.PLAYER, dead: false, combatPosition: new Vector3(0, 0, 5.5) } as NPC
    h.select([hostile], target, [gate])
    expect(h.actor.hasActiveRangedWeapon).toBe(false)
    expect(h.actor.shield.active).toBe(true)
    hostile.combatPosition.z = 12
    const wall: ObstacleData = { box: new Box3(new Vector3(-1, -1, 1), new Vector3(1, 3, 2)), isBarricade: true,
      damageable: new DamageableObstacle({ kind: 'palisade', maxHp: 100, root: root as Object3D }) }
    expect(h.actor._findRangedTrajectoryBlocker(target.position, [wall, gate])).toBe(wall)
    h.select([hostile], target, [wall, gate])
    expect(h.actor.hasActiveRangedWeapon).toBe(false)
    h.actor.assignedSiegeObstacle = null
    h.select([hostile], target, [gate])
    expect(h.actor.hasActiveRangedWeapon).toBe(false)
    h.actor.assignedSiegeObstacle = gate
    h.select([hostile], target, [gate])
    expect(h.actor.hasActiveRangedWeapon).toBe(true)
    expect(h.actor.shield.active).toBe(false)
    expect(h.actor.arrows).toBe(12)
  })

})

