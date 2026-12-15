import { TargetSearchKernel } from './TargetSearchKernel'
import type { TargetSearchWorkerRequest, TargetSearchWorkerResponse } from './TargetSearchProtocol'

const kernel = new TargetSearchKernel()

self.onmessage = (event: MessageEvent<TargetSearchWorkerRequest>): void => {
  const req = event.data
  const sliceLen = Math.max(0, req.endIndex - req.startIndex)
  const targetIndices = new Int32Array(sliceLen)
  const nearestHostileDistSq = new Float32Array(sliceLen)

  kernel.solveSlice(req, targetIndices, nearestHostileDistSq)

  const response: TargetSearchWorkerResponse = {
    epoch: req.epoch,
    workerIndex: req.workerIndex,
    startIndex: req.startIndex,
    endIndex: req.endIndex,
    targetIndices,
    nearestHostileDistSq,
    posXYZ: req.posXYZ,
    flags: req.flags,
    sectorAndGate: req.sectorAndGate,
    alertRange: req.alertRange,
  }

  self.postMessage(response, {
    transfer: [
      targetIndices.buffer,
      nearestHostileDistSq.buffer,
      req.posXYZ.buffer,
      req.flags.buffer,
      req.sectorAndGate.buffer,
      req.alertRange.buffer,
    ],
  })
}
