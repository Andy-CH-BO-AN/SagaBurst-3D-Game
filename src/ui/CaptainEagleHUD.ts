import type { BattleStatsSnapshot } from '../combat/BattleStatsTracker'
import { playStinger } from '../audio/UiSounds'
import type { BridgeBattleDeployment, CareerMissionOutcome } from '../career/CareerMissionState'
import type { ArmyHudCounts } from '../battle/ArmyCommandHudRoster'
import { renderBattleStats } from './BattleStatsView'
import { PRISON_CAPTURE_ACTION, PRISON_CAPTURE_DESCRIPTION, PRISON_CAPTURE_TITLE, prisonCaptureObjective } from './PrisonBreakBriefing'

export class CaptainEagleHUD {
  private readonly root = document.createElement('div')
  private result?: HTMLElement

  constructor(private readonly variant: 'eagle' | 'bridgehead' | 'feline' = 'eagle', private readonly feline: { title: string; force: string } = { title: 'COMMANDER VI · 六貓騎兵團', force: '正式六貓騎兵' }) {
    this.root.id = variant === 'bridgehead' ? 'bridgehead-battle-hud' : variant === 'feline' ? 'feline-cavalry-hud' : 'captain-eagle-hud'
    if (variant !== 'bridgehead') this.root.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);padding:5px 12px;background:rgba(14,12,10,.84);border:1px solid rgba(142,123,101,.75);border-radius:6px;color:#e5d8c3;font:600 12px/1.3 system-ui,sans-serif;z-index:100;pointer-events:none;text-align:center;white-space:nowrap'
    document.body.append(this.root)
  }

  update(ready: boolean, officialAlive: number, privateAlive: number, enemyAlive: number, pending: number,
    counts?: { official: ArmyHudCounts; personal: ArmyHudCounts }): void {
    const official = counts
      ? `${counts.official.alive}/${counts.official.total}${counts.official.pending ? `（待生成 ${counts.official.pending}）` : ''}`
      : String(officialAlive)
    const personal = counts
      ? `${counts.personal.alive}/${counts.personal.total}${counts.personal.pending ? `（待生成 ${counts.personal.pending}）` : ''}`
      : String(privateAlive)
    this.root.textContent = this.variant === 'feline'
      ? `${this.feline.title}｜${ready ? '交戰中' : `部署中 ${pending} 人`}｜${this.feline.force} ${official} · HR 私兵 ${personal}｜敵軍 ${enemyAlive}`
      : `Eagle Battle · 巨鷹空戰｜${ready ? '交戰中' : `部署中 ${pending} 人`}｜正式隊 ${official} · 私兵 ${personal}｜敵軍 ${enemyAlive}`
  }

  updateBridgehead(enemyAlive: number, deployment: Readonly<BridgeBattleDeployment>): void {
    const seconds = Math.ceil(deployment.preparationRemainingSeconds)
    const countdown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    const status = deployment.phase === 'preparing'
      ? `準備 ${countdown} · 敵騎尚未進場 · H 跳過準備`
      : deployment.phase === 'spawning' ? '南岸敵騎集結中' : '敵軍進攻中'
    this.root.textContent = `COMMANDER IV · BRIDGEHEAD BATTLE\n${status}\n目標：殲滅敵騎 · 剩餘 ${enemyAlive} / 200`
  }

  showResult(outcome: CareerMissionOutcome, merit: number, stats: BattleStatsSnapshot, onReturn: () => void, captureGuardCount?: number): void {
    playStinger(outcome === 'victory' && captureGuardCount === undefined ? 'victory' : 'defeat')
    const title = captureGuardCount !== undefined ? PRISON_CAPTURE_TITLE : outcome === 'victory' ? 'VICTORY · 勝利' : 'DEFEAT · 失敗'
    const message = `Career 軍功 +${merit}（已保存）${captureGuardCount !== undefined ? `<br>${PRISON_CAPTURE_DESCRIPTION}<br>${prisonCaptureObjective(captureGuardCount)}` : ''}`
    this.showModal(title, message, captureGuardCount !== undefined ? PRISON_CAPTURE_ACTION : '返回小鎮', onReturn, stats)
  }

  showSaveRetry(onRetry: () => void): void {
    this.showModal('結算尚未保存', '請重試保存軍功後返回小鎮。', '重試保存軍功', onRetry)
  }

  private showModal(title: string, message: string, action: string, onAction: () => void, stats?: BattleStatsSnapshot): void {
    if (document.pointerLockElement) document.exitPointerLock()
    this.result?.remove()
    const modal = document.createElement('div')
    modal.id = this.variant === 'bridgehead' ? 'bridgehead-battle-result' : this.variant === 'feline' ? 'feline-cavalry-result' : 'captain-eagle-result'
    modal.className = 'campaign-result-modal'
    modal.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(10,8,6,.85);z-index:99999;color:#ede0cd'
    modal.innerHTML = `<div class="campaign-result-card"><h1>${title}</h1><p>${message}</p>${renderBattleStats(stats, true)}<div class="campaign-result-actions"><button type="button">${action}</button></div></div>`
    modal.querySelector('button')!.addEventListener('click', onAction)
    document.body.append(modal)
    this.result = modal
  }

  destroy(): void { this.root.remove(); this.result?.remove() }
}
