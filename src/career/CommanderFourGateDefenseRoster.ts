import type { HeroAssetId } from '../world/HeroAssetCatalog'
import type { NpcSpawnSpec } from '../battle/BattleSpawner'
import { HEAVY_T4_HERO, resolveT4UnitLoadout, T4_UNIT_PROFILES } from '../battle/T4HeroCatalog'
import { UNIT_PRESETS, type UnitPresetId } from '../battle/UnitPresetCatalog'
import { TOWN_PLAYABLE_WORLD_BOUND } from '../town/TownBounds'
import { TOWN_CENTER, TOWN_CITY, TOWN_GATES, townGatePoint, type TownGateId } from '../town/TownLayout'
import type { CharacterFaction } from '../world/CharacterVisuals'
import { AIType, Faction } from '../world/NPC'
import { TOWN_SOUTH_GATE_SIEGE_LANES, townSiegeHeroInfantry, townSiegeRampId, townSiegeWorldEdgeInset, type TownSiegeCrewSlot, type TownSiegeLane } from './TownFourGateSiegePolicy'
import type { TownSiegeRampId } from '../campaign/MobileSiegeRampPolicy'
import type { SquadId } from '../battle/CommandTarget'
import { TOWN_AUTONOMOUS_GUARD_IDS } from '../town/TownNativeGuardIdentity'
import { isCivilian, townRosterIdentity, type TownActorSpec } from '../town/TownRules'
import type { OfficialCommandSquad } from './CareerCommandAuthority'
import { commanderGateDefenseSlots } from './CommanderTownRoster'

export const COMMANDER_FOUR_GATE_DEFENSE_ID = 'commander-four-gate-defense'
/** 7: the single south-gate assault (four vehicles, ramp testudos, gate testudos, archers, heavy cavalry
 * with their T3 cavalry, eagle archers). */
export const COMMANDER_FOUR_GATE_DEFENSE_ENEMY_ROSTER_VERSION = 7 as const
export type CommanderEnemyRosterVersion = typeof COMMANDER_FOUR_GATE_DEFENSE_ENEMY_ROSTER_VERSION
/** 8: every gate squad defends the south gate (wall testudos, archers, barricade testudo, ranged arc),
 * with a reserve of archers on the north wall. */
export const COMMANDER_FOUR_GATE_DEFENDER_ROSTER_VERSION = 8 as const
export const FOUR_GATE_SQUAD_SIZE = 50
export const FOUR_GATE_RESERVE_SQUAD = 10
/** The only gate under attack; the other three stay shut and are never assaulted. */
export const COMMANDER_FOUR_GATE_ATTACKED_GATE = 'south' as const satisfies TownGateId
export const COMMANDER_FOUR_GATE_SIEGE_LANES = TOWN_SOUTH_GATE_SIEGE_LANES
/** Per vehicle: its ramp testudo, 54 swords (the first ten T4) and 36 spears. */
export const COMMANDER_FOUR_GATE_RAMP_TESTUDO = { sword: 54, spear: 36, t4Swords: 10 } as const
/** Four gate testudos of fifty: 30 swords (the first seven T4) and 20 spears; block 1's first sword is the T5 leader. */
export const COMMANDER_FOUR_GATE_GATE_TESTUDO = { blocks: 4, sword: 30, spear: 20, t4Swords: 7 } as const
export const COMMANDER_FOUR_GATE_ARCHERS = 190
/** One T4 leader per this many archers. */
export const COMMANDER_FOUR_GATE_ARCHER_GROUP = 19
export const COMMANDER_FOUR_GATE_HEAVY_CAVALRY = 10
/** T3 melee cavalry riding with the heavy cavalry. */
export const COMMANDER_FOUR_GATE_LIGHT_CAVALRY = 20
/** T3 archers on eagles. Not needed for victory, so a hard-to-reach flier can never hold the mission open. */
export const COMMANDER_FOUR_GATE_EAGLE_ARCHERS = 20
export const COMMANDER_FOUR_GATE_DEFENSE_ENEMIES = COMMANDER_FOUR_GATE_SIEGE_LANES.length
  * (10 + COMMANDER_FOUR_GATE_RAMP_TESTUDO.sword + COMMANDER_FOUR_GATE_RAMP_TESTUDO.spear)
  + COMMANDER_FOUR_GATE_GATE_TESTUDO.blocks * (COMMANDER_FOUR_GATE_GATE_TESTUDO.sword + COMMANDER_FOUR_GATE_GATE_TESTUDO.spear)
  + COMMANDER_FOUR_GATE_ARCHERS + COMMANDER_FOUR_GATE_HEAVY_CAVALRY + COMMANDER_FOUR_GATE_LIGHT_CAVALRY + COMMANDER_FOUR_GATE_EAGLE_ARCHERS
