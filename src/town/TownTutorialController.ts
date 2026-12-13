import { Vector3 } from 'three'
import type { ArmyHudRoster } from '../battle/ArmyCommandHudRoster'
import type { ArmyCommandTarget } from '../battle/CommandTarget'
import type { TacticalOrder } from '../battle/TacticalOrder'
import type { CareerProfile } from '../career/CareerProfile'
import { cloneCareerProfile } from '../career/CareerProfile'
import { careerShopProduct } from '../career/CareerShopCatalog'
import {
  careerTutorialRemainingRewardMerit,
  claimCareerTutorialReward,
  deferCareerTutorial,
  hardSkipCareerTutorial,
  hasCareerTutorialHorse,
  recordCareerTutorialOperation,
  startCareerTutorial,
} from '../career/CareerTutorial'
import { CAREER_TUTORIAL_OPERATIONS, CAREER_TUTORIAL_STAGES, type CareerTutorialStageId } from '../career/CareerTutorialState'
import { MissionGuide } from '../career/MissionGuide'
import type { CommandWatchtowerLayout } from './TownCommandWatchtowerLayout'
import { townShopProducts } from './TownRules'
import { TownTutorialHUD, type TutorialHudMeta } from './TownUI'

export interface TownTutorialHost {
  profile(): CareerProfile
  commit(profile: CareerProfile): boolean
  peaceful(): boolean
  blocked(): boolean
  playerPosition(): Vector3
  playerHorse(): boolean
  cameraYaw(): number
  npcPosition(id: string): Vector3 | null
  tower: CommandWatchtowerLayout
  roster(): ArmyHudRoster
  launch(stage: 'recruit' | 'captain', replay: boolean): boolean
  duel(): void
  closePanel(): void
  /** True while the Town story arrow is showing; passive or deferred tutorial hints then stay quiet. */
  storyGuiding?(): boolean
  openRecruitmentPanel?(): void
  /** Opens a service's original panel, bypassing the optional tutorial dialogue. */
  openServices?(serviceId: string): void
  openPanel?(title: string, text: string): HTMLDivElement
}

/** A small scene adapter owns presentation; the Career model owns progress and rewards. */
export class TownTutorialController {
  private readonly guide = new MissionGuide('career-tutorial-guide')
  private readonly hud = new TownTutorialHUD()
  private readonly careerId: string | undefined
  private towerRouteIndex: number | null = null
  private readonly towerRoute: Vector3[]
  private saveError = ''
  private retryAfter = 0
  private notification = ''
  private notificationUntil = 0
  private busy = false

  constructor(private readonly host: TownTutorialHost) {
    this.careerId = host.profile().tutorial?.careerId
    const tower = host.tower
    const center = (surface: CommandWatchtowerLayout['entrance']) => new Vector3(
      surface.startX + surface.dirX * surface.length / 2, (surface.startY + surface.topY) / 2 + .9,
      surface.startZ + surface.dirZ * surface.length / 2)
    const end = (surface: CommandWatchtowerLayout['entrance']) => new Vector3(
      surface.startX + surface.dirX * surface.length, surface.topY + .9, surface.startZ + surface.dirZ * surface.length)
    this.towerRoute = [new Vector3(tower.entrance.startX, tower.entrance.startY + .9, tower.entrance.startZ), end(tower.entrance), center(tower.landings[0])]
    tower.ramps.forEach((ramp, index) => this.towerRoute.push(end(ramp), center(tower.landings[index + 1])))
    this.towerRoute.push(center(tower.platform[1]), center(tower.platform[2]), center(tower.platform[0]))
  }

  private change(mutate: (profile: CareerProfile) => boolean | void): boolean {
    if (performance.now() < this.retryAfter) return false
    const profile = this.host.profile()
    if (!this.careerId || profile.tutorial?.careerId !== this.careerId) return false
    const next = cloneCareerProfile(profile)
    if (mutate(next) === false) return false
    const saved = this.host.commit(next)
    this.saveError = saved ? '' : '教學進度保存失敗，尚未完成。購買／導航會自動重試；對話按「重試」，軍令請再次下達。'
    this.retryAfter = saved ? 0 : performance.now() + 1500
    if (!saved) this.hud.render('', '', this.saveError, this.host.blocked())
    return saved
  }

  private record(stage: CareerTutorialStageId, operation: string): boolean {
    return this.change(profile => recordCareerTutorialOperation(profile, stage, operation))
  }

  private activeStage(): CareerTutorialStageId | null {
    const t = this.host.profile().tutorial
    if (!t) return null
    if (t.commander.status === 'active' || t.commander.status === 'available') return 'commander'
    if (t.captain.status === 'available') return 'captain'
    if (t.hr.status === 'available' || t.hr.status === 'active') return 'hr'
    if (t.town.status === 'available' || t.town.status === 'active') return 'town'
    return null
  }

