import type { NavigationPathBudget } from '../../src/navigation/NavigationWorld'

/** A clock that advances 1ms per read, so every A* search costs exactly 1ms and a budget of n ms admits n searches a frame. */
export function searchesPerFrame(n: number): NavigationPathBudget {
  let t = 0
  return { msPerFrame: n, now: () => t++ }
}