/** Uncommanded T3 archers spread along the south wall. They are not squad members. */
export const COMMANDER_FOUR_GATE_CURTAIN_ARCHERS = 50
/** Uncommanded T3 archers spread along the north wall as a reserve. They are not squad members. */
export const COMMANDER_FOUR_GATE_NORTH_RESERVE_ARCHERS = 50
export const COMMANDER_FOUR_GATE_DEFENSE_PREPARATION_SECONDS = 180

/** `heavy-cavalry` is the whole cavalry reserve: the T4/T5 heavy cavalry and the T3 cavalry riding with them. */
export type CommanderFourGateAttackerRole = 'pusher' | 'assault' | 'infantry' | 'vanguard' | 'archer' | 'heavy-cavalry' | 'eagle-archer'

/** Attackers the defenders must kill to win by elimination: everyone but the eagle archers. */
export function isCommanderFourGateEagleArcher(actorId: string): boolean { return actorId.includes(':eagle-archer:') }
export function commanderFourGateVictoryTargets(targetActorIds: readonly string[]): string[] {
  return targetActorIds.filter(id => !isCommanderFourGateEagleArcher(id))
}
export interface CommanderFourGateDefenseSlot {
  actorId: string
  gateId: TownGateId
  role: CommanderFourGateAttackerRole
  tier: 3 | 4 | 5
  /** Stable authored role slot (1-based within its group), not a position in a saved NPC array. */
  slot: number
  /** Vehicle of a crew or ramp-testudo soldier. */
  side?: -1 | 1
  lane?: TownSiegeLane
  /** Ramp-testudo and gate-testudo soldiers: sword or spear. */
  weapon?: 'sword' | 'spear'
  /** Gate testudo 1-4: 1/2 lead (left/right), 3/4 follow them. */
  block?: number
}

const laneLabel = (side: -1 | 1, lane: TownSiegeLane) => `${side < 0 ? 'left' : 'right'}${lane ? '-outer' : ''}`

/** Saved identity is named by vehicle, role and authored slot. Array reordering is harmless. */
const defenseSlotCache = new Map<string, CommanderFourGateDefenseSlot[]>()

export function commanderFourGateDefenseSlots(missionId: string,
  _enemyVersion: CommanderEnemyRosterVersion = COMMANDER_FOUR_GATE_DEFENSE_ENEMY_ROSTER_VERSION): CommanderFourGateDefenseSlot[] {
  const cacheKey = `${missionId}\0${_enemyVersion}`
  const cached = defenseSlotCache.get(cacheKey)
  if (cached) return cached
  const slots: CommanderFourGateDefenseSlot[] = []
  const gateId = COMMANDER_FOUR_GATE_ATTACKED_GATE, base = `${missionId}:${gateId}`
  for (const { side, lane } of COMMANDER_FOUR_GATE_SIEGE_LANES) {
    const prefix = `${base}:${laneLabel(side, lane)}`, vehicle = { gateId, side, lane }
    for (let slot = 1; slot <= 4; slot++) slots.push({ ...vehicle, actorId: `${prefix}:pusher:${slot}`, role: 'pusher', tier: 4, slot })
    for (let slot = 1; slot <= 5; slot++) slots.push({ ...vehicle, actorId: `${prefix}:assault:t4:${slot}`, role: 'assault', tier: 4, slot })
    slots.push({ ...vehicle, actorId: `${prefix}:assault:t5:leader`, role: 'assault', tier: 5, slot: 1 })
    // The ramp testudo: swords in front, spears behind. Never Crew.
    const { sword, spear, t4Swords } = COMMANDER_FOUR_GATE_RAMP_TESTUDO
    for (let n = 1; n <= sword; n++) slots.push({ ...vehicle, actorId: `${prefix}:escort:sword:${n}`, role: 'infantry', weapon: 'sword',
      tier: n <= t4Swords ? 4 : 3, slot: n })
    for (let n = 1; n <= spear; n++) slots.push({ ...vehicle, actorId: `${prefix}:escort:spear:${n}`, role: 'infantry', weapon: 'spear',
      tier: 3, slot: sword + n })
  }
  const gate = COMMANDER_FOUR_GATE_GATE_TESTUDO
  for (let block = 1; block <= gate.blocks; block++) {
    const prefix = `${base}:vanguard:${block}`
    let slot = 1
    if (block === 1) slots.push({ gateId, actorId: `${prefix}:leader:t5`, role: 'vanguard', weapon: 'sword', tier: 5, block, slot: slot++ })
    for (let n = 1; n <= gate.sword - (block === 1 ? 1 : 0); n++) slots.push({ gateId, actorId: `${prefix}:sword:${n}`, role: 'vanguard',
      weapon: 'sword', tier: n <= gate.t4Swords ? 4 : 3, block, slot: slot++ })
    for (let n = 1; n <= gate.spear; n++) slots.push({ gateId, actorId: `${prefix}:spear:${n}`, role: 'vanguard', weapon: 'spear', tier: 3, block, slot: slot++ })
  }
  for (let n = 1; n <= COMMANDER_FOUR_GATE_ARCHERS; n++) {
    slots.push({ gateId, actorId: `${base}:archer:${n}`, role: 'archer', tier: n % COMMANDER_FOUR_GATE_ARCHER_GROUP === 1 ? 4 : 3, slot: n })
  }
  slots.push({ gateId, actorId: `${base}:heavy-cavalry:leader:t5`, role: 'heavy-cavalry', tier: 5, slot: 1 })
  for (let n = 1; n < COMMANDER_FOUR_GATE_HEAVY_CAVALRY; n++) {
    slots.push({ gateId, actorId: `${base}:heavy-cavalry:${n}`, role: 'heavy-cavalry', tier: 4, slot: n + 1 })
  }
  for (let n = 1; n <= COMMANDER_FOUR_GATE_LIGHT_CAVALRY; n++) {
    slots.push({ gateId, actorId: `${base}:heavy-cavalry:t3:${n}`, role: 'heavy-cavalry', tier: 3, slot: COMMANDER_FOUR_GATE_HEAVY_CAVALRY + n })
  }
  for (let n = 1; n <= COMMANDER_FOUR_GATE_EAGLE_ARCHERS; n++) {
    slots.push({ gateId, actorId: `${base}:eagle-archer:${n}`, role: 'eagle-archer', tier: 3, slot: n })
  }
  if (slots.length !== COMMANDER_FOUR_GATE_DEFENSE_ENEMIES) throw new Error('Invalid Commander V attacker roster')
  defenseSlotCache.set(cacheKey, slots)
  return slots
}

