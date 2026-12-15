import {
  ArrowBroadPhaseKernel,
  type ArrowBroadPhaseWorkerMessage,
  type ArrowBroadPhaseWorkerResponse,
} from './ArrowBroadPhaseKernel'

const kernel = new ArrowBroadPhaseKernel()

self.onmessage = (event: MessageEvent<ArrowBroadPhaseWorkerMessage>): void => {
  const msg = event.data
  if (msg.type === 'syncWorld') {
    kernel.syncWorld(msg.snapshot)
    return
  }

  const clearMask = new Uint8Array(msg.arrowCount)
  kernel.classify(msg, clearMask)

  const response: ArrowBroadPhaseWorkerResponse = {
    epoch: msg.epoch,
    obstacleRevision: msg.obstacleRevision,
    arrowCount: msg.arrowCount,
    clearMask,
    arrowFlightIds: msg.arrowFlightIds,
    arrowPosVel: msg.arrowPosVel,
    targetXYZR: msg.targetXYZR,
    dynObstacleBounds: msg.dynObstacleBounds,
  }

  self.postMessage(response, {
    transfer: [
      clearMask.buffer,
      msg.arrowFlightIds.buffer,
      msg.arrowPosVel.buffer,
      msg.targetXYZR.buffer,
      msg.dynObstacleBounds.buffer,
    ],
  })
}
