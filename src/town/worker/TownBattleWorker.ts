/**
 * Web Worker entry for single-player four-gate siege simulation.
 * Installs the shared headless DOM + no-op WebGL shim so the existing TownScene
 * runs unmodified as co-op host (seat 0) while the main page draws as guest (seat 1).
 */
import { installWorkerDomShim } from '../../worker/WorkerDomShim'

const shim = installWorkerDomShim()

async function bootWorkerTown(local: Record<string, string>, session: Record<string, string>): Promise<void> {
  shim.installStorage(local, session)
  const { setSkipKtx2Textures } = await import('../../world/RuntimeGltfLoader')
  setSkipKtx2Textures(true)
  const { HumanoidAssetRegistry } = await import('../../world/HumanoidAssetRegistry')
  HumanoidAssetRegistry.undrawn = true
  const { coopSession } = await import('../../coop/CoopLink')
  await coopSession().init()
  const { CareerProfileStore } = await import('../../career/CareerProfileStore')
  const { TownScene } = await import('../TownScene')
  const profile = new CareerProfileStore().loadChecked().profile
  if (!profile) throw new Error('Worker 找不到可載入的生涯存檔')
  const box = shim.createContainer()
  const noop = (): void => {}
  const scene = await TownScene.create(box, profile, noop, noop, noop, text => {
    self.postMessage({ progress: text })
  })
  const internal = scene as unknown as { renderer: { render(): void }; renderScene(): void }
  internal.renderer.render = noop
  internal.renderScene = noop
  scene.start()
  scene.startCommandRelay()
  self.postMessage({ started: true })
}

self.onmessage = (event: MessageEvent) => {
  const data = event.data as { frame?: string | Uint8Array; start?: { local: Record<string, string>; session: Record<string, string> } }
  if (data.frame !== undefined) {
    shim.deliverFrame(data.frame)
    return
  }
  if (data.start) {
    void bootWorkerTown(data.start.local, data.start.session).catch(error => {
      self.postMessage({ error: error instanceof Error ? error.stack ?? error.message : String(error) })
    })
  }
}

self.postMessage({ ready: true })