export function commanderFourGateDefenseActorIds(missionId: string,
  enemyVersion: CommanderEnemyRosterVersion = COMMANDER_FOUR_GATE_DEFENSE_ENEMY_ROSTER_VERSION): string[] {
  return commanderFourGateDefenseSlots(missionId, enemyVersion).map(slot => slot.actorId)
}

/** Placeholder muster outside the south gate; the controller places every attacker before it spawns. */
function attackerMuster(): { x: number; z: number } {
  const gate = TOWN_GATES.find(gate => gate.id === COMMANDER_FOUR_GATE_ATTACKED_GATE)!
  return townGatePoint(gate, 0, -(TOWN_PLAYABLE_WORLD_BOUND - townSiegeWorldEdgeInset(gate.id) - TOWN_CITY.maxZ))
}

/** A foot soldier of the attacking faction: T3 preset kit, or the heavy T4 / T5 hero body. */
function attackerFoot(slot: CommanderFourGateDefenseSlot, faction: CharacterFaction, name: string): NpcSpawnSpec {
  const base = { actorId: slot.actorId, ...attackerMuster(), name: `${name} T${slot.tier}` }
  if (slot.tier >= 4 && slot.weapon !== 'spear') return { ...base, ...townSiegeHeroInfantry(faction, slot.tier === 5) }
  if (slot.tier === 4) {
    const hero = fourGateHallHeavyLoadout(faction, 'spear')
    return { ...base, faction: Faction.ENEMY, characterFaction: faction, aiType: AIType.MELEE, tier: 4, characterTier: 4,
      heroArchetype: 'captain' as const, cavalry: false, respawnEnabled: false, ...hero }
  }
  return { ...base, faction: Faction.ENEMY, characterFaction: faction, aiType: AIType.MELEE, tier: 3, characterTier: 3,
    cavalry: false, respawnEnabled: false, ...fourGateFootLoadout(faction, slot.weapon === 'spear' ? 'spear' : 'melee', 3) }
}

function attackerArcher(slot: CommanderFourGateDefenseSlot, faction: CharacterFaction): NpcSpawnSpec {
  const presetId: UnitPresetId = `${faction}_archer`
  const base = { actorId: slot.actorId, ...attackerMuster(), faction: Faction.ENEMY, characterFaction: faction, aiType: AIType.RANGED,
    cavalry: false, respawnEnabled: false, presetId }
  if (slot.tier === 3) return { ...base, name: 'South Archer T3', tier: 3, characterTier: 3,
    loadout: { ...UNIT_PRESETS[presetId].tierLoadouts[3], mountId: null } }
  const hero = T4_UNIT_PROFILES[presetId]!
  return { ...base, name: 'South Archer Leader T4', tier: 4, characterTier: 4,
    heroArchetype: hero.combatProfileId === 'ranger' ? 'ranger' as const : 'captain' as const,
    loadout: { ...resolveT4UnitLoadout(presetId), mountId: null }, visualAssetId: hero.visualAssetId, combatProfileId: hero.combatProfileId,
    ...(hero.specialCombatProfile ? { specialCombatProfile: hero.specialCombatProfile } : {}) }
}