  /**
   * An accepted stage that asks the player to do something now owns the arrow and the NPC dialogue. Waiting for the
   * first two real missions or for enough merit to buy a horse is passive, and so is a skipped stage's reminder.
   */
  occupiesGuidance(): boolean {
    const t = this.host.profile().tutorial, stage = this.activeStage()
    if (!t || !stage) return false
    return !(stage === 'town' && t.town.step === 'horse-intro' && !this.townDialogueReady())
  }

  /**
   * A stage the player explicitly deferred, with its progress kept for the next reminder.
   */
  private guidedDeferred(stages: readonly CareerTutorialStageId[] = ['commander', 'captain', 'hr', 'town', 'recruit']): CareerTutorialStageId | null {
    const t = this.host.profile().tutorial
    if (!t) return null
    // A voluntary replay paused midway is not an unfinished first run; it resumes from the review entry.
    return stages.find(id => t[id].status === 'deferred' && !t[id].replay) ?? null
  }

  update(): void {
    const h = this.host, t = h.profile().tutorial
    if (!t || t.careerId !== this.careerId || !h.peaceful()) {
      this.notification = ''; this.notificationUntil = 0
      this.guide.hide(); this.hud.render('', '', '', true); return
    }
    if (h.blocked()) { this.guide.hide(); this.hud.render('', '', this.saveError, true); return }
    if (t.town.status === 'deferred' && t.purchases.weaponIds.length && t.rewards.weapon === undefined && !t.town.replay) {
      this.change(profile => { claimCareerTutorialReward(profile, 'weapon') })
    }
    // One guide at a time: a passive wait or a skipped stage's reminder gives way to a story invitation.
    if (!this.occupiesGuidance() && h.storyGuiding?.()) { this.guide.hide(); this.hud.render('', '', this.saveError, false); return }
    const stage = this.activeStage()
    const deferred = stage ? null : this.guidedDeferred()
    let target: Vector3 | null = null, label = '', interact = true, text = ''
    let meta: TutorialHudMeta | undefined
    const npc = (id: string, name: string) => { target = h.npcPosition(id); label = name }
    const stageProgress = (id: CareerTutorialStageId) => {
      const groups = CAREER_TUTORIAL_OPERATIONS[id]
      const ops = t[id].operations
      const idx = groups.findIndex(group => group.some(op => !ops.includes(op)))
      return { current: idx === -1 ? groups.length : idx + 1, total: groups.length }
    }

    if (stage === 'town') {
      let step = t.town.step
      if (step === 'weapon' && h.profile().tutorial?.purchases.weaponIds.length) {
        let granted = 0
        const ok = this.change(profile => {
          recordCareerTutorialOperation(profile, 'town', 'weapon')
          granted = claimCareerTutorialReward(profile, 'weapon')
        })
        if (ok) {
          this.notification = granted > 0 ? `武器購買完成！獲得 ${granted} 軍功。` : '武器購買完成！'
          this.notificationUntil = performance.now() + 3500
        }
        step = h.profile().tutorial?.town.step ?? step
      }
      if (step === 'duel' && h.profile().tutorial?.duelOutcome && !h.profile().tutorial?.town.replay) {
        this.record('town', 'duel')
        step = h.profile().tutorial?.town.step ?? step
      }
      if (step === 'horse' && hasCareerTutorialHorse(h.profile())) {
        let granted = 0
        const ok = this.change(profile => {
          recordCareerTutorialOperation(profile, 'town', 'horse')
          granted = claimCareerTutorialReward(profile, 'horse')
        })
        if (ok) {
          this.notification = granted > 0 ? `戰馬購買完成！獲得 ${granted} 軍功。` : '已確認你擁有戰馬，不補發軍功。'
          this.notificationUntil = performance.now() + 3500
        }
        step = h.profile().tutorial?.town.step ?? step
      }
      if (step === 'horse-use' && h.playerHorse()) {
        this.record('town', 'horse-use')
        step = h.profile().tutorial?.town.step ?? step
      }

      const progress = stageProgress('town')
      if (step === 'weapon') {
        npc('merchant', '武器店主')
        text = '去武器店挑第一把武器\n也可以先空手接任務'
        meta = {
          eyebrow: '城鎮新兵引導', icon: 'shop', tone: 'tutorial', progress,
          flow: [{ key: '順指標', label: '武器店' }, { key: 'E', label: '購買' }, { key: 'Tab', label: '裝備' }],
        }
      } else if (step === 'duel') {
        npc('captain', '騎兵隊長')
        text = '挑戰騎兵隊長'
        meta = {
          eyebrow: '城鎮新兵引導', icon: 'sword', tone: 'tutorial', progress,
          flow: [{ label: '靠近隊長' }, { key: 'E', label: '開始切磋' }],
        }
      } else if (step === 'horse') {
        const vendor = ['ranger', 'cat', 'eagle-trainer'].find(id => townShopProducts(id).some(item => item.id === 'horse'))
        if (vendor) npc(vendor, '軍用戰馬商人')
        text = '購買第一匹戰馬'
        meta = {
          eyebrow: '城鎮新兵引導', icon: 'horse', tone: 'tutorial', progress,
          flow: [{ key: '順指標', label: '馬店' }, { key: 'E', label: '購買普通馬' }],
        }
      } else if (step === 'horse-use') {
        text = '召喚並騎乘戰馬'
        interact = false
        meta = {
          eyebrow: '城鎮新兵引導', icon: 'horse', tone: 'tutorial', progress,
          flow: [{ key: 'Tab', label: '坐騎' }, { label: '召喚並騎乘' }],
        }
      } else if (step === 'horse-intro') {
        const horsePrice = careerShopProduct('horse')!.price
        const merit = h.profile().availableMerit
        const affordable = merit >= horsePrice
        const hasHorse = hasCareerTutorialHorse(h.profile())
        const missionsDone = Math.min(2, t.settledMissionIds.length)
        if (t.settledMissionIds.length >= 2 && (affordable || hasHorse)) {
          npc('deployment', '士官長')
          text = hasHorse ? '回去找士官長\n聊聊你的戰馬' : '回去找士官長\n該買戰馬了'
          meta = {
            eyebrow: '城鎮新兵引導', icon: 'talk', tone: 'tutorial', progress,
            flow: [{ label: '士官長' }, { key: 'E', label: '回報' }],
          }
        } else if (t.settledMissionIds.length >= 2) {
          text = '累積購馬軍功'
          interact = false
          meta = {
            eyebrow: '城鎮新兵引導', icon: 'merit', tone: 'tutorial', progress,
            checks: [
              { label: `實戰 ${missionsDone}/2`, done: true },
              { label: `軍功 ${merit}/${horsePrice}`, done: false },
            ],
            flow: [{ label: '士官長' }, { key: 'E', label: '接正式任務' }],
          }
        } else {
          text = '完成正式戰鬥任務'
          interact = false
          meta = {
            eyebrow: '城鎮新兵引導', icon: 'mission', tone: 'tutorial', progress,
            checks: [
              { label: `實戰 ${missionsDone}/2`, done: missionsDone >= 2 },
              { label: `軍功 ${merit}/${horsePrice}`, done: affordable || hasHorse },
            ],
            flow: [{ label: '士官長' }, { key: 'E', label: '接正式任務' }],
          }
        }
      } else if (step === 'report') {
        npc('deployment', '士官長')
        text = '向士官長報到'
        meta = {
          eyebrow: '城鎮新兵引導', icon: 'talk', tone: 'tutorial', progress,
          flow: [{ label: '士官長' }, { key: 'E', label: '交談' }],
        }
      } else if (step === 'duel-intro') {
        npc('deployment', '士官長')
        text = '返回士官長'
        meta = {
          eyebrow: '城鎮新兵引導', icon: 'talk', tone: 'tutorial', progress,
          flow: [{ label: '士官長' }, { key: 'E', label: '了解切磋' }],
        }
      } else if (step === 'missions') {
        npc('deployment', '士官長')
        text = '返回士官長'
        meta = {
          eyebrow: '城鎮新兵引導', icon: 'mission', tone: 'tutorial', progress,
          flow: [{ label: '士官長' }, { key: 'E', label: '接取首個任務' }],
        }
      } else {
        npc('deployment', '士官長')
        text = '向士官長報到'
        meta = {
          eyebrow: '城鎮新兵引導', icon: 'talk', tone: 'tutorial', progress,
          flow: [{ label: '士官長' }, { key: 'E', label: '交談' }],
        }
      }
    } else if (stage === 'captain') {
      npc('deployment', '士官長')
      text = '30 人指揮演練'
      meta = {
        eyebrow: '隊長晉升訓練', icon: 'squad', tone: 'tutorial', progress: stageProgress('captain'),
        flow: [{ label: '士官長' }, { key: 'E', label: '開始演練' }],
      }
    } else if (stage === 'hr') {
      const progress = stageProgress('hr')
      if (t.hr.step === 'recruited' && h.profile().personalSquad?.members.length) { this.record('hr', 'recruited'); return }
      if (t.hr.step === 'recruited') {
        npc('hr-officer', '人力資源官')
        text = '招募第一位戰友'
        meta = {
          eyebrow: '私人小隊引導', icon: 'squad', tone: 'tutorial', progress,
          flow: [{ label: 'HR Center' }, { key: 'E', label: '招募戰友' }],
        }
      } else {
        text = '下達隨行命令'
        interact = false
        meta = {
          eyebrow: '私人小隊引導', icon: 'flag', tone: 'tutorial', progress,
          flow: [{ key: 'Q', label: '指揮' }, { label: '私兵' }, { label: '跟隨' }],
        }
      }
    } else if (deferred) {
      const isHr = deferred === 'hr'
      npc(isHr ? 'hr-officer' : 'deployment', isHr ? '人力資源官' : '士官長')
      text = `新手教學尚未完成\n返回${isHr ? '人力資源官' : '士官長'}，繼續上次教學`
      meta = {
        eyebrow: '暫停中教學', icon: 'resume', tone: 'resume',
        flow: [{ label: isHr ? '人力資源官' : '士官長' }, { key: 'E', label: '繼續上次教學' }],
      }
    } else if (stage === 'commander') {
      const step = t.commander.step
      const progress = stageProgress('commander')
      interact = false
      if (t.commander.status === 'available') {
        npc('deployment', '士官長')
        interact = true
        text = '登上指揮塔，號令全軍'
        meta = {
          eyebrow: '指揮官引導', icon: 'tower', tone: 'tutorial', progress,
          flow: [{ label: '士官長' }, { key: 'E', label: '了解指揮塔' }],
        }
      } else if (step.startsWith('tower-')) {
        if (this.towerRouteIndex === null) {
          this.towerRouteIndex = 0
          if (step !== 'tower-entrance') {
            const position = h.playerPosition()
            let nearest = Infinity
            this.towerRoute.forEach((point, index) => { const distance = position.distanceToSquared(point); if (distance < nearest) { nearest = distance; this.towerRouteIndex = index } })
          }
        }
        target = this.towerRoute[this.towerRouteIndex]
        label = this.towerRouteIndex === 0 ? '指揮塔入口' : this.towerRouteIndex === this.towerRoute.length - 1 ? '指揮塔頂觀察區' : '指揮塔坡道／平台'
        if (h.playerPosition().distanceTo(target) < 2.2) {
          if (step === 'tower-entrance' && !this.record('commander', 'tower-entrance')) return
          if (this.towerRouteIndex < this.towerRoute.length - 1) this.towerRouteIndex++
          else {
            if (h.profile().tutorial!.commander.step === 'tower-ramp' && !this.record('commander', 'tower-ramp')) return
            if (!this.record('commander', 'tower-top')) return
          }
        }
        text = '登上指揮塔頂'
        meta = {
          eyebrow: '指揮官引導', icon: 'tower', tone: 'tutorial', progress,
          flow: [{ key: '沿指標', label: '入口坡道' }, { label: '塔頂觀察區' }],
        }
      } else if (step === 'all' || step === 'defend') {
        text = '號令全軍防禦'
        meta = {
          eyebrow: '指揮官引導', icon: 'shield', tone: 'tutorial', progress,
          flow: [{ key: 'Q', label: '指揮' }, { key: 'ALL', label: '全軍' }, { label: 'Defend' }],
        }
      } else {
        text = '命令小隊列陣'
        meta = {
          eyebrow: '指揮官引導', icon: 'formation', tone: 'tutorial', progress,
          flow: [{ key: 'Q', label: '指揮' }, { label: '任一小隊' }, { label: 'Formation' }],
        }
      }
    }

    const notice = performance.now() < this.notificationUntil ? this.notification : ''
    this.hud.render(text, notice, this.saveError, false, meta)
    this.guide.updateTutorial(h.playerPosition(), h.cameraYaw(), target, label, interact)
  }

