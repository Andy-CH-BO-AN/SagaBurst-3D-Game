// Usage: node tools/build-high-tier-weapons.mjs /path/to/bow.glb
// Then: node tools/apply-runtime-glb-budget.mjs --only=high-tier/bow
// T5 Starhunter Bow: user-supplied static textured GLB (no skin/clip). Body accessors and
// embedded images are preserved; the disconnected straight string is split at the grip
// into two unit-height halves driven by CharacterBowVisual's existing endpoint updates.
// (high-tier/spear.glb is produced by tools/build-faction-meshy-equipment.py.)
import fs from 'node:fs'
import crypto from 'node:crypto'
import { readGlb, encodeGlb } from './lib/humanoid-glb.mjs'

const SOURCE_SHA256 = '5e0a06c2ea4c9b040281f7ec967cc782399013a472385bd1416e38de29268206'
const TARGET = 'public/models/weapons/high-tier/bow.glb'
const HEIGHT = 1.7
// Source: limbs bend toward -X, straight string at X≈.17 faces the archer, length along Y.
// Handle centre between the riser front (X -.23) and back (X -.08).
const SOURCE_GRIP = [-0.155, 0, 0]
const STRING_X = [0.155, 0.18], STRING_HALF_Y = 0.775

const input = process.argv[2]
if (!input) throw new Error('Provide the user-supplied bow.glb')
const raw = fs.readFileSync(input)
const sourceSha256 = crypto.createHash('sha256').update(raw).digest('hex')
if (sourceSha256 !== SOURCE_SHA256) throw new Error('Source SHA mismatch: ' + sourceSha256)
const { document: doc, binary: sourceBinary } = readGlb(input)
let binary = Buffer.from(sourceBinary)

const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3 }
function read(index) {
  const a = doc.accessors[index], view = doc.bufferViews[a.bufferView]
  const Type = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[a.componentType]
  const offset = (view.byteOffset ?? 0) + (a.byteOffset ?? 0), count = a.count * WIDTH[a.type]
  return new Type(binary.buffer.slice(binary.byteOffset + offset, binary.byteOffset + offset + count * Type.BYTES_PER_ELEMENT))
}
function append(values, type, component = 5126) {
  const data = component === 5126 ? Float32Array.from(values) : Uint32Array.from(values)
  binary = Buffer.concat([binary, Buffer.alloc((4 - binary.length % 4) % 4)])
  doc.bufferViews.push({ buffer: 0, byteOffset: binary.length, byteLength: data.byteLength })
  binary = Buffer.concat([binary, Buffer.from(data.buffer)])
  const width = WIDTH[type], min = Array(width).fill(Infinity), max = Array(width).fill(-Infinity)
  data.forEach((v, i) => { min[i % width] = Math.min(min[i % width], v); max[i % width] = Math.max(max[i % width], v) })
  doc.accessors.push({ bufferView: doc.bufferViews.length - 1, componentType: component, count: data.length / width, type, min, max })
  return doc.accessors.length - 1
}

const primitive = doc.meshes[0].primitives[0]
const P = read(primitive.attributes.POSITION), N = read(primitive.attributes.NORMAL), UV = read(primitive.attributes.TEXCOORD_0)
const triangles = read(primitive.indices)
const isString = v => P[v * 3] >= STRING_X[0] && P[v * 3] <= STRING_X[1] && Math.abs(P[v * 3 + 1]) < STRING_HALF_Y
const body = [], string = []
for (let t = 0; t < triangles.length; t += 3) {
  const tri = [triangles[t], triangles[t + 1], triangles[t + 2]]
  ;(tri.every(isString) ? string : body).push(...tri)
}
if (string.length / 3 !== 86) throw new Error('Unexpected string topology: ' + string.length / 3)
primitive.indices = append(body, 'SCALAR', 5125)

const scale = HEIGHT / (doc.accessors[primitive.attributes.POSITION].max[1] - doc.accessors[primitive.attributes.POSITION].min[1])
// Canonical attachment: source (x, y, z) -> (-z, y, x); +Y limbs, shot -Z, string +Z.
const toAttachment = ([x, y, z]) => [-(z - SOURCE_GRIP[2]) * scale, (y - SOURCE_GRIP[1]) * scale, (x - SOURCE_GRIP[0]) * scale]
const matrix = [0, 0, scale, 0, 0, scale, 0, 0, -scale, 0, 0, 0, ...toAttachment([0, 0, 0]), 1]
doc.nodes = [{ name: 't5-bow-body', mesh: 0, matrix }]

