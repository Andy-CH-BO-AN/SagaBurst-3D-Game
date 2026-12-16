import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { BACKGROUND_HELP, keepFocus } from './background-focus.mjs'

const valueOf = (name, fallback) => {
  const arg = process.argv.find(item => item.startsWith(`--${name}=`))
  return arg ? arg.slice(name.length + 3) : fallback
}

if (process.argv.includes('--help')) {
  console.log(`
SagaBurst 四門總守城戰（Commander V）效能量測

以 DEV \`?careerQa=commander-v\` 建立全新 QA 存檔，進入 Town 四門任務後量兩個窗口：
  preparation  守軍與平民已部署、攻方尚未生成（準備倒數中）
  siege        按 H 跳過準備，攻方全員生成並開始推進後

Town 沒有 #dev-combat-status profiler；本 runner 以 rAF callback 計時（JS CPU／frame）、
renderer.render 計時（Renderer Submit，含 driver back-pressure）與 renderer.info 取樣。

選項：
  --runs=N              預設 3，取各 run median 的 median
  --tag=NAME            輸出 tag
  --host=HOST:PORT      預設 127.0.0.1:5173
  --faction=roman|viking  QA 玩家陣營，預設 roman
  --warmup-ms=N         預設 3000
  --observation-ms=N    預設 20000
  --load-timeout-ms=N   預設 180000
  --skip-preparation    不量 preparation 窗口，部署完成即按 H（配對比較兩邊須一致）
  --device-scale-factor=N  Playwright deviceScaleFactor，預設 1
                           四門是 Town，renderer 上限為 GAMEPLAY_SCENE_MAX_PIXEL_RATIO（1.5）
  --query=a=1&b=2       附加到遊戲網址的 DEV 參數（配對 A/B 開關，例如 farPoseScale=1.5）
  --out=PATH            輸出 JSON
  ${BACKGROUND_HELP}
`)
  process.exit(0)
}

const host = valueOf('host', '127.0.0.1:5173')
const runs = Number(valueOf('runs', '3'))
const tag = valueOf('tag', 'run')
const faction = valueOf('faction', 'roman')
const warmupMs = Number(valueOf('warmup-ms', '3000'))
const observationMs = Number(valueOf('observation-ms', '20000'))
const loadTimeoutMs = Number(valueOf('load-timeout-ms', '180000'))
const skipPreparation = process.argv.includes('--skip-preparation')
const extraQuery = valueOf('query', '').replace(/^[?&]+/, '')
const deviceScaleFactor = Number(valueOf('device-scale-factor', '1'))
if (!Number.isFinite(deviceScaleFactor) || deviceScaleFactor <= 0 || deviceScaleFactor > 4) {
  throw new Error(`--device-scale-factor 必須是 (0, 4] 的數字，收到 ${valueOf('device-scale-factor', '1')}`)
}
const chromePath = process.env.SAGABURST_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const out = valueOf('out', path.join('output', 'local-diagnostics', `four-gate-${tag}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`))

const median = values => {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b)
  if (!sorted.length) return null
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : null
}
const onePercentLowFps = values => {
  const sorted = values.filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b)
  if (!sorted.length) return null
  const tailCount = Math.max(1, Math.ceil(sorted.length * 0.01))
  const worst = sorted.slice(-tailCount)
  const meanWorstMs = worst.reduce((a, b) => a + b, 0) / worst.length
  return meanWorstMs > 0 ? 1000 / meanWorstMs : null
}
const readGitCommit = () => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim() || null
  } catch {
    return null
  }
}

const browser = await keepFocus(() => chromium.launch({ headless: false, args: ['--mute-audio'], executablePath: chromePath }))
let context, page
const instrument = () => {
  // Every rAF callback's synchronous duration; the game loop is one rAF chain.
  // renderMs is the sum of renderer.render calls inside that callback (usually one).
  const frames = []
  const submit = []
  window.__fourGateFrames = frames
  window.__fourGateSubmit = submit
  const raf = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = callback => raf(time => {
    const start = performance.now()
    const submitFrom = submit.length
    try { callback(time) } finally {
      let renderMs = 0
      for (let i = submitFrom; i < submit.length; i++) renderMs += submit[i]
      frames.push({ at: start, cpu: performance.now() - start, renderMs })
    }
  })
}

