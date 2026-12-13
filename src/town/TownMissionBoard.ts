import { DUEL_ARENA_IDS,DUEL_ARENA_LABELS,defaultDuelArenaForFaction,type DuelArenaId } from '../arena/DuelArenaCatalog'
import { HERO_COMBAT_PROFILES,type HeroCombatProfileId } from '../battle/HeroCombatProfile'
import { getUnitPresetsForFaction,type UnitPresetId } from '../battle/UnitPresetCatalog'
import { getDefenseCampaignStage } from '../campaign/CampaignConfig'
import { CAPTAIN_EAGLE_BATTLE_ID,CAPTAIN_MISSION_CATALOG,CAPTAIN_PATROL_COMMAND_ID,getCaptainMissionAvailability } from '../career/CaptainMissionCatalog'
import type { CaptainPatrolCommandController } from '../career/CaptainPatrolCommandController'
import { ARENA_TRIAL_DEFINITIONS,ARENA_TRIAL_TIERS,arenaTrialGroupsLabel,arenaTrialTeamSizes,isArenaTrialUnlocked,type ArenaTrialTier } from '../career/CareerArenaTrials'
import { careerDuelProgressLabel,careerDuelSubjectRules,careerDuelTierEntries,type CareerDuelSubject } from '../career/CareerDuelSelection'
import type { CareerDuelTier } from '../career/CareerDuelState'
import { HERO_CLASS_NAMES } from '../career/CareerHeroClasses'
import { availableCareerMissionsForPage,defaultCareerMissionPage,getRecruitMissionTemplate,isCareerMissionPageUnlocked,type CareerMissionPage } from '../career/CareerMissionCatalog'
import { CAREER_OUTPOST_STAGES,isCareerOutpostReliefUnlocked,isCareerOutpostUnlocked,resolveCareerReliefMount,type CareerOutpostStageId } from '../career/CareerOutpostMission'
import { CAREER_RANKS,CAREER_RANK_LABELS,type CareerProfile,type CareerRank } from '../career/CareerProfile'
import { MOUNTED_RACES,raceStageOpponentLabel,type RaceId } from '../career/CareerRaceState'
import { selectTownDialogue,type DialogueContext } from '../career/CareerTownDialogue'
import { CAVALRY_SWEEP_BANDITS } from '../career/CavalrySweep'
import { COMMANDER_DECAPITATION_ID,COMMANDER_MISSION_CATALOG,getCommanderMissionAvailability } from '../career/CommanderMissionCatalog'
import { getFourGateSquadOptionAvailability,getTieredFourGateDefenseAvailability,getTieredFourGateDefenseDefinition,selectableFourGateSquadOptions,TIERED_FOUR_GATE_DEFENSE_CATALOG,type FourGateDefenseSquadId,type TieredFourGateDefenseDefinition,type TieredFourGateDefenseId } from '../career/FourGateSiegeAssignment'
import { HEAVY_FIELD_MISSION_CATALOG,getHeavyFieldMissionAvailability } from '../career/HeavyFieldMission'
import { VETERAN_MISSION_CATALOG,getVeteranMissionAvailability } from '../career/VeteranMission'
import { ARENA_TRIAL_INTRO,RECRUIT_BOARD_OUTRO,missionBoardCopy } from './MissionBoardCopy'
import type { TownTutorialController } from './TownTutorialController'

/** A mission the player chose on the board; the scene runs the matching accept transaction. */
export type MissionBoardRequest =
  | { kind: 'mission' | 'veteran' | 'captain' | 'commander' | 'heavy-field'; templateId: string }
  | { kind: 'four-gate-tier'; templateId: TieredFourGateDefenseId; squadId: FourGateDefenseSquadId }
  | { kind: 'outpost'; stageId: CareerOutpostStageId }
  | { kind: 'outpost-relief' }
  | { kind: 'duel'; presetId: UnitPresetId | undefined; tier: CareerDuelTier; mode: 'armed' | 'unarmed'; classId?: HeroCombatProfileId }
  | { kind: 'race'; raceId: RaceId }
  | { kind: 'arena-trial'; tier: ArenaTrialTier; arena: DuelArenaId }

export type MissionBoardPage = CareerMissionPage | 'duel' | 'trial'

