import * as THREE from 'three'
import type { CharacterFaction } from '../world/CharacterVisuals'
import { skyLook, skyPresetForKey, SKY_PRESETS, type SkyPreset } from '../world/Sky'

/**
 * Town weather. Town keeps its own lighting (brighter sun, porch fill, a wider shadow camera and
 * far fog for its walls), so each non-clear preset scales that rig by the field preset's change
 * from a clear day. Peacetime Town only shows the weather; a Town mission also plays by it (`Weather.ts`).
 */
export interface TownSkyInput {
  readonly worldFaction: CharacterFaction
  /** The Town mission in play; the Worker's page builds from a save without it and passes the Worker session's. */
  readonly missionId?: string | null
  readonly missionCompletions?: number
  /** DEV `?sky=` pin. */
  readonly query?: string | null
}

/** A mission keeps one sky across reloads in both the page and the Worker; peacetime Town changes after each completed mission. */
export function townSkyPreset(input: TownSkyInput): SkyPreset {
  if (input.query && SKY_PRESETS.includes(input.query as SkyPreset)) return input.query as SkyPreset
  if (input.missionId) return skyPresetForKey(input.missionId)
  // The first Town visits (tutorial, first errands) stay on the familiar clear day.
  if (!input.missionCompletions) return 'day'
  return skyPresetForKey(`town:${input.worldFaction}:${input.missionCompletions}`)
}

export interface TownSkyLook {
  background: number; fog: number; fogNear: number; fogFar: number
  ambient: number; ambientIntensity: number
  fill: number; fillIntensity: number
  hemiSky: number; hemiGround: number; hemiIntensity: number
  sun: number; sunIntensity: number
}

const TOWN_DAY: Record<CharacterFaction, TownSkyLook> = {
  roman: { background: 0xb8ccd1, fog: 0xb8ccd1, fogNear: 120, fogFar: 350, ambient: 0xffedcf, ambientIntensity: .35, fill: 0xdde7ec, fillIntensity: .7, hemiSky: 0xfff1d8, hemiGround: 0x66614d, hemiIntensity: 1.5, sun: 0xffecd0, sunIntensity: 2.4 },
  viking: { background: 0x8d9ea9, fog: 0x8d9ea9, fogNear: 120, fogFar: 350, ambient: 0xe0e9f2, ambientIntensity: .35, fill: 0xdde7ec, fillIntensity: .7, hemiSky: 0xc5d6ef, hemiGround: 0x66614d, hemiIntensity: 1.5, sun: 0xffecd0, sunIntensity: 2.4 },
}

export function townSkyLook(faction: CharacterFaction, preset: SkyPreset): TownSkyLook {
  const day = TOWN_DAY[faction]
  if (preset === 'day') return day
  // The snowy Viking town follows the field's snow table, as snowy battlefields do.
  const snowy = faction === 'viking'
  const field = skyLook(preset, snowy), clear = skyLook('day', snowy)
  return {
    background: field.background,
    fog: field.fog,
    fogNear: day.fogNear * field.fogNear / clear.fogNear,
    fogFar: day.fogFar * field.fogFar / clear.fogFar,
    ambient: field.ambient,
    ambientIntensity: day.ambientIntensity * field.ambientIntensity / clear.ambientIntensity,
    fill: day.fill,
    fillIntensity: day.fillIntensity * field.sunIntensity / clear.sunIntensity,
    hemiSky: field.hemiSky,
    hemiGround: day.hemiGround,
    hemiIntensity: day.hemiIntensity * field.hemiIntensity / clear.hemiIntensity,
    sun: field.sun,
    sunIntensity: day.sunIntensity * field.sunIntensity / clear.sunIntensity,
  }
}

/** Town background, fog and lights; the shadow-casting sun is the same in every weather. */
export function addTownSky(scene: THREE.Scene, look: TownSkyLook): void {
  scene.background = new THREE.Color(look.background)
  scene.fog = new THREE.Fog(look.fog, look.fogNear, look.fogFar)
  scene.add(new THREE.AmbientLight(look.ambient, look.ambientIntensity))
  const porchFill = new THREE.DirectionalLight(look.fill, look.fillIntensity); porchFill.position.set(0, 12, 70); scene.add(porchFill)
  scene.add(new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiIntensity))
  const sun = new THREE.DirectionalLight(look.sun, look.sunIntensity); sun.position.set(-40, 75, 30); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -95, right: 95, top: 90, bottom: -90, far: 180 }); sun.shadow.bias = -.002; scene.add(sun)
}