/** The heavy cavalry reserve: T4 heavy cavalry led by a mounted T5 hero on the same armoured mount. */
function attackerHeavyCavalry(slot: CommanderFourGateDefenseSlot, faction: CharacterFaction): NpcSpawnSpec {
  if (slot.tier === 3) {
    const presetId: UnitPresetId = `${faction}_sword_cavalry`
    return { actorId: slot.actorId, ...attackerMuster(), faction: Faction.ENEMY, characterFaction: faction, aiType: AIType.MELEE,
      cavalry: true, respawnEnabled: false, name: 'South Cavalry T3', tier: 3, characterTier: 3, presetId,
      loadout: { ...UNIT_PRESETS[presetId].tierLoadouts[3] } }
  }
  const presetId: UnitPresetId = `${faction}_heavy_cavalry`
  const heavy = resolveT4UnitLoadout(presetId)
  const mountId = UNIT_PRESETS[presetId].tierLoadouts[3].mountId
  const base = { actorId: slot.actorId, ...attackerMuster(), faction: Faction.ENEMY, characterFaction: faction, aiType: AIType.MELEE,
    cavalry: true, respawnEnabled: false }
  if (slot.tier === 5) {
    const leader = townSiegeHeroInfantry(faction, true)
    return { ...base, ...leader, cavalry: true, name: 'South Heavy Cavalry Leader T5',
      loadout: { ...leader.loadout, shieldId: heavy.shieldId, mountId } }
  }
  const hero = T4_UNIT_PROFILES[presetId]!
  return { ...base, name: 'South Heavy Cavalry T4', tier: 4, characterTier: 4, heroArchetype: 'captain' as const, presetId,
    loadout: { ...heavy, mountId: heavy.mountId ?? mountId }, visualAssetId: hero.visualAssetId, combatProfileId: hero.combatProfileId,
    ...(hero.specialCombatProfile ? { specialCombatProfile: hero.specialCombatProfile } : {}) }
}

/** A T3 archer on an eagle, like the enemy eagle patrols. */
function attackerEagleArcher(slot: CommanderFourGateDefenseSlot, faction: CharacterFaction): NpcSpawnSpec {
  const presetId: UnitPresetId = `${faction}_archer`
  return { actorId: slot.actorId, ...attackerMuster(), faction: Faction.ENEMY, characterFaction: faction, aiType: AIType.RANGED,
    cavalry: false, respawnEnabled: false, name: 'South Eagle Archer T3', tier: 3, characterTier: 3, presetId,
    loadout: { ...UNIT_PRESETS[presetId].tierLoadouts[3], mountId: 'xongkoro', shieldId: null } }
}

export const FOUR_GATE_OFFICER_IDS = [
  'commander', 'captain', 'town-patrol:a:captain', 'town-patrol:b:captain',
  'hr-officer', 'deployment', 'ranger', 'eagle-trainer',
] as const

/** Civilians, the merchant and the native officers leave the gate squads. */
const excludedFromGateSquads = () => new Set<string>([
  ...townRosterIdentity().filter(actor => isCivilian(actor.role)).map(actor => actor.id),
  ...FOUR_GATE_OFFICER_IDS,
])

/** Where a gate-squad soldier stands: a wall testudo at a vehicle's dock, a gate-tower bowman, the
 * wall archer line, the testudo behind the barricades, or the ranged arc behind the gate. */
export type CommanderFourGateDefenderPost = 'wall-testudo' | 'tower' | 'wall-archer' | 'barricade' | 'arc-front' | 'arc-rear'
/** Foot kit: `ranged` is the Roman javelin (a Viking bow), `archer` the bow, `ranger` the T4 ranger bow. */
export type CommanderFourGateFootRole = 'melee' | 'spear' | 'archer' | 'ranged' | 'ranger'

export interface CommanderFourGateGarrisonSlot {
  actorId: string
  gateId: TownGateId
  squadId: number
  role: CommanderFourGateFootRole
  tier: 2 | 3 | 4
  post: CommanderFourGateDefenderPost
  /** Wall testudos: the vehicle whose dock it holds. */
  rampId?: TownSiegeRampId
  /** A native Town resident re-equipped for this slot, or a soldier this mission spawns. */
  native: boolean
  slot: number
}

type DefenderCompany = { role: CommanderFourGateFootRole; tier: 2 | 3 | 4; count: number }
/** One wall testudo (25): five T4 swords in front, ten T3 swords, ten T3 spears. */
const WALL_TESTUDO: readonly DefenderCompany[] = [
  { role: 'melee', tier: 4, count: 5 }, { role: 'melee', tier: 3, count: 10 }, { role: 'spear', tier: 3, count: 10 }]
/** Half of the barricade testudo (50). */
const BARRICADE_HALF: readonly DefenderCompany[] = [
  { role: 'melee', tier: 4, count: 7 }, { role: 'melee', tier: 3, count: 8 }, { role: 'melee', tier: 2, count: 15 }, { role: 'spear', tier: 3, count: 20 }]
