import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { BACKGROUND_HELP, keepFocus } from './background-focus.mjs'
import { installNoPointerLock } from './no-pointer-lock.mjs'

const args = new Set(process.argv.slice(2))
const valueOf = (name, fallback) => {
  const prefix = `--${name}=`
  const arg = process.argv.find((item) => item.startsWith(prefix))
  return arg ? arg.slice(prefix.length) : fallback
}

if (args.has('--help')) {
  console.log(`
SagaBurst 標準效能量測

選項：
  --scenario=D|E|F|G|H|I|K|L|M|all   預設 all
  --phase=before-contact|during-combat
  --runs=N                 Before Contact 預設 3，Combat 預設 1
  --tag=NAME               輸出檔名 tag
  --host=HOST:PORT         預設 127.0.0.1:5173
  --no-subphase            允許沒有 Mount internal breakdown 的 baseline
  --warmup-ms=N            預設 3000
  --observation-ms=N       預設 20000
  --timeout-ms=N            預設 25000
  --initial-timeout-ms=N    等待完整生成的時限，預設 15000（K/L/M 建議 120000）
  --device-scale-factor=N  Playwright deviceScaleFactor，預設 1（viewport 下的既有行為）
                           戰場 renderer 再以 BATTLE_SCENE_MAX_PIXEL_RATIO（2）為上限
  --out=PATH               指定輸出 JSON 路徑
  ${BACKGROUND_HELP}

before-contact 在第一次 damage_applied／hit_blocked／actor_killed 或死亡時停止。
warmup 預設 3000ms，從初始戰鬥狀態算起，不是從頁面載入算起。
frame／GPU 窗口是 observationStart（warmup 結束）到最後一個尚未接戰的 1 秒 snapshot。
若該 snapshot 的 atMs 早於 observationStart，這次沒有量到接近：樣本只在 warmup，
frameSampleCount 為 0，gpuRender.reason 為 no-completed-queries。加 runs 不會補上接近段。
L／M 先前就是這個空窗；兩軍已沿 Z 外移到可玩邊界內，見 SKILL.md。
`)
  process.exit(0)
}

const phase = valueOf('phase', 'before-contact')
if (!['before-contact', 'during-combat'].includes(phase)) {
  throw new Error(`未知 phase: ${phase}`)
}

const scenarioArg = valueOf('scenario', 'all').toUpperCase()
const allScenarios = [
  // D is not a spectator scenario: the player starts mounted by default, so Horse Count is the
  // 200 NPC mounts + 1 player starting horse. (`&mount=black-cat` would make it 200.)
  { id: 'D', query: 'devcombat=d', sideCount: 100, horseCount: 201 },
  { id: 'E', query: 'devcombat=e', sideCount: 100, horseCount: 200 },
  { id: 'F', query: 'devcombat=f', sideCount: 100, horseCount: 200 },
  { id: 'G', query: 'devcombat=g', sideCount: 200, horseCount: 0 },
  { id: 'H', query: 'devcombat=h', sideCount: 200, horseCount: 160 },
  { id: 'I', query: 'devcombat=i', sideCount: 200, horseCount: 400 },
  // K is heavy (600 actors) and only runs when named explicitly. Horse Count only counts
  // horse-registry mounts: the 300 Roman armored horses, not the 300 Viking snow leopards.
  { id: 'K', query: 'devcombat=k', sideCount: 300, horseCount: 300, explicitOnly: true },
  // L: 300v300 Six Feline Ranger horse archers; every mount is a cat, so Horse Count is 0.
  { id: 'L', query: 'devcombat=l', sideCount: 300, horseCount: 0, explicitOnly: true },
  // M: scenario L's Rangers on 150 snow leopards + 150 other felines per side (Horse Count 0).
  { id: 'M', query: 'devcombat=m', sideCount: 300, horseCount: 0, explicitOnly: true },
]
const scenarios = scenarioArg === 'ALL'
  ? allScenarios.filter((scenario) => !scenario.explicitOnly)
  : allScenarios.filter((scenario) => scenario.id === scenarioArg)
if (scenarios.length === 0) throw new Error(`未知 scenario: ${scenarioArg}`)