  commandAccepted(event: { order: TacticalOrder | 'dismiss'; target: ArmyCommandTarget; participantCount: number }): void {
    if (!this.host.peaceful() || event.participantCount <= 0) return
    const t = this.host.profile().tutorial
    if (!t) return
    if ((t.hr.status === 'active' || t.hr.status === 'available') && event.order === 'follow' && event.target === 'squad:personal') {
      if (t.hr.step === 'recruited' && this.host.profile().personalSquad?.members.length) this.record('hr', 'recruited')
      this.record('hr', 'follow')
    }
    if (t.commander.status !== 'active') return
    if (event.target === 'all' && event.order === 'defend') {
      if (t.commander.step === 'all') this.record('commander', 'all')
      this.record('commander', 'defend')
    } else if (/^squad:[1-8]$/.test(event.target) && event.order === 'formation') {
      const squadId = Number(event.target.slice(6))
      const authority = this.host.profile().townCommandSquad
      if (authority?.commandRank !== 'commander' || !authority.squads?.some(squad => squad.squadId === squadId)) return
      if (t.commander.step === 'squad') this.record('commander', 'squad')
      this.record('commander', 'formation')
    }
  }

  hasDialogue(serviceId: string): boolean {
    const h = this.host, t = h.profile().tutorial
    if (!t || !h.peaceful()) return false
    if (serviceId === 'deployment') {
      return this.deploymentStage() !== null
    }
    if (serviceId === 'captain') {
      return t.town.step === 'duel' && ['active', 'available'].includes(t.town.status)
    }
    if (serviceId === 'hr-officer') {
      return t.hr.status === 'available' || t.hr.status === 'deferred'
    }
    if (serviceId === 'commander') {
      return t.commander.status === 'available' || t.commander.status === 'deferred'
    }
    return false
  }

