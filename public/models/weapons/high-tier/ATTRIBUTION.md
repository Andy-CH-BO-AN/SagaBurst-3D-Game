# High tier weapons

## Bow (`bow.glb`, T5 逐星獵弓 Starhunter Bow)

Current `bow.glb` is a user-supplied static textured GLB (`Downloads/bow.glb`, Blender glTF I/O export).
Source: User-supplied Downloads/bow.glb
Source SHA-256: `5e0a06c2ea4c9b040281f7ec967cc782399013a472385bd1416e38de29268206`.
The supplied GLB declares no author or license; this record does not assign the
previous Sketchfab bow's license to the replacement.

Rebuild: `node tools/build-high-tier-weapons.mjs /path/to/bow.glb`, then
`node tools/apply-runtime-glb-budget.mjs --only=high-tier/bow` (1K KTX2 maps).

- Body height 1.7 m along +Y, shot -Z, original straight string faces the archer (+Z);
  uniform scale 0.90015, rotation Y = -90 degrees, source grip `(-0.155, 0, 0)` maps to `(0, 0, 0)`.
- 927 body triangles keep their source accessors. The 86 string triangles are split at the
  grip seam into two unit-height `bow-string-top` / `bow-string-bottom` meshes (102 triangles)
  driven by `CharacterBowVisual`'s existing endpoint updates. String tips and transform are
  stored in `asset.extras.attachmentSpace`.
- The source has no skin or animation, so the limbs no longer bend during draw; the dynamic
  string, nock, arrow rest, draw/release timing and projectile path are unchanged.
- Normal, base-colour and metallic/roughness maps are reduced from 2048 to 1024 and KTX2-encoded.

## Spear (`spear.glb`)

Produced by `tools/build-faction-meshy-equipment.py`; provenance is in that file's embedded
`factionEquipment` record.