const renderProbe = valueOf('render-probe', 'normal').toLowerCase()
const probeQueries = {
  'normal': '',
  'no-shadow': '&perfNoShadow',
  'half-resolution': '&perfHalfResolution',
  'simple-material': '&perfSimpleMaterial',
}
if (!(renderProbe in probeQueries)) {
  throw new Error(`未知 render-probe: ${renderProbe}，可選: ${Object.keys(probeQueries).join(', ')}`)
}

const runs = Number(valueOf('runs', phase === 'before-contact' ? '3' : '1'))
const host = valueOf('host', '127.0.0.1:5173')
const warmupMs = Number(valueOf('warmup-ms', '3000'))
const observationMs = Number(valueOf('observation-ms', '20000'))
const timeoutMs = Number(valueOf('timeout-ms', '25000'))
const initialBattleStateTimeoutMs = Number(valueOf('initial-timeout-ms', '15000'))
const deviceScaleFactor = Number(valueOf('device-scale-factor', '1'))
if (!Number.isFinite(deviceScaleFactor) || deviceScaleFactor <= 0 || deviceScaleFactor > 4) {
  throw new Error(`--device-scale-factor 必須是 (0, 4] 的數字，收到 ${valueOf('device-scale-factor', '1')}`)
}
const tag = valueOf('tag', `${scenarioArg.toLowerCase()}-${phase}`)
const requireSubphase = !args.has('--no-subphase')
const chromePath = process.env.SAGABURST_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
if (!fs.existsSync(chromePath)) {
  throw new Error(`Local Google Chrome executable not found at ${chromePath}; set SAGABURST_CHROME_PATH instead of falling back to bundled Chromium`)
}

const metricPatterns = {
  fps: /^FPS:\s+([\d.]+)/m,
  cpuFrameMs: /^CPU Frame Work\s*:\s*([\d.]+)/m,
  npcGridMs: /^NPC Grid Build\s*:\s*([\d.]+)/m,
  npcUpdateMs: /^NPC Update\s*:\s*([\d.]+)/m,
  mountInteractionMs: /^Mount \/ Interaction\s*:\s*([\d.]+)/m,
  collisionMs: /^Entity Collision\s*:\s*([\d.]+)/m,
  arrowMs: /^Arrow \/ Projectile\s*:\s*([\d.]+)/m,
  arrowMaxMs: /^Arrow \/ Projectile\s*:\s*[\d.]+\s*\/\s*([\d.]+)/m,
  impactMs: /^Impact \/ Damage\s*:\s*([\d.]+)/m,
  renderSubmitMs: /^Renderer Submit\s*:\s*([\d.]+)/m,
  otherMs: /^Other \/ Unaccounted\s*:\s*([\d.]+)/m,
  alive: /^Alive:\s+(\d+)/m,
  dead: /^Dead:\s+(\d+)/m,
  activeAttack: /^Active Attack NPCs:\s+(\d+)/m,
  horseCount: /^Horse Count:\s+(\d+)/m,
  arrowCount: /^Arrow Count:\s+(\d+)/m,
  drawCalls: /^Main-pass Draw Calls:\s+(\d+)/m,
  triangles: /^Main-pass Triangles:\s+(\d+)/m,
  mountUpdatePhaseMs: /^  Mount Update\s*:\s*([\d.]+)/m,
  mountPhysicsMs: /^  Physics \/ Gravity\s*:\s*([\d.]+)/m,
  mountObstacleCollisionMs: /^  Obstacle Collision\s*:\s*([\d.]+)/m,
  mountHorseAnimationMs: /^  Horse Animation\s*:\s*([\d.]+)/m,
  mountRiderEquipmentMs: /^  Rider Equipment\s*:\s*([\d.]+)/m,
  mountSaddleTransformMs: /^  Saddle World Transform\s*:\s*([\d.]+)/m,
  mountRiderTransformMs: /^  Rider Transform\s*:\s*([\d.]+)/m,
  mountOtherMs: /^  Mount Other \(est\.\)\s*:\s*([\d.]+)/m,
}

