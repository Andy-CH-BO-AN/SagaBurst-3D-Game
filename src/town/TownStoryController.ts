import { ARENA_SPAR_INVITATION,arenaSparInvitationFacts } from '../career/ArenaTrialCopy'
import type { Vector3 } from 'three'
import type { CareerProfile } from '../career/CareerProfile'
import { arenaTrialTeamSizes } from '../career/CareerArenaTrials'
import { MissionGuide } from '../career/MissionGuide'
import { markCareerStoryEagleIntroSeen } from '../career/CareerStoryEvents'
import { cloneCareerProfile } from '../career/CareerProfile'
import { selectStoryGuidance, storyDialogueOpen, type StoryGuidance, type StoryGuidanceKey } from '../career/CareerStoryGuidance'
import { TownTutorialHUD, type TutorialHudMeta } from './TownUI'

export interface TownStoryHost {
  profile(): CareerProfile
  commit(profile: CareerProfile): boolean
  peaceful(): boolean
  /** A panel, report or result screen is open. */
  blocked(): boolean
  playerPosition(): Vector3
  cameraYaw(): number
  npcPosition(id: string): Vector3 | null
  serviceAvailable(id: string): boolean
  /** Riding an owned, usable ordinary horse that the race entry rules accept. */
  raceHorseReady(): boolean
  /** An accepted tutorial stage owns the arrow and the Sergeant/Commander dialogue; story waits. */
  tutorialOccupied(): boolean
  acceptRace(): void
  acceptSpar(): void
  closePanel(): void
  /** Opens the NPC's original service panel, bypassing the story dialogue. */
  openServices(serviceId: string): void
}

const OPENING_MS = 7000
const SAVE_RETRY_MS = 3000

/**
 * Town story presentation: exactly one arrow at a time (invitation → appointment → first eagle) plus the two NPC
 * invitations. All qualification comes from the Career model; this class only draws it and forwards acceptance.
 */
export class TownStoryController {
  private readonly guide = new MissionGuide('career-story-guide')
  private readonly hud = new TownTutorialHUD('career-story')
  private readonly deferred = new Set<StoryGuidanceKey>()
  private readonly opened = new Set<StoryGuidanceKey>()
  private current: StoryGuidance | null = null
  private notice = ''
  private noticeUntil = 0
  private openingUnsaved = false
  private retryAfter = 0
  private busy = false

  constructor(private readonly host: TownStoryHost) {}

  /** True while this frame's arrow is the story's; the tutorial yields its passive or deferred hints meanwhile. */
  get guiding(): boolean { return this.current !== null }
  get currentKey(): StoryGuidanceKey | null { return this.current?.key ?? null }

  update(now = performance.now()): void {
    const h = this.host
    this.current = null
    if (!h.peaceful() || h.tutorialOccupied() || h.blocked()) { this.hide(); return }
    const guidance = selectStoryGuidance(h.profile(), {
      raceHorseReady: h.raceHorseReady(), deferred: this.deferred,
      available: npc => h.serviceAvailable(npc) && h.npcPosition(npc) !== null,
    })
    const target = guidance && h.npcPosition(guidance.npc)
    if (!guidance || !target) { this.hide(); return }
    this.current = guidance
    if (guidance.opening && !this.opened.has(guidance.key)) {
      // The opening line plays once, ever: the receipt is saved and a session-local flag covers a failed save.
      this.opened.add(guidance.key)
      this.notice = guidance.opening; this.noticeUntil = now + OPENING_MS
      this.openingUnsaved = true
    }
    if (this.openingUnsaved && now >= this.retryAfter) {
      const next = cloneCareerProfile(h.profile())
      markCareerStoryEagleIntroSeen(next)
      this.openingUnsaved = !h.commit(next)
      this.retryAfter = this.openingUnsaved ? now + SAVE_RETRY_MS : 0
    }
    const meta = this.guidanceMeta(guidance)
    this.hud.render(`${guidance.title}\n${guidance.detail}`, now < this.noticeUntil ? this.notice : '', '', false, meta)
    this.guide.updateTutorial(h.playerPosition(), h.cameraYaw(), target, guidance.npcName, true)
  }

