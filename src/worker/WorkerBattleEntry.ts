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
