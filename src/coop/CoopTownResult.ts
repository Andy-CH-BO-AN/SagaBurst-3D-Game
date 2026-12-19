/**
 * LAN co-op: a hostile Town ends for both players together. The host settles its own
 * save; the guest receives the outcome for notice only, leaving its own save untouched.
 */
import type { TownResult } from '../town/TownRules'

export interface CoopTownResult { id: string; result: TownResult }

export function parseCoopTownResult(value: unknown): CoopTownResult | null {
  if (!value || typeof value !== 'object') return null
  const r = value as Partial<CoopTownResult>
  if (typeof r.id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(r.id)) return null
  if (r.result !== 'player_defeated' && r.result !== 'town_defeated') return null
  return { id: r.id, result: r.result }
}

/** Notice shown to the guest when the host's Town hostility ends; never mutates the guest's save. */
export function formatCoopTownResultNotice(outcome: CoopTownResult): string {
  return outcome.result === 'town_defeated'
    ? '主機城鎮已被擊敗（此結果僅套用於主機，不會改寫你的單人存檔）。'
    : '隊伍在主機城鎮戰敗（此結果僅套用於主機，不會改寫你的單人存檔）。'
}
