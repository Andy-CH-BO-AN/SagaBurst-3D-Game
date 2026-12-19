# Career Dismiss voice recordings

Faction recordings played on a successful Dismiss command:

- `public/audio/career/roman/dismiss.wav` — Roman commander voice.
- `public/audio/career/viking/dismiss.wav` — Varangian captain voice.

Both were generated with ElevenLabs (exports dated 2026-12-07) and converted from
128 kbps mono MP3 to 44.1 kHz, mono, 16-bit PCM to match `sagaburst_voice_pack_v1`.
The Viking clip was raised by about +2.9 dB (peak 0.94) so it sits at the level of
the other Viking mission cues; the Roman clip is unchanged.

Successful Dismiss commands in Town and Career battlefields request the corresponding
recording through SoundManager. Missing or undecodable files stay silent, do not block
commands, and are retried on the next Dismiss. Vite serves these files directly during
development and copies them into web/desktop builds. Rebuild packaged releases after
replacing recordings.
