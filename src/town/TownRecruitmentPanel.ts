import { canRecruitPersonalSquad, PERSONAL_SQUAD_LIMIT } from '../career/CareerPersonalSquad'
import { heavyCavalryRecruitmentChoice, PERSONAL_RECRUITMENT_ROLES, PERSONAL_ROLE_NAMES, personalHeroOptions, resolvePersonalRecruitment, type PersonalRecruitmentChoice } from '../career/CareerRecruitmentCatalog'
import { heroClassLabel } from '../career/CareerHeroClasses'
import { resolveCharacterIdentity } from '../combat/CharacterIdentity'
import type { CareerProfile } from '../career/CareerProfile'
import { WEAPONS } from '../rpg/WeaponDatabase'
import { ARMORS } from '../rpg/ArmorDatabase'

/** Batch sizes offered at HR; the last open seats are always offered as one batch too. */
export function personalRecruitmentQuantities(profile: Pick<CareerProfile, 'personalSquad'>): number[] {
  const open = PERSONAL_SQUAD_LIMIT - (profile.personalSquad?.members.length ?? 0)
  return [...new Set([1, 5, 10, 20, open].filter(value => value >= 1 && value <= open))].sort((a, b) => a - b)
}

const RECRUIT_MOUNT_NAMES: Partial<Record<string, string>> = { horse: '軍用戰馬', 'armored-horse': '重甲戰馬', 'snow-leopard': '雪豹' }

export function personalRecruitmentPresentation(profile: CareerProfile, choice: PersonalRecruitmentChoice, serviceAvailable: boolean, quantity = 1) {
  const product = resolvePersonalRecruitment(profile.faction, choice)
  const count = profile.personalSquad?.members.length ?? 0
  const total = (product?.price ?? 0) * quantity
  const reason = !serviceAvailable ? '人資官目前無法服務。' : !product ? '這個組合招不到人，換一個吧。'
    : !canRecruitPersonalSquad(profile, product.type) ? product.type === 'commander' ? '要先升任指揮官。' : '需要正式任命為隊長。'
    : count >= PERSONAL_SQUAD_LIMIT ? '私兵已達 30 人上限。'
    : count + quantity > PERSONAL_SQUAD_LIMIT ? `只剩 ${PERSONAL_SQUAD_LIMIT - count} 個空位，請減少人數。`
    : profile.availableMerit < total ? `軍功不足，還差 ${(total - profile.availableMerit).toLocaleString()} 軍功。` : undefined
  if (!product) return { product, reason, total, summary: reason!, lines: [] as { label: string; value: string }[] }
  const item = (id: string | null) => {
    const data = id ? WEAPONS[id] ?? ARMORS[id] : undefined
    return data ? `${data.name} · T${data.tier}` : '無'
  }
  const identity = resolveCharacterIdentity({ characterFaction: product.characterFaction, characterTier: product.characterTier,
    heroArchetype: product.heroArchetype, visualAssetId: product.visualAssetId })
  const hero = identity.combatProfileId ? heroClassLabel(identity.combatProfileId) : '普通士兵'
  const roleName = product.heavyCavalry ? '重騎兵' : PERSONAL_ROLE_NAMES[product.recruitmentRole]
  const lines = [
    { label: '身分', value: `${profile.faction === 'roman' ? '羅馬' : '維京'} · T${product.characterTier} · ${hero} · ${roleName}` },
    { label: '生命', value: String(product.maxHp) },
    { label: '主武器', value: item(product.equipment.ranged ?? product.equipment.melee) },
    ...(product.equipment.ranged ? [{ label: '備用近戰', value: item(product.equipment.melee) }] : []),
    { label: '盾牌', value: item(product.equipment.shield) },
    { label: '坐騎', value: product.equipment.mount ? RECRUIT_MOUNT_NAMES[product.equipment.mount] ?? '軍用戰馬' : '無' },
    { label: '單價', value: `${product.price.toLocaleString()} 軍功` },
  ]
  return { product, reason, total, lines, summary: [
    `${profile.faction === 'roman' ? '羅馬 Roman' : '維京 Viking'} · 人物 T${product.characterTier} · ${hero} · ${roleName}`,
    `招募費用：${product.price.toLocaleString()} 軍功 × ${quantity} 人 = ${total.toLocaleString()} 軍功 · 基礎生命值：${product.maxHp}`,
    `目前私兵：${count} / ${PERSONAL_SQUAD_LIMIT} 人 · 可用軍功：${profile.availableMerit.toLocaleString()}`,
    ...(reason ? [reason] : []),
  ].join('\n') }
}

