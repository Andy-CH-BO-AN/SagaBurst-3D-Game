import type { SkyPreset } from './Sky'

/** How a battle's weather changes play. Clear skies change nothing. */
export interface WeatherEffects {
  /** NPC engagement range; the Player's arrows fly at √ of this so their reach shrinks alike. */
  readonly rangedRangeMultiplier: number
  /** Every on-foot and mounted ground mover. */
  readonly moveSpeedMultiplier: number
}

const CLEAR: WeatherEffects = { rangedRangeMultiplier: 1, moveSpeedMultiplier: 1 }

const EFFECTS: Record<SkyPreset, WeatherEffects> = {
  day: CLEAR,
  dusk: CLEAR,
  overcast: CLEAR,
  mist: { rangedRangeMultiplier: 0.8, moveSpeedMultiplier: 1 },
  rain: { rangedRangeMultiplier: 0.8, moveSpeedMultiplier: 0.8 },
}

export function weatherEffectsFor(preset: SkyPreset | null): WeatherEffects {
  return preset ? EFFECTS[preset] : CLEAR
}

let active: WeatherEffects = CLEAR

/**
 * The field battle's weather. Each battle page sets it once when its sky is built; Town,
 * arenas and co-op leave it clear (Town shows weather as a look only, `TownSky`). A scene
 * change reloads the page, so it never leaks.
 */
export function setActiveWeather(preset: SkyPreset | null): void {
  active = weatherEffectsFor(preset)
}

export function activeWeather(): WeatherEffects {
  return active
}
