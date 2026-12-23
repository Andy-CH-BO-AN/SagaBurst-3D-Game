# Runtime audio for xongkoro

`xongkoro_wingbeat_trimmed.wav` is edited from
[Huge wing flaps for bird, dragon, dinosaur.](https://freesound.org/people/2create/sounds/670509/) by 2create,
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (licence read on the Freesound page on 2026-12-23,
from a cached copy). One flap was slowed to 0.85×, delayed 0.13 seconds to line up with the downstroke and
levelled: stereo PCM16, 48 kHz, 0.66 seconds. The edit starts from a compressed copy in a public repository that
credits this page.

SHA-256: `6d4fd69ed27c661e3dd3503929d82bc54b6ed5570830eb5f5edc56e003e79640`.

`SoundManager` imports the local file with a Vite URL so Web and Desktop package the
same sound. Playback follows the source flight animation's actual downstroke;
standing, death, inaudible distance, scene suspension and disposal stop playback.
