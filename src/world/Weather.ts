import { SKY_PRESETS, type SkyPreset } from './Sky'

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
 * The battle's weather. A field battle sets it once when its sky is built; a Town mission keeps
 * it on while the mission is in play (`TownScene`), and peacetime Town and arenas stay clear.
 * LAN co-op leaves it clear because each side picks its own sky. A Worker battle has one player,
 * so the page shares its sky and the Worker plays by it. A scene change reloads the page, so it never leaks.
 */
export function setActiveWeather(preset: SkyPreset | null): void {
  active = weatherEffectsFor(preset)
}

export function activeWeather(): WeatherEffects {
  return active
}

/** A sky named by another page, kept only when it is one of ours, so a stray value never changes the rules. */
export function sharedSkyPreset(value: unknown): SkyPreset | null {
  return SKY_PRESETS.includes(value as SkyPreset) ? value as SkyPreset : null
}
