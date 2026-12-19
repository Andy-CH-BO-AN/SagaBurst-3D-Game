/**
 * SharedArrayBuffer backing stores for zero-copy multi-worker combat simulation.
 * Requires COOP/COEP cross-origin isolation (enabled in Vite dev/preview and Electron desktop).
 * Callers gracefully fall back to Transferable TypedArrays when unavailable (e.g. GitHub Pages).
 */

export function isSharedArrayBufferAvailable(): boolean {
  return typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated === true
}

/**
 * Synchronous multi-core fork-join (`Atomics.wait`) is only legal inside a Web Worker
 * (browsers throw a TypeError on the main Window thread) and requires cross-origin isolation.
 */
export function isSyncSharedWorkerAvailable(): boolean {
  if (!isSharedArrayBufferAvailable()) return false
  if (typeof Worker === 'undefined' || typeof Atomics === 'undefined' || typeof Atomics.wait !== 'function') {
    return false
  }
  const scope = globalThis as { WorkerGlobalScope?: unknown }
  return typeof scope.WorkerGlobalScope === 'function' && globalThis instanceof (scope.WorkerGlobalScope as new () => unknown)
}

export interface SharedTargetBuffers {
  readonly capacity: number
  readonly dynCapacity: number
  readonly dynSubCapacity: number
  readonly dynMatCapacity: number
  readonly posXYZ: Float32Array
  readonly flags: Uint32Array
  readonly sectorAndGate: Uint8Array
  readonly queryValue: Float32Array
  readonly currentTargetIdx: Int32Array
  readonly rangedSpeed: Float32Array
  readonly rangedMaxDist: Float32Array
  readonly dynBounds: Float32Array
  readonly dynSubBoxStart: Int32Array
  readonly dynSubBoxCount: Int32Array
  readonly dynSubBoxes: Float32Array
  readonly dynMatrixIndex: Int32Array
  readonly dynMatrices: Float32Array
  // Output slices written in-place by each worker over its disjoint [startIndex, endIndex) range.
  readonly outTargetIndices: Int32Array
  readonly outNearestHostileDistSq: Float32Array
  readonly outCurrentTargetSight: Uint8Array
  readonly outVisibleRangedTargets: Int32Array
  readonly outSeparationXZ: Float32Array
}

export function createSharedTargetBuffers(
  capacity: number,
  dynCapacity = 128,
  dynSubCapacity = 512,
  dynMatCapacity = 128,
): SharedTargetBuffers {
  return {
    capacity,
    dynCapacity,
    dynSubCapacity,
    dynMatCapacity,
    posXYZ: new Float32Array(new SharedArrayBuffer(capacity * 3 * Float32Array.BYTES_PER_ELEMENT)),
    flags: new Uint32Array(new SharedArrayBuffer(capacity * Uint32Array.BYTES_PER_ELEMENT)),
    sectorAndGate: new Uint8Array(new SharedArrayBuffer(capacity)),
    queryValue: new Float32Array(new SharedArrayBuffer(capacity * Float32Array.BYTES_PER_ELEMENT)),
    currentTargetIdx: new Int32Array(new SharedArrayBuffer(capacity * Int32Array.BYTES_PER_ELEMENT)),
    rangedSpeed: new Float32Array(new SharedArrayBuffer(capacity * Float32Array.BYTES_PER_ELEMENT)),
    rangedMaxDist: new Float32Array(new SharedArrayBuffer(capacity * Float32Array.BYTES_PER_ELEMENT)),
    dynBounds: new Float32Array(new SharedArrayBuffer(dynCapacity * 6 * Float32Array.BYTES_PER_ELEMENT)),
    dynSubBoxStart: new Int32Array(new SharedArrayBuffer(dynCapacity * Int32Array.BYTES_PER_ELEMENT)),
    dynSubBoxCount: new Int32Array(new SharedArrayBuffer(dynCapacity * Int32Array.BYTES_PER_ELEMENT)),
    dynSubBoxes: new Float32Array(new SharedArrayBuffer(dynSubCapacity * 6 * Float32Array.BYTES_PER_ELEMENT)),
    dynMatrixIndex: new Int32Array(new SharedArrayBuffer(dynCapacity * Int32Array.BYTES_PER_ELEMENT)),
    dynMatrices: new Float32Array(new SharedArrayBuffer(dynMatCapacity * 16 * Float32Array.BYTES_PER_ELEMENT)),
    outTargetIndices: new Int32Array(new SharedArrayBuffer(capacity * Int32Array.BYTES_PER_ELEMENT)),
    outNearestHostileDistSq: new Float32Array(new SharedArrayBuffer(capacity * Float32Array.BYTES_PER_ELEMENT)),
    outCurrentTargetSight: new Uint8Array(new SharedArrayBuffer(capacity)),
    outVisibleRangedTargets: new Int32Array(new SharedArrayBuffer(capacity * Int32Array.BYTES_PER_ELEMENT)),
    outSeparationXZ: new Float32Array(new SharedArrayBuffer(capacity * 2 * Float32Array.BYTES_PER_ELEMENT)),
  }
}

export interface SharedCollisionBuffers {
  readonly capacity: number
  readonly dynWallCapacity: number
  readonly posXYZ: Float32Array
  readonly bodyDims: Float32Array
  readonly bodyFlags: Uint8Array
  readonly formationIds: Int32Array
  readonly dynWallBounds: Float32Array
  readonly dynIsSolidWall: Uint8Array
  readonly outDeltaXZ: Float32Array
  readonly outNearObstacle: Uint8Array
}

export function createSharedCollisionBuffers(capacity: number, dynWallCapacity = 256): SharedCollisionBuffers {
  return {
    capacity,
    dynWallCapacity,
    posXYZ: new Float32Array(new SharedArrayBuffer(capacity * 3 * Float32Array.BYTES_PER_ELEMENT)),
    bodyDims: new Float32Array(new SharedArrayBuffer(capacity * 3 * Float32Array.BYTES_PER_ELEMENT)),
    bodyFlags: new Uint8Array(new SharedArrayBuffer(capacity)),
    formationIds: new Int32Array(new SharedArrayBuffer(capacity * Int32Array.BYTES_PER_ELEMENT)),
    dynWallBounds: new Float32Array(new SharedArrayBuffer(dynWallCapacity * 6 * Float32Array.BYTES_PER_ELEMENT)),
    dynIsSolidWall: new Uint8Array(new SharedArrayBuffer(dynWallCapacity)),
    outDeltaXZ: new Float32Array(new SharedArrayBuffer(capacity * 2 * Float32Array.BYTES_PER_ELEMENT)),
    outNearObstacle: new Uint8Array(new SharedArrayBuffer(capacity)),
  }
}
