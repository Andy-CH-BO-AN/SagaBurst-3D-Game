import * as THREE from 'three'
import { HumanoidAssetRegistry, disposeHumanoidInstanceSkeletons } from './HumanoidAssetRegistry'
import { prewarmProjectileVisuals, createProjectileWarmupGroup } from './ArrowProjectile'
import { CharacterBowVisual } from './CharacterBowVisual'
import { createVikingHornAccessory } from './HumanoidAssetRegistry'
import { WeaponMeshFactory } from './WeaponMeshFactory'
import { uploadMaterialTextures } from '../rendering/MaterialTextureUpload'

export class CombatRenderWarmup {
  private static warmed = false
  private static warmedRenderers = new WeakSet<THREE.WebGLRenderer>()

  static isWarmed(renderer?: THREE.WebGLRenderer): boolean {
    return renderer ? this.warmedRenderers.has(renderer) : this.warmed
  }

  /**
   * Performs an offscreen GPU warmup pass using a dedicated 16x16 WebGLRenderTarget.
   * Compiles all shaders and forces GPU texture/geometry uploads for:
   * - Humanoid Viking & Roman LOD0, LOD1, LOD2
   * - Viking horn accessory
   * - Bow body, bow string, and nocked arrow visuals (viking & elven)
   * - Arrow and Pilum projectile visuals & procedural materials
   */
  static warmup(renderer: THREE.WebGLRenderer, _gameCamera: THREE.Camera, gameScene: THREE.Scene): void {
    if (renderer && this.warmedRenderers.has(renderer)) return

    // 1. Ensure CPU projectile visuals are prewarmed
    prewarmProjectileVisuals()

    // 2. Build isolated warmup scene
    const warmupScene = new THREE.Scene()
    warmupScene.name = 'combat-warmup-scene'

    let renderTarget: THREE.WebGLRenderTarget | null = null
    let prevTarget: THREE.WebGLRenderTarget | null | undefined = undefined

    try {
      // Match game lighting and shadows so shaders compile with shadow map passes
      const dirLight = new THREE.DirectionalLight(0xffffff, 1.5)
      dirLight.position.set(20, 40, 20)
      dirLight.castShadow = true
      dirLight.shadow.mapSize.width = 512
      dirLight.shadow.mapSize.height = 512
      warmupScene.add(dirLight)
      const ambLight = new THREE.AmbientLight(0xffffff, 0.6)
      warmupScene.add(ambLight)

      // Projectile visuals
      const projectileGroup = createProjectileWarmupGroup()
      warmupScene.add(projectileGroup)

      // Bow visuals: viking_bow and elven_runebow
      const vikingBowGroup = new THREE.Group()
      const vikingBowVisual = new CharacterBowVisual(vikingBowGroup, vikingBowGroup, vikingBowGroup)
      vikingBowVisual.rebuild('viking_bow')
      warmupScene.add(vikingBowGroup)

      const elvenBowGroup = new THREE.Group()
      const elvenBowVisual = new CharacterBowVisual(elvenBowGroup, elvenBowGroup, elvenBowGroup)
      elvenBowVisual.rebuild('elven_runebow')
      warmupScene.add(elvenBowGroup)

      try {
        const makiBowGroup = new THREE.Group()
        const makiBowVisual = new CharacterBowVisual(makiBowGroup, makiBowGroup, makiBowGroup)
        makiBowVisual.rebuild('maki-ranger-bow-ranged')
        warmupScene.add(makiBowGroup)
      } catch {
        // Ignored if Maki ranger bow asset is not preloaded in current environment
      }

      try {
        const t5BowGroup = new THREE.Group()
        const t5BowVisual = new CharacterBowVisual(t5BowGroup, t5BowGroup, t5BowGroup)
        t5BowVisual.rebuild('bow_t5')
        warmupScene.add(t5BowGroup)
      } catch {
        // Ignored if T5 bow asset is not preloaded in current environment
      }

      // Representative melee weapons, ranged pilums, & shields across tiers 1..3
      const weaponGroup = new THREE.Group()
      const addWarmupItem = (build: (target: THREE.Group) => void) => {
        const holder = new THREE.Group()
        build(holder)
        weaponGroup.add(holder)
      }
      for (const tier of [1, 2, 3]) {
        addWarmupItem(target => WeaponMeshFactory.buildNpcMelee('roman', tier, false, target))
        addWarmupItem(target => WeaponMeshFactory.buildNpcMelee('viking', tier, false, target))
        addWarmupItem(target => WeaponMeshFactory.buildNpcMelee('roman', tier, true, target))
        addWarmupItem(target => WeaponMeshFactory.buildNpcMelee('viking', tier, true, target))
        addWarmupItem(target => WeaponMeshFactory.buildNpcMelee('viking', tier, false, target, `viking_axe_t${tier}`))
        addWarmupItem(target => WeaponMeshFactory.buildNpcRanged('roman', tier, target))
        addWarmupItem(target => WeaponMeshFactory.buildShield(`scutum_t${tier}`, target))
        addWarmupItem(target => WeaponMeshFactory.buildShield(`round_shield_t${tier}`, target))
      }
      addWarmupItem(target => WeaponMeshFactory.buildNpcMelee('roman', 4, true, target, 'spear_t5'))
      addWarmupItem(target => WeaponMeshFactory.buildNpcMelee('viking', 4, true, target, 'spear_t5'))
      warmupScene.add(weaponGroup)

      // Viking Horn accessory
      const hornAccessory = createVikingHornAccessory()
      warmupScene.add(hornAccessory)

      // Humanoid LOD levels (Viking & Roman, LOD0/1/2) via isolated representative clones
      // Note: Canonical registry templates are NEVER added to warmupScene or mutated.
      if (HumanoidAssetRegistry.ready) {
        const humanoidWarmupGroup = HumanoidAssetRegistry.createWarmupGroup()
        warmupScene.add(humanoidWarmupGroup)
      }

      // Ensure all warmup-specific meshes in warmupScene have shadows enabled for shader compilation
      warmupScene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = true
          object.receiveShadow = true
        }
      })

      // 3. Setup offscreen camera and render target
      const warmupCam = new THREE.PerspectiveCamera(60, 1, 0.1, 100)
      warmupCam.position.set(0, 1, 3)
      warmupCam.lookAt(0, 1, 0)

      // Step A: Explicit WebGLRenderer compile pass
      renderer.compile(warmupScene, warmupCam, gameScene)

      // Step B: Offscreen render pass to force buffer & texture uploads to GPU
      renderTarget = new THREE.WebGLRenderTarget(16, 16)
      prevTarget = renderer.getRenderTarget()
      renderer.setRenderTarget(renderTarget)
      renderer.render(warmupScene, warmupCam)

      // Step C: Compile full game scene if available to prepare live shaders and shadow passes
      if (gameScene && _gameCamera && gameScene.children.length > 0) {
        try {
          renderer.compile(gameScene, _gameCamera)
        } catch {
          // Ignore compile errors on empty or headless scenes
        }
      }

      // Step D: The 16x16 pass frustum-culls most clones and never draws hidden LOD
      // levels. Upload their maps now instead of on the frame an actor enters LOD0.
      const uploaded = new Set<THREE.Texture>()
      uploadMaterialTextures(renderer, warmupScene, uploaded)
      HumanoidAssetRegistry.forEachLoadedTemplateScene(levelScene => uploadMaterialTextures(renderer, levelScene, uploaded))
      if (gameScene) uploadMaterialTextures(renderer, gameScene, uploaded)

      // 4. Mark warmed ONLY upon successful completion of compile + render pass
      this.warmed = true
      if (renderer) this.warmedRenderers.add(renderer)
    } catch (error) {
      if (import.meta.env?.DEV) {
        console.warn('CombatRenderWarmup failed:', error)
      }
    } finally {
      // Guaranteed cleanup: restore previous render target (even when null for default framebuffer),
      // dispose temporary target, and clear scene
      if (prevTarget !== undefined && renderer) {
        try {
          renderer.setRenderTarget(prevTarget)
        } catch {
          // ignore cleanup errors during error teardown
        }
      }
      if (renderTarget) {
        renderTarget.dispose()
      }
      disposeHumanoidInstanceSkeletons(warmupScene)
      warmupScene.clear()
    }
  }
}