const laneRamp = (side: -1 | 1, lane: TownSiegeLane) => townSiegeRampId(COMMANDER_FOUR_GATE_ATTACKED_GATE, side, lane)

/** The eight gate squads, all at the south gate. Squads 1-4 hold the wall, 5-8 the ground behind the gate. */
const DEFENDER_SQUADS: readonly { squadId: number; groups: readonly { post: CommanderFourGateDefenderPost; companies: readonly DefenderCompany[]; rampId?: TownSiegeRampId }[] }[] = [
  { squadId: 1, groups: [{ post: 'wall-testudo', rampId: laneRamp(-1, 0), companies: WALL_TESTUDO }, { post: 'wall-testudo', rampId: laneRamp(-1, 1), companies: WALL_TESTUDO }] },
  { squadId: 2, groups: [{ post: 'wall-testudo', rampId: laneRamp(1, 0), companies: WALL_TESTUDO }, { post: 'wall-testudo', rampId: laneRamp(1, 1), companies: WALL_TESTUDO }] },
  { squadId: 3, groups: [{ post: 'tower', companies: [{ role: 'ranger', tier: 4, count: 10 }] },
    { post: 'wall-archer', companies: [{ role: 'archer', tier: 3, count: 30 }, { role: 'archer', tier: 2, count: 10 }] }] },
  { squadId: 4, groups: [{ post: 'wall-archer', companies: [{ role: 'archer', tier: 2, count: 50 }] }] },
  { squadId: 5, groups: [{ post: 'barricade', companies: BARRICADE_HALF }] },
  { squadId: 6, groups: [{ post: 'barricade', companies: BARRICADE_HALF }] },
  { squadId: 7, groups: [{ post: 'arc-front', companies: [{ role: 'ranged', tier: 3, count: 30 }, { role: 'ranged', tier: 2, count: 20 }] }] },
  { squadId: 8, groups: [{ post: 'arc-rear', companies: [{ role: 'archer', tier: 3, count: 25 }, { role: 'archer', tier: 2, count: 25 }] }] },
]

/** The native gate soldiers (no civilians, merchant or officers) in their authored squad order. */
function nativeGateSoldiers(): string[] {
  const excluded = excludedFromGateSquads()
  return commanderGateDefenseSlots().flatMap(squad => squad.actorIds.filter(id => !excluded.has(id)))
}

const defenderSlotCache = new Map<string, CommanderFourGateGarrisonSlot[]>()
/**
 * Every gate-squad seat. Native soldiers fill the T2 seats first and then T3 seats, in squad order;
 * T4 seats and whatever natives do not cover are soldiers this mission spawns.
 */
export function commanderFourGateDefenderSlots(missionId: string): CommanderFourGateGarrisonSlot[] {
  const cached = defenderSlotCache.get(missionId)
  if (cached) return cached
  const seats = DEFENDER_SQUADS.flatMap(({ squadId, groups }) => groups.flatMap(({ post, companies, rampId }) =>
    companies.flatMap(({ role, tier, count }) => Array.from({ length: count }, () => ({ squadId, post, role, tier, rampId })))))
  const natives = nativeGateSoldiers(), owner = new Map<number, string>()
  let next = 0
  for (const tier of [2, 3] as const) seats.forEach((seat, index) => {
    if (seat.tier === tier && next < natives.length) owner.set(index, natives[next++])
  })
  if (next !== natives.length) throw new Error('Native gate soldiers exceed the Commander V seats')
  const counters = new Map<number, number>()
  const slots = seats.map((seat, index): CommanderFourGateGarrisonSlot => {
    const slot = (counters.get(seat.squadId) ?? 0) + 1
    counters.set(seat.squadId, slot)
    const native = owner.get(index)
    return { actorId: native ?? `${missionId}:${COMMANDER_FOUR_GATE_ATTACKED_GATE}:garrison:${seat.squadId}:${slot}`,
      gateId: COMMANDER_FOUR_GATE_ATTACKED_GATE, squadId: seat.squadId, role: seat.role, tier: seat.tier, post: seat.post,
      ...(seat.rampId ? { rampId: seat.rampId } : {}), native: native !== undefined, slot }
  })
  defenderSlotCache.set(missionId, slots)
  return slots
}

/** Native foot soldiers re-equipped for their accepted seat (the same for every accepted mission). */
export function commanderFourGateGroundResidents(): Map<string, { role: Exclude<CommanderFourGateFootRole, 'ranger'>; tier: 2 | 3 }> {
  return new Map(commanderFourGateDefenderSlots(COMMANDER_FOUR_GATE_DEFENSE_ID).flatMap(slot =>
    slot.native && slot.role !== 'ranger' && slot.tier !== 4 ? [[slot.actorId, { role: slot.role, tier: slot.tier }] as const] : []))
}