  /** The stage the HUD points at; the Sergeant's direct dialogue follows it, so the two never disagree. */
  private deploymentStage(): 'town' | 'captain' | 'commander' | 'recruit' | null {
    const t = this.host.profile().tutorial
    const lead = t && (this.activeStage() ?? this.guidedDeferred())
    if (!t || !lead) return null
    const status = t[lead].status
    if (lead === 'commander' || lead === 'captain') return status === 'available' || status === 'deferred' ? lead : null
    if (lead === 'town') return status === 'deferred' || this.townDialogueReady() ? 'town' : null
    return lead === 'recruit' && status === 'deferred' ? 'recruit' : null
  }

  /** True when the current Town step is one the Sergeant explains in person (and its conditions are met). */
  private townDialogueReady(): boolean {
    const h = this.host, t = h.profile().tutorial
    if (!t) return false
    const step = t.town.step
    if (step === 'report' || step === 'duel-intro' || step === 'missions') return true
    if (step !== 'horse-intro') return false
    const affordable = h.profile().availableMerit >= careerShopProduct('horse')!.price
    return t.settledMissionIds.length >= 2 && (affordable || hasCareerTutorialHorse(h.profile()))
  }

  private servicesButton(panel: HTMLElement, serviceId: string): void {
    const label = serviceId === 'deployment' ? '查看正式任務與其他服務' : serviceId === 'hr-officer' ? '其他服務' : '任命／其他服務'
    this.button(panel, label, () => this.host.openServices?.(serviceId))
  }

