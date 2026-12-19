import './battle-setup.css'
import { appendCombatPresentationToggles } from './CombatPresentationToggles'

export interface MainMenuActions {
  onCustomBattle: () => void
  onCampaign: () => void
  onReference: () => void
  onCareer?: () => void
  onTrainingGround?: () => void
  onCoop?: () => void
}

export class MainMenuUI {
  private container: HTMLElement | null = null

  mount(
    parent: HTMLElement = document.body,
    actions: MainMenuActions,
  ): void {
    this.destroy()
    const container = document.createElement('div')
    container.id = 'main-menu-container'
    container.innerHTML = `
      <div class="setup-header">
        <h1 class="setup-title">SAGABURST</h1>
        <div class="setup-subtitle">CHOOSE YOUR MODE</div>
      </div>

      <div class="main-menu-grid">
        <button type="button" class="main-menu-card campaign" id="main-menu-career"><strong>生涯模式</strong><span>CAREER</span><small>探索陣營小鎮、交談、任命與出戰</small></button>
        <button type="button" class="main-menu-card" id="main-menu-custom">
          <strong>自訂戰鬥</strong>
          <span>CUSTOM BATTLE</span>
          <small>自由配置雙方兵力、兵種與裝備</small>
        </button>
        <button type="button" class="main-menu-card campaign" id="main-menu-campaign">
          <strong>戰役</strong>
          <span>CAMPAIGN</span>
          <small>率領軍隊守住前哨站，逐關迎戰更強敵軍</small>
        </button>
        <button type="button" class="main-menu-card reference" id="main-menu-reference">
          <strong>兵種與武器</strong>
          <span>UNITS & WEAPONS</span>
          <small>查看兵種特性、戰鬥數值、武器與盾牌資料</small>
        </button>
        <button type="button" class="main-menu-card" id="main-menu-training">
          <strong>訓練場</strong>
          <span>TRAINING GROUND</span>
          <small>自由練習所有武器與坐騎，測試 0–100m 假人傷害</small>
        </button>
        <button type="button" class="main-menu-card" id="main-menu-coop">
          <strong>區網合作</strong>
          <span>LAN CO-OP</span>
          <small>兩台電腦連同一個 WiFi，一起出戰生涯任務</small>
        </button>
      </div>

      <div class="main-menu-settings" role="group" aria-label="戰鬥表現設定"></div>
    `
    appendCombatPresentationToggles(container.querySelector<HTMLElement>('.main-menu-settings')!, 'main-menu-setting')
    parent.appendChild(container)
    this.container = container

    container.querySelector('#main-menu-career')?.addEventListener('click', () => actions.onCareer?.())
    container.querySelector('#main-menu-custom')?.addEventListener('click', actions.onCustomBattle)
    container.querySelector('#main-menu-campaign')?.addEventListener('click', actions.onCampaign)
    container.querySelector('#main-menu-reference')?.addEventListener('click', actions.onReference)
    container.querySelector('#main-menu-training')?.addEventListener('click', () => actions.onTrainingGround?.())
    container.querySelector('#main-menu-coop')?.addEventListener('click', () => actions.onCoop?.())
  }

  destroy(): void {
    this.container?.remove()
    this.container = null
  }
}
