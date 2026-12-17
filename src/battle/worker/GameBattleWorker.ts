/**
 * Web Worker entry for large single-player `Game` battles (Custom Battle & Defense Campaign >= 300 units).
 * Runs the authoritative `Game` simulation headless as co-op host (seat 0) while the main page renders as guest (seat 1).
 */
import type { BattleConfig } from '../BattleConfig'
import type { DefenseCampaignLaunchConfig } from '../../campaign/DefenseCampaignLaunch'
import type { CareerBridgeBattleLaunch } from '../../career/CareerBridgeBattle'
import { installWorkerDomShim } from '../../worker/WorkerDomShim'

const shim = installWorkerDomShim()

export interface GameWorkerStartPayload {
  readonly local: Record<string, string>
  readonly session: Record<string, string>
  readonly battleConfig?: BattleConfig
  readonly campaignConfig?: DefenseCampaignLaunchConfig
  readonly bridgeLaunch?: CareerBridgeBattleLaunch
}

async function bootWorkerGame(payload: GameWorkerStartPayload): Promise<void> {
  shim.installStorage(payload.local, payload.session)
  const { setSkipKtx2Textures } = await import('../../world/RuntimeGltfLoader')
  setSkipKtx2Textures(true)
  const { HumanoidAssetRegistry } = await import('../../world/HumanoidAssetRegistry')
  HumanoidAssetRegistry.undrawn = true
  const { coopSession } = await import('../../coop/CoopLink')
  await coopSession().init()
  const { Game } = await import('../../Game')
  const box = shim.createContainer()
  const created = await Game.create(
    box,
    payload.battleConfig,
    payload.campaignConfig,
    text => { self.postMessage({ progress: text }) },
    false,
    payload.bridgeLaunch,
  )
  if (!(created instanceof Game)) throw new Error('GameBattleWorker expected a Game instance')
  if (import.meta.env.DEV) (self as unknown as { game?: unknown }).game = created
  created.startCommandRelay()
  self.postMessage({ started: true })
}

self.onmessage = (event: MessageEvent) => {
  const data = event.data as { frame?: string | Uint8Array; start?: GameWorkerStartPayload }
  if (data.frame !== undefined) {
    shim.deliverFrame(data.frame)
    return
  }
  if (data.start) {
    void bootWorkerGame(data.start).catch(error => {
      self.postMessage({ error: error instanceof Error ? error.stack ?? error.message : String(error) })
    })
  }
}

self.postMessage({ ready: true })