/** T3 lancers who fill the plaza cavalry after the civilians and the merchant leave it. */
export function commanderFourGateReserveRecruits(missionId: string): string[] {
  return Array.from({ length: FOUR_GATE_SQUAD_SIZE - FOUR_GATE_OFFICER_IDS.length }, (_, i) => `${missionId}:reserve:lancer:${i + 1}`)
}

export const FOUR_GATE_HALL_SWORDS = 19
export const FOUR_GATE_HALL_SPEARS = 10

/** Mission-spawned T4 heavy infantry who stand in the town-center testudo. */
export function commanderFourGateHallTroopIds(missionId: string): string[] {
  return [
    ...Array.from({ length: FOUR_GATE_HALL_SWORDS }, (_, i) => `${missionId}:hall:sword:${i + 1}`),
    ...Array.from({ length: FOUR_GATE_HALL_SPEARS }, (_, i) => `${missionId}:hall:spear:${i + 1}`),
  ]
}

/** Civilians and the merchant, then the heavy infantry. None of them are squad members. */
export function fourGateHallDefenderIds(missionId: string): string[] {
  return [...townRosterIdentity().filter(actor => isCivilian(actor.role)).map(actor => actor.id),
    ...commanderFourGateHallTroopIds(missionId)]
}

/** The soldiers this mission spawns into the gate squads. */
export function commanderFourGateGarrisonSlots(missionId: string): CommanderFourGateGarrisonSlot[] {
  return commanderFourGateDefenderSlots(missionId).filter(slot => !slot.native)
}

export function commanderFourGateMissionSquads(missionId: string): OfficialCommandSquad[] {
  const seats = commanderFourGateDefenderSlots(missionId)
  const squads: OfficialCommandSquad[] = DEFENDER_SQUADS.map(({ squadId }) => ({ squadId: squadId as SquadId,
    actorIds: seats.filter(seat => seat.squadId === squadId).map(seat => seat.actorId) }))
  squads.push({ squadId: FOUR_GATE_RESERVE_SQUAD, actorIds: [...FOUR_GATE_OFFICER_IDS, ...commanderFourGateReserveRecruits(missionId)] })
  const ids = squads.flatMap(squad => squad.actorIds)
  if (squads.some(squad => squad.actorIds.length !== FOUR_GATE_SQUAD_SIZE) || new Set(ids).size !== ids.length) {
    throw new Error('Invalid four-gate defense army')
  }
  return squads
}

export function fourGateFootPreset(faction: CharacterFaction, role: CommanderFourGateFootRole): UnitPresetId {
  if (role === 'archer' || role === 'ranger' || role === 'ranged' && faction === 'viking') return `${faction}_archer`
  if (role === 'ranged') return 'roman_javelin_infantry'
  if (role === 'spear') return `${faction}_spearman`
  return faction === 'roman' ? 'roman_heavy_infantry' : 'viking_berserker'
}

export function fourGateFootLoadout(faction: CharacterFaction, role: CommanderFourGateFootRole, tier: 2 | 3) {
  const presetId = fourGateFootPreset(faction, role)
  return { presetId, loadout: { ...UNIT_PRESETS[presetId].tierLoadouts[tier], mountId: null } }
}

/** Plaza officers wearing the heavy T4 body carry that body's signature shield. */
export function fourGateReserveOfficerShield(combatProfileId: string | undefined): string | undefined {
  if (combatProfileId === 'centurion') return 'centurion_aquila_shield_t4'
  if (combatProfileId === 'dragon-oathguard') return 'viking_dragonward_shield_t4'
  return undefined
}

/** Plaza T3 lancers: the faction lancer's T3 horse with the T4 spear and the heavy-class shield. */
export function fourGateReserveTrooperLoadout(faction: CharacterFaction) {
  const lancer = UNIT_PRESETS[`${faction}_lancer`].tierLoadouts[3]
  return { ...lancer, meleeWeaponId: resolveT4UnitLoadout(`${faction}_lancer`).meleeWeaponId,
    shieldId: resolveT4UnitLoadout(`${faction}_heavy_cavalry`).shieldId }
}

/** A civilian keeps that T4 spear and heavy shield, on foot, and adds the T4 bow. */
export function fourGateHallCivilianLoadout(faction: CharacterFaction) {
  const { mountId: _mount, ...kit } = fourGateReserveTrooperLoadout(faction)
  return { ...kit, mountId: null, rangedWeaponId: resolveT4UnitLoadout(`${faction}_archer`).rangedWeaponId }
}