  private guidanceMeta(guidance: StoryGuidance): TutorialHudMeta {
    if (guidance.key === 'story:commander-circuit-race') {
      return {
        eyebrow: '生涯事件', icon: 'horse', tone: 'story',
        flow: [{ label: guidance.npcName }, { key: 'E', label: '接受繞城賽馬' }],
      }
    }
    if (guidance.key === 'story:veteran-squad-spar') {
      return {
        eyebrow: '生涯事件', icon: 'sword', tone: 'story',
        flow: [{ label: guidance.npcName }, { key: 'E', label: '接受小隊切磋' }],
      }
    }
    if (guidance.key === 'eagle') {
      return {
        eyebrow: '巨鷹解鎖', icon: 'eagle', tone: 'story',
        flow: [{ label: guidance.npcName }, { key: 'E', label: '開啟商店' }],
      }
    }
    return {
      eyebrow: '軍階晉升', icon: 'promote', tone: 'story',
      flow: [{ label: guidance.npcName }, { key: 'E', label: '開啟任命' }],
    }
  }

  private hide(): void {
    this.guide.hide()
    this.hud.render('', '', '', true)
  }

  /** The invitation dialogue of this NPC, shown before its ordinary services. */
  hasDialogue(serviceId: string): boolean {
    const h = this.host
    return h.peaceful() && !h.tutorialOccupied() && storyDialogueOpen(h.profile(), serviceId)
  }

  private button(parent: HTMLElement, label: string, action: () => void): HTMLButtonElement {
    const b = document.createElement('button')
    b.className = 'town-button'
    b.textContent = label
    b.onclick = action
    parent.append(b)
    return b
  }

  /** Dismissing keeps the invitation pending; the arrow steps aside for the rest of this scene. */
  private later(key: StoryGuidanceKey): void {
    this.deferred.add(key)
    this.current = null
    this.host.closePanel()
  }

  renderDialogue(panel: HTMLElement, serviceId: string): boolean {
    if (!this.hasDialogue(serviceId)) return false
    const h = this.host
    panel.querySelectorAll('button, nav, article, .town-mission-tabs, .town-products, .town-shop-tabs, .town-shop-categories').forEach(el => el.remove())
    const title = panel.querySelector('h2'), body = panel.querySelector('p')
    if (serviceId === 'commander') {
      if (title) title.textContent = h.profile().faction === 'roman' ? '羅馬指揮官' : '維京指揮官'
      const ready = h.raceHorseReady()
      if (body) body.textContent = h.profile().faction === 'roman'
        ? '「聽說你買了戰馬。光有馬不夠，我想看看你騎得怎樣。\n\n繞著城牆跑一圈，我也會上場。別讓我在終點等太久。」'
        : '「買了馬？很好。現在證明你不是只會坐在上面。\n\n繞城牆一圈，我也跑。輸給我不丟人，輸太多就丟人了。」'
      const facts = document.createElement('p'); facts.className = 'town-summary'
      facts.textContent = '隊長帶你到北門起跑，Shift 加速。首場獎勵：贏了 +500 軍功，輸了也有 +29。'
        + (ready ? '' : '\n先按 Tab → 坐騎，騎上你的戰馬再來。')
      panel.append(facts)
      const accept = this.button(panel, '接受繞城賽馬', () => {
        if (this.busy) return
        this.busy = true; accept.disabled = true
        try { h.acceptRace() } finally { this.busy = false }
      })
      accept.disabled = !ready
      this.button(panel, '晚點再來', () => this.later('story:commander-circuit-race'))
      this.button(panel, '任命／其他服務', () => h.openServices('commander'))
      return true
    }
    if (title) title.textContent = '士官長'
    const teams = arenaTrialTeamSizes(1)
    if (body) body.textContent = `「${ARENA_SPAR_INVITATION[h.profile().faction]}」\n\n${arenaSparInvitationFacts(teams.friendly, teams.enemy)}`
    const accept = this.button(panel, '接受小隊切磋', () => {
      if (this.busy) return
      this.busy = true; accept.disabled = true
      try { h.acceptSpar() } finally { this.busy = false }
    })
    this.button(panel, '晚點再來', () => this.later('story:veteran-squad-spar'))
    this.button(panel, '查看正式任務與其他服務', () => h.openServices('deployment'))
    return true
  }

  dispose(): void {
    this.guide.dispose()
    this.hud.dispose()
  }
}
