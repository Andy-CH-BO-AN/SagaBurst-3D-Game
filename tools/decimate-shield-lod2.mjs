/** Far-view (LOD2, > 30 m) triangles for the seven T4/T5 shield GLBs.
 *
 * Each shield primitive gets an extra, seam-preserving index-only triangle list stored as
 * `primitive.extras.sagaburstLod2 = { indices, triangles }`. The LOD0 primitive, its vertex
 * rows, materials and KTX2 textures stay as they are; the runtime reuses those vertex rows with
 * the smaller index list, so the far-view shield keeps its own pattern and colours.
 * Only meshoptimizer's own seam handling is used (no welding across UV islands), so textures do
 * not smear and no cracks open; heavily split UV atlases stop above the target.
 *
 *   node tools/decimate-shield-lod2.mjs [--dry-run]
 */
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { MeshoptSimplifier } from 'meshoptimizer'
import { openGlb } from './lib/glb-edit.mjs'
import { encodeGlb } from './lib/humanoid-glb.mjs'

const EXTRA = 'sagaburstLod2'
const TARGET_TRIANGLES = 500
const MAX_ERROR = 0.05
const AUDIT_PATH = 'tools/data/runtime-glb-budget-audit.json'
const SHIELD_SOURCES = 'public/models/weapons/faction-shields/sources.json'
const T5_SOURCES = 'public/models/weapons/t5/sources.json'
const SHIELDS = [
  'models/weapons/paladin/shield.glb',
  'models/weapons/t5/shield.glb',
  'models/weapons/faction-shields/roman-officer.glb',
  'models/weapons/faction-shields/viking-berserker.glb',
  'models/weapons/faction-shields/byzantine-eagle.glb',
  'models/weapons/faction-shields/centurion-aquila.glb',
  'models/weapons/faction-shields/viking-dragonward.glb',
]

const dryRun = process.argv.includes('--dry-run')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'))
const writeJson = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n')

await MeshoptSimplifier.ready
const results = []
for (const rel of SHIELDS) {
  const glbPath = 'public/' + rel
  const before = fs.readFileSync(glbPath)
  const edit = await openGlb(glbPath)
  if (edit.compressed) throw new Error(`${rel}: meshopt-compressed GLBs are not supported here`)
  const primitives = edit.document.meshes.flatMap(mesh => mesh.primitives)
  // Re-runs start from the LOD0 triangles; the old far-view list is dropped by compact().
  for (const primitive of primitives) if (primitive.extras) {
    delete primitive.extras[EXTRA]
    if (!Object.keys(primitive.extras).length) delete primitive.extras
  }
  edit.compact()
  const counts = primitives.map(p => edit.document.accessors[p.indices].count / 3)
  const total = counts.reduce((a, b) => a + b, 0)
  const parts = []
  primitives.forEach((primitive, i) => {
    if ((primitive.mode ?? 4) !== 4) throw new Error(`${rel}: only triangle lists are supported`)
    const indices = edit.readIndices(primitive.indices), positions = edit.readFloats(primitive.attributes.POSITION)
    const target = Math.max(60, Math.round(TARGET_TRIANGLES * counts[i] / total))
    const [reduced, error] = MeshoptSimplifier.simplify(indices, positions, 3, target * 3, MAX_ERROR, [])
    const vertexCount = edit.document.accessors[primitive.attributes.POSITION].count
    const wide = vertexCount > 65535
    const typed = wide ? Uint32Array.from(reduced) : Uint16Array.from(reduced)
    const view = edit.appendView(Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength), 34963)
    edit.document.accessors.push({ bufferView: view, componentType: wide ? 5125 : 5123, count: typed.length, type: 'SCALAR' })
    const triangles = typed.length / 3
    primitive.extras = { ...primitive.extras, [EXTRA]: { indices: edit.document.accessors.length - 1, triangles } }
    parts.push({ material: edit.document.materials?.[primitive.material]?.name ?? String(i), from: counts[i], to: triangles, error: Number(error.toFixed(4)) })
  })
  edit.document.buffers = [{ byteLength: edit.binary.length }]
  const after = encodeGlb(edit.document, edit.binary)
  if (!dryRun) fs.writeFileSync(glbPath, after)
  results.push({ rel, beforeSha: sha(before), afterSha: sha(after), beforeBytes: before.length, afterBytes: after.length, parts })
  console.log(rel, parts.map(p => `${p.from}->${p.to} (err ${p.error})`).join(', '), `${before.length} -> ${after.length} bytes`, dryRun ? '(dry-run)' : 'SAVED')
}

if (!dryRun) {
  const lod2 = r => r.parts.reduce((sum, p) => sum + p.to, 0)
  const shieldRows = readJson(SHIELD_SOURCES)
  for (const row of shieldRows) {
    const r = results.find(x => x.rel === row.publishedPath)
    if (!r) continue
    row.finalSha256 = r.afterSha
    row.lod2Triangles = lod2(r)
  }
  writeJson(SHIELD_SOURCES, shieldRows)
  const t5Rows = readJson(T5_SOURCES)
  for (const row of t5Rows) {
    const r = results.find(x => x.rel === row.final?.path)
    if (!r) continue
    row.final.sha256 = r.afterSha
    row.final.bytes = r.afterBytes
    row.final.lod2Triangles = lod2(r)
  }
  writeJson(T5_SOURCES, t5Rows)
  const audit = readJson(AUDIT_PATH)
  for (const r of results) {
    const row = audit.files.find(f => f.file === r.rel)
    if (!row) throw new Error(`${r.rel}: missing runtime budget audit row`)
    row.afterSha256 = r.afterSha
    row.afterBytes = r.afterBytes
    row.lod = [...(row.lod ?? []).filter(l => !l.embeddedLod2), ...r.parts.map(p => ({ mesh: p.material, from: p.from, to: p.to, embeddedLod2: 'tools/decimate-shield-lod2.mjs' }))]
  }
  writeJson(AUDIT_PATH, audit)
}