/** T4 heavy-class foot. Roman ranks carry the centurion aquila; Viking ranks carry the dragonward. */
export function fourGateHallHeavyLoadout(faction: CharacterFaction, role: 'sword' | 'spear') {
  const presetId: UnitPresetId = role === 'spear' ? `${faction}_spearman` : faction === 'roman' ? 'roman_heavy_infantry' : 'viking_berserker'
  const loadout = { ...resolveT4UnitLoadout(presetId), mountId: null }
  loadout.shieldId = faction === 'roman' ? 'centurion_aquila_shield_t4' : 'viking_dragonward_shield_t4'
  const hero = HEAVY_T4_HERO[faction]
  return { presetId, loadout, visualAssetId: hero.visualAssetId, combatProfileId: hero.combatProfileId }
}

export function prepareFourGateGroundResident(spec: TownActorSpec, company: { role: Exclude<CommanderFourGateFootRole, 'ranger'>; tier: 2 | 3 }): TownActorSpec {
  const { role, tier } = company
  return { ...spec, mounted: false, garrison: undefined, tier, y: undefined,
    unitKind: role === 'spear' ? 'spearman' : role,
    role: role === 'spear' ? 'spearman_infantry' : role === 'ranged' ? 'ranged_infantry' : role === 'archer' ? 'archer_infantry' : 'melee_infantry' }
}

export function commanderFourGateCurtainArcherIds(missionId: string): string[] {
  return Array.from({ length: COMMANDER_FOUR_GATE_CURTAIN_ARCHERS }, (_, i) => `${missionId}:${COMMANDER_FOUR_GATE_ATTACKED_GATE}:curtain:archer:${i + 1}`)
}

export function commanderFourGateNorthReserveArcherIds(missionId: string): string[] {
  return Array.from({ length: COMMANDER_FOUR_GATE_NORTH_RESERVE_ARCHERS }, (_, i) => `${missionId}:north:reserve:archer:${i + 1}`)
}

/** Permanent eagle and watchtower guards, plus this mission's curtain archers, north reserve and hall company. */
export function fourGateAutonomousActorIds(missionId: string): string[] {
  return [...TOWN_AUTONOMOUS_GUARD_IDS, ...commanderFourGateCurtainArcherIds(missionId), ...commanderFourGateNorthReserveArcherIds(missionId),
    ...fourGateHallDefenderIds(missionId)]
}

export function createCommanderFourGateNorthReserveArchers(missionId: string, faction: CharacterFaction): NpcSpawnSpec[] {
  const gate = TOWN_GATES.find(gate => gate.id === 'north')!
  return commanderFourGateNorthReserveArcherIds(missionId).map(actorId => ({ actorId, ...townGatePoint(gate, 0, 20),
    faction: Faction.TOWN, characterFaction: faction, aiType: AIType.RANGED, name: 'North reserve archer T3', tier: 3, characterTier: 3,
    cavalry: false, respawnEnabled: false, ...fourGateFootLoadout(faction, 'archer', 3) }))
}

export function createCommanderFourGateCurtainArchers(missionId: string, faction: CharacterFaction): NpcSpawnSpec[] {
  return commanderFourGateCurtainArcherIds(missionId).map(actorId => {
    const gate = TOWN_GATES.find(gate => gate.id === COMMANDER_FOUR_GATE_ATTACKED_GATE)!
    return { actorId, ...townGatePoint(gate, 0, 20), faction: Faction.TOWN, characterFaction: faction,
      aiType: AIType.RANGED, name: 'South curtain archer T3', tier: 3, characterTier: 3,
      cavalry: false, respawnEnabled: false, ...fourGateFootLoadout(faction, 'archer', 3) }
  })
}

export function createCommanderFourGateHallTroops(missionId: string, faction: CharacterFaction): NpcSpawnSpec[] {
  return commanderFourGateHallTroopIds(missionId).map(actorId => {
    const role = actorId.includes(':hall:spear:') ? 'spear' as const : 'sword' as const
    const hero = fourGateHallHeavyLoadout(faction, role)
    return { actorId, x: TOWN_CENTER.x, z: TOWN_CENTER.z, faction: Faction.TOWN, characterFaction: faction,
      aiType: AIType.MELEE, name: role === 'spear' ? 'Hall Spear T4' : 'Hall Sword T4', tier: 4, characterTier: 4,
      heroArchetype: 'captain' as const, cavalry: false, respawnEnabled: false, presetId: hero.presetId, loadout: hero.loadout,
      visualAssetId: hero.visualAssetId, combatProfileId: hero.combatProfileId }
  })
}

