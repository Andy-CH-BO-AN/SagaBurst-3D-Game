import { PLAYER_MOUNT_IDS } from '../battle/BattleConfig'
import { availableCareerItem,careerItemTotals,type PersonalEquipmentSlot } from '../career/CareerInventory'
import type { CareerProfile } from '../career/CareerProfile'
import { careerShopProduct } from '../career/CareerShopCatalog'
import {
bulkCareerEquipment,canManageCareerEquipment,careerEquipmentCategory,changeTownEquipment,resolveTownActorEquipment,townEquipmentSquads,
type BulkEquipmentCategory,type TownEquipmentContext,type TownEquipmentSquadId
} from '../career/CareerTownEquipment'
import { ARMORS } from '../rpg/ArmorDatabase'
import { WEAPONS } from '../rpg/WeaponDatabase'
import { townUnitDisplayNames,townUnitDisplayTier } from '../ui/UnitDisplayName'
import type { TownCombatResident } from './TownMissionCombat'
import { bulkEquipmentMessage,squadEquipmentUI,townEquipmentUI,type TownEquipmentMemberView,type TownEquipmentUIBindings } from './TownSquadEquipmentUI'

export interface TownEquipmentUIResident {
  spec: Pick<TownCombatResident['spec'], 'id'>
  npc: Pick<TownCombatResident['npc'], 'dead'>
}

const itemName = (id: string | null | undefined) => id ? careerShopProduct(id)?.name ?? id : '無'