  private resumable(status: string): boolean {
    return status === 'available' || status === 'deferred'
  }

  private saveAndClose(
    button: HTMLButtonElement,
    panel: HTMLElement,
    mutate: (profile: CareerProfile) => boolean | void,
    onSuccess?: () => void,
    retryLabel = '重試'
  ): void {
    if (this.busy) return
    this.busy = true
    this.retryAfter = 0
    button.disabled = true
    const saved = this.change(mutate)
    if (saved) {
      this.busy = false
      this.host.closePanel()
      onSuccess?.()
    } else {
      this.busy = false
      button.disabled = false
      button.textContent = retryLabel
      this.showError(panel, this.saveError || '進度保存失敗，請點擊重試。')
    }
  }

  /** Rules and rewards sit in a strip under the NPC's line, so the line itself stays in character. */
  private fact(panel: HTMLElement, text: string): void {
    const note = document.createElement('p')
    note.className = 'town-summary'
    note.textContent = text
    panel.append(note)
  }

  private button(parent: HTMLElement, label: string, action: () => void): HTMLButtonElement {
    const b = document.createElement('button')
    b.className = 'town-button'
    b.textContent = label
    b.onclick = action
    parent.append(b)
    return b
  }

  private hardSkipButton(panel: HTMLElement, stage: CareerTutorialStageId): HTMLButtonElement | null {
    const profile = this.host.profile()
    const part = profile.tutorial?.[stage]
    if (!part || part.status === 'locked' || part.status === 'completed') return null
    const merit = careerTutorialRemainingRewardMerit(profile, stage)
    const label = part.replay
      ? '直接結束本次教學重播'
      : merit > 0
        ? `老手略過：不用教學（直領 ${merit} 軍功跳過）`
        : '老手略過：不用教學（直接跳過）'
    let awarded = 0
    const btn = this.button(panel, label, () => {
      this.saveAndClose(btn, panel, p => {
        const result = hardSkipCareerTutorial(p, stage)
        awarded = result.meritAwarded
        return result.skipped
      }, () => {
        if (stage === 'commander') this.towerRouteIndex = null
        this.notification = awarded > 0
          ? `已跳過教學，直接領取 ${awarded} 軍功！`
          : '已跳過教學。'
        this.notificationUntil = performance.now() + 3500
      })
    })
    return btn
  }

  private showError(panel: HTMLElement, text: string): void {
    let err = panel.querySelector<HTMLElement>('.town-save-error')
    if (!err) {
      err = document.createElement('p')
      err.className = 'town-summary town-save-error'
      err.style.color = '#ff8888'
      panel.append(err)
    }
    err.textContent = text
  }

