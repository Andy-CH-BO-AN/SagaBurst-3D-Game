# Recorded combat and UI sound effects

Edited from the CC0 recordings listed under [Sources](#sources): trimmed, faded, sometimes layered or
re-pitched, then levelled to the loudness each game cue was mixed for (44.1 kHz 16-bit WAV, peaks at or
below -1 dBFS; loops get an equal-power crossfade seam).

| File | Played by | Replaces / falls back to |
| --- | --- | --- |
| `punch_hit` | `SoundManager.playPunchHit` | synthesized punch |
| `roman_pain`, `roman_death`, `viking_pain`, `viking_death`, `bandit_pain` | `CombatSoundscape.playCry` (bandit death = `bandit_pain` pitched down) | synthesized cries |
| `horse_pain`, `horse_death` | `playMountPain` / `playMountFall` on horses only | synthesized animal cries (cats, eagles keep these) |
| `eagle_screech`, `parry_ring`, `wood_hit`, `structure_collapse`, `kill_confirm` | matching `CombatSoundscape` voices | synthesized voices (the final blow keeps its tolling fifth) |
| `step_grass`, `step_snow`, `step_sand`, `step_stone`, `step_wood` | `playFootstep` | synthesized steps |
| `battle_ambience`, `siege_ramp_roll` | ambience bed and siege-ramp loops | synthesized beds |
| `victory_horns`, `defeat_horn`, `coins`, `countdown_tick`, `race_start_horn`, `crowd_cheer` | `UiSounds` stingers, countdown and crowd | synthesized UI sounds (draw and promotion stay synthesized) |

The ids in `SOUND_SAMPLES` (`src/audio/CombatSoundscape.ts`) must each have a file here; a test checks it.
A missing or undecodable clip is skipped and its synthesized version plays instead.

## Sources

Every recording is [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/): no permission or credit is
required, and the authors are listed with thanks. The licence was read on each Freesound page on 2026-12-23, for
some pages from a cached copy. The two OpenGameArt pages were checked when the same clips were added to the
Medival-combat repository and were not opened again. The edits start from compressed copies in public
repositories that credit these same pages, not from the original uploads.

| File | Source recording | Edit |
| --- | --- | --- |
| `roman_pain` | [Male Grunts](https://freesound.org/people/Kodack/sounds/256603/) by Kodack | trimmed |
| `viking_pain` | [R15-29-Man Grunting in Pain.wav](https://freesound.org/people/craigsmith/sounds/483253/) by craigsmith | one grunt, slowed to 0.88× |
| `bandit_pain` | [Grunts_Various Male.mp3](https://freesound.org/people/SnowFightStudios/sounds/643670/) by SnowFightStudios | one grunt |
| `roman_death` | [Male Death 4](https://freesound.org/people/scorpion67890/sounds/396801/) by scorpion67890 | trimmed |
| `viking_death` | [Male Screams \[1\]](https://freesound.org/people/marc3122/sounds/556976/) by marc3122 | one scream, faded |
| `horse_pain` | [Horse_Whinny.wav](https://freesound.org/people/foxen10/sounds/149024/) by foxen10 | one whinny |
| `horse_death` | [horse's whinny](https://freesound.org/people/Kubuzz/sounds/347036/) by Kubuzz | slowed to 0.8×, faded |
| `eagle_screech` | [R30-34-Red Tailed Hawk.wav](https://freesound.org/people/craigsmith/sounds/479610/) by craigsmith | one call, high-passed (hawk recording) |
| `parry_ring` | [R28-04-Sword Hits ans Slides.wav](https://freesound.org/people/craigsmith/sounds/481962/) by craigsmith | one hit, raised 3 semitones |
| `wood_hit` | [Axe Cut #9](https://freesound.org/people/birdswkaren/sounds/712103/) by birdswkaren | shortened |
| `structure_collapse` | [Barrel Break 1.wav](https://freesound.org/people/kevinkace/sounds/66769/) by kevinkace<br>[Barrel Break 3.wav](https://freesound.org/people/kevinkace/sounds/66771/) by kevinkace<br>[Crate Break 2.wav](https://freesound.org/people/kevinkace/sounds/66778/) by kevinkace<br>[Stone crash](https://freesound.org/people/discofield/sounds/711657/) by discofield<br>[Foley_Impact_Stones_Strong_Debris_Stereo_DS.wav](https://freesound.org/people/Nox_Sound/sounds/554148/) by Nox_Sound<br>[Cinematic Deep Bass Rumble](https://freesound.org/people/mmasonghi/sounds/321812/) by mmasonghi | layered and slowed |
| `kill_confirm` | [Bass drum (bdrum_ff_1.wav)](https://freesound.org/people/sgossner/sounds/375259/) by sgossner<br>[R28-04-Sword Hits ans Slides.wav](https://freesound.org/people/craigsmith/sounds/481962/) by craigsmith | drum with a quiet blade ring |
| `step_grass` | [Hiking Boot Footsteps on Grass](https://freesound.org/people/Fission9/sounds/521587/) by Fission9 | one step |
| `step_snow` | [Footsteps_Mountain_Boots_Snow_Walk_Mono.wav](https://freesound.org/people/Nox_Sound/sounds/613849/) by Nox_Sound | one step |
| `step_sand` | [Human_Steps_Sand_Dry_Thickererer.wav](https://freesound.org/people/LamaMakesMusic/sounds/403604/) by LamaMakesMusic | one step, high-passed |
| `step_stone` | [Hiking Boot Footsteps on Stone](https://freesound.org/people/Fission9/sounds/521590/) by Fission9 | one step |
| `step_wood` | [Hiking Boot Footsteps on Wooden Planks](https://freesound.org/people/Fission9/sounds/521589/) by Fission9 | one step |
| `battle_ambience` | [Crowd shouting/speaking ambience](https://opengameart.org/content/crowd-shoutingspeaking-ambience) by StarNinjas<br>[CRWDBatl_Crowd Yells Charge, Continues](https://freesound.org/people/ShangusBurger/sounds/764158/) by ShangusBurger<br>[Orc Growl with Raw recording.wav](https://freesound.org/people/cylon8472/sounds/391223/) by cylon8472<br>[R28-04-Sword Hits ans Slides.wav](https://freesound.org/people/craigsmith/sounds/481962/) by craigsmith<br>[G38-15-Perfect Horse Whinny.wav](https://freesound.org/people/craigsmith/sounds/437110/) by craigsmith<br>[Horse_Whinny.wav](https://freesound.org/people/foxen10/sounds/149024/) by foxen10<br>[horse_galloping.wav](https://freesound.org/people/telezon/sounds/368583/) by telezon | 14.6 s loop: crowd bed with distant charge yells, blades, whinnies and hooves |
| `siege_ramp_roll` | [R26-09-Heavy Wood Cart Crosses Bridge.wav](https://freesound.org/people/craigsmith/sounds/480042/) by craigsmith<br>[Slow wooden creaks x5](https://freesound.org/people/peridactyloptrix/sounds/218163/) by peridactyloptrix | 7.6 s loop with creaks |
| `punch_hit` | [R19-27-Big Fight Punches.wav](https://freesound.org/people/craigsmith/sounds/483272/) by craigsmith | one punch |
| `victory_horns` | [Real Trumpet Fanfare 1](https://freesound.org/people/qubodup/sounds/855457/) by qubodup | short reverb |
| `defeat_horn` | [FHorn 8.wav](https://freesound.org/people/HenKonen/sounds/682240/) by HenKonen | slowed to 0.94×, reverb |
| `race_start_horn` | [R12-46-Blowing Note on Cow Horn.wav](https://freesound.org/people/craigsmith/sounds/479998/) by craigsmith | short reverb |
| `coins` | [Counting Me Shillings.mp3](https://freesound.org/people/husky70/sounds/161315/) by husky70 | trimmed |
| `countdown_tick` | [Bass drum (bdrum_ff_1.wav)](https://freesound.org/people/sgossner/sounds/375259/) by sgossner | raised 2.1×, shortened |
| `crowd_cheer` | [Applause in a large hall or church](https://opengameart.org/content/applause-in-a-large-hall-or-church) by eXpl0it3r<br>[CRWDBatl_Crowd Yells Charge, Continues](https://freesound.org/people/ShangusBurger/sounds/764158/) by ShangusBurger<br>[Orc Growl with Raw recording.wav](https://freesound.org/people/cylon8472/sounds/391223/) by cylon8472 | layered |