const census = () => page.evaluate(() => {
  const town = window.__townScene, defense = town?.scene?.defense
  if (!defense) return null
  const residents = defense.residents ?? []
  // Mirrors TownRules.isCivilian(role): '[0] 平民 / 商人' covers both 'civilian' and 'merchant'.
  // (This runs inside page.evaluate, which cannot import the TS module.)
  const isCivilian = (role) => role === 'civilian' || role === 'merchant'
  const civilians = residents.filter(r => isCivilian(r.spec.role))
  const military = residents.filter(r => !isCivilian(r.spec.role))
  const info = town.scene.renderer?.info?.render
  return {
    phase: defense.phase,
    enemiesExpected: defense.enemyTotal,
    enemiesAlive: (defense.enemies ?? []).filter(n => !n.dead).length,
    friendlyAlive: military.filter(r => !r.npc.dead).length,
    friendlyTotal: military.length,
    civiliansAlive: civilians.filter(r => !r.npc.dead).length,
    civilianTotal: civilians.length,
    reinforcementsAlive: (defense.reinforcements ?? []).filter(n => !n.dead).length,
    // Town Center frame (TOWN_CENTER_FRAME in TownLayout): the civilian refuge.
    civiliansInHall: civilians.filter(r => { const p = r.npc.group.position; return p.x >= 32 && p.x <= 72 && p.z >= -44 && p.z <= -8 }).length,
    civilianPositions: civilians.map(r => [r.npc.group.position.x, r.npc.group.position.z]),
    drawCalls: info?.calls ?? null,
    triangles: info?.triangles ?? null,
    camera: town.camera ? [town.camera.position.x, town.camera.position.y, town.camera.position.z].map(v => Math.round(v * 10) / 10) : null,
  }
})

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await page.evaluate(predicate).catch(() => false)) return
    await page.waitForTimeout(250)
  }
  throw new Error(`${label} timeout after ${timeoutMs}ms`)
}

