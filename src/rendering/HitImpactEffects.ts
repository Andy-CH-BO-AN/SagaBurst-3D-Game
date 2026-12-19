/**
 * HitImpactEffects.ts
 * Pooled camera-facing particles for combat impacts: shield sparks, blood mist,
 * hoof / body-fall dust and wood chips. Two instanced draw calls in total
 * (additive glow + alpha-blended matter), fixed capacity, no per-hit allocation.
 *
 * Motion and timing follow the pixel-art effects in patch-gg/pixelfx (MIT,
 * Copyright (c) 2026 Hugo Duprez): sparks under 0.45 g with drag 2.2 and a
 * floor bounce of 45 %, a white core flash decaying as exp(-t / 0.045), grit under
 * full gravity with a 25 % bounce, dust rising slowly with drag 1.6 and alpha
 * k^1.3 · 0.7. Their art pixels are read here as centimetres.
 */
import * as THREE from 'three'
import type { ImpactKind } from '../combat/CombatFeedback'

const GRAVITY = 9.8
const ADDITIVE_CAPACITY = 640
const ALPHA_CAPACITY = 640

const enum Fade { Linear, Flash, Dust }

const VERTEX = /* glsl */`
attribute vec3 iPos;
attribute vec3 iVel;
attribute vec4 iColor;
attribute vec3 iShape; // size (m), stretch along velocity (s), edge hardness 0–1
varying vec4 vColor;
varying vec2 vUv;
varying float vHard;
void main() {
  vHard = iShape.z;
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  vec2 dir = (modelViewMatrix * vec4(iVel, 0.0)).xy;
  float len = length(dir);
  vec2 axis = len > 1e-4 ? dir / len : vec2(1.0, 0.0);
  vec2 perp = vec2(-axis.y, axis.x);
  float along = iShape.x + iShape.y * len;
  mv.xy += axis * position.x * along + perp * position.y * iShape.x;
  gl_Position = projectionMatrix * mv;
  vColor = iColor;
  vUv = position.xy * 2.0;
}`

const FRAGMENT = /* glsl */`
varying vec4 vColor;
varying vec2 vUv;
varying float vHard;
void main() {
  float d = dot(vUv, vUv);
  if (d > 1.0) discard;
  // Glow falls off softly; matter keeps a solid core so drops and sparks read on a bright sky.
  float a = vColor.a * mix(1.0 - d, 1.0 - smoothstep(0.6, 1.0, d), vHard);
  gl_FragColor = vec4(vColor.rgb, a);
  #include <colorspace_fragment>
}`

class ParticleLayer {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  private readonly geometry = new THREE.InstancedBufferGeometry()
  private readonly iPos: THREE.InstancedBufferAttribute
  private readonly iVel: THREE.InstancedBufferAttribute
  private readonly iColor: THREE.InstancedBufferAttribute
  private readonly iShape: THREE.InstancedBufferAttribute
  // Simulation state, structure of arrays.
  private readonly pos: Float32Array
  private readonly vel: Float32Array
  private readonly rgb: Float32Array
  private readonly age: Float32Array
  private readonly life: Float32Array
  private readonly size0: Float32Array
  private readonly size1: Float32Array
  private readonly alpha0: Float32Array
  private readonly gravity: Float32Array
  private readonly drag: Float32Array
  private readonly floorY: Float32Array
  private readonly bounce: Float32Array
  private readonly stretch: Float32Array
  private readonly fade: Uint8Array
  private count = 0

