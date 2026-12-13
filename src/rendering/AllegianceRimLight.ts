import * as THREE from 'three'
import { Faction, type CombatOwnership } from '../combat/CombatFaction'

/**
 * Friend-or-foe rim light on humanoid bodies: player side glows blue, anyone hostile to the Player
 * glows orange, bystanders (peaceful residents) and the dead do not glow. Visible only inside the
 * LOD0/LOD1 range (camera distance < 30 m) and faded out over the last few metres.
 *
 * Cost model: no extra draw. Each skinned body mesh is already drawn on its own; the rim swaps that
 * mesh's shared material for a shared per-attitude variant (one clone per source material and
 * attitude, never per actor), adding a few fragment ALU ops. Ally and hostile variants share one
 * program per source program, so the warmup compiles one extra program per humanoid material kind.
 *
 * Giant eagles use the 'battlefield' range: no distance fade and every eagle LOD, so a rider's
 * side reads across the whole field. Players can switch the rim off (hardcore play); that only
 * zeroes a shared uniform, so materials and programs stay as they are.
 */
export type AllegianceRimAttitude = 'ally' | 'hostile' | 'neutral'
/** 'near' fades out by 30 m (humanoids); 'battlefield' never fades (giant eagles). */
export type AllegianceRimRange = 'near' | 'battlefield'

/** The subset of an actor the rim needs; `NPC` satisfies it. */
export interface AllegianceRimActor {
  readonly faction: Faction
  readonly hostileToPlayer: boolean
  readonly dead: boolean
  /** Any ownership (personal, commanded, mission-official) puts the actor on the Player's side. */
  readonly combatOwnership?: CombatOwnership
  readonly coopPuppet?: boolean
  readonly townCategory?: 'civilian'
  /**
   * Co-op guest mirror: the attitude the host computed for this actor. The guest page has none of
   * the host's Town retaliation, Duel, ownership or siege state, so it shows the host's answer.
   */
  readonly coopRimAttitude?: AllegianceRimAttitude
}

let townFightsForPlayer = false
/**
 * Set by a scene while its Town fights on the Player's side (the four-gate siege): every armed
 * resident not hostile to the Player then glows as an ally. Civilians stay plain.
 */
export function setAllegianceRimTownAllied(value: boolean): void { townFightsForPlayer = value }

/**
 * How the rim colours an actor from the Player's point of view.
 * Hostility comes from the actor's own `hostileToPlayer`, which NPC answers with
 * `combatAttitudeTowardPlayer()` (faction, Town retaliation and Duel), the same rule the AI uses.
 * That rule is binary, so the ally/neutral split below stays here: the Player's own side
 * (PLAYER faction, or any combat ownership, as `combatAttitude` counts it) is an ally; peaceful
 * residents are bystanders unless their Town is fighting beside the Player.
 */
export function allegianceRimAttitude(actor: AllegianceRimActor): AllegianceRimAttitude {
  if (actor.dead) return 'neutral'
  if (actor.coopRimAttitude) return actor.coopRimAttitude
  if (actor.hostileToPlayer) return 'hostile'
  // combat-faction: rim tier only (player side vs bystander); hostility is decided above.
  if (actor.faction === Faction.PLAYER || actor.combatOwnership || actor.coopPuppet) return 'ally'
  // combat-faction: Town defenders fight beside the Player only while the scene says so.
  return townFightsForPlayer && actor.faction === Faction.TOWN && actor.townCategory !== 'civilian' ? 'ally' : 'neutral'
}

/** Rim fades from full at FADE_START to nothing at FADE_END (camera distance, metres). */
export const ALLEGIANCE_RIM_FADE_START = 26
export const ALLEGIANCE_RIM_FADE_END = 30
/** Highest humanoid LOD index that receives the rim (LOD0 < 10 m, LOD1 < 30 m). */
const MAX_RIM_LOD_LEVEL = 1

const RIM_STRENGTH = 1.15
const RIM_SETTING_KEY = 'sagaburst_iff_rim_v1'

function readRimSetting(): boolean {
  try {
    return globalThis.localStorage?.getItem(RIM_SETTING_KEY) !== '0'
  } catch {
    return true
  }
}

let rimEnabled = readRimSetting()

/** Shared by every variant, so the setting retunes all actors at once. */
const RIM_UNIFORMS = {
  ally: { value: new THREE.Color(0x3d9bff) },
  hostile: { value: new THREE.Color(0xff7a1a) },
  power: { value: 2.6 },
  strength: { value: rimEnabled ? RIM_STRENGTH : 0 },
}

/** Friend-or-foe rim light. On by default; off for players who want to read the field themselves. */
export function isAllegianceRimEnabled(): boolean { return rimEnabled }
export function setAllegianceRimEnabled(value: boolean): void {
  rimEnabled = value
  RIM_UNIFORMS.strength.value = value ? RIM_STRENGTH : 0
  try {
    globalThis.localStorage?.setItem(RIM_SETTING_KEY, value ? '1' : '0')
  } catch {
    // Private mode or no storage: the choice still holds for this session.
  }
}

type LitMaterial = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | THREE.MeshPhongMaterial | THREE.MeshToonMaterial
function isLitMaterial(material: THREE.Material): material is LitMaterial {
  const flags = material as Partial<Record<'isMeshStandardMaterial' | 'isMeshLambertMaterial' | 'isMeshPhongMaterial' | 'isMeshToonMaterial', boolean>>
  return Boolean(flags.isMeshStandardMaterial || flags.isMeshLambertMaterial || flags.isMeshPhongMaterial || flags.isMeshToonMaterial)
}