function parseHud(text) {
  const values = {}
  for (const [key, pattern] of Object.entries(metricPatterns)) {
    const match = text.match(pattern)
    if (match) values[key] = Number(match[1])
  }
  const phases = [
    ['Physics / Gravity', values.mountPhysicsMs],
    ['Obstacle Collision', values.mountObstacleCollisionMs],
    ['Horse Animation', values.mountHorseAnimationMs],
    ['Rider Equipment', values.mountRiderEquipmentMs],
    ['Saddle World Transform', values.mountSaddleTransformMs],
    ['Rider Transform', values.mountRiderTransformMs],
  ].filter(([, value]) => value !== undefined)
  if (phases.length > 0) {
    const [label, value] = phases.reduce((best, current) => current[1] > best[1] ? current : best)
    values.maxMountSubphase = value
    values.maxMountSubphaseLabel = label
  }
  return values
}

function median(values) {
  const sorted = [...values].filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle]
}

function percentile(values, p) {
  const sorted = [...values].filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : null
}

// Keep in sync with src/debug/profilerAccounting.ts mapActorSubphases.
// Field values are NpcSubphase cohort estimates (8-frame window scaled to the full population),
// not a partition of npcUpdateMs. mountUpdate is the parent of the mount child phases and is omitted.
const ACTOR_PHASE_MAP = {
  actorAiDecisionMs: ['combatLogic'],
  actorTargetSearchMs: ['targetAI'],
  actorMovementMs: ['gridQuery', 'separation', 'obstacleAvoid', 'moveFace', 'footPhysics', 'mountPhysics', 'mountObstacleCollision'],
  actorAnimationMs: ['humanoidAnim', 'mountHorseAnimation'],
  actorLodVisualMs: ['mountRiderEquipment', 'mountSaddleTransform', 'mountRiderTransform'],
}
const FIELD_COUNT_KEYS = [
  'npcTotal', 'inCamera', 'outOfCamera', 'engaged', 'notEngaged',
  'lod0', 'lod1', 'lod2',
  'animEveryFrame', 'animFar12Hz', 'animVeryFar6Hz', 'animOffFrustum2Hz', 'animVisualSleep',
]
const FIELD_RENDER_KEYS = [
  'mainCalls', 'mainTriangles', 'mainLines', 'mainPoints', 'programs', 'geometries', 'textures',
  'shadowCpuMs', 'shadowCastingLights', 'shadowMapRenders',
  'shadowCalls', 'shadowTriangles', 'shadowLines', 'shadowPoints',
]
const RAW_SUBPHASES = [
  'gridQuery', 'targetAI', 'separation', 'obstacleAvoid', 'moveFace', 'combatLogic',
  'humanoidAnim', 'mountUpdate', 'mountPhysics', 'mountObstacleCollision', 'mountHorseAnimation',
  'mountRiderEquipment', 'mountSaddleTransform', 'mountRiderTransform', 'footPhysics', 'deadUpdate',
]

function summarizeCount(values) {
  const nums = values.filter((value) => Number.isFinite(value))
  if (nums.length === 0) return { min: null, median: null, max: null }
  return { min: Math.min(...nums), median: median(nums), max: Math.max(...nums) }
}

function summarizeMagnitude(values) {
  const nums = values.filter((value) => Number.isFinite(value))
  if (nums.length === 0) return { median: null, p95: null, max: null }
  return { median: median(nums), p95: percentile(nums, 0.95), max: Math.max(...nums) }
}

function frameField(samples, key) {
  return summarizeCount(samples.map((sample) => sample[key]))
}

function frameMagnitude(samples, key) {
  return summarizeMagnitude(samples.map((sample) => sample[key]))
}

