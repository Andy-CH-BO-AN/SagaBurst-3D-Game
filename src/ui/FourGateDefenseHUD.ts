import { buildFourGateHudView, FOUR_GATE_HUD_ENEMY_GROUP_LABELS, FOUR_GATE_HUD_RAMP_STATUS_LABELS, type FourGateHudEnemyGroupKey, type FourGateHudRampStatus, type FourGateHudSource, type FourGateHudView } from '../career/FourGateDefenseHudModel'
import './four-gate-defense-hud.css'

/** 低高度攻城車剪影：斜面車身、兩輪與前端衝角；已摧毀時另加叉號。 */
const RAMP_ICON = `<svg viewBox="0 0 24 14" aria-hidden="true" focusable="false">
  <path class="fg-ramp-body" d="M2 9 L15 3 L22 3 L22 9 Z"/>
  <path class="fg-ramp-beam" d="M14 3 L22 1.2" />
  <circle class="fg-ramp-wheel" cx="6" cy="11" r="2.1"/><circle class="fg-ramp-wheel" cx="17" cy="11" r="2.1"/>
  <path class="fg-ramp-x" d="M4 1.5 L20 12.5 M20 1.5 L4 12.5"/>
</svg>`
const RAMP_MARK: Readonly<Record<FourGateHudRampStatus, string>> = { absent: '·', staged: '', docked: '▲', abandoned: '‖', destroyed: '×' }

/** Commander V defends the south gate alone, against four vehicles along its wall. */
/** 北、東、南、西；未受攻的城門隱藏（單門守城只顯示南門）。 */
const GATE_ORDER = ['north', 'east', 'south', 'west'] as const
const RAMP_LABELS = ['外左', '左', '右', '外右'] as const
const GROUP_ORDER: readonly FourGateHudEnemyGroupKey[] = ['climbers', 'vanguard', 'archers', 'heavy-cavalry']

interface GroupNodes { root: HTMLElement; count: HTMLElement; fill: HTMLElement; mark: HTMLElement; note: HTMLElement }

interface GateNodes {
  root: HTMLElement; fill: HTMLElement; status: HTMLElement
  ramps: HTMLElement[]; rampMarks: HTMLElement[]
}

/** 守城戰比分板（雙方總數、城門耐久與 4 台攻城車、攻方四組與衝鋒門檻）：只依 view 更新文字／class／寬度，建立一次後不重建 DOM，不攔截輸入。 */
export class FourGateDefenseHUD {
  readonly element = document.createElement('div')
  private readonly friendly: HTMLElement
  private readonly enemy: HTMLElement
  private readonly clock: HTMLElement
  private readonly phase: HTMLElement
  private readonly hint: HTMLElement
  private readonly balance: HTMLElement
  private readonly gates = new Map<string, GateNodes>()
  private readonly groups = new Map<FourGateHudEnemyGroupKey, GroupNodes>()
  private readonly objectiveRoot: HTMLElement
  private readonly objectiveLabel: HTMLElement
  private readonly objectiveSummary: HTMLElement
  private readonly sizeObserver?: ResizeObserver
  private last = ''
  private disposed = false