/** What the board reads from Town; it never writes the profile itself. */
export interface MissionBoardHost {
  readonly profile: CareerProfile
  readonly tutorial: Pick<TownTutorialController, 'renderReviewContent'> | undefined
  readonly captainPatrol: Pick<CaptainPatrolCommandController, 'selectAvailableSquad' | 'unavailableReason'> | undefined
  /** Friendly force shown on Town defense rows. */
  defenseForce(): { friendlyCombatants: number }
  accept(request: MissionBoardRequest): void
}

export interface MissionBoardView {
  readonly context: DialogueContext
  readonly firstOutpost: boolean
  /** Rebuilds the whole Sergeant dialogue, e.g. after a tab change. */
  reopen(): void
}

function button(parent: HTMLElement, label: string, action: () => void): HTMLButtonElement {
  const b = document.createElement('button'); b.textContent = label; b.className = 'town-button'; b.onclick = action; parent.append(b); return b
}

/**
 * One mission card, read the way a player scans a quest board: the Sergeant's line on what the job means for the town,
 * then goal and forces in one row; exact counts, timings and command rules stay one click away under 「作戰細節」.
 */
function missionCard(faction: CareerProfile['faction'], name: string, copyId: string, facts: string, intel: string): HTMLElement {
  const row = document.createElement('article'); row.className = 'town-product'
  const title = document.createElement('strong'); title.textContent = name
  row.append(title)
  const copy = missionBoardCopy(copyId, faction)
  if (copy) {
    const hook = document.createElement('p'); hook.className = 'town-mission-hook'; hook.textContent = `「${copy.hook}」`
    row.append(hook)
  }
  const summary = document.createElement('small'); summary.className = 'town-mission-facts'; summary.style.whiteSpace = 'pre-line'
  summary.textContent = [copy ? `目標：${copy.goal}` : '', facts].filter(Boolean).join('\n')
  row.append(summary)
  if (copy && intel) {
    const details = document.createElement('details'); details.className = 'town-mission-intel'
    const label = document.createElement('summary'); label.textContent = '作戰細節'
    const body = document.createElement('small'); body.style.whiteSpace = 'pre-line'; body.textContent = intel
    details.append(label, body); row.append(details)
  } else if (intel) {
    const body = document.createElement('small'); body.style.whiteSpace = 'pre-line'; body.textContent = intel
    row.append(body)
  }
  return row
}

/**
 * The Sergeant's mission board: rank tabs, 1v1 (Duel / Racing / review) and Arena Squad Trial pages,
 * plus the selections kept while the board is re-rendered. Rendering only; every accept transaction
 * stays with the Town scene behind {@link MissionBoardHost.accept}.
 */
export class TownMissionBoard {
  /** Selected tab; cleared on promotion so the new rank opens on its default page. */
  page?: MissionBoardPage
  private trialArenaChoice: DuelArenaId | null = null
  private duelActivity: 'duel' | 'race' | 'review' = 'duel'
  /** The Duel list entry kept across re-renders and returns: 'unarmed' or a unit preset ID. */
  private duelSubjectKey = 'unarmed'
  /** Arena chosen on the Duel page; kept across subject/tier changes and reset when the page is reopened. */
  private duelArenaChoice: DuelArenaId | null = null
  /** Tiered four-gate defense mission currently opened for squad selection. */
  private selectedFourGateTemplateId: TieredFourGateDefenseId | null = null

  constructor(private readonly host: MissionBoardHost) {}

  /** Arena for a new formal duel: the player's choice on the Duel page, else the faction default. */
  get selectedDuelArena(): DuelArenaId { return this.duelArenaChoice ?? defaultDuelArenaForFaction(this.host.profile.faction) }

