import type { NpcSpawnSpec } from '../battle/BattleSpawner'
import type { BattleFormationTraits } from '../battle/BattleFormation'
import { openingFormationRows } from '../battle/OpeningBattleFormation'
import { BATTLE_FORMATION } from '../battle/BattleFormation'
import { AIType } from '../world/NPC'
import type { CampaignFaction } from './CampaignConfig'
import { getCampaignOutpostPlacement } from './CampaignOutpost'

/**
 * The outpost's foot melee open the defence as one testudo plugging the gate from inside: no
 * wider than the gateway, its front rank just behind the gate leaves, facing out. Archers keep the
 * rampart; every other defender on the ground stands behind the block.
 */
export const OUTPOST_GATE_TESTUDO = {
  /** The front rank stands this far inside the gate line (m). */
  inset: 2,
  /** Room left between the block's rear rank and the defenders behind it (m). */
  rearGap: 3,
} as const

export interface OutpostGateTestudoPlan {
  readonly actorIds: readonly string[]
  /** Middle of the front rank. */
  readonly front: { readonly x: number; readonly z: number }
  /** Facing: out through the gate. */
  readonly forward: { readonly x: number; readonly z: number }
  /** The gateway's width: the block never stands wider. */
  readonly maxWidth: number
}

const defenderOnGround = (spec: NpcSpawnSpec, faction: CampaignFaction) =>
  spec.characterFaction === faction && !spec.outpostRampartGarrison

/** A foot melee defender: joins the gate testudo. */
export function isOutpostGateTestudoMember(spec: NpcSpawnSpec, faction: CampaignFaction): boolean {
  return defenderOnGround(spec, faction) && spec.aiType === AIType.MELEE && !spec.cavalry && !spec.loadout?.mountId
}

const specTraits = (spec: NpcSpawnSpec): BattleFormationTraits =>
  ({ mounted: false, flying: false, shield: Boolean(spec.loadout?.shieldId), ranged: false, lance: false })

/**
 * Plans the gate testudo of a fresh deployment and moves every other ground defender that would
 * stand inside it to behind its rear rank (keeping their own layout). Null when no foot melee defends.
 */
export function planOutpostGateTestudo(specs: NpcSpawnSpec[], faction: CampaignFaction): OutpostGateTestudoPlan | null {
  const members = specs.filter(spec => isOutpostGateTestudoMember(spec, faction))
  if (!members.length || members.some(spec => !spec.actorId)) return null
  const outpost = getCampaignOutpostPlacement(faction)
  const inward = Math.sign(outpost.backZ - outpost.frontZ)
  const maxWidth = outpost.gateWidth
  const rows = openingFormationRows('testudo', members.map(specTraits), maxWidth)
  const rear = OUTPOST_GATE_TESTUDO.inset + (rows - 1) * BATTLE_FORMATION.testudo.rowSpacing
  const others = specs.filter(spec => defenderOnGround(spec, faction) && !members.includes(spec))
  if (others.length) {
    const nearest = Math.min(...others.map(spec => (spec.z - outpost.frontZ) * inward))
    const shortfall = rear + OUTPOST_GATE_TESTUDO.rearGap - nearest
    if (shortfall > 0) for (const spec of others) spec.z += inward * shortfall
  }
  return {
    actorIds: members.map(spec => spec.actorId!),
    front: { x: outpost.centerX, z: outpost.frontZ + inward * OUTPOST_GATE_TESTUDO.inset },
    forward: { x: 0, z: -inward },
    maxWidth,
  }
}