/** Both views share the profile, transaction entry and Personal adapter. No UI-owned roster exists. */
export function createTownCareerEquipmentUI(read: () => CareerProfile, context: () => TownEquipmentContext,
  residents: () => readonly TownEquipmentUIResident[], save: (profile: CareerProfile) => boolean,
  apply: (previous: CareerProfile, current: CareerProfile, actorIds: readonly string[]) => number) {
  const bulk = (target: TownEquipmentSquadId, category: BulkEquipmentCategory): string => {
    const previous = read(), result = bulkCareerEquipment(read, context(), target, category, save)
    const pending = result.changed ? apply(previous, read(), result.changedActorIds) : 0
    return bulkEquipmentMessage(result) + (pending ? `\n${pending} 人配置已保存，待下次回城套用。` : '')
  }
  const personal = squadEquipmentUI(read, () => context().personalState, (id, slot, item) => {
    const result = changeTownEquipment(read, context(), id, slot, item, save)
    return result.changed ? '裝備存好了，下次出發就會換上。' : result.reason === 'save-failed' ? '沒存好，裝備都沒變。' : '換不了：可能還沒回營，或背包裡不夠。'
  }, { change: category => bulk('personal', category) }, () => {
    const gate = canManageCareerEquipment(read(), context(), 'personal')
    return { allowed: !gate, reason: gate === 'enemy-town' ? '回到自己的城鎮才能整補換裝。'
      : gate === 'rank-locked' ? '升任 Captain 後才能管理 HR 私兵。' : gate === 'not-safe' ? '正在打仗，打完才能換裝。'
      : gate === 'mission-active' ? '任務還沒結束，回城後才能整補換裝。' : '全隊回到 HR、進入 RESERVE 後才能換裝。' }
  })
  const bindings: TownEquipmentUIBindings = {
    personal,
    access() {
      const profile = read(), state = context()
      return { allowed: profile.rank === 'commander' && state.townFaction === profile.faction,
        reason: profile.rank !== 'commander' ? '升任指揮官後，才能替全城守軍換裝。' : state.townFaction !== profile.faction ? '只能管理家鄉城鎮的裝備。' : '' }
    },
    read() {
      const profile = read(), state = context(), live = new Map(residents().map(resident => [resident.spec.id, resident]))
      const allowed = profile.rank === 'commander' && state.townFaction === profile.faction
      const reason = profile.rank !== 'commander' ? '升任指揮官後，才能替全城守軍換裝。' : state.townFaction !== profile.faction ? '只能管理家鄉城鎮的裝備。' : ''
      const unavailable = profile.activeMission || profile.activeOutpostMission ? '任務還沒結束，回城後才能整補換裝。' : !state.peaceful || profile.townEvent?.state === 'hostile' ? '正在打仗，打完才能換裝。' : ''
      const roster = townEquipmentSquads(profile)
      const resolvedActors = new Map(roster.filter(squad => squad.id !== 'personal').flatMap(squad =>
        squad.actorIds.map(id => [id, resolveTownActorEquipment(profile, profile.faction, id)] as const)))
      const names = townUnitDisplayNames([...resolvedActors.values()].map(actor => ({
        spec: actor.spec, mounted: Boolean(actor.loadout.mountId),
      })), profile.faction)
      const squads = roster.map(squad => {
        const members: TownEquipmentMemberView[] = squad.id === 'personal' ? [] : squad.actorIds.map(id => {
          const resolved = resolvedActors.get(id)!, resident = live.get(id)
          const ids = { melee: resolved.loadout.meleeWeaponId ?? null, ranged: resolved.loadout.rangedWeaponId ?? null,
            shield: resolved.loadout.shieldId ?? null, mount: resolved.loadout.mountId ?? null }
          const equipment = Object.fromEntries((['melee', 'ranged', 'shield', 'mount'] as const).map(slot => {
            const item = ids[slot], tier = item ? slot === 'mount' ? resolved.mountTier : (WEAPONS[item] ?? ARMORS[item])?.tier : undefined
            return [slot, { id: item, label: itemName(item), tier }]
          })) as TownEquipmentMemberView['equipment']
          const merchant = resolved.spec.role === 'merchant'
          return { id, name: names.get(id)!,
            tier: townUnitDisplayTier(resolved.spec, profile.faction, resolved.tier), equipment, readOnly: resolved.readOnly,
            lockedSlots: resolved.fixedWeapons ? ['melee', 'ranged', 'shield'] : resolved.spec.eagle ? ['mount'] : undefined,
            reason: !resident ? '這支部隊不在這裡，只能查看配置。' : resident.npc.dead ? '已陣亡，整補後才能換裝。'
              : !state.safeActorIds.has(id) ? '部隊還在打仗或在路上，回營後才能換裝。' : undefined,
            fixedEquipment: merchant ? [itemName(resolved.loadout.meleeWeaponId) + ' · T5', itemName(resolved.loadout.secondaryMeleeWeaponId) + ' · T5', itemName(resolved.loadout.shieldId) + ` · T${ARMORS[resolved.loadout.shieldId ?? '']?.tier ?? 5}`] : undefined }
        })
        return { ...squad, total: squad.actorIds.length,
          alive: squad.id === 'personal' ? profile.personalSquad?.members.length ?? 0 : squad.actorIds.filter(id => live.has(id) && !live.get(id)!.npc.dead).length,
          refittable: unavailable ? 0 : squad.actorIds.filter(id => state.safeActorIds.has(id)
            && (squad.id === 'personal' || live.has(id) && !live.get(id)!.npc.dead)).length,
          members, reason: unavailable || undefined }
      })
      return { allowed, reason, squads }
    },
    options(target, actorId, slot) {
      const profile = read()
      const current = target === 'personal' ? (profile.personalSquad?.members.find(member => member.id === actorId)?.equipment)?.[slot] : (() => {
        const loadout = resolveTownActorEquipment(profile, profile.faction, actorId).loadout
        return slot === 'melee' ? loadout.meleeWeaponId : slot === 'ranged' ? loadout.rangedWeaponId : slot === 'shield' ? loadout.shieldId : loadout.mountId
      })()
      const loadout = target === 'personal' ? undefined : resolveTownActorEquipment(profile, profile.faction, actorId).loadout
      const canRemove = target === 'civilian' || slot !== 'melee' && slot !== 'ranged' || Boolean(slot === 'melee' ? loadout?.rangedWeaponId : loadout?.meleeWeaponId)
      const options: { id: string | null; label: string }[] = canRemove ? [{ id: null, label: '無' }] : []
      for (const id of Object.keys(careerItemTotals(profile)).sort()) {
        const item = WEAPONS[id] ?? ARMORS[id]
        const fits = slot === 'mount' ? (PLAYER_MOUNT_IDS as readonly string[]).includes(id) && (target === 'personal' || careerEquipmentCategory(id) === 'mount') : item?.type === slot
        if (fits && (availableCareerItem(profile, id) > 0 || current === id)) options.push({ id, label: `${itemName(id)} · T${item?.tier ?? careerShopProduct(id)?.tier ?? '?'} · 未分配 ${availableCareerItem(profile, id)}` })
      }
      return options
    },
    change(_target, actorId, slot: PersonalEquipmentSlot, id) {
      const previous = read(), result = changeTownEquipment(read, context(), actorId, slot, id, save)
      const pending = result.changed ? apply(previous, read(), [actorId]) : 0
      return result.changed ? pending ? '配置存好了，下次回城就換上。' : '裝備已保存並套用。'
        : result.reason === 'save-failed' ? '沒存好，裝備都沒變。' : result.reason === 'no-op' ? '保持原裝備。' : '現在換不了：可能還沒回營，或背包裡不夠。'
    },
    bulk,
  }
  return { personal, town: townEquipmentUI(bindings) }
}