  /** Renders the tab bar and the selected page under the Sergeant's dialogue. */
  render(panel: HTMLElement, view: MissionBoardView): void {
    const { context, firstOutpost } = view
    const defaultPage = defaultCareerMissionPage(this.host.profile)
    const requestedPage = this.page ?? defaultPage
    const selectedPage = requestedPage !== 'duel' && requestedPage !== 'trial' && !isCareerMissionPageUnlocked(this.host.profile, requestedPage) ? defaultPage : requestedPage
    this.page = selectedPage
    const tabs = document.createElement('nav'); tabs.className = 'town-mission-tabs'; tabs.setAttribute('aria-label', '任務分類')
    for (const [page, label] of [['recruit', '新兵任務'], ['soldier', '士兵任務'], ['veteran', '老兵任務'], ['captain', '隊長任務'], ['commander', '指揮官任務'], ['duel', '1v1 單挑'], ['trial', '競技場軍團試煉']] as const) {
      const tab = document.createElement('button'); tab.className = 'town-button'; tab.textContent = label
      tab.setAttribute('aria-pressed', String(page === selectedPage))
      tab.disabled = page !== 'duel' && page !== 'trial' && !isCareerMissionPageUnlocked(this.host.profile, page)
      if (tab.disabled) tab.textContent += ` · 需晉升為${CAREER_RANK_LABELS[page as CareerRank]}`
      tab.onclick = () => { this.page = page; this.selectedFourGateTemplateId = null; view.reopen() }
      tabs.append(tab)
    }
    panel.append(tabs)
    const activeFourGatePicker = this.selectedFourGateTemplateId ? getTieredFourGateDefenseDefinition(this.selectedFourGateTemplateId) : null
    if (activeFourGatePicker && activeFourGatePicker.minRank === selectedPage) {
      this.renderFourGateSquadPicker(panel, activeFourGatePicker, view)
      return
    }
    this.selectedFourGateTemplateId = null
    if (selectedPage === 'duel') { this.renderOneVOnePage(panel); return }
    if (selectedPage === 'trial') { this.renderArenaTrialPage(panel); return }
    if (selectedPage === 'veteran') { this.renderVeteranPage(panel, view); return }
    if (selectedPage === 'captain') { this.renderCaptainPage(panel, view); return }
    if (selectedPage === 'commander') { this.renderCommanderPage(panel); return }
    if (selectedPage === 'soldier') {
      if (firstOutpost) {
        const outpost = document.createElement('p'); outpost.className = 'town-summary'
        outpost.textContent = selectTownDialogue(context, 'soldierFirstOutpost')
        panel.append(outpost)
      }
      if (this.host.profile.rank !== 'recruit') {
        const heading = document.createElement('h3'); heading.textContent = '前哨防守'; panel.append(heading)
        for (const stageId of CAREER_OUTPOST_STAGES) {
          const stage = getDefenseCampaignStage(stageId)
          const unlocked = isCareerOutpostUnlocked(this.host.profile, stageId)
          const completed = this.host.profile.completedOutpostStages?.includes(stageId)
          const row = missionCard(this.host.profile.faction, '前哨防守 ' + ['I', 'II', 'III'][stageId - 1], `outpost-${stageId}`,
            `守軍 ${stage.defenderDeployment.maxUnits} 人＋你｜敵軍 ${stage.attackerArmy.totalUnits} 人｜${completed ? '已完成，可重複挑戰' : unlocked ? '可接取' : '需要晉升為士兵'}`,
            '你是守軍中的一名士兵，聽從隊長命令；戰死後可繼續觀戰。')
          if (unlocked) button(row, '接受防守任務', () => this.host.accept({ kind: 'outpost', stageId }))
          panel.append(row)
        }
      }
      const reliefUnlocked = isCareerOutpostReliefUnlocked(this.host.profile)
      const reliefMountReady = Boolean(resolveCareerReliefMount(this.host.profile))
      const relief = missionCard(this.host.profile.faction, '騎兵救援', 'outpost-relief',
        `我方 50 騎（含你）｜敵軍 60 人${!reliefUnlocked ? '｜需要晉升為士兵' : !reliefMountReady ? '｜需要一匹可使用的自有坐騎' : ''}`,
        '殲滅全部敵軍。你戰死後可繼續觀戰。')
      if (reliefUnlocked && reliefMountReady) button(relief, '接受騎兵救援', () => this.host.accept({ kind: 'outpost-relief' }))
      panel.append(relief)
      this.appendTieredFourGateRows(panel, 'soldier', view)
    }
    const missions = availableCareerMissionsForPage(this.host.profile, selectedPage)
      .filter(template => template.kind !== 'commander-four-gate-defense')
    if (selectedPage === 'recruit' && !resolveCareerReliefMount(this.host.profile)) {
      const row = missionCard(this.host.profile.faction, '騎兵清剿', 'career-cavalry-sweep', '需要一匹自有坐騎（可到馬店購買）',
        getRecruitMissionTemplate('career-cavalry-sweep')?.briefing ?? '')
      const locked = document.createElement('button'); locked.textContent = '需要坐騎'; locked.disabled = true; row.append(locked)
      panel.append(row)
    }
    const list = document.createElement('div'); list.className = 'town-products'; panel.append(list)
    for (const template of missions) {
      if (!('risk' in template)) continue
      const enemy = template.kind === 'cavalry-sweep' ? CAVALRY_SWEEP_BANDITS : template.kind === 'bandit' ? template.banditCount : null
      const row = missionCard(this.host.profile.faction, template.name, template.id,
        enemy === null ? '' : `我方 ${template.friendlyCombatants} 人（含你）｜盜匪 ${enemy} 人｜風險 ${template.risk}`,
        template.kind === 'cavalry-sweep' ? `${template.briefing}\n你只能跟隨騎兵隊行動，無指揮權。` : template.briefing)
      button(row, '接受任務', () => this.host.accept({ kind: 'mission', templateId: template.id }))
      list.append(row)
    }
    if (selectedPage === 'recruit') {
      const summary = document.createElement('p'); summary.className = 'town-summary'
      summary.textContent = RECRUIT_BOARD_OUTRO[this.host.profile.faction]
      panel.append(summary)
    }
  }
  private renderVeteranPage(panel: HTMLElement, view: MissionBoardView): void {
    for (const definition of VETERAN_MISSION_CATALOG) {
      const row = missionCard(this.host.profile.faction, definition.name, definition.id, `我方 ${definition.friendlyCombatants} 人（含你）｜敵軍 ${definition.enemyCombatants} 人`,
        `${definition.briefing}\n你無指揮權；戰死後可觀戰。`)
      const availability = getVeteranMissionAvailability(this.host.profile, definition.id)
      const accept = document.createElement('button'); accept.className = 'town-button'
      accept.textContent = availability.unlocked ? '接受任務' : availability.reason ?? '目前無法接取'
      accept.disabled = !availability.unlocked
      accept.onclick = () => this.host.accept({ kind: 'veteran', templateId: definition.id })
      row.append(accept); panel.append(row)
    }
    this.appendTieredFourGateRows(panel, 'veteran', view)
    this.appendHeavyFieldRows(panel, 'veteran')
  }
  private appendCommandHowTo(panel: HTMLElement): void {
    const tip = document.createElement('p'); tip.className = 'town-summary'
    tip.textContent = '指揮方式：戰鬥中按 Q 進入命令模式，滾輪選擇部隊、中鍵確認，再選擇攻擊、防禦等命令。'
    panel.append(tip)
  }
  private renderCaptainPage(panel: HTMLElement, view: MissionBoardView): void {
    this.appendCommandHowTo(panel)
    for (const definition of CAPTAIN_MISSION_CATALOG) {
      const availability = getCaptainMissionAvailability(this.host.profile, definition.id)
      const patrol = definition.id === CAPTAIN_PATROL_COMMAND_ID ? this.host.captainPatrol?.selectAvailableSquad() : null
      const patrolMissing = definition.id === CAPTAIN_PATROL_COMMAND_ID && !patrol
      const facts = patrolMissing ? this.host.captainPatrol?.unavailableReason ?? '巡邏隊還沒有集合完畢，請稍後再接取任務。'
        : definition.id === CAPTAIN_EAGLE_BATTLE_ID ? `你的 ${this.host.profile.personalSquad?.members.length ?? 0} 名私兵會一同參戰`
        : `我方 ${definition.friendlyCombatants} 人（含你）｜敵軍 ${definition.enemyCombatants} 人`
      const rules = definition.id === CAPTAIN_EAGLE_BATTLE_ID ? '私兵依原本裝備參加空戰或地面作戰。' : '正式部隊與私兵可分別下令；兩者的有效戰績都會計入軍功。'
      const row = missionCard(this.host.profile.faction, definition.name, definition.id, facts, `${definition.briefing}\n${rules}`)
      const accept = document.createElement('button'); accept.className = 'town-button'
      accept.disabled = !availability.unlocked || definition.id === CAPTAIN_PATROL_COMMAND_ID && !patrol
      accept.textContent = availability.unlocked ? accept.disabled ? '巡邏隊暫時不可用' : '接受任務' : availability.reason ?? '目前無法接取'
      accept.onclick = () => this.host.accept({ kind: 'captain', templateId: definition.id })
      row.append(accept); panel.append(row)
    }
    this.appendTieredFourGateRows(panel, 'captain', view)
    this.appendHeavyFieldRows(panel, 'captain')
  }
  private renderCommanderPage(panel: HTMLElement): void {
    this.appendCommandHowTo(panel)
    for (const definition of COMMANDER_MISSION_CATALOG) {
      const availability = getCommanderMissionAvailability(this.host.profile, definition.id)
      const survival = '你戰死後可繼續觀戰，只要仍有友軍存活，戰鬥就會繼續。'
      const enemy = definition.id === COMMANDER_DECAPITATION_ID ? '全城守軍' : `${definition.enemyCombatants} 人`
      const row = missionCard(this.host.profile.faction, definition.name, definition.id, `我方 ${definition.friendlyCombatants} 人（含你）｜敵軍 ${enemy}`,
        `${definition.briefing}\n${survival}`)
      const accept = document.createElement('button'); accept.className = 'town-button'
      accept.disabled = !availability.unlocked
      accept.textContent = availability.unlocked ? '接受任務' : availability.reason ?? '目前無法接取'
      accept.onclick = () => this.host.accept({ kind: 'commander', templateId: definition.id })
      row.append(accept); panel.append(row)
    }
  }
  private appendTieredFourGateRows(panel: HTMLElement, minRank: 'soldier' | 'veteran' | 'captain', view: MissionBoardView): void {
    for (const definition of TIERED_FOUR_GATE_DEFENSE_CATALOG.filter(entry => entry.minRank === minRank)) {
      const availability = getTieredFourGateDefenseAvailability(this.host.profile, definition.id)
      const roleNote = definition.leadsAssignedSquad
        ? `可從全部 ${definition.selectableSquadIds.length} 支守城部隊中擇一領導，並可攜帶 HR 私兵；備戰 ${definition.preparationSeconds} 秒。`
        : `可從 ${definition.selectableSquadIds.length} 支守城部隊中擇一加入，無指揮權；開局直接部署在該部隊旁，備戰 ${definition.preparationSeconds} 秒。`
      const row = missionCard(
        this.host.profile.faction,
        definition.name,
        definition.id,
        `我方 ${definition.friendlyCombatants} 人（含你）｜敵軍 ${definition.enemyCombatants} 人｜風險 ${definition.risk}`,
        `${definition.briefing}\n${roleNote}`,
      )
      const open = document.createElement('button'); open.className = 'town-button'
      open.textContent = availability.unlocked
        ? definition.leadsAssignedSquad ? '選擇領導部隊' : '選擇加入部隊'
        : availability.reason ?? '目前無法接取'
      open.disabled = !availability.unlocked
      open.onclick = () => { this.selectedFourGateTemplateId = definition.id; view.reopen() }
      row.append(open); panel.append(row)
    }
  }
  private renderFourGateSquadPicker(panel: HTMLElement, definition: TieredFourGateDefenseDefinition, view: MissionBoardView): void {
    button(panel, '← 返回任務列表', () => { this.selectedFourGateTemplateId = null; view.reopen() })
    const heading = document.createElement('h3')
    heading.textContent = definition.leadsAssignedSquad ? `${definition.name} · 選擇要領導的部隊` : `${definition.name} · 選擇要加入的部隊`
    panel.append(heading)
    const summary = document.createElement('p'); summary.className = 'town-summary'
    summary.textContent = definition.leadsAssignedSquad
      ? `開局將直接部署在你所選部隊旁（備戰 ${definition.preparationSeconds} 秒，可按 H 跳過）。按 Q 只能指揮所選部隊與你的 HR 私兵，其餘 8 隊交由守城 AI 作戰。`
      : `開局將直接部署在你所選部隊旁（備戰 ${definition.preparationSeconds} 秒，可按 H 跳過）。此身分無指揮權，戰死後可繼續觀戰。`
    panel.append(summary)
    const list = document.createElement('div'); list.className = 'town-products'; panel.append(list)
    for (const option of selectableFourGateSquadOptions(definition.id)) {
      const availability = getFourGateSquadOptionAvailability(this.host.profile, definition.id, option.squadId)
      const row = document.createElement('article'); row.className = 'town-product'
      const title = document.createElement('strong')
      title.textContent = `${option.label} · 難度：${option.difficulty}`
      const detail = document.createElement('small'); detail.className = 'town-mission-facts'
      detail.textContent = option.requiresMount ? `${option.positionSummary}｜需自有坐騎` : option.positionSummary
      const choose = document.createElement('button'); choose.className = 'town-button'
      choose.disabled = !availability.unlocked
      choose.textContent = availability.unlocked
        ? definition.leadsAssignedSquad ? '領導此部隊並出戰' : '加入此部隊並出戰'
        : availability.reason ?? '目前無法選擇'
      choose.onclick = () => {
        this.selectedFourGateTemplateId = null
        this.host.accept({ kind: 'four-gate-tier', templateId: definition.id, squadId: option.squadId })
      }
      row.append(title, detail, choose)
      list.append(row)
    }
  }
  private appendHeavyFieldRows(panel: HTMLElement, minRank: 'soldier' | 'veteran' | 'captain'): void {
    for (const definition of HEAVY_FIELD_MISSION_CATALOG.filter(entry => entry.minRank === minRank)) {
      const availability = getHeavyFieldMissionAvailability(this.host.profile, definition.id)
      const row = missionCard(this.host.profile.faction, definition.name, definition.id, `我方 ${definition.friendlyCombatants} 人（含你）｜敵軍 ${definition.enemyCombatants} 人｜風險 ${definition.risk}`,
        `${definition.briefing}\n${CAREER_RANKS.indexOf(this.host.profile.rank) >= CAREER_RANKS.indexOf('captain') ? '你可以帶私兵並下令。' : '你無指揮權。'}`)
      const accept = document.createElement('button'); accept.className = 'town-button'
      accept.textContent = availability.unlocked ? '接受任務' : availability.reason ?? '目前無法接取'
      accept.disabled = !availability.unlocked
      accept.onclick = () => this.host.accept({ kind: 'heavy-field', templateId: definition.id })
      row.append(accept); panel.append(row)
    }
  }
  private renderOneVOnePage(panel: HTMLElement): void {
    this.duelArenaChoice = null
    const activities = [['duel', '單挑 Duel'], ['race', '繞城賽馬 Racing'], ['review', '重溫入伍旅程']] as const
    const tabs = document.createElement('nav'); tabs.className = 'town-mission-tabs'; tabs.style.position = 'static'
    tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '1 v 1 對決種類')
    const content = document.createElement('section'); content.id = 'town-one-v-one-content'
    content.setAttribute('role', 'tabpanel')
    const buttons = activities.map(([activity, label]) => {
      const tab = document.createElement('button'); tab.className = 'town-button'; tab.textContent = label
      tab.id = `town-one-v-one-${activity}`; tab.setAttribute('role', 'tab')
      tab.setAttribute('aria-controls', content.id)
      tab.onclick = () => { this.duelActivity = activity; render() }
      tab.onkeydown = event => {
        const index = activities.findIndex(([id]) => id === activity)
        const next = event.key === 'ArrowRight' ? (index + 1) % activities.length
          : event.key === 'ArrowLeft' ? (index + activities.length - 1) % activities.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? activities.length - 1 : null
        if (next === null) return
        event.preventDefault(); this.duelActivity = activities[next][0]; render(); buttons[next].focus()
      }
      tabs.append(tab); return tab
    })
    const render = () => {
      buttons.forEach((tab, index) => {
        const selected = activities[index][0] === this.duelActivity
        tab.setAttribute('aria-selected', String(selected)); tab.tabIndex = selected ? 0 : -1
        if (selected) content.setAttribute('aria-labelledby', tab.id)
      })
      content.replaceChildren()
      if (this.duelActivity === 'race') this.renderRacePage(content)
      else if (this.duelActivity === 'review') {
        if (this.host.tutorial) this.host.tutorial.renderReviewContent(content)
        else {
          const heading = document.createElement('h3'); heading.textContent = '重溫入伍旅程'; content.append(heading)
          const desc = document.createElement('p'); desc.className = 'town-summary'
          desc.textContent = '目前尚無已完成的訓練課程可供重溫。'
          content.append(desc)
        }
      }
      else this.openDuelSelection(content)
      panel.scrollTop = 0
      content.scrollTop = 0
    }
    panel.append(tabs, content); render()
  }
  /**
   * One page, two columns: the left list picks WHAT to fight as (bare fists or a unit type) and the right ladder shows its
   * T1–T5 state. A T4/T5 class is chosen on the tier row itself, so every Duel is at most three clicks and no step replaces the page.
   */
  private openDuelSelection(panel: HTMLElement, selectedKey = this.duelSubjectKey): void {
    this.duelSubjectKey = selectedKey
    const presets = getUnitPresetsForFaction(this.host.profile.faction)
    const subjectOf = (key: string): CareerDuelSubject => {
      const preset = key === 'unarmed' ? undefined : presets.find(p => p.id === key)
      return preset ? { kind: 'unit', preset } : { kind: 'unarmed' }
    }
    const subjects: [string, CareerDuelSubject][] = [['unarmed', { kind: 'unarmed' }], ...presets.map(preset => [preset.id, { kind: 'unit', preset }] as [string, CareerDuelSubject])]
    if (!subjects.some(([key]) => key === selectedKey)) selectedKey = this.duelSubjectKey = 'unarmed'
    const root = document.createElement('div'); root.className = 'duel-picker'
    const list = document.createElement('div'); list.className = 'duel-picker-list'; list.setAttribute('role', 'group'); list.setAttribute('aria-label', '對手種類')
    const ladder = document.createElement('section'); ladder.className = 'duel-picker-ladder'
    const rows = new Map<string, HTMLButtonElement>()
    const renderLadder = () => {
      const subject = subjectOf(this.duelSubjectKey), unarmed = subject.kind === 'unarmed'
      ladder.replaceChildren()
      const heading = document.createElement('h3'); heading.textContent = unarmed ? '🥊 空手對戰' : `${subject.preset.nameZh} · 單挑等級`
      const rules = document.createElement('p'); rules.className = 'duel-rules'; rules.textContent = careerDuelSubjectRules(subject)
      ladder.append(heading, rules)
      for (const entry of careerDuelTierEntries(this.host.profile, subject)) {
        const row = document.createElement('article'); row.className = `duel-tier duel-tier-${entry.status}`
        const head = document.createElement('div'); head.className = 'duel-tier-head'
        const title = document.createElement('strong'); title.textContent = `T${entry.tier}`
        const state = document.createElement('span'); state.className = 'duel-tier-state'
        state.textContent = entry.status === 'completed' ? '✓ 已完成' : entry.status === 'available' ? '可挑戰' : '🔒 未解鎖'
        head.append(title, state)
        const details = document.createElement('small')
        details.textContent = entry.status === 'locked' ? entry.requirement! : `對手：${entry.opponent}`
        row.append(head, details)
        if (entry.status !== 'locked') {
          const actions = document.createElement('div'); actions.className = 'duel-tier-actions'
          if (entry.classes.length) for (const option of entry.classes) {
            const profile = HERO_COMBAT_PROFILES[option.combatProfileId]
            const choice = document.createElement('div'); choice.className = 'duel-class'
            button(choice, `挑戰 ${HERO_CLASS_NAMES[option.combatProfileId].zh}`, () => this.host.accept({ kind: 'duel', presetId: subject.kind === 'unit' ? subject.preset.id : undefined, tier: entry.tier, mode: 'armed', classId: option.combatProfileId }))
            const stats = document.createElement('small'); stats.textContent = `生命 ${profile.maxHp} · 傷害 ×${profile.damageMultiplier} · 承傷 ×${profile.damageTakenMultiplier}`
            choice.append(stats); actions.append(choice)
          } else button(actions, entry.status === 'completed' ? '再次挑戰' : '接受單挑', () => this.host.accept({ kind: 'duel', presetId: unarmed ? undefined : subject.preset.id, tier: entry.tier, mode: unarmed ? 'unarmed' : 'armed' }))
          row.append(actions)
        }
        ladder.append(row)
      }
    }
    for (const [key, subject] of subjects) {
      const unarmed = subject.kind === 'unarmed'
      const button = document.createElement('button'); button.className = 'town-button duel-subject'
      const name = document.createElement('span'); name.textContent = unarmed ? '🥊 空手對戰' : subject.preset.nameZh
      const progress = document.createElement('small'); progress.textContent = `${careerDuelProgressLabel(this.host.profile, subject)}`
      button.append(name, progress)
      button.onclick = () => {
        this.duelSubjectKey = key
        rows.forEach((b, k) => b.setAttribute('aria-pressed', String(k === key)))
        renderLadder()
      }
      button.setAttribute('aria-pressed', String(key === this.duelSubjectKey)); rows.set(key, button); list.append(button)
    }
    renderLadder()
    root.append(list, ladder)
    panel.replaceChildren(this.duelArenaSelector(), root)
  }
  /** Single choice above the ladder; any culture may fight in either arena, which never changes rules or rewards. */
  private duelArenaSelector(): HTMLElement {
    const bar = document.createElement('div'); bar.className = 'duel-arena-select'
    bar.setAttribute('role', 'radiogroup'); bar.setAttribute('aria-label', '單挑場地')
    const label = document.createElement('strong'); label.textContent = '單挑場地'; bar.append(label)
    const options = DUEL_ARENA_IDS.map(id => {
      const option = document.createElement('button')
      option.className = 'town-button duel-arena-option'
      option.setAttribute('role', 'radio'); option.textContent = DUEL_ARENA_LABELS[id]
      option.onclick = () => { this.duelArenaChoice = id; sync() }
      bar.append(option); return { id, option }
    })
    const selected = () => this.duelArenaChoice ?? defaultDuelArenaForFaction(this.host.profile.faction)
    const sync = () => options.forEach(({ id, option }) => {
      const checked = id === selected()
      option.setAttribute('aria-checked', String(checked)); option.tabIndex = checked ? 0 : -1
    })
    sync()
    return bar
  }
  private renderRacePage(panel: HTMLElement): void {
    const racing = document.createElement('h3'); racing.textContent = 'Mounted Circuit Racing · 繞城賽馬'; panel.append(racing)
    for (const race of MOUNTED_RACES) {
      const row = document.createElement('article'); row.className = 'town-product'
      const name = document.createElement('strong'); name.textContent = `${race.name} · 指揮官 · ${raceStageOpponentLabel(race)}`
      const details = document.createElement('small')
      details.textContent = `指揮官 ${race.sprint ? 'Sprint' : 'Normal（不衝刺）'} · 玩家可衝刺 · 勝利 ${race.merit} 軍功 · ${this.host.profile.completedRaceIds?.includes(race.id) ? '已完成' : '未完成'}`
      const accept = button(row, '接受賽馬', () => this.host.accept({ kind: 'race', raceId: race.id }))
      accept.disabled = Boolean(this.host.profile.activeRace || this.host.profile.activeMission || this.host.profile.activeOutpostMission)
      row.prepend(name, details); panel.append(row)
    }
  }
  /** Independent of 1v1 and racing: its own board, its own saved mission, its own settlement. */
  private renderArenaTrialPage(panel: HTMLElement): void {
    const content = document.createElement('section'); content.id = 'town-arena-trial-content'
    const render = (): void => {
      const arena = this.trialArenaChoice ?? defaultDuelArenaForFaction(this.host.profile.faction)
      content.replaceChildren()
      const intro = document.createElement('p'); intro.className = 'town-summary'
      intro.textContent = `${ARENA_TRIAL_INTRO[this.host.profile.faction]}可重複挑戰並取得軍功。`
      const arenas = document.createElement('div'); arenas.setAttribute('role', 'group'); arenas.setAttribute('aria-label', '試煉場地')
      for (const id of DUEL_ARENA_IDS) {
        const choice = document.createElement('button'); choice.className = 'town-button'; choice.textContent = DUEL_ARENA_LABELS[id]
        choice.setAttribute('aria-pressed', String(id === arena))
        choice.onclick = () => { this.trialArenaChoice = id; render() }
        arenas.append(choice)
      }
      content.append(intro, arenas)
      for (const tier of ARENA_TRIAL_TIERS) {
        const definition = ARENA_TRIAL_DEFINITIONS[tier], sizes = arenaTrialTeamSizes(tier)
        const row = document.createElement('article'); row.className = 'duel-tier'; row.dataset.trialTier = String(tier)
        const head = document.createElement('div'); head.className = 'duel-tier-head'
        const title = document.createElement('strong'); title.textContent = `T${tier} ${definition.label}`
        const unlocked = isArenaTrialUnlocked(this.host.profile, tier)
        const state = document.createElement('span'); state.className = 'duel-tier-state'; state.textContent = unlocked ? '可挑戰' : `🔒 需晉升為${CAREER_RANK_LABELS[definition.requiredRank]}`
        head.append(title, state)
        const details = document.createElement('small'); details.style.whiteSpace = 'pre-line'
        details.textContent = `我方 ${sizes.friendly} 人（含你）：${arenaTrialGroupsLabel(definition.friendly)}\n對手 ${sizes.enemy} 人：${arenaTrialGroupsLabel(definition.enemy)}`
        row.append(head, details)
        if (unlocked) button(row, '接受試煉', () => this.host.accept({ kind: 'arena-trial', tier, arena }))
        content.append(row)
      }
    }
    panel.append(content); render()
  }}