async function measure(label) {
  await page.waitForTimeout(warmupMs)
  await page.evaluate(() => {
    window.__fourGateFrames.length = 0
    const renderer = window.__townScene.scene.renderer
    if (!renderer.__fourGateWrapped) {
      const render = renderer.render.bind(renderer)
      renderer.render = (...args) => {
        const s = performance.now()
        try { return render(...args) } finally { window.__fourGateSubmit.push(performance.now() - s) }
      }
      renderer.__fourGateWrapped = true
    }
    window.__fourGateSubmit.length = 0
    window.__townScene?.resetProfiler?.()
    window.__fourGateGpuProbe = window.__townScene?.measureGpuRender?.() ?? null
  })
  const before = await census()
  const censusSamples = []
  const started = Date.now()
  while (Date.now() - started < observationMs) {
    await page.waitForTimeout(2000)
    censusSamples.push(await census())
  }
  const { frames, submit, gpuRaw, profiler, leafSums, skinnedMeshes } = await page.evaluate(() => {
    const gpuProbe = window.__fourGateGpuProbe
    window.__fourGateGpuProbe = null
    // Copy recorded frames before the skinned-mesh traverse so that walk is not inside them.
    const recordedFrames = window.__fourGateFrames.slice()
    const recordedSubmit = window.__fourGateSubmit.slice()
    const recordedLeaves = window.__townScene?.readProfilerLeafSums?.() ?? []
    const recordedProfiler = window.__townScene?.readProfiler?.() ?? null
    return {
      frames: recordedFrames,
      submit: recordedSubmit,
      gpuRaw: gpuProbe?.finish?.() ?? null,
      profiler: recordedProfiler,
      leafSums: recordedLeaves,
      skinnedMeshes: window.__townScene?.countSkinnedMeshes?.() ?? null,
    }
  })
  const intervals = frames.slice(1).map((frame, i) => frame.at - frames[i].at)
  const cpu = frames.map(frame => frame.cpu)
  const gpuSamples = Array.isArray(gpuRaw?.samplesMs) ? gpuRaw.samplesMs : []
  const gpuRender = gpuRaw
    ? {
        supported: Boolean(gpuRaw.supported),
        sampleCount: gpuSamples.length,
        medianMs: gpuRaw.supported ? median(gpuSamples) : null,
        p95Ms: gpuRaw.supported ? percentile(gpuSamples, .95) : null,
        averageMs: gpuRaw.supported ? (gpuRaw.averageMs ?? null) : null,
        disjointSamples: gpuRaw.disjointSamples ?? 0,
        droppedSamples: gpuRaw.droppedSamples ?? 0,
        unresolved: gpuRaw.unresolved ?? 0,
        reason: gpuRaw.supported ? (gpuSamples.length ? 'ok' : 'no-completed-queries') : 'EXT_disjoint_timer_query_webgl2 unsupported',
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
  const aligned = Math.min(frames.length, leafSums.length)
  const untimed = []
  for (let i = 0; i < aligned; i++) untimed.push(frames[i].cpu - (frames[i].renderMs ?? 0) - leafSums[i])
  const segments = profiler?.segments ? {
    ...profiler.segments,
    untimedMs: {
      medianMs: median(untimed),
      p95Ms: percentile(untimed, .95),
      maxMs: untimed.length ? Math.max(...untimed) : null,
    },
  } : null
  const after = await census()
  const civilianMaxMoveM = before?.civilianPositions && after?.civilianPositions
    ? Math.max(0, ...before.civilianPositions.map(([x, z], i) => Math.hypot(after.civilianPositions[i][0] - x, after.civilianPositions[i][1] - z))) : null
  for (const sample of [before, after]) if (sample) delete sample.civilianPositions
  return {
    civilianMaxMoveM,
    label, frameCount: frames.length,
    fps: intervals.length ? 1000 / median(intervals) : null,
    meanFps: intervals.length ? 1000 * intervals.length / intervals.reduce((a, b) => a + b, 0) : null,
    frameIntervalP95Ms: percentile(intervals, .95),
    frameIntervalP99Ms: percentile(intervals, .99),
    fps1PercentLow: onePercentLowFps(intervals),
    cpuFrameMs: median(cpu), cpuFrameP95Ms: percentile(cpu, .95), cpuFrameP99Ms: percentile(cpu, .99),
    renderSubmitMs: median(submit), renderSubmitP95Ms: percentile(submit, .95), renderSubmitP99Ms: percentile(submit, .99),
    gpuRenderMedianMs: gpuRender.medianMs,
    gpuRenderP95Ms: gpuRender.p95Ms,
    gpuRender,
    segments,
    counts: profiler?.counts ?? null,
    render: profiler?.render ? {
      ...profiler.render,
      programSwitches: null,
    } : null,
    skinnedMeshes: skinnedMeshes ? {
      ...skinnedMeshes,
      sampledAt: 'after-window',
    } : null,
    accounting: {
      alignedFrames: aligned,
      rafFrames: frames.length,
      profilerFrames: leafSums.length,
      leafSegments: [
        'preludeMs', 'gameplayOtherMs', 'missionFlowMs', 'gridBuildMs', 'siegeMs', 'actorUpdateMs',
        'collisionMs', 'shotsMs', 'persistMs', 'presentationMs', 'hudMs', 'sceneGatherMs', 'afterRenderMs',
      ],
      cpuFrameMs: 'rAF callback duration. Includes simulation, HUD, scene gather, and renderer.render. Not the rAF interval and not GPU time.',
      frameTotalMs: 'TownDevProfiler span from beginFrame to just before lod2 renderScene. Excludes scene gather, renderer.render, and scheduleSiegeOpening.',
      renderSubmitMs: 'Median of individual renderer.render call durations. renderMs on each rAF frame is their sum and is what untimedMs subtracts.',
      untimedMs: 'cpuFrameMs - per-frame renderer.render sum - leaf segments. Actor child segments are inside actorUpdateMs and are not added again. actorOther children partition actorOtherMs. sceneGather children partition sceneGatherMs. Neither group is a leaf.',
      actorOtherChildren: 'actorDeadUpdateMs + actorTownTravelMs + actorTownPeaceMs + actorOuterSkipMs + actorOtherRemainderMs partition actorOtherMs. actorOuterSkipRejectMs + actorRuntimeUpdateMs + actorLoopPrepMs + actorArmTierMs + actorOtherRemainderRestMs partition actorOtherRemainderMs. actorRuntimeUpdateMs is actor.update wall time minus collector-covered subphases, for the mission loop call and updateRuntimeActor. actorRuntime* children partition it the same way by NPC.update region. actorStateRecoveryMs + actorStateIdleMs + actorStateAlertMs + actorStateChaseMs + actorStateAttackMs partition actorRuntimeStateMs by the branch taken; actorChaseNavMs is _resolveChaseNavigation inside _updateChaseState and is not added again. actorHitCallbackMs / actorFireCallbackMs are the mission-loop melee hit and fireNpc callbacks wherever NPC.update calls them. actorAttackSiegeNavMs / actorAttackSightMs are the attack-state siege re-route and ranged sight check; actorSwitchMeleeMs is every _switchToMelee. All detail only, not added again. None of these are leaves.',
      spikes: 'Top 5 profiler frames by actorOtherRemainderMs. cpuFrameMs and renderMs are the rAF callback at the same index when the arrays line up. Older JSON omits spikes.',
      sceneGatherChildren: 'sceneGatherNpcListMs + sceneGatherMatrixWorldMs + sceneGatherLodInstanceMs + sceneGatherLod1FlushMs + sceneGatherRemainderMs partition sceneGatherMs. They are collectLiveSceneNpcs and Lod2EquipmentBatcher.syncActors blocks. Mixer updates and HUD are not in this span. Not added to leaves.',
      programSwitches: 'Not available from renderer.info. programs is the compiled-program cache size. Counting switches would require wrapping WebGLState.setProgram.',
      autoReset: 'renderer.info.autoReset is left at its default. Shadow draws are snapshotted inside shadowMap.render, before Three resets info for the main pass.',
    },
    saves: profiler?.saves ?? null,
    spikes: (profiler?.spikes ?? []).map(spike => ({
      ...spike,
      cpuFrameMs: frames[spike.frameIndex]?.cpu ?? null,
      renderMs: frames[spike.frameIndex]?.renderMs ?? null,
    })),
    drawCalls: median(censusSamples.map(s => s?.drawCalls)),
    triangles: median(censusSamples.map(s => s?.triangles)),
    before, after,
  }
}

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

async function runOne(run) {
  // A fresh context per run: empty storage, so no previous save boots and gets aborted.
  await context?.close()
  page = await keepFocus(async () => {
    context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor })
    return context.newPage()
  })
  await page.addInitScript(instrument)
  const errors = []
  const onError = error => errors.push(error.message ?? String(error))
  const onConsole = message => { if (message.type() === 'error' && !message.text().includes('favicon')) errors.push(message.text()) }
  page.on('pageerror', onError); page.on('console', onConsole)
  const startedAt = new Date().toISOString()
  let renderSurface = null
  try {
    // A fresh QA save each run: the same accepted mission, full roster and camera.
    await page.goto(`http://${host}/?careerQa=commander-v&faction=${faction}${extraQuery ? `&${extraQuery}` : ''}`, { waitUntil: 'load' })
    await waitFor(() => Boolean(window.__townScene?.scene?.defense?.deployment) && !document.getElementById('career-town-loading')
      && window.__townScene.scene.defense.phase === 'PREPARING', loadTimeoutMs, 'Town four-gate deployment')
    renderSurface = await readRenderSurface()
    const preparation = skipPreparation ? null : await measure('preparation')
    await page.keyboard.press('KeyH')
    await waitFor(() => window.__townScene.scene.defense.phase === 'ATTACKING'
      && window.__townScene.scene.defense.attackersReady, loadTimeoutMs, 'four-gate attackers')
    const siege = await measure('siege')
    const valid = siege.before.enemiesAlive === siege.before.enemiesExpected
      && siege.before.friendlyAlive === siege.before.friendlyTotal && siege.before.civiliansAlive === siege.before.civilianTotal
    return { run, startedAt, ok: valid && errors.length === 0, valid, errors, renderSurface, preparation, siege }
  } catch (error) {
    return { run, startedAt, ok: false, errors: [...errors, error.message], renderSurface }
  } finally {
    page.off('pageerror', onError); page.off('console', onConsole)
  }
}