export function createCommanderFourGateGarrison(missionId: string, faction: CharacterFaction): NpcSpawnSpec[] {
  const gate = TOWN_GATES.find(gate => gate.id === COMMANDER_FOUR_GATE_ATTACKED_GATE)!
  return commanderFourGateGarrisonSlots(missionId).map(slot => {
    const base = { actorId: slot.actorId, ...townGatePoint(gate, 0, 20), faction: Faction.TOWN, characterFaction: faction,
      cavalry: false, respawnEnabled: false }
    if (slot.role === 'ranger') {
      const presetId: UnitPresetId = `${faction}_archer`, hero = T4_UNIT_PROFILES[presetId]!
      return { ...base, aiType: AIType.RANGED, name: 'South gate-tower ranger T4', tier: 4, characterTier: 4,
        heroArchetype: hero.combatProfileId === 'ranger' ? 'ranger' as const : 'captain' as const, presetId,
        loadout: { ...resolveT4UnitLoadout(presetId), mountId: null }, visualAssetId: hero.visualAssetId, combatProfileId: hero.combatProfileId,
        ...(hero.specialCombatProfile ? { specialCombatProfile: hero.specialCombatProfile } : {}) }
    }
    if (slot.tier === 4) {
      return { ...base, aiType: AIType.MELEE, name: `South ${slot.role === 'spear' ? 'spear' : 'sword'} T4`, tier: 4, characterTier: 4,
        heroArchetype: 'captain' as const, ...fourGateHallHeavyLoadout(faction, slot.role === 'spear' ? 'spear' : 'sword') }
    }
    return { ...base, aiType: slot.role === 'archer' || slot.role === 'ranged' ? AIType.RANGED : AIType.MELEE,
      name: `South ${slot.role} T${slot.tier}`, tier: slot.tier, characterTier: slot.tier,
      ...fourGateFootLoadout(faction, slot.role, slot.tier) }
  })
}

/** The single-gate assault. Crew reuse the siege vehicle crew profiles. Faction is the attacker. */
export function createCommanderFourGateDefenseRoster(missionId: string, faction: CharacterFaction,
  enemyVersion: CommanderEnemyRosterVersion = COMMANDER_FOUR_GATE_DEFENSE_ENEMY_ROSTER_VERSION): {
  crew: TownSiegeCrewSlot[]; infantry: NpcSpawnSpec[]; vanguard: NpcSpawnSpec[]; archers: NpcSpawnSpec[]; heavyCavalry: NpcSpawnSpec[]
  eagles: NpcSpawnSpec[]; ground: NpcSpawnSpec[]; all: NpcSpawnSpec[]; gateByActorId: Map<string, TownGateId>; slotByActorId: Map<string, CommanderFourGateDefenseSlot>
} {
  const slots = commanderFourGateDefenseSlots(missionId, enemyVersion)
  const crew = slots.filter(slot => slot.role === 'pusher' || slot.role === 'assault').map((slot): TownSiegeCrewSlot => ({
    gateId: slot.gateId, side: slot.side!, lane: slot.lane!, role: slot.role as 'pusher' | 'assault',
    spec: { actorId: slot.actorId, x: 0, z: 0, ...townSiegeHeroInfantry(faction, slot.tier === 5),
      name: `South ${slot.role === 'pusher' ? 'Siege Pusher' : 'Assault Infantry'} T${slot.tier}` } }))
  const infantry = slots.filter(slot => slot.role === 'infantry').map(slot => attackerFoot(slot, faction, `South Ramp ${slot.weapon === 'spear' ? 'Spear' : 'Sword'}`))
  const vanguard = slots.filter(slot => slot.role === 'vanguard').map(slot => attackerFoot(slot, faction,
    slot.tier === 5 ? 'South Gate Leader' : `South Gate ${slot.weapon === 'spear' ? 'Spear' : 'Sword'}`))
  const archers = slots.filter(slot => slot.role === 'archer').map(slot => attackerArcher(slot, faction))
  const heavyCavalry = slots.filter(slot => slot.role === 'heavy-cavalry').map(slot => attackerHeavyCavalry(slot, faction))
  const eagles = slots.filter(slot => slot.role === 'eagle-archer').map(slot => attackerEagleArcher(slot, faction))
  const ground = [...crew.map(slot => slot.spec), ...infantry, ...vanguard, ...archers, ...heavyCavalry]
  return { crew, infantry, vanguard, archers, heavyCavalry, eagles, ground, all: [...ground, ...eagles],
    gateByActorId: new Map(slots.map(slot => [slot.actorId, slot.gateId])), slotByActorId: new Map(slots.map(slot => [slot.actorId, slot])) }
}

/** Every hero body this mission's spawned troops (attackers, garrison, curtain and hall) can wear, for
 * either faction: the Town preloads them all before any of these troops is queued. */
export function commanderFourGateHeroAssetIds(missionId: string): HeroAssetId[] {
  const ids = new Set<HeroAssetId>()
  for (const faction of ['roman', 'viking'] as const) {
    const specs = [...createCommanderFourGateDefenseRoster(missionId, faction).all, ...createCommanderFourGateGarrison(missionId, faction),
      ...createCommanderFourGateCurtainArchers(missionId, faction), ...createCommanderFourGateNorthReserveArchers(missionId, faction),
      ...createCommanderFourGateHallTroops(missionId, faction)]
    for (const spec of specs) if (spec.visualAssetId) ids.add(spec.visualAssetId)
  }
  return [...ids]
}