function summarizeSubphases(snapshots) {
  if (!snapshots.length) return null
  const mapped = snapshots.map((entry) => {
    const snapshot = entry.snapshot ?? {}
    return Object.fromEntries(Object.entries(ACTOR_PHASE_MAP).map(([name, keys]) => [
      name,
      keys.reduce((sum, key) => sum + (snapshot[key]?.avg ?? 0), 0),
    ]))
  })
  const phases = Object.fromEntries(RAW_SUBPHASES.map((phase) => [phase, {
    medianMs: median(snapshots.map((entry) => entry.snapshot?.[phase]?.avg)),
    p95Ms: percentile(snapshots.map((entry) => entry.snapshot?.[phase]?.avg).filter((value) => Number.isFinite(value)), 0.95),
    maxMs: (() => {
      const values = snapshots.map((entry) => entry.snapshot?.[phase]?.max).filter((value) => Number.isFinite(value))
      return values.length ? Math.max(...values) : null
    })(),
  }]))
  return {
    cohortEstimate: true,
    note: '8-frame cohort estimate of full-population phase cost (same buckets as the devcombat HUD). Not a remainder partition of npcUpdateMs. actorLodVisualMs is mounted visual sync only; mesh LOD selection runs inside renderer.render. Outer-ring skip counts are four-gate only and are omitted here.',
    phases,
    mapped: Object.fromEntries(Object.keys(ACTOR_PHASE_MAP).map((name) => [name, {
      medianMs: median(mapped.map((row) => row[name])),
      p95Ms: percentile(mapped.map((row) => row[name]), 0.95),
      maxMs: mapped.length ? Math.max(...mapped.map((row) => row[name])) : null,
    }])),
  }
}

function onePercentLowFps(intervalsMs) {
  const sorted = intervalsMs.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const tailCount = Math.max(1, Math.ceil(sorted.length * 0.01))
  const worst = sorted.slice(-tailCount)
  const meanWorstMs = worst.reduce((a, b) => a + b, 0) / worst.length
  return meanWorstMs > 0 ? 1000 / meanWorstMs : null
}

function readGitCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim() || null
  } catch {
    return null
  }
}

// Contact means an actual hit: a damage_applied / hit_blocked / actor_killed event on
// game.combatEvents, or a death. Active Attack (AIState.ATTACK, i.e. target engaged) and
// arrows in flight are not contact. A sample without a hit counter cannot prove no contact.
function isCombatEvidence(sample) {
  return sample.hitCount === null || sample.hitCount > 0 || (sample.metrics.dead ?? 0) > 0
}

function hasProfilerSnapshot(text) {
  return Boolean(
    text &&
    /^FPS:\s+(?!--)/m.test(text) &&
    (!requireSubphase || text.includes('Mount internal breakdown'))
  )
}

function addBattleHudAliveDead(metrics, battleText, sideCount) {
  const viking = battleText.match(new RegExp(`VIKING:\\s+(\\d+)\\s+\\/\\s+${sideCount}`, 'm'))?.[1]
  const roman = battleText.match(new RegExp(`ROMAN:\\s+(\\d+)\\s+\\/\\s+${sideCount}`, 'm'))?.[1]
  if (viking !== undefined && roman !== undefined) {
    metrics.alive = Number(viking) + Number(roman)
    metrics.dead = sideCount * 2 - metrics.alive
    metrics.aliveDeadSource = 'battle-hud'
  }
  return metrics
}

function readInitialBattleState(devHudText, battleText, scenario) {
  const metrics = addBattleHudAliveDead(parseHud(devHudText), battleText, scenario.sideCount)
  const expectedNpcCount = scenario.sideCount * 2
  const npcCount = metricsFromText(devHudText, /^NPC Count:\s+(\d+)/m)
  const horseCount = metricsFromText(devHudText, /^Horse Count:\s+(\d+)/m)
  return {
    npcCount,
    horseCount,
    alive: metrics.alive ?? null,
    dead: metrics.dead ?? null,
    expectedNpcCount,
    expectedHorseCount: scenario.horseCount,
    valid: npcCount === expectedNpcCount && horseCount === scenario.horseCount &&
      metrics.alive === expectedNpcCount && metrics.dead === 0,
  }
}

function metricsFromText(text, pattern) {
  const match = text.match(pattern)
  return match ? Number(match[1]) : null
}

