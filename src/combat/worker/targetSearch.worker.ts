import { TargetSearchKernel } from './TargetSearchKernel'
import type { TargetSearchWorkerMessage, TargetSearchWorkerResponse } from './TargetSearchProtocol'

const kernel = new TargetSearchKernel()

self.onmessage = (event: MessageEvent<TargetSearchWorkerMessage>): void => {
  const msg = event.data
  if (msg.type === 'syncObstacles') {
    kernel.syncObstacles(msg.snapshot)
    return
  }

  const sliceLen = Math.max(0, msg.endIndex - msg.startIndex)
  const targetIndices = new Int32Array(sliceLen)
  const nearestHostileDistSq = new Float32Array(sliceLen)
  const currentTargetSight = new Uint8Array(sliceLen)
  const visibleRangedTargets = new Int32Array(sliceLen)
  const separationXZ = new Float32Array(sliceLen * 2)

  kernel.solveSlice(msg, targetIndices, nearestHostileDistSq, currentTargetSight, visibleRangedTargets, separationXZ)

  const response: TargetSearchWorkerResponse = {
    epoch: msg.epoch,
    workerIndex: msg.workerIndex,
    startIndex: msg.startIndex,
    endIndex: msg.endIndex,
    targetIndices,
    nearestHostileDistSq,
    currentTargetSight,
    visibleRangedTargets,
    separationXZ,
    posXYZ: msg.posXYZ,
    flags: msg.flags,
    sectorAndGate: msg.sectorAndGate,
    alertRange: msg.alertRange,
    currentTargetIdx: msg.currentTargetIdx,
    rangedSpeed: msg.rangedSpeed,
    rangedMaxDist: msg.rangedMaxDist,
    dynBounds: msg.dynBounds,
    dynSubBoxStart: msg.dynSubBoxStart,
    dynSubBoxCount: msg.dynSubBoxCount,
    dynSubBoxes: msg.dynSubBoxes,
    dynMatrixIndex: msg.dynMatrixIndex,
    dynMatrices: msg.dynMatrices,
  }

  self.postMessage(response, {
    transfer: [
      targetIndices.buffer,
      nearestHostileDistSq.buffer,
      currentTargetSight.buffer,
      visibleRangedTargets.buffer,
      separationXZ.buffer,
      msg.posXYZ.buffer,
      msg.flags.buffer,
      msg.sectorAndGate.buffer,
      msg.alertRange.buffer,
      msg.currentTargetIdx.buffer,
      msg.rangedSpeed.buffer,
      msg.rangedMaxDist.buffer,
      msg.dynBounds.buffer,
      msg.dynSubBoxStart.buffer,
      msg.dynSubBoxCount.buffer,
      msg.dynSubBoxes.buffer,
      msg.dynMatrixIndex.buffer,
      msg.dynMatrices.buffer,
    ],
  })
}
