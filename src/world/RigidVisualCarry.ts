import * as THREE from 'three'

const inverseVisual = new THREE.Matrix4()

export interface RigidVisualCarryState {
  /** Far enough, and idle enough, that nothing below the visual moves on its own between pose samples. */
  active(): boolean
  /** The pose changed since it was last drawn, so every node below needs its own world matrix again. */
  posed(): boolean
  /** Attachment points whose own transform, visibility or fitted model may change at any time (a weapon swap). */
  readonly pivots: readonly THREE.Object3D[]
  /** A part still turned every frame between pose samples, walked as usual; null when there is none. */
  live(): THREE.Object3D | null
}

/**
 * A far soldier is posed a few times a second but walks every frame. Between two pose samples his
 * visual is one rigid body: only the nodes that are drawn (and the LOD that selects them) are carried
 * along by the root's motion, and a soldier who did not move is left alone. Every pose sample, part
 * change or return to activity walks the whole subtree again, so carried error never builds up.
 *
 * The nodes in between keep an older world matrix meanwhile; world queries must refresh their own
 * ancestor chain (`updateWorldMatrix(true, ...)`), which they already have to do for skipped bones.
 */
export function carryRigidVisual(visual: THREE.Object3D, state: RigidVisualCarryState): void {
  const walk = visual.updateMatrixWorld
  const drawn: THREE.Object3D[] = []
  /** Where each drawn node sits in the visual. Placing from here stays right if someone refreshed the node first. */
  const placed: THREE.Matrix4[] = []
  const carriedTo = new THREE.Matrix4()
  const fitted = state.pivots.map(() => ({ visible: false, model: undefined as THREE.Object3D | undefined, position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }))
  let carried = false

  const modelOf = (pivot: THREE.Object3D): THREE.Object3D | undefined => pivot.children[0]?.children[0]
  const refitted = (): boolean => state.pivots.some((pivot, index) => {
    const last = fitted[index]
    return pivot.visible !== last.visible || pivot.visible && (modelOf(pivot) !== last.model
      || !pivot.position.equals(last.position) || !pivot.quaternion.equals(last.quaternion))
  })

  const collect = (object: THREE.Object3D): boolean => {
    for (const child of object.children) {
      if (!child.visible) continue
      const skinned = child as THREE.SkinnedMesh
      // An attached skin reads live bone world matrices, which a carried visual does not refresh.
      if (skinned.isSkinnedMesh && skinned.bindMode !== THREE.DetachedBindMode) return false
      if ((child as THREE.Mesh).isMesh || (child as THREE.Sprite).isSprite || (child as THREE.Line).isLine
        || (child as THREE.Points).isPoints || (child as THREE.LOD).isLOD) drawn.push(child)
      if (!collect(child)) return false
    }
    return true
  }

  visual.updateMatrixWorld = function (this: THREE.Object3D, force?: boolean): void {
    if (!state.active()) {
      carried = false
      walk.call(this, force)
      return
    }
    if (!carried || state.posed() || refitted()) {
      walk.call(this, true)
      drawn.length = 0
      carried = collect(this)
      state.pivots.forEach((pivot, index) => {
        const last = fitted[index]
        last.visible = pivot.visible
        last.model = modelOf(pivot)
        last.position.copy(pivot.position)
        last.quaternion.copy(pivot.quaternion)
      })
      carriedTo.copy(this.matrixWorld)
      inverseVisual.copy(this.matrixWorld).invert()
      if (carried) drawn.forEach((object, index) => {
        (placed[index] ??= new THREE.Matrix4()).multiplyMatrices(inverseVisual, object.matrixWorld)
      })
      return
    }
    if (this.matrixAutoUpdate) this.updateMatrix()
    if (this.parent) this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix)
    else this.matrixWorld.copy(this.matrix)
    this.matrixWorldNeedsUpdate = false
    if (!carriedTo.equals(this.matrixWorld)) {
      for (let i = 0; i < drawn.length; i++) drawn[i].matrixWorld.multiplyMatrices(this.matrixWorld, placed[i])
      carriedTo.copy(this.matrixWorld)
    }
    const live = state.live()
    if (live) {
      live.parent?.updateWorldMatrix(true, false)
      live.updateMatrixWorld(true)
    }
  }
}