  constructor(private readonly capacity: number, additive: boolean) {
    const quad = new THREE.PlaneGeometry(1, 1)
    this.geometry.index = quad.index
    this.geometry.setAttribute('position', quad.getAttribute('position'))
    this.iPos = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage)
    this.iVel = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage)
    this.iColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage)
    this.iShape = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage)
    this.geometry.setAttribute('iPos', this.iPos)
    this.geometry.setAttribute('iVel', this.iVel)
    this.geometry.setAttribute('iColor', this.iColor)
    this.geometry.setAttribute('iShape', this.iShape)
    this.geometry.instanceCount = 0
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    })
    this.mesh = new THREE.Mesh(this.geometry, material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = additive ? 11 : 10
    this.mesh.name = additive ? 'HitImpactGlow' : 'HitImpactMatter'
    this.mesh.matrixAutoUpdate = false
    this.pos = new Float32Array(capacity * 3)
    this.vel = new Float32Array(capacity * 3)
    this.rgb = new Float32Array(capacity * 3)
    this.age = new Float32Array(capacity)
    this.life = new Float32Array(capacity)
    this.size0 = new Float32Array(capacity)
    this.size1 = new Float32Array(capacity)
    this.alpha0 = new Float32Array(capacity)
    this.gravity = new Float32Array(capacity)
    this.drag = new Float32Array(capacity)
    this.floorY = new Float32Array(capacity)
    this.bounce = new Float32Array(capacity)
    this.stretch = new Float32Array(capacity)
    this.fade = new Uint8Array(capacity)
  }

  get live(): number { return this.count }

  /** Returns false when the pool is full; the newest particle is dropped, never an old one mid-flight. */
  emit(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    color: THREE.Color, alpha: number, life: number, size0: number, size1: number,
    gravity: number, drag: number, floorY: number, bounce: number, stretch: number, fade: Fade,
  ): boolean {
    if (this.count >= this.capacity) return false
    const i = this.count++
    const i3 = i * 3
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz
    this.rgb[i3] = color.r; this.rgb[i3 + 1] = color.g; this.rgb[i3 + 2] = color.b
    this.age[i] = 0
    this.life[i] = life
    this.size0[i] = size0
    this.size1[i] = size1
    this.alpha0[i] = alpha
    this.gravity[i] = gravity
    this.drag[i] = drag
    this.floorY[i] = floorY
    this.bounce[i] = bounce
    this.stretch[i] = stretch
    this.fade[i] = fade
    return true
  }

  update(dt: number): void {
    let i = 0
    while (i < this.count) {
      this.age[i] += dt
      if (this.age[i] >= this.life[i]) {
        this.removeAt(i)
        continue
      }
      const i3 = i * 3
      const drag = Math.max(0, 1 - this.drag[i] * dt)
      this.vel[i3] *= drag
      this.vel[i3 + 2] *= drag
      this.vel[i3 + 1] = this.vel[i3 + 1] * drag - this.gravity[i] * dt
      this.pos[i3] += this.vel[i3] * dt
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt
      if (this.pos[i3 + 1] < this.floorY[i] && this.vel[i3 + 1] < 0) {
        this.pos[i3 + 1] = this.floorY[i]
        if (this.bounce[i] > 0) {
          this.vel[i3 + 1] = -this.vel[i3 + 1] * this.bounce[i]
          this.vel[i3] *= 0.7
          this.vel[i3 + 2] *= 0.7
        } else {
          this.vel[i3] = this.vel[i3 + 1] = this.vel[i3 + 2] = 0
        }
      }
      i++
    }
    this.upload()
  }

  clear(): void {
    this.count = 0
    this.upload()
  }

  private removeAt(i: number): void {
    const last = --this.count
    if (i === last) return
    const i3 = i * 3, l3 = last * 3
    for (let k = 0; k < 3; k++) {
      this.pos[i3 + k] = this.pos[l3 + k]
      this.vel[i3 + k] = this.vel[l3 + k]
      this.rgb[i3 + k] = this.rgb[l3 + k]
    }
    this.age[i] = this.age[last]
    this.life[i] = this.life[last]
    this.size0[i] = this.size0[last]
    this.size1[i] = this.size1[last]
    this.alpha0[i] = this.alpha0[last]
    this.gravity[i] = this.gravity[last]
    this.drag[i] = this.drag[last]
    this.floorY[i] = this.floorY[last]
    this.bounce[i] = this.bounce[last]
    this.stretch[i] = this.stretch[last]
    this.fade[i] = this.fade[last]
  }

  private upload(): void {
    const p = this.iPos.array as Float32Array
    const v = this.iVel.array as Float32Array
    const c = this.iColor.array as Float32Array
    const s = this.iShape.array as Float32Array
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3, i4 = i * 4
      const k = 1 - this.age[i] / this.life[i] // remaining life, 1 → 0
      p[i3] = this.pos[i3]; p[i3 + 1] = this.pos[i3 + 1]; p[i3 + 2] = this.pos[i3 + 2]
      v[i3] = this.vel[i3]; v[i3 + 1] = this.vel[i3 + 1]; v[i3 + 2] = this.vel[i3 + 2]
      c[i4] = this.rgb[i3]; c[i4 + 1] = this.rgb[i3 + 1]; c[i4 + 2] = this.rgb[i3 + 2]
      const fade = this.fade[i]
      c[i4 + 3] = this.alpha0[i] * (fade === Fade.Flash ? Math.exp(-this.age[i] / 0.045) : fade === Fade.Dust ? Math.pow(k, 1.3) : k)
      s[i3] = this.size1[i] + (this.size0[i] - this.size1[i]) * k
      s[i3 + 1] = this.stretch[i]
      // Linear-fade bodies (sparks, drops, chips) are solid; glows and puffs stay soft.
      s[i3 + 2] = fade === Fade.Linear ? 1 : 0
    }
    this.iPos.needsUpdate = this.iVel.needsUpdate = this.iColor.needsUpdate = this.iShape.needsUpdate = true
    this.iPos.addUpdateRange(0, this.count * 3)
    this.iVel.addUpdateRange(0, this.count * 3)
    this.iColor.addUpdateRange(0, this.count * 4)
    this.iShape.addUpdateRange(0, this.count * 3)
    this.geometry.instanceCount = this.count
    this.mesh.visible = this.count > 0
  }

  dispose(): void {
    this.geometry.dispose()
    this.mesh.material.dispose()
    this.mesh.removeFromParent()
  }
}