async function waitForInitialBattleState(page, scenario) {
  const deadline = Date.now() + initialBattleStateTimeoutMs
  let latestState = null

  while (Date.now() < deadline) {
    const hud = await page.evaluate(() => ({
      devHudText: document.querySelector('#dev-combat-status')?.textContent ?? '',
      battleText: document.querySelector('#battle-status-hud')?.textContent ?? '',
    }))
    latestState = readInitialBattleState(hud.devHudText, hud.battleText, scenario)
    if (latestState.valid) return latestState
    await page.waitForTimeout(100)
  }

  const expectedNpcCount = scenario.sideCount * 2
  throw new Error(
    `Initial battle state timeout after ${initialBattleStateTimeoutMs}ms: ` +
    `actual NPC Count=${latestState?.npcCount ?? '--'}, Horse Count=${latestState?.horseCount ?? '--'}, ` +
    `Alive=${latestState?.alive ?? '--'}, Dead=${latestState?.dead ?? '--'}; ` +
    `expected NPC Count=${expectedNpcCount}, Horse Count=${scenario.horseCount}, Alive=${expectedNpcCount}, Dead=0`
  )
}

function aggregate(samples) {
  const keys = [
    'fps', 'cpuFrameMs', 'npcGridMs', 'npcUpdateMs', 'mountInteractionMs',
    'collisionMs', 'arrowMs', 'arrowMaxMs', 'impactMs', 'renderSubmitMs', 'otherMs',
    'mountUpdatePhaseMs', 'maxMountSubphase', 'mountPhysicsMs', 'mountObstacleCollisionMs',
    'mountHorseAnimationMs', 'mountRiderEquipmentMs', 'mountSaddleTransformMs',
    'mountRiderTransformMs', 'mountOtherMs', 'alive', 'dead', 'activeAttack',
    'drawCalls', 'triangles', 'horseCount', 'arrowCount',
  ]
  const metrics = Object.fromEntries(keys.map((key) => [
    key,
    median(samples.map((sample) => sample.metrics[key]).filter((value) => typeof value === 'number')),
  ]))
  const labels = samples.map((sample) => sample.metrics.maxMountSubphaseLabel).filter(Boolean)
  if (labels.length > 0) {
    metrics.maxMountSubphaseLabel = labels.sort((a, b) =>
      labels.filter((label) => label === b).length - labels.filter((label) => label === a).length
    )[0]
  }
  return metrics
}

const browser = await keepFocus(() => chromium.launch({ headless: false, args: ['--mute-audio'], executablePath: chromePath }))
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor })
await installNoPointerLock(context)
const page = await keepFocus(() => context.newPage())
await page.addInitScript(({ combatTimeoutMs }) => {
  window.__sagaburstHudSamples = []
  window.__sagaburstHits = { subscribed: false, count: 0, firstAtMs: null }
  const subscribeHits = () => {
    const stream = window.game?.combatEvents
    if (!stream?.subscribe) return void window.setTimeout(subscribeHits, 50)
    stream.subscribe((event) => {
      if (event.type !== 'damage_applied' && event.type !== 'hit_blocked' && event.type !== 'actor_killed') return
      const hits = window.__sagaburstHits
      if (hits.count++ === 0) hits.firstAtMs = performance.now()
    })
    window.__sagaburstHits.subscribed = true
  }
  subscribeHits()
  let lastHudText = ''
  let recordScheduled = false
  const recordHud = () => {
    if (recordScheduled) return
    recordScheduled = true
    queueMicrotask(() => {
      recordScheduled = false
      const hud = document.querySelector('#dev-combat-status')
      if (!hud) return
      const hudText = hud.textContent ?? ''
      if (!hudText || hudText === lastHudText) return
      lastHudText = hudText
      window.__sagaburstHudSamples.push({
        atMs: performance.now(),
        hitCount: window.__sagaburstHits.subscribed ? window.__sagaburstHits.count : null,
        hudText,
        battleText: document.querySelector('#battle-status-hud')?.textContent ?? '',
      })
    })
  }
  const startObserver = () => {
    const root = document.documentElement
    if (!root) return
    new MutationObserver(recordHud).observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
    })
    recordHud()
  }
  if (document.documentElement) startObserver()
  else document.addEventListener('DOMContentLoaded', startObserver, { once: true })
  window.__sagaburstWaitForCombat = () => new Promise((resolve, reject) => {
    const deadline = performance.now() + combatTimeoutMs
    const poll = () => {
      const evidence = window.__sagaburstHits.count > 0 ||
        window.__sagaburstHudSamples.some((sample) => /Dead:\s+([1-9]\d*)/.test(sample.hudText))
      if (evidence) return resolve()
      if (performance.now() >= deadline) return reject(new Error('combat evidence timeout'))
      window.setTimeout(poll, 100)
    }
    poll()
  })
}, { combatTimeoutMs: timeoutMs })