  renderDialogue(panel: HTMLElement, serviceId: string, only?: CareerTutorialStageId): boolean {
    const h = this.host, t = h.profile().tutorial
    if (!t || !h.peaceful()) return false

    // Clean placeholder elements
    panel.querySelectorAll('button, nav, article, .town-mission-tabs, .town-products, .town-shop-tabs, .town-shop-categories').forEach(el => el.remove())
    const titleEl = panel.querySelector('h2')
    const bodyEl = panel.querySelector('p')

    if (serviceId === 'deployment') {
      if (titleEl) titleEl.textContent = '士官長'
      const lead = only ?? this.deploymentStage()
      if (lead === 'town' && t.town.status !== 'locked' && t.town.status !== 'completed') {
        const step = t.town.step
        if (step === 'report') {
          if (bodyEl) {
            bodyEl.textContent = '「新兵，歡迎加入軍團。城外不太平，軍團需要每一雙手。\n\n先去武器店挑把趁手的傢伙。手頭緊也沒關係，拳頭一樣能上戰場。」'
          }
          this.fact(panel, '第一次買武器有軍功獎勵，晚點再買也拿得到。')
          const accept = this.button(panel, '好，我這就去', () => {
            this.saveAndClose(accept, panel, p => recordCareerTutorialOperation(p, 'town', 'report'))
          })
          this.button(panel, '我晚點再去', () => this.host.closePanel())
          const unarmed = this.button(panel, '先空手接任務', () => {
            this.saveAndClose(unarmed, panel, p => { deferCareerTutorial(p, 'town') }, () => this.host.openServices?.('deployment'))
          })
          this.hardSkipButton(panel, 'town')
          this.servicesButton(panel, 'deployment')
          return true
        }
        if (step === 'duel-intro') {
          if (bodyEl) {
            bodyEl.textContent = '「武器到手了？很好。但兵器再好，也得有本事用。\n\n騎兵隊長答應陪你練兩手。敢不敢？」'
          }
          this.fact(panel, '切磋獎勵：贏了 +500 軍功，輸了也有 +20。')
          const accept = this.button(panel, '當然，帶路吧！', () => {
            this.saveAndClose(accept, panel, p => recordCareerTutorialOperation(p, 'town', 'duel-intro'))
          })
          this.button(panel, '稍後再挑戰', () => this.host.closePanel())
          this.hardSkipButton(panel, 'town')
          this.servicesButton(panel, 'deployment')
          return true
        }
        if (step === 'missions') {
          if (bodyEl) {
            bodyEl.textContent = '「不錯，你總算見識過真正的戰鬥了。\n\n去接幾個正式任務，替城鎮出點力。攢夠軍功買得起馬，再回來找我。想再切磋，也隨時說。」'
          }
          const accept = this.button(panel, '明白，我去接任務', () => {
            this.saveAndClose(accept, panel, p => recordCareerTutorialOperation(p, 'town', 'missions'))
          })
          this.button(panel, '稍後再說', () => this.host.closePanel())
          this.hardSkipButton(panel, 'town')
          this.servicesButton(panel, 'deployment')
          return true
        }
        if (step === 'horse-intro') {
          const affordable = h.profile().availableMerit >= careerShopProduct('horse')!.price
          const hasHorse = hasCareerTutorialHorse(h.profile())
          if (t.settledMissionIds.length >= 2 && (affordable || hasHorse)) {
            if (bodyEl) {
              bodyEl.textContent = hasHorse
                ? '「兩場實戰，還有了自己的戰馬，總算有點騎兵的樣子。\n\n想試試牠的腳力，隨時來找我，繞著城牆跑一圈。」'
                : '「兩場實戰下來，你的軍功夠買一匹戰馬了。\n\n騎兵沒有馬，就只是走路的兵。去馬店挑一匹吧。」'
            }
            this.fact(panel, hasHorse ? '按 Tab → 坐騎，召喚後就能騎乘。' : '買下第一匹普通馬，額外補助 50 軍功。')
            const accept = this.button(panel, hasHorse ? '明白了' : '好，我去挑選戰馬', () => {
              this.saveAndClose(accept, panel, p => recordCareerTutorialOperation(p, 'town', 'horse-intro'))
            })
            this.button(panel, '稍後再去', () => this.host.closePanel())
            this.hardSkipButton(panel, 'town')
            this.servicesButton(panel, 'deployment')
            return true
          }
        }
      }
      if (lead === 'captain' && this.resumable(t.captain.status)) {
        if (bodyEl) {
          bodyEl.textContent = t.captain.status === 'deferred'
            ? '「上次的指揮演練還沒結束，進度我替你留著。要繼續嗎？」'
            : '「恭喜升任騎兵隊長！從今天起，三十名弟兄的命交到你手上。\n\n先來場演練，練練怎麼帶他們變陣、衝鋒。準備好了嗎？」'
        }
        const launchBtn = this.button(panel, t.captain.status === 'deferred' ? '繼續 30 人指揮演練' : '開始 30 人指揮演練', () => {
          if (this.busy) return
          this.busy = true
          launchBtn.disabled = true
          const ok = h.launch('captain', false)
          this.busy = false
          if (!ok) {
            launchBtn.disabled = false
            this.showError(panel, '演練轉場失敗，請稍後重試。')
          }
        })
        this.button(panel, '稍後再訓練', () => {
          this.change(p => { deferCareerTutorial(p, 'captain') })
          this.host.closePanel()
        })
        this.hardSkipButton(panel, 'captain')
        this.servicesButton(panel, 'deployment')
        return true
      }
      if (lead === 'commander' && this.resumable(t.commander.status)) {
        if (bodyEl) {
          bodyEl.textContent = '「指揮官，全城守軍聽你號令。\n\n登上指揮塔，城牆與每一道城門都在你腳下。上去看看你的軍隊吧。」'
        }
        const accept = this.button(panel, '前往指揮塔', () => {
          this.saveAndClose(accept, panel, p => {
            startCareerTutorial(p, 'commander')
            return p.tutorial?.commander.status === 'active'
          })
        })
        this.button(panel, '稍後再說', () => {
          this.change(p => { deferCareerTutorial(p, 'commander') })
          this.host.closePanel()
        })
        this.hardSkipButton(panel, 'commander')
        this.servicesButton(panel, 'deployment')
        return true
      }
      if ((lead === 'town' || lead === 'recruit') && t[lead].status === 'deferred') {
        this.renderResume(panel, lead)
        return true
      }
    }

    if (serviceId === 'captain' && t.town.step === 'duel' && ['active', 'available'].includes(t.town.status)) {
      if (titleEl) titleEl.textContent = '騎兵隊長'
      if (bodyEl) {
        bodyEl.textContent = '「聽說士官長派你來接受訓練？很好，讓我看看你的實力。準備好了嗎？」'
      }
      this.button(panel, '開始切磋', () => h.duel())
      this.button(panel, '還沒準備好', () => this.host.closePanel())
      this.hardSkipButton(panel, 'town')
      this.servicesButton(panel, 'captain')
      return true
    }

    if (serviceId === 'hr-officer' && this.resumable(t.hr.status)) {
      if (titleEl) titleEl.textContent = 'HR Officer · 人力資源官'
      if (bodyEl) {
        bodyEl.textContent = '「隊長，你有資格組建自己的部隊了。\n\n在這裡招募的人不歸城防軍管，只聽你一個人的命令。挑第一位戰友吧。」'
      }
      this.fact(panel, '私兵最多 30 人。')
      const accept = this.button(panel, '開始招募戰友', () => {
        this.saveAndClose(accept, panel, p => {
          startCareerTutorial(p, 'hr')
          return p.tutorial?.hr.status === 'active'
        }, () => this.host.openRecruitmentPanel?.())
      })
      this.button(panel, '稍後再招募', () => this.host.closePanel())
      this.hardSkipButton(panel, 'hr')
      this.servicesButton(panel, 'hr-officer')
      return true
    }

    if (serviceId === 'commander' && this.resumable(t.commander.status)) {
      if (titleEl) titleEl.textContent = h.profile().faction === 'roman' ? '羅馬指揮官' : '維京指揮官'
      if (bodyEl) {
        bodyEl.textContent = '「指揮官，全城守軍聽你號令。\n\n登上指揮塔，城牆與每一道城門都在你腳下。上去看看你的軍隊吧。」'
      }
      const accept = this.button(panel, '前往指揮塔', () => {
        this.saveAndClose(accept, panel, p => {
          startCareerTutorial(p, 'commander')
          return p.tutorial?.commander.status === 'active'
        })
      })
      this.button(panel, '稍後再說', () => {
        this.change(p => { deferCareerTutorial(p, 'commander') })
        this.host.closePanel()
      })
      this.hardSkipButton(panel, 'commander')
      this.servicesButton(panel, 'commander')
      return true
    }

    return false
  }

