import * as THREE from 'three'

/**
 * Falling rain as one `LineSegments` draw. Every streak is animated in the vertex shader from
 * time alone (no per-frame CPU work or buffer upload), lives on a fixed world-space tile, and is
 * wrapped into a box around the camera, so walking through the rain does not drag it along.
 * Technique adapted from the MIT `procedural-weather` Three.js skill (ck42bb), with both ends of
 * a streak sharing one wrap so they never split, and the box following the camera's height.
 */
const DROPS = 7000
const RADIUS = 28
const HEIGHT = 22
/** Share of the box below the camera, so streaks fill the view looking down from a wall too. */
const BELOW_CAMERA = 0.4
const STREAK_LENGTH = 0.6
const FALL_SPEED = 17
const WIND = new THREE.Vector2(1.6, 0.7)

const VERTEX = /* glsl */`
attribute vec3 aSeed;
attribute float aEnd;
uniform float uTime;
uniform vec3 uCamera;
uniform vec2 uWind;
varying float vAlpha;

void main() {
  float speed = ${FALL_SPEED.toFixed(1)} * (0.85 + 0.3 * fract(aSeed.z * 7.13));
  float drop = mod(aSeed.z * ${HEIGHT.toFixed(1)} + uTime * speed, ${HEIGHT.toFixed(1)});
  float height = ${HEIGHT.toFixed(1)} - drop;
  vec2 drift = uWind * (drop / speed);
  vec2 tile = aSeed.xy * ${(RADIUS * 2).toFixed(1)} + drift;
  vec2 corner = uCamera.xz - ${RADIUS.toFixed(1)};
  vec2 xz = corner + mod(tile - corner, ${(RADIUS * 2).toFixed(1)});
  vec3 world = vec3(xz.x, uCamera.y - ${(HEIGHT * BELOW_CAMERA).toFixed(1)} + height, xz.y);
  world -= aEnd * ${STREAK_LENGTH.toFixed(2)} * normalize(vec3(uWind.x / speed, 1.0, uWind.y / speed));

  float distance = length(world.xz - uCamera.xz);
  vAlpha = smoothstep(${RADIUS.toFixed(1)}, ${(RADIUS * 0.55).toFixed(1)}, distance) * smoothstep(0.6, 2.2, distance);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`

const FRAGMENT = /* glsl */`
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;

void main() {
  if (vAlpha < 0.01) discard;
  gl_FragColor = vec4(uColor, vAlpha * uOpacity);
}
`

export class RainEffect {
  private readonly mesh: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>
  private time = 0

  constructor(private readonly scene: THREE.Scene, seed = 1) {
    const seeds = new Float32Array(DROPS * 2 * 3)
    const ends = new Float32Array(DROPS * 2)
    let state = seed >>> 0 || 1
    const random = () => {
      state = Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9 >>> 0
      return state / 4294967296
    }
    for (let i = 0; i < DROPS; i++) {
      const x = random(), z = random(), phase = random()
      for (let end = 0; end < 2; end++) {
        const vertex = i * 2 + end
        seeds.set([x, z, phase], vertex * 3)
        ends[vertex] = end
      }
    }
    const geometry = new THREE.BufferGeometry()
    // `position` is unused by the shader but sizes the draw.
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DROPS * 2 * 3), 3))
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3))
    geometry.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1))
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCamera: { value: new THREE.Vector3() },
        uWind: { value: WIND.clone() },
        uColor: { value: new THREE.Color(0xc9d3dc) },
        uOpacity: { value: 0.42 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
    })
    this.mesh = new THREE.LineSegments(geometry, material)
    this.mesh.name = 'rain'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 10
    scene.add(this.mesh)
  }

  /** Call once per rendered frame; `dt` 0 (paused) freezes the streaks in place. */
  update(dt: number, cameraPosition: THREE.Vector3): void {
    if (Number.isFinite(dt) && dt > 0) this.time = (this.time + dt) % 3600
    const uniforms = this.mesh.material.uniforms
    uniforms.uTime.value = this.time
    ;(uniforms.uCamera.value as THREE.Vector3).copy(cameraPosition)
  }

  set visible(visible: boolean) { this.mesh.visible = visible }

  dispose(): void {
    this.scene.remove(this.mesh)
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