function readRenderSurface() {
  return page.evaluate(() => {
    const renderer = window.game?.renderer ?? window.__townScene?.scene?.renderer
    const canvas = renderer?.domElement
    return {
      devicePixelRatio: window.devicePixelRatio,
      rendererPixelRatio: typeof renderer?.getPixelRatio === 'function' ? renderer.getPixelRatio() : null,
      drawingBufferWidth: canvas?.width ?? null,
      drawingBufferHeight: canvas?.height ?? null,
    }
  })
}

async function runOne(scenario, run) {
  const consoleErrors = []
  const pageErrors = []
  let renderSurface = null
  const onConsole = (message) => {
    if (message.type() === 'error' && !message.text().includes('favicon.ico')) consoleErrors.push(message.text())
  }
  const onPageError = (error) => pageErrors.push(error.message)
  page.on('console', onConsole)
  page.on('pageerror', onPageError)
  const probeQuery = probeQueries[renderProbe] || ''
  const url = `http://${host}/?${scenario.query}&npcsubphase=1${probeQuery}`
  const startedAt = new Date().toISOString()
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 60_000 })
    await page.waitForSelector('#dev-combat-status', { timeout: 60_000 })
    renderSurface = await readRenderSurface()
    const initialBattleState = await waitForInitialBattleState(page, scenario)
    await page.waitForTimeout(warmupMs)
    const combatEvidenceMode = phase !== 'during-combat'
      ? 'not-applicable'
      : scenario.id === 'E' ? 'scenario-e-starts-in-combat' : 'wait-for-hud-evidence'
    if (phase === 'during-combat' && scenario.id !== 'E') {
      await page.evaluate(() => window.__sagaburstWaitForCombat())
    }
    const observationStartMs = await page.evaluate(() => {
      window.__sagaburstGpuProbe = window.__measureGpuRender?.() ?? null
      return performance.now()
    })
    if (phase === 'during-combat') {
      await new Promise((resolve) => setTimeout(resolve, observationMs))
    } else {
      // Samples and frames after the first hit are discarded anyway, so before-contact
      // stops at the first hit (or death) instead of idling out the observation window.
      await page.waitForFunction((deadline) => performance.now() >= deadline
        || window.__sagaburstHits.count > 0
        || /^Dead:\s+[1-9]/m.test(document.querySelector('#dev-combat-status')?.textContent ?? ''),
      observationStartMs + observationMs, { polling: 100, timeout: observationMs + 10_000 })
    }
    const { recorded, frameSamplesAll, gpuRaw, hits, subphaseSnapshots, skinnedMeshes } = await page.evaluate(() => {
      const probe = window.__sagaburstGpuProbe
      window.__sagaburstGpuProbe = null
      const frameSamplesAll = window.__getRuntimeProfilerFrames?.() ?? []
      const subphaseSnapshots = window.__getNpcSubphaseSnapshots?.() ?? []
      return {
        recorded: window.__sagaburstHudSamples ?? [],
        frameSamplesAll,
        subphaseSnapshots,
        skinnedMeshes: window.__countSkinnedMeshes?.() ?? null,
        hits: { ...window.__sagaburstHits },
        gpuRaw: probe?.finish?.() ?? null,
      }
    })
    const parsed = recorded
      .filter((sample) => hasProfilerSnapshot(sample.hudText))
      .map((sample) => ({
        atMs: sample.atMs,
        hitCount: sample.hitCount ?? null,
        metrics: addBattleHudAliveDead(parseHud(sample.hudText), sample.battleText, scenario.sideCount),
        spawnPlanCountKnown: new RegExp(`NPC Count:\\s+${scenario.sideCount * 2}\\b`, 'm').test(sample.hudText),
        hudText: sample.hudText,
        battleText: sample.battleText,
      }))
    let combatEvidenceStarted = false
    const samples = []
    for (const sample of parsed) {
      if (phase === 'during-combat') {
        if (sample.atMs >= observationStartMs) {
          samples.push({ atMs: sample.atMs, metrics: sample.metrics })
        }
        continue
      }
      if (isCombatEvidence(sample)) {
        combatEvidenceStarted = true
        continue
      }
      if (combatEvidenceStarted) continue
      const reliableAliveDead = sample.metrics.alive === scenario.sideCount * 2 && sample.metrics.dead === 0
      const provisionalBeforeEvidence = sample.metrics.alive === undefined && sample.spawnPlanCountKnown
      if (!reliableAliveDead && !provisionalBeforeEvidence) continue
      const metrics = { ...sample.metrics }
      if (provisionalBeforeEvidence) {
        metrics.alive = scenario.sideCount * 2
        metrics.dead = 0
        metrics.aliveDeadSource = 'spawn-plan-before-first-combat-evidence'
      }
      samples.push({ atMs: sample.atMs, metrics })
    }
    if (samples.length === 0) throw new Error(`沒有有效 profiler windows；recorded=${recorded.length}`)
    // Per-frame tail metrics and GPU samples share one window: after warm-up, and for
    // before-contact only up to the last clean 1s profiler snapshot. A snapshot at T covers
    // the frames ending at T, so frames after it may already contain the first contact.
    const frameWindow = {
      startMs: observationStartMs,
      endMs: phase === 'during-combat' ? null : samples.at(-1).atMs,
      source: phase === 'during-combat' ? 'observation' : 'after-warmup-until-last-clean-snapshot',
    }
    const inFrameWindow = (atMs) => atMs >= frameWindow.startMs && (frameWindow.endMs === null || atMs <= frameWindow.endMs)
    const frameSamples = frameSamplesAll.filter((s) => inFrameWindow(s.atMs))
    const intervals = frameSamples.map((s) => s.frameIntervalMs)
    const cpuFrames = frameSamples.map((s) => s.cpuFrameMs)
    const submitFrames = frameSamples.map((s) => s.renderSubmitMs)
    const gpuSamplesRaw = Array.isArray(gpuRaw?.samplesMs) ? gpuRaw.samplesMs : []
    const gpuSampleTimes = Array.isArray(gpuRaw?.samplesAtMs) && gpuRaw.samplesAtMs.length === gpuSamplesRaw.length
      ? gpuRaw.samplesAtMs : null
    // Builds without GPU sample timestamps cannot be cut to the before-contact window.
    const gpuWindowFiltered = phase === 'during-combat' || gpuSampleTimes !== null
    const gpuSamples = gpuSampleTimes
      ? gpuSamplesRaw.filter((_, index) => inFrameWindow(gpuSampleTimes[index]))
      : gpuSamplesRaw
    const gpuRender = gpuRaw
      ? {
          supported: Boolean(gpuRaw.supported),
          sampleCount: gpuSamples.length,
          medianMs: gpuRaw.supported && gpuWindowFiltered ? median(gpuSamples) : null,
          p95Ms: gpuRaw.supported && gpuWindowFiltered ? percentile(gpuSamples, 0.95) : null,
          averageMs: gpuRaw.supported && gpuWindowFiltered && gpuSamples.length
            ? gpuSamples.reduce((a, b) => a + b, 0) / gpuSamples.length : null,
          disjointSamples: gpuRaw.disjointSamples ?? 0,
          droppedSamples: gpuRaw.droppedSamples ?? 0,
          unresolved: gpuRaw.unresolved ?? 0,
          windowFiltered: gpuWindowFiltered,
          reason: !gpuRaw.supported ? 'EXT_disjoint_timer_query_webgl2 unsupported'
            : !gpuWindowFiltered ? 'no-sample-timestamps'
            : gpuSamples.length ? 'ok' : 'no-completed-queries',
        }
      : {
          supported: false,
          sampleCount: 0,
          medianMs: null,
          p95Ms: null,
          averageMs: null,
          disjointSamples: 0,
          droppedSamples: 0,
          unresolved: 0,
          reason: 'probe-unavailable',
        }
    const metrics = {
      ...aggregate(samples),
      frameIntervalP95Ms: percentile(intervals, 0.95),
      frameIntervalP99Ms: percentile(intervals, 0.99),
      fps1PercentLow: onePercentLowFps(intervals),
      cpuFrameP95Ms: percentile(cpuFrames, 0.95),
      cpuFrameP99Ms: percentile(cpuFrames, 0.99),
      renderSubmitP95Ms: percentile(submitFrames, 0.95),
      renderSubmitP99Ms: percentile(submitFrames, 0.99),
      gpuRenderMedianMs: gpuRender.medianMs,
      gpuRenderP95Ms: gpuRender.p95Ms,
    }
    const counts = Object.fromEntries(FIELD_COUNT_KEYS.map((key) => [key, frameField(frameSamples, key)]))
    const render = {
      ...Object.fromEntries(FIELD_RENDER_KEYS.map((key) => [key, frameMagnitude(frameSamples, key)])),
      programSwitches: null,
      programSwitchesReason: 'renderer.info.programs is the compiled-program cache size. Per-frame program switches are not exposed without wrapping WebGLState.setProgram.',
      autoReset: 'renderer.info.autoReset stays at its default. Shadow counters are the info delta inside shadowMap.render, before Three resets info for the main pass.',
    }
    const npcSubphases = summarizeSubphases((subphaseSnapshots ?? []).filter((entry) => inFrameWindow(entry.atMs)))
    const last = parsed.at(-1)
    return {
      scenario: scenario.id,
      renderProbe,
      phase,
      run,
      startedAt,
      url,
      status: 'ok',
      metrics,
      counts,
      render,
      npcSubphases,
      skinnedMeshes: skinnedMeshes ? { ...skinnedMeshes, sampledAt: 'after-window' } : null,
      gpuRender,
      frameSampleCount: frameSamples.length,
      frameWindow,
      warmupMs,
      observationMs,
      observationDurationMs: observationMs,
      combatEvidenceMode,
      contactEvidence: { source: 'combat-events-hit-or-death', subscribed: hits.subscribed, hitCount: hits.count, firstHitAtMs: hits.firstAtMs },
      initialBattleState,
      sampleCount: samples.length,
      renderSurface,
      recordedSnapshotCount: parsed.length,
      contactEvidenceSeen: parsed.some((sample) => isCombatEvidence(sample)),
      samples,
      firstHudText: parsed[0]?.hudText ?? '',
      lastHudText: last?.hudText ?? '',
      battleText: last?.battleText ?? '',
      consoleErrors,
      pageErrors,
    }
  } catch (error) {
    return {
      scenario: scenario.id,
      renderProbe,
      phase,
      run,
      startedAt,
      url,
      status: 'failed',
      error: String(error),
      renderSurface,
      consoleErrors,
      pageErrors,
    }
  } finally {
    page.off('console', onConsole)
    page.off('pageerror', onPageError)
  }
}