// Palettes (pixelfx hit-spark / sword-slash spark ramps; blood and dust are SagaBurst's own).
const SPARK_COLORS = ['#ffffff', '#fff3a6', '#ffe26b', '#ff8a2a', '#f2561d'].map(hex => new THREE.Color(hex))
const FLASH_COLOR = new THREE.Color('#fff6d8')
const BLOOD_COLORS = ['#7a0d0d', '#5c0909', '#8f1a12', '#3d0606'].map(hex => new THREE.Color(hex))
const DUST_COLORS = ['#9b8a6e', '#b3a283', '#857558'].map(hex => new THREE.Color(hex))
const CHIP_COLORS = ['#6b4a2b', '#8a6339', '#4f3720', '#a88a5c'].map(hex => new THREE.Color(hex))

const rand = (min: number, max: number): number => min + Math.random() * (max - min)
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]

export class HitImpactEffects {
  private readonly glow = new ParticleLayer(ADDITIVE_CAPACITY, true)
  private readonly matter = new ParticleLayer(ALPHA_CAPACITY, false)
  private readonly dir = new THREE.Vector3()
  /** Particle-count scale for the impact being spawned: 1 at LOD0, 0.5 at LOD1. */
  private density = 1

  constructor(scene: THREE.Scene) {
    scene.add(this.matter.mesh, this.glow.mesh)
  }

  get liveParticles(): number { return this.glow.live + this.matter.live }

  /**
   * One impact. `point` is the hit point; `floorY` the ground under it; `away` a horizontal
   * direction from attacker to target (particles mostly fly that way), or zero for radial.
   * `reduced` (LOD1 targets) halves the counts and drops the flash halo and blood mist.
   */
  spawn(kind: ImpactKind, point: THREE.Vector3, floorY: number, away: THREE.Vector3, strength: number, reduced = false): void {
    const s = Math.min(1, Math.max(0.1, strength))
    this.density = reduced ? 0.5 : 1
    switch (kind) {
      case 'spark': return this.sparks(point, floorY, away, s)
      case 'blood': return this.blood(point, floorY, away, s)
      case 'dust': return this.dust(point, floorY, s)
      case 'chips': return this.chips(point, floorY, away, s)
    }
  }

  private spray(away: THREE.Vector3, spread: number, up: number): THREE.Vector3 {
    const d = this.dir.set(away.x + rand(-spread, spread), up + rand(-spread, spread) * 0.6, away.z + rand(-spread, spread))
    if (d.lengthSq() < 1e-6) d.set(rand(-1, 1), up, rand(-1, 1))
    return d.normalize()
  }

