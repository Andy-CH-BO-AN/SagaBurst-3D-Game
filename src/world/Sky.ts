/**
 * Sky.ts
 * Sets up scene background colour, atmospheric fog, and directional sun light.
 */
import * as THREE from 'three'

export const PRODUCTION_SHADOW_MAP_SIZE = 256
const SHADOW_MAP_SIZE_OPTIONS = [2048, 1024, 512, 256] as const

function getSun(scene: THREE.Scene): THREE.DirectionalLight {
  const sun = scene.children.find(
    (object): object is THREE.DirectionalLight => object instanceof THREE.DirectionalLight && object.castShadow
  )
  if (!sun) throw new Error('Shadow-casting directional sun not found')
  return sun
}

export function resolveShadowMapSize(query: URLSearchParams): number {
  if (!import.meta.env.DEV) return PRODUCTION_SHADOW_MAP_SIZE

  const requested = Number(query.get('shadowMapSize'))
  return SHADOW_MAP_SIZE_OPTIONS.includes(requested as (typeof SHADOW_MAP_SIZE_OPTIONS)[number])
    ? requested
    : PRODUCTION_SHADOW_MAP_SIZE
}

export function getDirectionalShadowMapSize(scene: THREE.Scene): number {
  return getSun(scene).shadow.mapSize.width
}

export function setDirectionalShadowMapSize(scene: THREE.Scene, shadowMapSize: number): number {
  const sun = getSun(scene)
  if (sun.shadow.mapSize.width === shadowMapSize && sun.shadow.mapSize.height === shadowMapSize) {
    return shadowMapSize
  }

  sun.shadow.mapSize.set(shadowMapSize, shadowMapSize)
  sun.shadow.map?.dispose()
  sun.shadow.map = null
  return shadowMapSize
}

/** Look of a battle's or Town's sky. Shadows and sun direction are identical across presets; rain adds one streak draw (`RainEffect`). */
export type SkyPreset = 'day' | 'dusk' | 'overcast' | 'mist' | 'rain'
export const SKY_PRESETS: readonly SkyPreset[] = ['day', 'dusk', 'overcast', 'mist', 'rain']

export interface SkyLook {
  background: number; fog: number; fogNear: number; fogFar: number
  ambient: number; ambientIntensity: number; sun: number; sunIntensity: number
  hemiSky: number; hemiGround: number; hemiIntensity: number
}