const rows = []
try {
  for (const scenario of scenarios) {
    for (let run = 1; run <= runs; run++) {
      rows.push(await runOne(scenario, run))
      await page.waitForTimeout(750)
    }
  }
} finally {
  await context.close()
  await browser.close()
}

const report = {
  generatedAt: new Date().toISOString(),
  tag,
  commit: readGitCommit(),
  viewport: '1280x720',
  deviceScaleFactor,
  renderSurface: rows.find((row) => row.renderSurface)?.renderSurface ?? null,
  renderProbe,
  phase,
  scenarios: scenarios.map((scenario) => scenario.id),
  host,
  warmupMs,
  observationMs,
  timeoutMs,
  chromePath,
  requireSubphase,
  browserReuse: 'one browser process and one page for all runs',
  headed: true,
  rows,
}
const outputPath = path.resolve(valueOf('out', `output/local-diagnostics/mount-benchmark-${tag}-${phase}.json`))
fs.mkdirSync(path.dirname(outputPath), { recursive: true })
fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify({
  outputPath,
  phase,
  summary: rows.map((row) => ({ scenario: row.scenario, run: row.run, status: row.status, metrics: row.metrics, sampleCount: row.sampleCount })),
}, null, 2))
if (rows.some((row) => row.status !== 'ok')) process.exitCode = 1