  /** Direct Sergeant entry for a skipped stage that has no dialogue of its own; regular services stay one click away. */
  private renderResume(panel: HTMLElement, stage: 'town' | 'recruit'): void {
    const titleEl = panel.querySelector('h2'), bodyEl = panel.querySelector('p')
    if (titleEl) titleEl.textContent = '士官長'
    if (bodyEl) bodyEl.textContent = stage === 'recruit'
      ? '「新兵操作訓練還沒完成，進度我替你留著。要回練習場，從上次的地方繼續嗎？」'
      : '「新兵訓練還沒完成，進度我替你留著。要從上次的地方繼續嗎？」'
    const go = this.button(panel, '繼續上次教學', () => stage === 'recruit' ? this.launchRecruit(go, panel)
      : this.saveAndClose(go, panel, p => { startCareerTutorial(p, 'town'); return p.tutorial?.town.status === 'active' }))
    this.hardSkipButton(panel, stage)
    this.button(panel, '稍後再說', () => this.host.closePanel())
    this.servicesButton(panel, 'deployment')
  }

  private launchRecruit(button: HTMLButtonElement, panel: HTMLElement): void {
    if (this.busy) return
    this.busy = true
    button.disabled = true
    const ok = this.host.launch('recruit', false)
    this.busy = false
    if (!ok) {
      button.disabled = false
      this.showError(panel, '練習場轉場失敗，進度仍保留，請稍後重試。')
    }
  }

