import type { SharedTargetBuffers } from './SharedBattleBuffers'
import { TargetSearchKernel } from './TargetSearchKernel'
import type {
  SharedTargetWorkerResponse,
  TargetSearchWorkerMessage,
  TargetSearchWorkerRequest,
  TargetSearchWorkerResponse,
} from './TargetSearchProtocol'

const kernel = new TargetSearchKernel()
let shared: SharedTargetBuffers | null = null

self.onmessage = (event: MessageEvent<TargetSearchWorkerMessage>): void => {
  const msg = event.data
  if (msg.type === 'syncObstacles') {
    kernel.syncObstacles(msg.snapshot)
    return
  }
  if (msg.type === 'initShared') {
    shared = msg.buffers
    return
  }
  if (msg.type === 'solveShared') {
    const buf = shared
    if (!buf) return
    const req: TargetSearchWorkerRequest = {
      type: 'solve',
      epoch: msg.epoch,
      workerIndex: msg.workerIndex,
      count: msg.count,
      startIndex: msg.startIndex,
      endIndex: msg.endIndex,
      gateBreachedMask: msg.gateBreachedMask,
      obstacleRevision: msg.obstacleRevision,
      dynObstacleCount: msg.dynObstacleCount,
      posXYZ: buf.posXYZ,
      flags: buf.flags,
      sectorAndGate: buf.sectorAndGate,
      queryValue: buf.queryValue,
      currentTargetIdx: buf.currentTargetIdx,
      rangedSpeed: buf.rangedSpeed,
      rangedMaxDist: buf.rangedMaxDist,
      dynBounds: buf.dynBounds,
      dynSubBoxStart: buf.dynSubBoxStart,
      dynSubBoxCount: buf.dynSubBoxCount,
      dynSubBoxes: buf.dynSubBoxes,
      dynMatrixIndex: buf.dynMatrixIndex,
      dynMatrices: buf.dynMatrices,
    }
    kernel.solveSlice(
      req,
      buf.outTargetIndices.subarray(msg.startIndex, msg.endIndex),
      buf.outNearestHostileDistSq.subarray(msg.startIndex, msg.endIndex),
      buf.outCurrentTargetSight.subarray(msg.startIndex, msg.endIndex),
      buf.outVisibleRangedTargets.subarray(msg.startIndex, msg.endIndex),
      buf.outSeparationXZ.subarray(msg.startIndex * 2, msg.endIndex * 2),
    )
    const reply: SharedTargetWorkerResponse = {
      shared: true,
      epoch: msg.epoch,
      workerIndex: msg.workerIndex,
      startIndex: msg.startIndex,
      endIndex: msg.endIndex,
    }
    self.postMessage(reply)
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
    queryValue: msg.queryValue,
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
      msg.queryValue.buffer,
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
