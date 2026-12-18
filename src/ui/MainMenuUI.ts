import './battle-setup.css'
import '../input/touch-controls.css'
import {
  desktopOnlyFooterLabel,
  isModeEnabledOnPlatform,
  type MainMenuModeId,
} from '../platform/MobileFeatureGate'
import type { PlatformCapabilities } from '../platform/PlatformCapabilities'

export interface MainMenuActions {
  onQuickDuel?: () => void
  onCustomBattle: () => void
  onCampaign: () => void
  onReference: () => void
  onCareer?: () => void
  onTrainingGround?: () => void
  onCoop?: () => void
  capabilities?: Pick<PlatformCapabilities, 'isTouchMode'>
}

interface MainMenuCardSpec {
  readonly mode: MainMenuModeId
  readonly id: string
  readonly className: string
  readonly title: string
  readonly subtitle: string
  readonly description: string
  readonly onClick: (actions: MainMenuActions) => void
}

const MENU_CARDS: readonly MainMenuCardSpec[] = [
  {
    mode: 'quick-duel',
    id: 'main-menu-quick-duel',
    className: 'main-menu-card',
    title: '快速 1v1 競技場',
    subtitle: 'QUICK 1V1 DUEL',
    description: '輕量步戰單挑（支援手機／平板橫向觸控與背包換裝）',
    onClick: actions => actions.onQuickDuel?.(),
  },
  {
    mode: 'career',
    id: 'main-menu-career',
    className: 'main-menu-card campaign',
    title: '生涯模式',
    subtitle: 'CAREER',
    description: '探索陣營小鎮、交談、任命與出戰',
    onClick: actions => actions.onCareer?.(),
  },
  {
    mode: 'custom',
    id: 'main-menu-custom',
    className: 'main-menu-card',
    title: '自訂戰鬥',
    subtitle: 'CUSTOM BATTLE',
    description: '自由配置雙方兵力、兵種與裝備',
    onClick: actions => actions.onCustomBattle(),
  },
  {
    mode: 'campaign',
    id: 'main-menu-campaign',
    className: 'main-menu-card campaign',
    title: '戰役',
    subtitle: 'CAMPAIGN',
    description: '率領軍隊守住前哨站，逐關迎戰更強敵軍',
    onClick: actions => actions.onCampaign(),
  },
  {
    mode: 'reference',
    id: 'main-menu-reference',
    className: 'main-menu-card reference',
    title: '兵種與武器',
    subtitle: 'UNITS & WEAPONS',
    description: '查看兵種特性、戰鬥數值、武器與盾牌資料',
    onClick: actions => actions.onReference(),
  },
  {
    mode: 'training',
    id: 'main-menu-training',
    className: 'main-menu-card',
    title: '訓練場',
    subtitle: 'TRAINING GROUND',
    description: '自由練習所有武器與坐騎，測試 0–100m 假人傷害',
    onClick: actions => actions.onTrainingGround?.(),
  },
  {
    mode: 'coop',
    id: 'main-menu-coop',
    className: 'main-menu-card',
    title: '雙人合作',
    subtitle: 'ONLINE / LAN CO-OP',
    description: '線上房間碼跨網連線，或同 WiFi 區網直連，一起出戰生涯任務',
    onClick: actions => actions.onCoop?.(),
  },
]

export class MainMenuUI {
  private container: HTMLElement | null = null

  mount(
    parent: HTMLElement = document.body,
    actions: MainMenuActions,
  ): void {
    this.destroy()
    const caps = actions.capabilities ?? { isTouchMode: false }
    const visibleCards = MENU_CARDS.filter(card => isModeEnabledOnPlatform(card.mode, caps))
    const footerCopy = desktopOnlyFooterLabel(caps)

    const container = document.createElement('div')
    container.id = 'main-menu-container'
    container.innerHTML = `
      <div class="setup-header">
        <h1 class="setup-title">SAGABURST</h1>
        <div class="setup-subtitle">CHOOSE YOUR MODE</div>
      </div>

      <div class="main-menu-grid">
        ${visibleCards.map(card => `
          <button type="button" class="${card.className}" id="${card.id}">
            <strong>${card.title}</strong>
            <span>${card.subtitle}</span>
            <small>${card.description}</small>
          </button>
        `).join('')}
      </div>
      ${footerCopy ? `<div class="main-menu-desktop-footer">${footerCopy}</div>` : ''}
    `
    parent.appendChild(container)
    this.container = container

    for (const card of visibleCards) {
      container.querySelector(`#${card.id}`)?.addEventListener('click', () => card.onClick(actions))
    }
  }

  destroy(): void {
    this.container?.remove()
    this.container = null
  }
}