const results = []
for (let run = 1; run <= runs; run++) {
  const result = await runOne(run)
  results.push(result)
  const s = result.siege, p = result.preparation
  console.log(`run ${run}: ${result.ok ? 'ok' : 'FAILED'}`
    + (p ? ` | prep ${p.fps?.toFixed(1)}fps cpu ${p.cpuFrameMs?.toFixed(1)}ms` : '')
    + (s ? ` | siege ${s.fps?.toFixed(1)}fps cpu ${s.cpuFrameMs?.toFixed(1)}ms submit ${s.renderSubmitMs?.toFixed(1)}ms alive ${s.before.enemiesAlive}/${s.before.friendlyAlive}` : '')
    + (result.errors.length ? ` | ${result.errors.slice(0, 2).join(' ; ')}` : ''))
}
await context?.close()
await browser.close()

const ok = results.filter(result => result.ok)
const summarize = key => {
  const base = Object.fromEntries([
    'fps', 'meanFps', 'frameIntervalP95Ms', 'frameIntervalP99Ms', 'fps1PercentLow',
    'cpuFrameMs', 'cpuFrameP95Ms', 'cpuFrameP99Ms',
    'renderSubmitMs', 'renderSubmitP95Ms', 'renderSubmitP99Ms',
    'gpuRenderMedianMs', 'gpuRenderP95Ms',
    'drawCalls', 'triangles',
  ].map(metric => [metric, median(ok.map(result => result[key]?.[metric]))]))
  const segmentKeys = Object.keys(ok[0]?.[key]?.segments ?? {})
  if (segmentKeys.length) {
    base.segments = Object.fromEntries(segmentKeys.map(seg => [seg, {
      medianMs: median(ok.map(result => result[key]?.segments?.[seg]?.medianMs)),
      p95Ms: median(ok.map(result => result[key]?.segments?.[seg]?.p95Ms)),
      maxMs: median(ok.map(result => result[key]?.segments?.[seg]?.maxMs)),
    }]))
  }
  const countSource = ok[0]?.[key]?.counts
  if (countSource) {
    base.counts = Object.fromEntries(Object.keys(countSource).map(name => [name, {
      min: median(ok.map(result => result[key]?.counts?.[name]?.min)),
      median: median(ok.map(result => result[key]?.counts?.[name]?.median)),
      max: median(ok.map(result => result[key]?.counts?.[name]?.max)),
    }]))
  }
  const renderSource = ok[0]?.[key]?.render
  if (renderSource) {
    base.render = Object.fromEntries(Object.keys(renderSource).filter(name => name !== 'programSwitches').map(name => [name, {
      median: median(ok.map(result => result[key]?.render?.[name]?.median)),
      p95: median(ok.map(result => result[key]?.render?.[name]?.p95)),
      max: median(ok.map(result => result[key]?.render?.[name]?.max)),
    }]))
    base.render.programSwitches = null
  }
  if (ok[0]?.[key]?.skinnedMeshes) {
    base.skinnedMeshes = {
      total: median(ok.map(result => result[key]?.skinnedMeshes?.total)),
      visible: median(ok.map(result => result[key]?.skinnedMeshes?.visible)),
      sampledAt: 'after-window',
    }
  }
  if (ok[0]?.[key]?.accounting) base.accounting = ok[0][key].accounting
  const spikeRuns = ok
    .map(result => ({ run: result.run, frames: result[key]?.spikes ?? [] }))
    .filter(entry => entry.frames.length)
  if (spikeRuns.length) {
    base.spikes = spikeRuns.reduce((worst, entry) => (
      (entry.frames[0]?.actorOtherRemainderMs ?? -1) > (worst.frames[0]?.actorOtherRemainderMs ?? -1) ? entry : worst
    ))
  }
  if (ok[0]?.[key]?.saves) {
    base.saves = Object.fromEntries([
      'count', 'totalMsSum', 'medianTotalMs', 'maxTotalMs',
      'medianParseMs', 'medianCloneMs', 'medianStringifyMs', 'medianSetItemMs',
      'medianBytes', 'maxBytes',
    ].map(field => [field, median(ok.map(result => result[key]?.saves?.[field]))]))
  }
  return base
}
const report = {
  tool: 'four-gate-benchmark', tag, commit: readGitCommit(), host, faction, chromePath, viewport: '1280x720',
  deviceScaleFactor,
  renderSurface: results.find(result => result.renderSurface)?.renderSurface ?? null,
  warmupMs, observationMs,
  instrumentation: 'DEV build; rAF callback timing + renderer.render wrapper + TownDevProfiler. New fields record only while TownDevProfiler is enabled (resetProfiler).',
  okRuns: ok.length, totalRuns: results.length,
  skipPreparation,
  query: extraQuery || null,
  summary: { ...(skipPreparation ? {} : { preparation: summarize('preparation') }), siege: summarize('siege') },
  population: ok[0] ? { preparation: ok[0].preparation?.before ?? null, siege: ok[0].siege.before } : null,
  results,
}
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`)

const ACTOR_OTHER_CHILD_KEYS = [
  'actorOtherMs', 'actorDeadUpdateMs', 'actorTownTravelMs', 'actorTownPeaceMs', 'actorOuterSkipMs', 'actorOtherRemainderMs',
  'actorOuterSkipRejectMs', 'actorRuntimeUpdateMs', 'actorLoopPrepMs', 'actorArmTierMs', 'actorOtherRemainderRestMs',
]
const ACTOR_RUNTIME_CHILD_KEYS = [
  'actorRuntimeUpdateMs', 'actorRuntimeExclusiveMs', 'actorRuntimeEquipmentMs', 'actorRuntimeTargetMs',
  'actorRuntimeFormationMs', 'actorRuntimeStateMs', 'actorRuntimePhysicsMs', 'actorRuntimeRemainderMs',
]
const ACTOR_STATE_CHILD_KEYS = [
  'actorRuntimeStateMs', 'actorStateRecoveryMs', 'actorStateIdleMs', 'actorStateAlertMs', 'actorStateChaseMs', 'actorStateAttackMs', 'actorChaseNavMs', 'actorHitCallbackMs', 'actorFireCallbackMs',
  'actorAttackSiegeNavMs', 'actorAttackSightMs', 'actorSwitchMeleeMs',
  'actorAttackPreMs', 'actorAttackRangedPostMs', 'actorAttackMeleeHitMs', 'actorAttackObstacleDamageMs',
]
const SCENE_GATHER_CHILD_KEYS = [
  'sceneGatherMs', 'sceneGatherNpcListMs', 'sceneGatherMatrixWorldMs', 'sceneGatherLodInstanceMs', 'sceneGatherLod1FlushMs', 'sceneGatherRemainderMs',
]
const formatMs = (value) => value == null || !Number.isFinite(value) ? 'null' : Number(value).toFixed(2)
function printChildSummary(label, segments) {
  if (!segments) return
  const line = (name) => {
    const stats = segments[name]
    if (!stats) return
    const child = name !== 'actorOtherMs' && name !== 'sceneGatherMs'
    console.log(`${child ? '  ' : ''}${name} median ${formatMs(stats.medianMs)} p95 ${formatMs(stats.p95Ms)} max ${formatMs(stats.maxMs)}`)
  }
  console.log(`${label} actorOther children (inside actorOtherMs, not added to leaves; median / p95 / max ms)`)
  for (const name of ACTOR_OTHER_CHILD_KEYS) line(name)
  console.log(`${label} sceneGather children (inside sceneGatherMs, not added to leaves; median / p95 / max ms)`)
  for (const name of SCENE_GATHER_CHILD_KEYS) line(name)
  console.log(`${label} runtime update children (inside actorRuntimeUpdateMs; median / p95 / max ms)`)
  for (const name of ACTOR_RUNTIME_CHILD_KEYS) line(name)
  console.log(`${label} state branch children (inside actorRuntimeStateMs; actorChaseNavMs is inside chase; median / p95 / max ms)`)
  for (const name of ACTOR_STATE_CHILD_KEYS) line(name)
  const spikes = segments && reportWindowSpikes(label)
  if (spikes?.frames?.length) {
    console.log(`${label} spike frames from run ${spikes.run} (top ${spikes.frames.length} by actorOtherRemainderMs)`)
    for (const spike of spikes.frames) {
      console.log(`  #${spike.rank} frame ${spike.frameIndex} cpu ${formatMs(spike.cpuFrameMs)} render ${formatMs(spike.renderMs)} remainder ${formatMs(spike.actorOtherRemainderMs)} npc ${spike.counts?.npcTotal ?? 'null'} outerSkip ${spike.counts?.outerRingSkip ?? 'null'}`)
      const names = ['actorOuterSkipRejectMs', 'actorRuntimeUpdateMs', 'actorRuntimeExclusiveMs', 'actorRuntimeEquipmentMs', 'actorRuntimeTargetMs', 'actorRuntimeFormationMs', 'actorRuntimeStateMs', 'actorStateRecoveryMs', 'actorStateIdleMs', 'actorStateAlertMs', 'actorStateChaseMs', 'actorStateAttackMs', 'actorChaseNavMs', 'actorHitCallbackMs', 'actorFireCallbackMs', 'actorAttackSiegeNavMs', 'actorAttackSightMs', 'actorSwitchMeleeMs', 'actorAttackPreMs', 'actorAttackRangedPostMs', 'actorAttackMeleeHitMs', 'actorAttackObstacleDamageMs', 'actorRuntimePhysicsMs', 'actorRuntimeRemainderMs', 'actorLoopPrepMs', 'actorArmTierMs', 'actorOtherRemainderRestMs']
      for (const name of names) console.log(`    ${name} ${formatMs(spike.segments?.[name])}`)
    }
  }
}
function reportWindowSpikes(label) {
  return report.summary?.[label]?.spikes ?? null
}
printChildSummary('preparation', report.summary.preparation?.segments)
printChildSummary('siege', report.summary.siege?.segments)
console.log(JSON.stringify({ out, okRuns: report.okRuns, summary: report.summary, population: report.population }, null, 2))
if (!ok.length) process.exitCode = 1
