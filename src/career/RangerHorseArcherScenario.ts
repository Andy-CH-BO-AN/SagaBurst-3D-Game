import { PRESET_SCENARIO_L } from '../battle/BattleConfig'
import { BattleSpawner, type BattleSpawnPlan } from '../battle/BattleSpawner'
import { getHeroCombatModifiers } from '../battle/HeroCombatProfile'
import { getNpcRangedAttackRange, getRangedCooldown } from '../combat/CombatBalance'
import { mountGroundSpeed, type GroundMountKind } from '../combat/MountStats'
import { SPRINT_MULTIPLIER } from '../movement/MovementBalance'
import { WEAPONS } from '../rpg/WeaponDatabase'
import type { FelineMountVariant } from '../world/BlackCatVisual'
import type { HeroAssetId } from '../world/HeroAssetCatalog'
import { PLAYABLE_WORLD_BOUND } from '../world/Terrain'
import { FELINE_FRIENDLY_GROUPS, type FelineCavalryGroup } from './CommanderMissionCatalog'
import { felineFriendlyMountId, felineRangerCavalrySpec, felineRoleTemplateSlots } from './CareerBridgeBattle'

/** DEV scenario L: each side fields the Commander VI Ranger army scaled 1.5x (90 caracal, 90 serval,
 * 30 black / 30 white / 30 orange cat, 30 snow leopard with the T5 kit). */
export const RANGER_HORSE_ARCHER_SIDE_COUNT = 300
export const RANGER_HORSE_ARCHER_GROUPS: readonly FelineCavalryGroup[] = FELINE_FRIENDLY_GROUPS.map(group => ({
  ...group, count: group.count * 3 / 2,
}))
export const RANGER_HORSE_ARCHER_MOUNTS: readonly FelineMountVariant[] = ['black-cat', 'white-cat', 'orange-cat', 'serval', 'caracal']
export const RANGER_HORSE_ARCHER_HERO_ASSETS: readonly HeroAssetId[] = ['maki-archer-t4']

/** DEV scenario M: scenario L's Rangers and formation, remounted on 150 snow leopards and
 * 30 of each other feline per side, to stress snow-leopard animation cost. */
export type RangerHorseArcherMountMix = 'six-feline' | 'snow-leopard'
export const SNOW_LEOPARD_RANGER_COUNT = 150
const SNOW_LEOPARD_MIX_CATS = ['black-cat', 'white-cat', 'orange-cat', 'serval', 'caracal'] as const

/** Mount for the side's `sideIndex`-th Ranger (spawn order); the L mix keeps its role/tier mounts. */
export function rangerHorseArcherMountId(mix: RangerHorseArcherMountMix, sideIndex: number, sixFelineMountId: string): string {
  if (mix === 'six-feline') return sixFelineMountId
  if (sideIndex < SNOW_LEOPARD_RANGER_COUNT) return 'snow-leopard'
  const catShare = (RANGER_HORSE_ARCHER_SIDE_COUNT - SNOW_LEOPARD_RANGER_COUNT) / SNOW_LEOPARD_MIX_CATS.length
  return SNOW_LEOPARD_MIX_CATS[Math.floor((sideIndex - SNOW_LEOPARD_RANGER_COUNT) / catShare)]
}

/** Rear rank stops this far inside the playable square. L/M are translated outward until they hit it. */
export const RANGER_HORSE_ARCHER_EDGE_CLEARANCE = 10

const RANGER_MOUNT_KIND: Record<string, GroundMountKind> = {
  'black-cat': 'BLACK_CAT',
  'white-cat': 'WHITE_CAT',
  'orange-cat': 'ORANGE_CAT',
  serval: 'SERVAL',
  caracal: 'CARACAL',
  'snow-leopard': 'SNOW_LEOPARD',
}

/** Ground speed of a scenario L/M mount. NPC riders do not get the armored-horse hero exception. */
export function rangerHorseArcherMountBaseSpeed(mountId: string): number {
  const kind = RANGER_MOUNT_KIND[mountId]
  if (!kind) throw new Error(`Scenario L/M mount has no charge speed: ${mountId}`)
  return mountGroundSpeed(kind)
}

/** NPC starts `bowRelease` once `attackTimer` reaches `cooldown - this`. See the ranged attack update. */
const BOW_RELEASE_LEAD_SECONDS = 0.04

/**
 * Earliest arrow impact if the closest pair sprint straight at each other the whole way
 * and loose `bow_t5` at ranger range. Sprint is not dropped for stamina or the bow orbit,
 * so this is sooner than a real charge. At the shared front line (|z| = 125, 250 m apart)
 * it lands during the 3s benchmark warmup.
 */
