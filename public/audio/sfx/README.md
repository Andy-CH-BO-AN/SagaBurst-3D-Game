# Recorded combat and UI sound effects

Generated with ElevenLabs Sound Effects for SagaBurst, then trimmed, faded and peak-normalised to -1 dBFS
(44.1 kHz 16-bit WAV; loops get an equal-power crossfade seam). Before a commercial release, confirm the
ElevenLabs plan the clips were generated on permits commercial use (free-plan output requires attribution
and is not licensed for commercial use).

| File | Played by | Replaces / falls back to |
| --- | --- | --- |
| `punch_hit` | `SoundManager.playPunchHit` | synthesized punch |
| `roman_pain`, `roman_death`, `viking_pain`, `viking_death`, `bandit_pain` | `CombatSoundscape.playCry` (bandit death = `bandit_pain` pitched down) | synthesized cries |
| `horse_pain`, `horse_death` | `playMountPain` / `playMountFall` on horses only | synthesized animal cries (cats, eagles keep these) |
| `eagle_screech`, `parry_ring`, `wood_hit`, `structure_collapse`, `kill_confirm` | matching `CombatSoundscape` voices | synthesized voices (the final blow keeps its tolling fifth) |
| `step_grass`, `step_snow`, `step_sand`, `step_stone` | `playFootstep` | synthesized steps (`wood` is synthesized only) |
| `battle_ambience`, `siege_ramp_roll` | ambience bed and siege-ramp loops | synthesized beds |
| `victory_horns`, `defeat_horn`, `coins`, `countdown_tick`, `race_start_horn`, `crowd_cheer` | `UiSounds` stingers, countdown and crowd | synthesized UI sounds (draw and promotion stay synthesized) |

The ids in `SOUND_SAMPLES` (`src/audio/CombatSoundscape.ts`) must each have a file here; a test checks it.
A missing or undecodable clip is skipped and its synthesized version plays instead.
