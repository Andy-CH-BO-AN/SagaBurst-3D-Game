import type { SharedCollisionBuffers } from './SharedBattleBuffers'
import {
  EntityCollisionKernel,
  type EntityCollisionWorkerMessage,
  type EntityCollisionWorkerRequest,
  type EntityCollisionWorkerResponse,
  type SharedCollisionWorkerResponse,
} from './EntityCollisionKernel'

const kernel = new EntityCollisionKernel()
let shared: SharedCollisionBuffers | null = null

self.onmessage = (event: MessageEvent<EntityCollisionWorkerMessage>): void => {
  const msg = event.data
  if (msg.type === 'syncWalls') {
    kernel.syncWalls(msg.snapshot)
    return
  }
  if (msg.type === 'initShared') {
    shared = msg.buffers
    return
  }
  if (msg.type === 'resolveShared') {
    const buf = shared
    if (!buf) return
    const req: EntityCollisionWorkerRequest = {
      type: 'resolve',
      epoch: msg.epoch,
      count: msg.count,
      dynWallCount: msg.dynWallCount,
      posXYZ: buf.posXYZ,
      bodyDims: buf.bodyDims,
      bodyFlags: buf.bodyFlags,
      formationIds: buf.formationIds,
      dynWallBounds: buf.dynWallBounds,
      dynIsSolidWall: buf.dynIsSolidWall,
    }
    kernel.resolve(
      req,
      buf.outDeltaXZ.subarray(0, msg.count * 2),
      buf.outNearObstacle.subarray(0, msg.count),
    )
    const reply: SharedCollisionWorkerResponse = {
      shared: true,
      epoch: msg.epoch,
      count: msg.count,
    }
    self.postMessage(reply)
    return
  }

  const deltaXZ = new Float32Array(msg.count * 2)
  const nearObstacle = new Uint8Array(msg.count)
  kernel.resolve(msg, deltaXZ, nearObstacle)

  const response: EntityCollisionWorkerResponse = {
    epoch: msg.epoch,
    count: msg.count,
    deltaXZ,
    nearObstacle,
    posXYZ: msg.posXYZ,
    bodyDims: msg.bodyDims,
    bodyFlags: msg.bodyFlags,
    formationIds: msg.formationIds,
    dynWallBounds: msg.dynWallBounds,
    dynIsSolidWall: msg.dynIsSolidWall,
  }

  self.postMessage(response, {
    transfer: [
      deltaXZ.buffer,
      nearObstacle.buffer,
      msg.posXYZ.buffer,
      msg.bodyDims.buffer,
      msg.bodyFlags.buffer,
      msg.formationIds.buffer,
      msg.dynWallBounds.buffer,
      msg.dynIsSolidWall.buffer,
    ],
  })
}