  constructor(parent: HTMLElement = document.body) {
    const root = this.element
    root.id = 'four-gate-defense-hud'
    root.setAttribute('role', 'status')
    root.setAttribute('aria-label', '守城戰況')
    root.innerHTML = `
      <div class="fg-score">
        <div class="fg-side fg-friendly"><span class="fg-caption">我方</span><strong data-friendly>0</strong></div>
        <div class="fg-center"><strong class="fg-clock" data-clock>00:00</strong><span class="fg-phase"><span data-phase></span><em data-hint></em></span></div>
        <div class="fg-side fg-enemy"><span class="fg-caption">敵軍</span><strong data-enemy>0</strong></div>
      </div>
      <div class="fg-balance" aria-hidden="true"><i data-balance></i></div>
      <div class="fg-gates">${GATE_ORDER.map(id => `
        <div class="fg-gate" data-gate="${id}" data-status="intact"${id === 'south' ? '' : ' hidden'}>
          <div class="fg-gate-head"><span class="fg-gate-name"></span><span class="fg-gate-caption">城門耐久</span></div>
          <div class="fg-gate-bar" aria-hidden="true"><i></i></div>
          <div class="fg-gate-foot">
            <span class="fg-ramps">
              ${RAMP_LABELS.map((_, index) => `<span class="fg-ramp" data-ramp="${index}" data-ramp-status="absent">${RAMP_ICON}<b></b></span>`).join('')}
            </span>
            <span class="fg-gate-status"></span>
          </div>
        </div>`).join('')}
      </div>
      <div class="fg-groups">${GROUP_ORDER.map(key => `
        <div class="fg-group" data-group="${key}" data-triggered="false">
          <span class="fg-group-name">${FOUR_GATE_HUD_ENEMY_GROUP_LABELS[key]}</span>
          <span class="fg-group-count"></span>
          <span class="fg-group-bar" aria-hidden="true"><i></i><s></s></span>
          <span class="fg-group-note"></span>
        </div>`).join('')}
      </div>
      <div class="fg-objective" data-achieved="false" hidden>
        <span class="fg-objective-label" data-objective-label></span>
        <span class="fg-objective-summary" data-objective-summary></span>
      </div>`
    this.friendly = root.querySelector('[data-friendly]')!
    this.enemy = root.querySelector('[data-enemy]')!
    this.clock = root.querySelector('[data-clock]')!
    this.phase = root.querySelector('[data-phase]')!
    this.hint = root.querySelector('[data-hint]')!
    this.balance = root.querySelector('[data-balance]')!
    for (const id of GATE_ORDER) {
      const node = root.querySelector<HTMLElement>(`[data-gate="${id}"]`)!
      const ramps = [...node.querySelectorAll<HTMLElement>('.fg-ramp')]
      this.gates.set(id, { root: node, fill: node.querySelector('.fg-gate-bar i')!,
        status: node.querySelector('.fg-gate-status')!, ramps, rampMarks: ramps.map(ramp => ramp.querySelector('b')!) })
    }
    for (const key of GROUP_ORDER) {
      const node = root.querySelector<HTMLElement>(`[data-group="${key}"]`)!
      this.groups.set(key, { root: node, count: node.querySelector('.fg-group-count')!, fill: node.querySelector('.fg-group-bar i')!,
        mark: node.querySelector('.fg-group-bar s')!, note: node.querySelector('.fg-group-note')! })
    }
    this.objectiveRoot = root.querySelector('.fg-objective')!
    this.objectiveLabel = root.querySelector('[data-objective-label]')!
    this.objectiveSummary = root.querySelector('[data-objective-summary]')!
    parent.append(root)
    document.body.classList.add('four-gate-hud-active')
    // 比分板高度隨受攻城門數（四門一排或 2×2）與任務目標改變；把下緣交給 CSS，讓敵方目標條排在羅盤下方而不被蓋住。
    if (typeof ResizeObserver !== 'undefined') {
      this.sizeObserver = new ResizeObserver(() => {
        document.body.style.setProperty('--four-gate-hud-bottom', `${Math.ceil(root.getBoundingClientRect().bottom)}px`)
      })
      this.sizeObserver.observe(root, { box: 'border-box' })
    }
  }

  update(source: FourGateHudSource): void { this.render(buildFourGateHudView(source)) }

  render(view: FourGateHudView): void {
    if (this.disposed) return
    // 畫面不變就不碰 DOM，避免每個 frame 重新排版。
    const key = JSON.stringify(view)
    if (key === this.last) return
    this.last = key
    this.friendly.textContent = String(view.friendly)
    this.enemy.textContent = String(view.enemy)
    this.clock.textContent = view.clock
    this.phase.textContent = view.label
    this.hint.textContent = view.hint
    this.balance.style.width = `${view.friendlyPercent}%`
    for (const [id, nodes] of this.gates) nodes.root.hidden = !view.gates.some(gate => gate.id === id)
    // 多門同時受攻時改成扁寬版面，城門橫排（窄螢幕 2×2），四個門都看得到。
    this.element.dataset.gateCount = String(view.gates.length)
    for (const gate of view.gates) {
      const nodes = this.gates.get(gate.id)
      if (!nodes) continue
      nodes.root.dataset.status = gate.status
      nodes.root.querySelector('.fg-gate-name')!.textContent = gate.name
      nodes.fill.style.width = `${gate.percent}%`
      nodes.status.textContent = gate.statusLabel
      gate.ramps.forEach((status, index) => {
        const ramp = nodes.ramps[index]
        if (!ramp) return
        ramp.dataset.rampStatus = status
        ramp.title = `${RAMP_LABELS[index] ?? ''}攻城車：${FOUR_GATE_HUD_RAMP_STATUS_LABELS[status]}`
        ramp.setAttribute('aria-label', ramp.title)
        nodes.rampMarks[index].textContent = RAMP_MARK[status]
      })
    }
    for (const group of view.enemyGroups) {
      const nodes = this.groups.get(group.key)
      if (!nodes) continue
      nodes.root.dataset.triggered = String(group.triggered)
      nodes.count.textContent = group.count
      nodes.fill.style.width = `${group.percent}%`
      nodes.mark.style.display = group.threshold === undefined ? 'none' : ''
      if (group.threshold !== undefined) nodes.mark.style.left = `${group.threshold}%`
      nodes.note.textContent = group.note
    }
    if (view.objective) {
      this.element.dataset.hasObjective = 'true'
      document.body.classList.add('four-gate-hud-has-objective')
      this.objectiveRoot.hidden = false
      this.objectiveRoot.dataset.achieved = String(view.objective.achieved)
      this.objectiveLabel.textContent = view.objective.label
      this.objectiveSummary.textContent = view.objective.summary
    } else {
      delete this.element.dataset.hasObjective
      document.body.classList.remove('four-gate-hud-has-objective')
      this.objectiveRoot.hidden = true
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.sizeObserver?.disconnect()
    this.element.remove()
    document.body.style.removeProperty('--four-gate-hud-bottom')
    document.body.classList.remove('four-gate-hud-active', 'four-gate-hud-has-objective')
  }
}
