# SagaBurst Audio Pack V3

## SFX
- `sfx/sword_armor_hit.wav` — V2 強化版刀劍 / 盔甲撞擊
- `sfx/arrow_body_impact.wav` — V2 強化版箭矢 / 標槍命中
- `sfx/bow_release_hit.wav` — 原始弓弦聲，只裁除前後無關靜音
- `sfx/lance_impact.wav` — 騎槍 / 長槍撞擊
- `sfx/horse_impact.wav` — 馬匹高速撞擊
- `sfx/horse_gallop.wav` — 馬匹 gallop，3.75 秒 loop

## Roman commands
- `commands/roman/defend.wav`
- `commands/roman/formation.wav`
- `commands/roman/attack.wav`
- `commands/roman/charge.wav`
- `commands/roman/gather.wav` — 集合（一般列陣）；`formation.wav` 是兵陣（shield wall）

## Viking commands
- `commands/viking/defend.wav`
- `commands/viking/formation.wav`
- `commands/viking/attack.wav`
- `commands/viking/charge.wav`
- `commands/viking/gather.wav` — 集合（一般列陣）；`formation.wav` 是兵陣（shield wall）

## Horns
- `horns/roman_charge.wav` — alt horn
- `horns/viking_charge.wav` — main horn

## Notes
- 指揮官只裁除前後無關空白。
- `horse_gallop.wav` 頭尾相接成 loop，不可再裁切。
- 指揮官 MP3 轉成 WAV，避免再次以 MP3 有損編碼。
- `gather.wav`（2026-12-07 ElevenLabs 匯出）轉成 44.1 kHz 單聲道 16-bit，前後各留約 40／100 ms；羅馬 +2.6 dB、維京 +1.4 dB（峰值上限 0.95），響度對齊同陣營既有指令。

## 來源與授權

`commands/` 的語音由 ElevenLabs（elevenlabs.io）生成。其餘音檔剪自下列錄音，Freesound 頁面的授權於 2026-12-23 逐頁確認（部分頁面讀的是快取）。號角、馬匹與騎槍音效取自公開 repo 裡的壓縮版，那些 repo 都註明同一個 Freesound 來源。

[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，必須署名：

| 檔案 | 來源錄音 | 修改 |
| --- | --- | --- |
| `sfx/sword_armor_hit.wav` | [Whoosh+Sword_Hit Armor.wav](https://freesound.org/people/marb7e/sounds/620355/) by marb7e (Patrick-Raul Babinsky) | 重新剪輯並強化 |

[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)，不要求署名：

| 檔案 | 來源錄音 | 修改 |
| --- | --- | --- |
| `sfx/arrow_body_impact.wav` | [Arrow Impact](https://freesound.org/people/Twisted_Euphoria/sounds/205938/) by Twisted_Euphoria | 重新剪輯並強化 |
| `sfx/bow_release_hit.wav` | [Bow Release Hit](https://freesound.org/people/EminYILDIRIM/sounds/536068/) by EminYILDIRIM | 裁除前後靜音 |
| `horns/roman_charge.wav` | [Horn002.wav](https://freesound.org/people/freefire66/sounds/175946/) by freefire66 | 三聲號角，最後一聲放慢降音，加殘響 |
| `horns/viking_charge.wav` | [war horn.wav](https://freesound.org/people/adharca/sounds/539956/) by adharca | 放慢到 0.9 倍，加殘響 |
| `sfx/horse_gallop.wav` | [horse_galloping.wav](https://freesound.org/people/telezon/sounds/368583/) by telezon | 3.75 秒無縫 loop |
| `sfx/horse_impact.wav` | [S03-14 Punch & body fall; short.wav](https://freesound.org/people/craigsmith/sounds/675930/) by craigsmith<br>[R19-27-Big Fight Punches.wav](https://freesound.org/people/craigsmith/sounds/483272/) by craigsmith<br>[super low bass hit kick drum wAv](https://freesound.org/people/phluidbox/sounds/339437/) by phluidbox | 三層疊加並放慢 |
| `sfx/lance_impact.wav` | [Crate Break 2.wav](https://freesound.org/people/kevinkace/sounds/66778/) by kevinkace<br>[R19-27-Big Fight Punches.wav](https://freesound.org/people/craigsmith/sounds/483272/) by craigsmith<br>[S03-14 Punch & body fall; short.wav](https://freesound.org/people/craigsmith/sounds/675930/) by craigsmith | 木頭斷裂、重擊、倒地三層疊加 |
