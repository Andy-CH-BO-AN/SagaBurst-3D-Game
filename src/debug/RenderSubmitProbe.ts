/**
 * DEV-only shadow/main split for an already-enabled profiler.
 *
 * Three.js calls shadowMap.render, then `if (info.autoReset) info.reset()`, then
 * the main pass. With the default autoReset=true, renderer.info after render()
 * is the main pass only; shadow draws are wiped by that reset. This probe
 * snapshots the info delta inside shadowMap.render and never writes autoReset.
 * Detach restores the original method.
 *
 * Per-frame program/material switches are not on renderer.info. `programs` is
 * the compiled-program cache length. Counting switches would mean wrapping
 * WebGLState.setProgram; that is intentionally not done.
 */
import {
  copyRenderPass,
  emptyRenderPass,
  type RenderPassSample,
} from './profilerAccounting'

interface RenderCounter {
  calls: number
  triangles: number
  lines: number
  points: number
}

interface ProbeRenderer {
  info: {
    autoReset: boolean
    render: RenderCounter
    memory: { geometries: number, textures: number }
    programs: { length: number } | null
  }
  shadowMap: {
    enabled: boolean
    render: (lights: unknown[], scene: unknown, camera: unknown) => void
  }
}

interface SkinnedNode {
  isSkinnedMesh?: boolean
  visible?: boolean
  parent?: SkinnedNode | null
  traverse: (visit: (node: SkinnedNode) => void) => void
}

export function countSkinnedMeshes(root: { traverse: (visit: (node: SkinnedNode) => void) => void }): { total: number, visible: number } {
  let total = 0
  let visible = 0
  root.traverse(node => {
    if (!node.isSkinnedMesh) return
    total++
    let shown = true
    for (let parent: SkinnedNode | null | undefined = node; parent; parent = parent.parent) {
      shown &&= parent.visible !== false
    }
    if (shown) visible++
  })
  return { total, visible }
}

export class RenderSubmitProbe {
  private renderer: ProbeRenderer | null = null
  private original: ProbeRenderer['shadowMap']['render'] | null = null
  private readonly current = emptyRenderPass()
  private shadowCpuMs = 0
  private shadowCastingLights = 0
  private shadowMapRenders = 0
  private shadowCalls = 0
  private shadowTriangles = 0
  private shadowLines = 0
  private shadowPoints = 0

  get attached(): boolean {
    return this.original !== null
  }

  attach(renderer: object): void {
    if (this.original) return
    // WebGLShadowMap.render's parameter list is wider than this probe needs.
    // The cast stays inside the profiler; autoReset and the original method are unchanged.
    const host = renderer as ProbeRenderer
    const original = host.shadowMap.render
    const probe = this
    host.shadowMap.render = function (lights, scene, camera) {
      const info = host.info.render
      const calls = info.calls
      const triangles = info.triangles
      const lines = info.lines
      const points = info.points
      const started = performance.now()
      const result = original.call(this, lights, scene, camera)
      probe.shadowCpuMs += performance.now() - started
      // Disabled shadow maps return immediately inside the original. The light
      // list is still passed in, so only count it when the map is enabled.
      if (host.shadowMap.enabled) {
        probe.shadowMapRenders++
        probe.shadowCastingLights += lights?.length ?? 0
      }
      probe.shadowCalls += info.calls - calls
      probe.shadowTriangles += info.triangles - triangles
      probe.shadowLines += info.lines - lines
      probe.shadowPoints += info.points - points
      return result
    }
    this.renderer = host
    this.original = original
  }

  detach(): void {
    if (!this.renderer || !this.original) return
    this.renderer.shadowMap.render = this.original
    this.renderer = null
    this.original = null
    this.beginFrame()
  }

  beginFrame(): void {
    this.shadowCpuMs = 0
    this.shadowCastingLights = 0
    this.shadowMapRenders = 0
    this.shadowCalls = 0
    this.shadowTriangles = 0
    this.shadowLines = 0
    this.shadowPoints = 0
  }

  /** Main-pass info as left by the last renderer.render (autoReset still applied by Three). */
  sample(): RenderPassSample {
    const renderer = this.renderer
    const info = renderer?.info
    this.current.mainCalls = info?.render.calls ?? 0
    this.current.mainTriangles = info?.render.triangles ?? 0
    this.current.mainLines = info?.render.lines ?? 0
    this.current.mainPoints = info?.render.points ?? 0
    this.current.programs = info?.programs ? info.programs.length : null
    this.current.geometries = info?.memory.geometries ?? 0
    this.current.textures = info?.memory.textures ?? 0
    this.current.shadowCpuMs = this.shadowCpuMs
    this.current.shadowCastingLights = this.shadowCastingLights
    this.current.shadowMapRenders = this.shadowMapRenders
    this.current.shadowCalls = this.shadowCalls
    this.current.shadowTriangles = this.shadowTriangles
    this.current.shadowLines = this.shadowLines
    this.current.shadowPoints = this.shadowPoints
    return copyRenderPass(emptyRenderPass(), this.current)
  }
}