const stringVertices = [...new Set(string)]
const stringY = stringVertices.map(v => P[v * 3 + 1])
const mean = vs => [0, 1, 2].map(k => vs.reduce((s, v) => s + P[v * 3 + k], 0) / vs.length)
const seam = SOURCE_GRIP[1], seamXZ = mean(stringVertices)
const tips = [Math.max(...stringY), Math.min(...stringY)].map(endY => toAttachment(mean(stringVertices.filter(v => Math.abs(P[v * 3 + 1] - endY) < 0.0025))))
const restNock = [0, 0, (tips[0][2] + tips[1][2]) / 2]
let finalTriangles = body.length / 3
for (const [half, name] of [[0, 'bow-string-top'], [1, 'bow-string-bottom']]) {
  const high = half === 0, endY = high ? Math.max(...stringY) : Math.min(...stringY), length = Math.abs(endY - seam)
  const inside = vertex => high ? vertex[1] >= seam : vertex[1] <= seam
  const positions = [], normals = [], uvs = []
  for (let t = 0; t < string.length; t += 3) {
    // Clip at the grip seam with interpolated attributes; no source face is discarded.
    const poly = string.slice(t, t + 3).map(v => [...P.slice(v * 3, v * 3 + 3), ...N.slice(v * 3, v * 3 + 3), ...UV.slice(v * 2, v * 2 + 2)])
    const clipped = []
    poly.forEach((current, i) => {
      const next = poly[(i + 1) % 3]
      if (inside(current)) clipped.push(current)
      if (inside(current) !== inside(next)) {
        const f = (seam - current[1]) / (next[1] - current[1])
        clipped.push(current.map((value, k) => value + (next[k] - value) * f))
      }
    })
    for (let i = 1; i < clipped.length - 1; i++) for (const v of [clipped[0], clipped[i], clipped[i + 1]]) {
      // Unit-height, centred +Y mesh like the cylinder string; source thickness kept.
      positions.push(-(v[2] - seamXZ[2]) * scale, (v[1] - (endY + seam) / 2) / length, (v[0] - seamXZ[0]) * scale)
      const n = [-v[5], v[4], v[3]], l = Math.hypot(...n) || 1
      normals.push(...n.map(c => c / l)); uvs.push(v[6], v[7])
    }
  }
  doc.meshes.push({ name, primitives: [{ attributes: { POSITION: append(positions, 'VEC3'), NORMAL: append(normals, 'VEC3'), TEXCOORD_0: append(uvs, 'VEC2') }, material: primitive.material, mode: 4 }] })
  finalTriangles += positions.length / 9
  // Static rest: straight string from this tip to the rest nock (bind pose for drops).
  const tip = tips[half], d = restNock.map((c, k) => c - tip[k]), distance = Math.hypot(...d), y = d.map(c => c / distance)
  const x = [y[1], -y[0], 0], xl = Math.hypot(...x); x.forEach((_, k) => { x[k] /= xl })
  const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]
  doc.nodes.push({ name, mesh: doc.meshes.length - 1, matrix: [...x, 0, ...y.map(c => c * distance), 0, ...z, 0, ...tip.map((c, k) => (c + restNock[k]) / 2), 1] })
}
doc.scenes = [{ name: 't5-bow-attachment-space', nodes: [0, 1, 2] }]
doc.scene = 0
doc.buffers[0].byteLength = binary.length
doc.asset.extras = {
  title: 'Starhunter Bow (T5)',
  author: 'User-supplied (no author declared in source GLB)',
  license: 'No license declared in source GLB; user-supplied for SagaBurst',
  source: 'User-supplied Downloads/bow.glb',
  sourceSha256,
  build: 'tools/build-high-tier-weapons.mjs',
  attachmentSpace: {
    id: 'bow_t5', heightMeters: HEIGHT, uniformScale: scale, sourceGripCenter: SOURCE_GRIP,
    topTip: tips[0], bottomTip: tips[1], shootingAxis: [0, 0, -1], longitudinalAxis: [0, 1, 0],
    originalTriangles: triangles.length / 3, bodyTriangles: body.length / 3, stringTriangles: string.length / 3, finalTriangles,
  },
}
fs.writeFileSync(TARGET, encodeGlb(doc, binary))
console.log(JSON.stringify(doc.asset.extras.attachmentSpace))