const RIM_FRAGMENT_PARS = `
uniform vec3 iffRimColor;
uniform float iffRimPower;
uniform float iffRimStrength;
`
const RIM_FADE: Record<AllegianceRimRange, string> = {
  near: `1.0 - smoothstep( ${ALLEGIANCE_RIM_FADE_START.toFixed(1)}, ${ALLEGIANCE_RIM_FADE_END.toFixed(1)}, length( vViewPosition ) )`,
  battlefield: '1.0',
}
const rimFragment = (range: AllegianceRimRange): string => `{
  float iffFade = ${RIM_FADE[range]};
  float iffFacing = 1.0 - saturate( dot( normalize( normal ), normalize( vViewPosition ) ) );
  outgoingLight += iffRimColor * ( pow( iffFacing, iffRimPower ) * iffRimStrength * iffFade );
}
#include <opaque_fragment>`

type VariantKey = `${'ally' | 'hostile'}:${AllegianceRimRange}`
const variants = new WeakMap<THREE.Material, Partial<Record<VariantKey, THREE.Material>>>()
const sourceOfVariant = new WeakMap<THREE.Material, THREE.Material>()

function createVariant(source: LitMaterial, attitude: 'ally' | 'hostile', range: AllegianceRimRange): THREE.Material {
  const variant = source.clone()
  variant.name = `${source.name}|iff-rim-${attitude}-${range}`
  const sourceKey = source.customProgramCacheKey()
  // Chain the source's own patch (e.g. complete multi-influence skinning) before the rim.
  variant.onBeforeCompile = (shader, renderer) => {
    source.onBeforeCompile.call(variant, shader, renderer)
    if (!shader.fragmentShader.includes('#include <opaque_fragment>') || !shader.fragmentShader.includes('vViewPosition')) return
    shader.uniforms.iffRimColor = RIM_UNIFORMS[attitude]
    shader.uniforms.iffRimPower = RIM_UNIFORMS.power
    shader.uniforms.iffRimStrength = RIM_UNIFORMS.strength
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${RIM_FRAGMENT_PARS}`)
      .replace('#include <opaque_fragment>', rimFragment(range))
  }
  // Ally and hostile differ only by uniform value, so they share one program per range.
  variant.customProgramCacheKey = () => `${sourceKey}|iff-rim-v1-${range}`
  // Variants are shared asset resources: they live exactly as long as their source material.
  const owner: THREE.Material = source
  owner.addEventListener('dispose', () => variant.dispose())
  sourceOfVariant.set(variant, source)
  return variant
}

/** Shared rim variant of a body material; materials the rim cannot shade come back unchanged. */
export function allegianceRimMaterial(material: THREE.Material, attitude: AllegianceRimAttitude, range: AllegianceRimRange = 'near'): THREE.Material {
  const source = sourceOfVariant.get(material) ?? material
  if (attitude === 'neutral' || !isLitMaterial(source)) return source
  let entry = variants.get(source)
  if (!entry) variants.set(source, entry = {})
  return entry[`${attitude}:${range}`] ??= createVariant(source, attitude, range)
}

function retint(mesh: THREE.SkinnedMesh, attitude: AllegianceRimAttitude, range: AllegianceRimRange = 'near'): void {
  mesh.material = Array.isArray(mesh.material)
    ? mesh.material.map(material => allegianceRimMaterial(material, attitude, range))
    : allegianceRimMaterial(mesh.material, attitude, range)
}

function rimBodyMeshes(lod: THREE.LOD): THREE.SkinnedMesh[] {
  const meshes: THREE.SkinnedMesh[] = []
  lod.levels.forEach((level, index) => {
    if (index > MAX_RIM_LOD_LEVEL) return
    level.object.traverse(object => { if (object instanceof THREE.SkinnedMesh) meshes.push(object) })
  })
  return meshes
}

/**
 * Keeps one humanoid's body materials on its current rim attitude. Runs at render time from the
 * LOD's own update (only while the actor is drawn and inside 30 m), and touches materials only
 * when the attitude changes, so 800 far actors cost nothing per frame.
 */
export function bindAllegianceRimLight(lod: THREE.LOD, attitude: () => AllegianceRimAttitude): void {
  const meshes = rimBodyMeshes(lod)
  if (meshes.length === 0) return
  // Tint once now, so scene warmup compiles the variant before the actor ever comes near.
  let applied = attitude()
  if (applied !== 'neutral') for (const mesh of meshes) retint(mesh, applied)
  const sync = (): void => {
    if (lod.getCurrentLevel() > MAX_RIM_LOD_LEVEL) return
    const next = attitude()
    if (next === applied) return
    applied = next
    for (const mesh of meshes) retint(mesh, next)
  }
  const update = lod.update.bind(lod)
  lod.update = camera => {
    update(camera)
    sync()
  }
}

/**
 * Battlefield-range rim for a giant eagle: every LOD mesh, no fade. Returns a sync the eagle runs
 * from its own per-frame visual update; it touches materials only when the attitude changes.
 */
export function bindBattlefieldAllegianceRim(meshes: readonly THREE.SkinnedMesh[], attitude: () => AllegianceRimAttitude): () => void {
  let applied: AllegianceRimAttitude = 'neutral'
  const sync = (): void => {
    const next = attitude()
    if (next === applied) return
    applied = next
    for (const mesh of meshes) retint(mesh, next, 'battlefield')
  }
  sync()
  return sync
}

/** Swap warmup clones onto the rim variant so its programs compile with the other humanoid shaders. */
export function applyAllegianceRimWarmup(level: THREE.Object3D): void {
  level.traverse(object => { if (object instanceof THREE.SkinnedMesh) retint(object, 'ally') })
}

export function allegianceRimWarmupLevel(index: number): boolean {
  return index <= MAX_RIM_LOD_LEVEL
}
