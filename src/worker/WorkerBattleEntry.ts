/** The page's last steps into a worker battle, shared by the Town siege and Game battlefields. */

export interface MirroredWorkerBattleScene {
  /** Joins the worker's battle; the worker then sends every soldier it already has. */
  startCommandRelay(): void
  /** Settles once that first world view is on this screen (or the battle ended). */
  waitForCoopMirror(): Promise<void>
}

/** Join the worker's battle, then keep the loading screen up until this page shows every soldier it sent. */
export async function enterMirroredWorkerBattle(scene: MirroredWorkerBattleScene, show: (text: string) => void): Promise<void> {
  scene.startCommandRelay()
  show('部隊正在就位…')
  await scene.waitForCoopMirror()
}

/**
 * Whether a battlefield opens behind the "click to enter battle" screen.
 * A worker battle starts on a reloaded page, so the click that chose the mission cannot lock the mouse any more;
 * it opens straight onto the field, and the first click there locks the mouse, as in the Town.
 */
export function showsEntryLockOverlay(input: { noLock: boolean; modelStudio: boolean; locked: boolean; workerBattle: boolean }): boolean {
  return !input.noLock && !input.modelStudio && !input.locked && !input.workerBattle
}

/**
 * A worker battle holds still until the player's first click on the field, which is also the click the browser
 * needs to lock the mouse; this says so over the visible field without catching the click itself.
 */
export function showWorkerBattleStartPrompt(): { remove(): void } {
  const prompt = document.createElement('div')
  prompt.id = 'worker-battle-start-prompt'
  prompt.setAttribute('role', 'status')
  prompt.style.cssText = 'position:fixed;left:50%;top:42%;transform:translate(-50%,-50%);z-index:9000;pointer-events:none;'
    + 'padding:18px 34px;border:1px solid rgba(232,198,106,.6);border-radius:10px;background:rgba(18,14,10,.72);'
    + 'color:#e8c66a;text-align:center;font:600 26px system-ui;letter-spacing:.08em;text-shadow:0 0 12px rgba(232,198,106,.45)'
  const title = document.createElement('div')
  title.textContent = '點擊畫面開始戰鬥'
  const sub = document.createElement('div')
  sub.textContent = '部隊已就位，敵我雙方在你點擊後才開始行動'
  sub.style.cssText = 'margin-top:8px;font:400 15px system-ui;letter-spacing:.04em;color:#eee;text-shadow:none'
  prompt.append(title, sub)
  document.body.append(prompt)
  prompt.animate?.([{ opacity: 1 }, { opacity: 0.55 }, { opacity: 1 }], { duration: 1600, iterations: Infinity })
  return { remove: () => prompt.remove() }
}
