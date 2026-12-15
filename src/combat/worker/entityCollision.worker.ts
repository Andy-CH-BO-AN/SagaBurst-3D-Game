import {
  EntityCollisionKernel,
  type EntityCollisionWorkerMessage,
  type EntityCollisionWorkerResponse,
} from './EntityCollisionKernel'

const kernel = new EntityCollisionKernel()

self.onmessage = (event: MessageEvent<EntityCollisionWorkerMessage>): void => {
  const msg = event.data
  if (msg.type === 'syncWalls') {
    kernel.syncWalls(msg.snapshot)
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
