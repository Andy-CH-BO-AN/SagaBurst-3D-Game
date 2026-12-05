import * as THREE from 'three'

export const DEATH_DESPAWN_DELAY_SECONDS = 3.0

/**
 * A finished corpse either is hidden (Three still walks hidden subtrees in
 * scene.updateMatrixWorld, a skeleton per corpse, every frame) or lies settled in
 * its final pose. While `asleep()` the root skips its world-matrix pass in both
 * cases; a settled corpse whose root was moved (parked, teleported) is walked once
 * more. Explicit updateWorldMatrix/getWorldPosition queries still refresh their
 * own chain, and a root shown again (reset/restore) is updated by the next pass.
 */
export function skipHiddenCorpseMatrices(root: THREE.Object3D, asleep: () => boolean): void {
  const update = root.updateMatrixWorld
  const settledMatrix = new THREE.Matrix4()
  const settledParent = new THREE.Matrix4()
  let settled = false
  root.updateMatrixWorld = function (this: THREE.Object3D, force?: boolean): void {
    if (asleep()) {
      if (!this.visible) return
      // The scene passes `force` to every child each frame, so compare the transforms that
      // actually place this corpse: its own matrix and its parent's world matrix.
      if (this.matrixAutoUpdate) this.updateMatrix()
      const parentWorld = this.parent?.matrixWorld
      if (settled && settledMatrix.equals(this.matrix) && (!parentWorld || settledParent.equals(parentWorld))) return
      update.call(this, true)
      settledMatrix.copy(this.matrix)
      if (parentWorld) settledParent.copy(parentWorld)
      settled = true
      return
    }
    settled = false
    update.call(this, force)
  }
}

/**
 * While `settled()` holds, every skeleton under `root` computes its bone matrices once (the
 * first render after the corpse settles, or after its root is moved) and then skips
 * `Skeleton.update()` and the bone-texture upload. Skeletons that already cache their
 * update keep doing so while the actor lives. Call after the visuals are attached.
 */
export function freezeSettledSkeletons(root: THREE.Object3D, settled: () => boolean): void {
  const seen = new Set<THREE.Skeleton>()
  root.traverse(object => {
    const skeleton = (object as THREE.SkinnedMesh).isSkinnedMesh ? (object as THREE.SkinnedMesh).skeleton : undefined
    if (!skeleton || seen.has(skeleton)) return
    seen.add(skeleton)
    const update = skeleton.update
    const posedAt = new THREE.Matrix4()
    let posed = false
    skeleton.update = function (this: THREE.Skeleton): void {
      if (settled()) {
        if (posed && posedAt.equals(root.matrixWorld)) return
        posedAt.copy(root.matrixWorld)
        posed = true
      } else posed = false
      update.call(this)
    }
  })
}

/**
 * Skips world-matrix recursion into a hidden subtree while flagging
 * `matrixWorldNeedsUpdate = true` so showing it again recomputes fresh matrices.
 */
export function skipMatrixWorldWhenHidden(object: THREE.Object3D): void {
  if (object.userData._skipHiddenMatrixInstalled) return
  object.userData._skipHiddenMatrixInstalled = true
  const orig = object.updateMatrixWorld
  object.updateMatrixWorld = function (this: THREE.Object3D, force?: boolean): void {
    if (!this.visible) {
      this.matrixWorldNeedsUpdate = true
      return
    }
    orig.call(this, force)
  }
}

let corpseRetention: { readonly retain: () => boolean } | null = null

/**
 * While `retain()` holds, settled corpses stay on the field instead of vanishing (the
 * active scene's battle). Returns a release that only clears this scene's own policy,
 * so a newer scene's policy survives an older scene's teardown.
 */
export function retainCorpsesWhile(retain: () => boolean): () => void {
  const policy = { retain }
  corpseRetention = policy
  return () => { if (corpseRetention === policy) corpseRetention = null }
}

/** Whether the active scene currently keeps settled corpses (NPC and mount) on the field. */
export function corpsesRetained(): boolean {
  return corpseRetention?.retain() ?? false
}

/**
 * Keeps a dead actor visible for a fixed delay (the death clip), then either hides
 * the whole actor root or, for a retainable actor while the scene retains corpses,
 * leaves it settled: still drawn, no longer animated (callers stop the animator once
 * `update` reports completion). A settled corpse is hidden as soon as retention ends.
 *
 * There is intentionally no fade/material/shader work here. Weapons and shields
 * disappear with the actor because they are children of the same root hierarchy.
 */
export class DeathFadeController {
  private elapsed = 0
  private active = false
  private finished = false

  constructor(private readonly retainable = false) {}

  get completed(): boolean { return this.finished }

  start(root: Pick<THREE.Object3D, 'visible'>): void {
    this.elapsed = 0
    this.active = true
    this.finished = false
    root.visible = true
  }

  update(root: Pick<THREE.Object3D, 'visible'>, dt: number): boolean {
    if (!this.active) return this.finished
    if (this.finished) {
      if (root.visible && !(this.retainable && corpsesRetained())) root.visible = false
      return true
    }

    this.elapsed += Math.max(0, dt)
    if (this.elapsed >= DEATH_DESPAWN_DELAY_SECONDS) {
      root.visible = this.retainable && corpsesRetained()
      this.finished = true
    }

    return this.finished
  }

  reset(root: Pick<THREE.Object3D, 'visible'>): void {
    this.elapsed = 0
    this.active = false
    this.finished = false
    root.visible = true
  }
}