export function rangerHorseArcherChargeHitSeconds(separationMeters: number, mountBaseSpeed: number): number {
  const rider = getHeroCombatModifiers('ranger')
  const speed = mountBaseSpeed * SPRINT_MULTIPLIER * (rider?.moveSpeedMultiplier ?? 1)
  const closing = speed * 2
  if (!(closing > 0) || !(separationMeters > 0)) return Infinity
  const range = getNpcRangedAttackRange('bow', true, 'ranger', undefined, 'bow_t5')
  const draw = getRangedCooldown('bow') / (rider?.attackSpeedMultiplier ?? 1) - BOW_RELEASE_LEAD_SECONDS
  const arrowSpeed = WEAPONS.bow_t5?.arrowSpeedMax
  if (arrowSpeed === undefined || !(arrowSpeed > 0) || !(draw >= 0)) {
    throw new Error('Ranger bow charge timing is not defined')
  }
  const timeToRange = Math.max(0, separationMeters - range) / closing
  const fireDistance = range - closing * draw
  if (fireDistance <= 0) return timeToRange + Math.max(0, range) / closing
  return timeToRange + draw + fireDistance / (arrowSpeed + speed)
}

/** Slide the finished roster outward. Relative slots, facing and x are unchanged. */
function separateRangerHorseArcherArmies(plan: BattleSpawnPlan): BattleSpawnPlan {
  const rear = plan.npcSpecs.reduce((max, spec) => Math.max(max, Math.abs(spec.z)), 0)
  const delta = Math.round((PLAYABLE_WORLD_BOUND - RANGER_HORSE_ARCHER_EDGE_CLEARANCE - rear) * 100) / 100
  if (!(delta > 0)) return plan
  const shiftZ = (z: number) => {
    const sign = Math.sign(z)
    if (sign === 0) throw new Error('Scenario L/M spawn sits on the center line')
    return Math.round((z + sign * delta) * 100) / 100
  }
  return {
    ...plan,
    playerSpawn: { ...plan.playerSpawn, z: shiftZ(plan.playerSpawn.z) },
    npcSpecs: plan.npcSpecs.map(spec => ({ ...spec, z: shiftZ(spec.z) })),
  }
}

/** Keeps every formation slot (identity, allegiance, squad and x) and replaces only its unit,
 * then moves both armies out to the playable edge so the charge outlasts benchmark warmup. */
export function createRangerHorseArcherScenarioPlan(config = PRESET_SCENARIO_L, mix: RangerHorseArcherMountMix = 'six-feline'): BattleSpawnPlan {
  const template = BattleSpawner.createSpawnPlan(config)
  const npcSpecs = (['roman', 'viking'] as const).flatMap(faction => {
    const cursors = { melee: 0, lancer: 0, horse_archer: 0 }
    const slots = {
      melee: felineRoleTemplateSlots(template, faction, 'melee'),
      lancer: felineRoleTemplateSlots(template, faction, 'lancer'),
      horse_archer: felineRoleTemplateSlots(template, faction, 'horse_archer'),
    }
    let sideIndex = 0
    const side = RANGER_HORSE_ARCHER_GROUPS.flatMap(group => Array.from({ length: group.count }, (_, index) => {
      const slot = slots[group.role][cursors[group.role]++]
      if (!slot) throw new Error(`Scenario L is missing a ${faction} ${group.role} formation slot`)
      const actorId = slot.actorId ?? `scenario-l:${faction}:t${group.tier}:${group.role}:${index}`
      return felineRangerCavalrySpec(slot, actorId, faction, slot.faction, group.role, group.tier,
        rangerHorseArcherMountId(mix, sideIndex++, felineFriendlyMountId(group.role, group.tier, index, group.count)))
    }))
    if (side.length !== RANGER_HORSE_ARCHER_SIDE_COUNT
      || Object.entries(cursors).some(([role, used]) => used !== slots[role as keyof typeof slots].length)) {
      throw new Error(`Scenario L ${faction} roster does not match its formation`)
    }
    return side
  })
  return separateRangerHorseArcherArmies({ ...template, npcSpecs })
}

/** Melee/shield ids that need their GLB prepared before spawn. */
export function rangerHorseArcherEquipmentIds(plan: BattleSpawnPlan): string[] {
  return [...new Set(plan.npcSpecs.flatMap(spec => [spec.loadout?.meleeWeaponId, spec.loadout?.shieldId])
    .filter((id): id is string => Boolean(id)))]
}