/** The panel only submits a choice and a head count; the transaction resolves price and grants again. */
export function appendPersonalRecruitmentConfigurator(parent: HTMLElement, options: {
  readProfile(): CareerProfile
  serviceAvailable(): boolean
  choice: PersonalRecruitmentChoice
  onChoice(choice: PersonalRecruitmentChoice): void
  recruit(choice: PersonalRecruitmentChoice, quantity: number): void
}): void {
  const row = document.createElement('section'); row.className = 'town-recruit'
  row.setAttribute('aria-label', '招募私兵')
  const form = document.createElement('div'); form.className = 'town-recruit-form'
  const select = (labelText: string, entries: readonly (readonly [string, string])[]) => {
    const label = document.createElement('label'); label.className = 'town-field'
    const caption = document.createElement('span'); caption.textContent = labelText
    const input = document.createElement('select'); input.className = 'town-purchase-select'; input.setAttribute('aria-label', labelText)
    for (const [value, text] of entries) { const option = document.createElement('option'); option.value = value; option.textContent = text; input.append(option) }
    label.append(caption, input); form.append(label); return { label, input }
  }
  const faction = options.readProfile().faction
  const tier = select('士兵等級', [1, 2, 3, 4, 5].map(value => [String(value), value === 1 ? 'T1（最弱）' : value === 5 ? 'T5（最強）' : `T${value}`]))
  // Heavy Cavalry fixes the role and, at T4/T5, the elite heavy body: those controls hide while it is on.
  const heavy = select('重騎兵', [['no', '否'], ['yes', '是（重騎兵預設裝備）']])
  // Each hero control lists only the recruiting faction's own classes; the tier decides which one is shown.
  const heroSelect = (labelText: string, heroTier: 4 | 5) => select(labelText, personalHeroOptions(faction, heroTier).map(option => [option.key, option.label]))
  const hero4 = heroSelect('T4 英雄類型', 4), hero5 = heroSelect('T5 英雄選項', 5)
  const role = select('招募兵種', PERSONAL_RECRUITMENT_ROLES.map(value => [value, PERSONAL_ROLE_NAMES[value]]))
  const quantities = personalRecruitmentQuantities(options.readProfile())
  const quantity = select('人數', (quantities.length ? quantities : [1]).map(value => [String(value), `${value} 人`]))
  const initial = options.choice
  tier.input.value = String(initial.characterTier)
  heavy.input.value = initial.heavyCavalry ? 'yes' : 'no'
  const initialKey = initial.visualAssetId ?? initial.heroArchetype
  for (const control of [hero4, hero5]) control.input.value = [...control.input.children].some(option => (option as HTMLOptionElement).value === initialKey) ? initialKey! : (control.input.children[0] as HTMLOptionElement).value
  role.input.value = initial.recruitmentRole
  const sheet = document.createElement('dl'); sheet.className = 'town-recruit-sheet'; sheet.setAttribute('aria-live', 'polite')
  const footer = document.createElement('div'); footer.className = 'town-recruit-footer'
  const total = document.createElement('p'); total.className = 'town-recruit-total'
  const reason = document.createElement('p'); reason.className = 'town-recruit-reason'; reason.setAttribute('role', 'status')
  const button = document.createElement('button'); button.className = 'town-button town-button-primary'
  footer.append(total, button)
  let choice = options.choice
  const refresh = () => {
    const characterTier = Number(tier.input.value) as PersonalRecruitmentChoice['characterTier']
    const heavyCavalry = heavy.input.value === 'yes'
    hero4.label.hidden = heavyCavalry || characterTier !== 4; hero4.input.disabled = hero4.label.hidden
    hero5.label.hidden = heavyCavalry || characterTier !== 5; hero5.input.disabled = hero5.label.hidden
    role.label.hidden = heavyCavalry; role.input.disabled = heavyCavalry
    const picked = characterTier >= 4 ? personalHeroOptions(faction, characterTier).find(option => option.key === (characterTier === 4 ? hero4 : hero5).input.value) : undefined
    choice = heavyCavalry ? heavyCavalryRecruitmentChoice(faction, characterTier) : { characterTier, recruitmentRole: role.input.value as PersonalRecruitmentChoice['recruitmentRole'],
      ...(picked ? { heroArchetype: picked.heroArchetype, ...(picked.visualAssetId ? { visualAssetId: picked.visualAssetId } : {}) } : {}) }
    options.onChoice(choice)
    const count = Number(quantity.input.value) || 1
    const view = personalRecruitmentPresentation(options.readProfile(), choice, options.serviceAvailable(), count)
    sheet.textContent = ''
    for (const line of view.lines) {
      const term = document.createElement('dt'); term.textContent = line.label
      const value = document.createElement('dd'); value.textContent = line.value
      sheet.append(term, value)
    }
    const profile = options.readProfile()
    total.textContent = `合計 ${view.total.toLocaleString()} 軍功 · 剩餘 ${Math.max(0, profile.availableMerit - view.total).toLocaleString()}`
    reason.textContent = view.reason ?? ''; reason.hidden = !view.reason
    button.textContent = `招募 ${count} 人`
    button.disabled = Boolean(view.reason); button.title = view.reason ?? ''
  }
  for (const control of [tier.input, heavy.input, hero4.input, hero5.input, role.input, quantity.input]) control.onchange = refresh
  button.onclick = () => {
    refresh()
    if (!button.disabled) options.recruit(choice, Number(quantity.input.value) || 1)
  }
  row.append(form, sheet, reason, footer); parent.append(row); refresh()
}
