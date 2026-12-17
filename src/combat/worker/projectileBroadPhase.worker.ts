import type { StaticObstacleSnapshot } from './ObstacleSnapshot'
import {
  CtrlSlot,
  ProjectileBroadPhaseKernel,
  type SharedProjectileBuffers,
} from './ProjectileBroadPhaseKernel'

export type ProjectileWorkerMessage =
  | {
      readonly type: 'init'
      readonly workerIndex: number
      readonly buffers: SharedProjectileBuffers
      readonly status: Int32Array // [workerIndex * 2] = bufferGen ready, [workerIndex * 2 + 1] = obstacleRevision ready
    }
  | {
      readonly type: 'syncObstacles'
      readonly snapshot: StaticObstacleSnapshot
    }

const kernel = new ProjectileBroadPhaseKernel()
let shared: SharedProjectileBuffers | null = null
let statusArray: Int32Array | null = null
let workerIndex = -1
let lastEpoch = 0

function runSyncLoop(): void {
  while (shared && statusArray) {
    const ctrl = shared.ctrl
    const epoch = Atomics.load(ctrl, CtrlSlot.EPOCH)
    if (epoch < 0) {
      // Retired control block (buffer resize, obstacle resync, or dispose): exit to process queued messages.
      return
    }
    if (epoch === lastEpoch) {
      Atomics.wait(ctrl, CtrlSlot.EPOCH, lastEpoch)
      continue
    }
    lastEpoch = epoch
    const shotCount = Atomics.load(ctrl, CtrlSlot.SHOT_COUNT)
    const sliceCount = Atomics.load(ctrl, CtrlSlot.SLICE_COUNT)
    if (shotCount > 0 && sliceCount > 0) {
      const chunk = Math.ceil(shotCount / sliceCount)
      const startShot = workerIndex * chunk
      const endShot = Math.min(shotCount, startShot + chunk)
      if (startShot < endShot) {
        kernel.screenRange(shared, startShot, endShot)
      }
    }
    if (Atomics.sub(ctrl, CtrlSlot.REMAINING, 1) === 1) {
      Atomics.notify(ctrl, CtrlSlot.REMAINING)
    }
  }
}

self.onmessage = (event: MessageEvent<ProjectileWorkerMessage>): void => {
  const msg = event.data
  if (msg.type === 'syncObstacles') {
    kernel.obstacles.loadStatic(msg.snapshot)
    if (statusArray && workerIndex >= 0) {
      Atomics.store(statusArray, workerIndex * 2 + 1, msg.snapshot.revision)
    }
    return
  }
  if (msg.type === 'init') {
    workerIndex = msg.workerIndex
    shared = msg.buffers
    statusArray = msg.status
    lastEpoch = Atomics.load(shared.ctrl, CtrlSlot.EPOCH)
    Atomics.store(statusArray, workerIndex * 2, msg.buffers.generation)
    Atomics.store(statusArray, workerIndex * 2 + 1, kernel.obstacles.loadedRevision)
    runSyncLoop()
  }
}