  private sparks(p: THREE.Vector3, floorY: number, away: THREE.Vector3, s: number): void {
    // Core flash: a white pop and a warm halo (hit-spark light pop, r 7 / 22); full detail only.
    if (this.density === 1) this.glow.emit(p.x, p.y, p.z, 0, 0, 0, FLASH_COLOR, 1, 0.09, 0.28 + 0.2 * s, 0.4 + 0.25 * s, 0, 0, -Infinity, 0, 0, Fade.Flash)
    if (this.density === 1) this.glow.emit(p.x, p.y, p.z, 0, 0, 0, SPARK_COLORS[3], 0.45, 0.14, 0.7 + 0.5 * s, 0.9 + 0.6 * s, 0, 0, -Infinity, 0, 0, Fade.Flash)
    // Spark bodies are opaque warm streaks (pixelfx draws them on its colour layer, not the light layer).
    const count = Math.round((6 + 10 * s) * this.density)
    for (let n = 0; n < count; n++) {
      const d = this.spray(away, 1.1, 0.55)
      const speed = rand(2.5, 5.4) * (0.7 + 0.5 * s)
      this.matter.emit(p.x, p.y, p.z, d.x * speed, d.y * speed, d.z * speed, pick(SPARK_COLORS), 1, rand(0.25, 0.45), 0.07, 0.03,
        GRAVITY * 0.45, 2.2, floorY, 0.45, 0.06, Fade.Linear)
    }
  }

  private blood(p: THREE.Vector3, floorY: number, away: THREE.Vector3, s: number): void {
    const drops = Math.round((6 + 12 * s) * this.density)
    for (let n = 0; n < drops; n++) {
      const d = this.spray(away, 0.9, 0.5)
      const speed = rand(1.4, 3.8) * (0.7 + 0.5 * s)
      this.matter.emit(p.x, p.y, p.z, d.x * speed, d.y * speed, d.z * speed, pick(BLOOD_COLORS), 1, rand(0.35, 0.6), 0.1, 0.06,
        GRAVITY, 0.8, floorY, 0, 0.03, Fade.Linear)
    }
    const mist = this.density === 1 ? Math.round(2 + 3 * s) : 0
    for (let n = 0; n < mist; n++) {
      const d = this.spray(away, 0.6, 0.2)
      const speed = rand(0.4, 1.1)
      this.matter.emit(p.x, p.y, p.z, d.x * speed, d.y * speed, d.z * speed, pick(BLOOD_COLORS), 0.45, rand(0.35, 0.55), 0.12, 0.38 + 0.2 * s,
        0.6, 2.5, -Infinity, 0, 0, Fade.Dust)
    }
  }

  private dust(p: THREE.Vector3, floorY: number, s: number): void {
    const count = Math.round((5 + 9 * s) * this.density)
    for (let n = 0; n < count; n++) {
      const a = (n / count) * Math.PI * 2 + rand(-0.3, 0.3)
      const speed = rand(0.8, 2.2) * (0.6 + 0.6 * s)
      this.matter.emit(p.x + Math.cos(a) * 0.2, floorY + 0.1, p.z + Math.sin(a) * 0.2, Math.cos(a) * speed, rand(0.3, 0.9), Math.sin(a) * speed,
        pick(DUST_COLORS), 0.7, rand(0.6, 1.0), 0.25, 0.7 + 0.5 * s, -0.16, 1.6, -Infinity, 0, 0, Fade.Dust)
    }
  }

  private chips(p: THREE.Vector3, floorY: number, away: THREE.Vector3, s: number): void {
    const count = Math.round((5 + 9 * s) * this.density)
    for (let n = 0; n < count; n++) {
      const d = this.spray(away, 1, 0.7)
      const speed = rand(1.0, 2.6) * (0.7 + 0.5 * s)
      this.matter.emit(p.x, p.y, p.z, d.x * speed, d.y * speed, d.z * speed, pick(CHIP_COLORS), 1, rand(0.35, 0.6), 0.08, 0.06,
        GRAVITY, 0.8, floorY, 0.25, 0, Fade.Linear)
    }
    this.dust(p, p.y - 0.4, s * 0.4)
  }

  update(dt: number): void {
    this.glow.update(dt)
    this.matter.update(dt)
  }

  clear(): void {
    this.glow.clear()
    this.matter.clear()
  }

  dispose(): void {
    this.glow.dispose()
    this.matter.dispose()
  }
}