  /** A completed lesson can be replayed; a replay paused midway resumes here instead of nagging through the HUD. */
  private reviewState(stage: CareerTutorialStageId): 'completed' | 'paused' | null {
    const part = this.host.profile().tutorial?.[stage]
    if (!part) return null
    return part.status === 'completed' ? 'completed' : part.status === 'deferred' && part.replay ? 'paused' : null
  }

  hasReviewOptions(): boolean {
    return CAREER_TUTORIAL_STAGES.some(stage => this.reviewState(stage) !== null)
  }

  renderReviewContent(panel: HTMLElement): void {
    const h = this.host, t = h.profile().tutorial
    const heading = document.createElement('h3'); heading.textContent = '重溫入伍旅程'; panel.append(heading)
    const desc = document.createElement('p'); desc.className = 'town-summary'
    desc.textContent = (!t || !this.hasReviewOptions())
      ? '目前尚無已完成的訓練課程可供重溫。'
      : '想複習哪一堂課？重播不會再發軍功，沒練完的可以接著練。'
    panel.append(desc)
    if (!t || !this.hasReviewOptions()) return

    // Resuming a paused replay keeps its operations: startCareerTutorial only clears a completed lesson.
    const label = (stage: CareerTutorialStageId, name: string) => `${this.reviewState(stage) === 'paused' ? '繼續重播' : '重播'}${name}`
    if (this.reviewState('recruit')) this.button(panel, label('recruit', '操作練習'), () => h.launch('recruit', true))
    const replay = (stage: 'town' | 'hr' | 'commander', name: string) => {
      const b = this.button(panel, label(stage, name), () => this.saveAndClose(b, panel, p => {
        startCareerTutorial(p, stage, true)
        return p.tutorial?.[stage].status === 'active'
      }, () => { if (stage === 'commander') this.towerRouteIndex = null }))
    }
    if (this.reviewState('town')) replay('town', '城鎮訓練')
    if (this.reviewState('captain')) this.button(panel, label('captain', '隊長指揮演練'), () => h.launch('captain', true))
    if (this.reviewState('hr')) replay('hr', ' HR 私人小隊引導')
    if (this.reviewState('commander')) replay('commander', '指揮塔引導')
  }

  openReviewPanel(): void {
    const h = this.host, t = h.profile().tutorial
    if (!t || !this.hasReviewOptions()) return
    const panel = this.host.openPanel?.('重溫入伍旅程', '')
    if (!panel) return
    this.renderReviewContent(panel)
    this.button(panel, '返回', () => {
      this.host.openServices?.('deployment')
    })
  }

  /** `bypass` is set while the player explicitly opened the regular service panel; tutorial dialogue must not clear it. */
  appendPanel(panel: HTMLElement, serviceId: string, bypass = false): void {
    if (!bypass && this.hasDialogue(serviceId)) {
      this.renderDialogue(panel, serviceId)
      return
    }
    if (serviceId !== 'deployment') return
    const t = this.host.profile().tutorial
    if (t && this.host.peaceful()) {
      if (t.town.step === 'weapon' && t.town.status !== 'deferred') {
        const skip = this.button(panel, '晚點再買武器', () => this.saveAndClose(skip, panel, p => { deferCareerTutorial(p, 'town') }))
      }
      const resume = (label: string, stage: 'town' | 'captain' | 'commander') => this.button(panel, label, () => {
        const next = this.host.openPanel?.('士官長', '')
        if (next) this.renderDialogue(next, 'deployment', stage)
      })
      if (t.town.status === 'deferred') {
        if (this.townDialogueReady()) resume('繼續新兵訓練', 'town')
        else {
          // Navigation-only steps (or horse-intro before its conditions): reactivate in place, keeping step/operations.
          const b = this.button(panel, '繼續新兵訓練', () => this.saveAndClose(b, panel, p => {
            startCareerTutorial(p, 'town')
            return p.tutorial?.town.status === 'active'
          }))
        }
      }
      if (t.recruit.status === 'deferred') {
        const b = this.button(panel, '繼續新兵操作訓練', () => this.launchRecruit(b, panel))
      }
      if (t.captain.status === 'deferred') resume('繼續 30 人指揮演練', 'captain')
      if (t.commander.status === 'deferred') resume('繼續指揮塔訓練', 'commander')
      const skipStage = this.activeStage() ?? this.guidedDeferred()
      if (skipStage) this.hardSkipButton(panel, skipStage)
    }
  }

  dispose(): void {
    this.guide.dispose()
    this.hud.dispose()
  }
}