const LOOKS: Record<'clear' | 'snow', Record<SkyPreset, SkyLook>> = {
  clear: {
    day: { background: 0x87ceeb, fog: 0xd4e8f5, fogNear: 35, fogFar: 180, ambient: 0xfff5e0, ambientIntensity: 0.52, sun: 0xfff0cc, sunIntensity: 1.8, hemiSky: 0x9bc9e2, hemiGround: 0x46513f, hemiIntensity: 0.72 },
    dusk: { background: 0xe39a6b, fog: 0xd9a07c, fogNear: 30, fogFar: 160, ambient: 0xffd2a8, ambientIntensity: 0.46, sun: 0xffa463, sunIntensity: 1.55, hemiSky: 0xd8a07a, hemiGround: 0x3e3a35, hemiIntensity: 0.62 },
    overcast: { background: 0x9aa6ad, fog: 0xb4bcc0, fogNear: 28, fogFar: 150, ambient: 0xe6ebee, ambientIntensity: 0.66, sun: 0xdfe6ea, sunIntensity: 1.05, hemiSky: 0xaeb8be, hemiGround: 0x4a5048, hemiIntensity: 0.8 },
    mist: { background: 0xc3ccd1, fog: 0xc8d0d4, fogNear: 12, fogFar: 95, ambient: 0xeef2f4, ambientIntensity: 0.66, sun: 0xe8eef0, sunIntensity: 1.0, hemiSky: 0xc0cad0, hemiGround: 0x55594f, hemiIntensity: 0.8 },
    rain: { background: 0x5f6b76, fog: 0x7a858d, fogNear: 22, fogFar: 125, ambient: 0xd4dce3, ambientIntensity: 0.58, sun: 0xc8d2da, sunIntensity: 0.7, hemiSky: 0x7d8a95, hemiGround: 0x3d4540, hemiIntensity: 0.78 },
  },
  snow: {
    day: { background: 0xaebfce, fog: 0xdbe5ec, fogNear: 35, fogFar: 180, ambient: 0xe9f1fa, ambientIntensity: 0.52, sun: 0xeaf3ff, sunIntensity: 1.5, hemiSky: 0xc9ddeb, hemiGround: 0x8b98a4, hemiIntensity: 0.72 },
    dusk: { background: 0xc99a8c, fog: 0xd8b8ad, fogNear: 30, fogFar: 160, ambient: 0xf4d9cc, ambientIntensity: 0.48, sun: 0xffb98c, sunIntensity: 1.35, hemiSky: 0xd2b2a8, hemiGround: 0x7d7f88, hemiIntensity: 0.66 },
    overcast: { background: 0xa3adb5, fog: 0xc6ccd1, fogNear: 28, fogFar: 150, ambient: 0xeef1f4, ambientIntensity: 0.64, sun: 0xe4e9ee, sunIntensity: 1.0, hemiSky: 0xbac4cc, hemiGround: 0x8a929a, hemiIntensity: 0.8 },
    mist: { background: 0xd2d9de, fog: 0xd8dee2, fogNear: 12, fogFar: 95, ambient: 0xf2f5f7, ambientIntensity: 0.64, sun: 0xeef2f5, sunIntensity: 0.95, hemiSky: 0xd0d8de, hemiGround: 0x8f969c, hemiIntensity: 0.8 },
    rain: { background: 0x76828c, fog: 0x939da5, fogNear: 22, fogFar: 125, ambient: 0xdfe5ea, ambientIntensity: 0.58, sun: 0xd0d8df, sunIntensity: 0.7, hemiSky: 0x919ca6, hemiGround: 0x737b83, hemiIntensity: 0.78 },
  },
}

/** Field-battle light and fog values of a preset; Town derives its own weather from them (`TownSky`). */
export function skyLook(preset: SkyPreset, snowy = false): SkyLook {
  return LOOKS[snowy ? 'snow' : 'clear'][preset]
}

/** Weighted pick from a stable key, so a resumed mission keeps its sky; clear day stays most common, rain 10%. */
export function skyPresetForKey(key: string): SkyPreset {
  let hash = 2166136261
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619)
  const roll = (hash >>> 0) % 100
  return roll < 45 ? 'day' : roll < 65 ? 'dusk' : roll < 75 ? 'overcast' : roll < 85 ? 'rain' : 'mist'
}

export function createSky(scene: THREE.Scene, shadowMapSize = PRODUCTION_SHADOW_MAP_SIZE, snowy = false, preset: SkyPreset = 'day'): void {
  const look = skyLook(preset, snowy)
  scene.background = new THREE.Color(look.background)

  // Atmospheric fog
  scene.fog = new THREE.Fog(look.fog, look.fogNear, look.fogFar)

  // Ambient light
  const ambient = new THREE.AmbientLight(look.ambient, look.ambientIntensity)
  scene.add(ambient)

  // Directional sun light
  const sun = new THREE.DirectionalLight(look.sun, look.sunIntensity)
  sun.position.set(60, 80, 40)
  sun.castShadow = true
  sun.shadow.mapSize.width = shadowMapSize
  sun.shadow.mapSize.height = shadowMapSize
  sun.shadow.camera.near = 0.5
  sun.shadow.camera.far = 300
  sun.shadow.camera.left = -80
  sun.shadow.camera.right = 80
  sun.shadow.camera.top = 80
  sun.shadow.camera.bottom = -80
  sun.shadow.bias = -0.0003
  scene.add(sun)

  // Hemisphere light
  const hemi = new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiIntensity)
  scene.add(hemi)
}
