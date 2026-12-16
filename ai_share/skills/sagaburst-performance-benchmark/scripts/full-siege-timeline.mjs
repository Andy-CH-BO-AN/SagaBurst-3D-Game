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
SagaBurst 四門全開守城（commander-full-siege，約 6,000 人）整場時間軸

由攻方出現起，依遊戲時間記錄：
  每 10 秒的 FPS、雙方存活、進城人數、守方放箭數
  各門破門、各攻城車靠牆或被毀、登城／進城人數與守軍折損的時間點

量測：
  --host=HOST:PORT      dev server，預設 127.0.0.1:5173
  --runs=N              預設 1（每場約 3–4 分鐘，視 FPS 而定）
  --until=N             量到第幾個遊戲秒，10 的倍數，預設 40
  --tag=NAME --out=PATH 輸出 JSON
  --query=a=1&b=2       附加 DEV 參數
  --load-timeout-ms=N   部署等待上限，預設 900000
  --run-timeout-ms=N    單場戰鬥上限，預設 900000
  ${BACKGROUND_HELP}

比較（不開瀏覽器）：
  --compare=BASE.json,CANDIDATE.json
`)
  process.exit(0)
}

const sampleSeconds = 10
const span = values => {
  const known = values.filter(Number.isFinite)
  return known.length ? [Math.min(...known), Math.max(...known)] : null
}
const show = range => !range ? '未發生' : range[0] === range[1] ? `${range[0]}` : `${range[0]}–${range[1]}`

if (valueOf('compare', '')) {
  const reports = valueOf('compare', '').split(',').map(file => JSON.parse(fs.readFileSync(file, 'utf8')))
  if (reports.length !== 2) throw new Error('--compare 需要兩個以逗號分隔的 JSON')
  if (reports[0].until !== reports[1].until || reports[0].query !== reports[1].query) console.log('注意：兩份報表的 until 或 query 不同')
  const runs = reports.map(report => report.results.filter(result => result.ok))
  if (runs.some(list => !list.length)) throw new Error('至少一份報表沒有有效場次')
  const row = (label, pick) => {
    const ranges = runs.map(list => span(list.map(pick))), counts = runs.map(list => list.filter(run => Number.isFinite(pick(run))).length)
    const [base, candidate] = ranges
    const apart = !base || !candidate ? base !== candidate : base[0] > candidate[1] || candidate[0] > base[1]
    const partial = counts.some((count, index) => count > 0 && count < runs[index].length) ? `（發生場次 ${counts.join('／')}）` : ''
    console.log(`${label}\t${show(base)}\t${show(candidate)}\t${apart ? '不重疊' : ''}${partial}`)
  }
  console.log(`項目\t基準（${runs[0].length} 場）\t候選（${runs[1].length} 場）\t範圍`)
  for (const key of new Set(runs.flat().flatMap(run => Object.keys(run.events)))) row(key, run => run.events[key])
  for (let at = sampleSeconds; at <= Math.min(...reports.map(report => report.until)); at += sampleSeconds) {
    for (const [key, label] of [['fps', 'FPS'], ['enemies', '敵軍'], ['garrison', '守軍'], ['relief', '援軍'], ['entered', '進城'], ['townShots', '守方放箭']]) {
      row(`${at} 秒 ${label}`, run => run.samples.find(sample => sample.at === at)?.[key])
    }
  }
  process.exit(0)
}

const host = valueOf('host', '127.0.0.1:5173')
const runs = Number(valueOf('runs', '1'))
const until = Number(valueOf('until', '40'))
if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs 必須是正整數')
if (!Number.isInteger(until) || until < sampleSeconds || until % sampleSeconds) throw new Error('--until 必須是 10 的倍數')
const tag = valueOf('tag', 'run')
const query = valueOf('query', '').replace(/^[?&]+/, '')
const loadTimeoutMs = Number(valueOf('load-timeout-ms', '900000'))
const runTimeoutMs = Number(valueOf('run-timeout-ms', '900000'))
const chromePath = process.env.SAGABURST_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const out = valueOf('out', path.join('output', 'local-diagnostics', `full-siege-${tag}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`))
const commit = (() => {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim() } catch { return null }
})()

/** Saves a max-level Commander who has accepted the full siege; there is no `careerQa` preset for it. */
async function saveFullSiegeCareer() {
  const { CareerProfileStore } = await import('/src/career/CareerProfileStore.ts')
  const { createCareerProfile, promoteCareer } = await import('/src/career/CareerProfile.ts')
  const { CAREER_TUTORIAL_OPERATIONS, CAREER_TUTORIAL_STAGES } = await import('/src/career/CareerTutorialState.ts')
  const { acceptCommanderMission } = await import('/src/career/CommanderMissionCatalog.ts')
  const { COMMANDER_FULL_SIEGE_ID } = await import('/src/career/CommanderFullSiegeId.ts')
  const { createDefaultSkillState, MAX_SKILL_LEVEL } = await import('/src/rpg/SkillManager.ts')
  const { TOWN_ENTRY_KEY } = await import('/src/town/CareerTownEntry.ts')
  const { grantStarter } = await import('/src/town/TownRules.ts')
  let profile = grantStarter(createCareerProfile('roman'), 'gladius_rusty')
  profile.totalMerit = 100000; profile.availableMerit = 100000
  while (profile.rank !== 'commander') profile = promoteCareer(profile)
  profile.skills = createDefaultSkillState()
  for (const skill of Object.values(profile.skills)) skill.level = MAX_SKILL_LEVEL
  for (const stage of CAREER_TUTORIAL_STAGES) {
    profile.tutorial[stage] = { status: 'completed', step: 'complete', operations: CAREER_TUTORIAL_OPERATIONS[stage].flat(), replay: false }
  }
  const accepted = acceptCommanderMission(profile, COMMANDER_FULL_SIEGE_ID)
  if (!accepted || !new CareerProfileStore().save(accepted)) throw new Error('無法建立四門全開存檔')
  sessionStorage.setItem(TOWN_ENTRY_KEY, '1')
}

/** Wraps the mission's combat step; everything is read after the step and nothing in the battle is changed. */
function recordTimeline(sampleSeconds) {
  const scene = window.__townScene.scene, defense = scene.defense, siege = defense.fourGateSiege
  const combat = Object.values(scene).find(value => value?.updateDefense && value.resolveCombatActorCollisions)
  if (!siege || !combat) throw new Error('找不到四門守城的戰鬥控制器')
  const log = window.__siegeTimeline = { seconds: 0, events: {}, samples: [] }
  const alive = list => (list ?? []).reduce((count, npc) => count + (npc.dead ? 0 : 1), 0)
  const garrison = () => defense.residents.reduce((count, resident) =>
    count + (!resident.npc.dead && !['civilian', 'merchant'].includes(resident.spec.role) ? 1 : 0), 0)
  const garrisonAtStart = garrison()
  const mark = key => { log.events[key] ??= Math.round(log.seconds * 10) / 10 }
  let frames = 0, townShots = 0, wallClock = performance.now(), next = sampleSeconds
  const fire = combat.town.fireNpc.bind(combat.town)
  combat.town.fireNpc = (origin, direction, kind, npc, ...rest) => {
    const fired = fire(origin, direction, kind, npc, ...rest)
    if (fired !== false && npc?.faction === 'TOWN') townShots++
    return fired
  }
  const update = combat.updateDefense.bind(combat)
  combat.updateDefense = (dt, ...rest) => {
    const result = update(dt, ...rest)
    log.seconds += dt; frames++
    for (const [id, gate] of siege.options.world.gates) if (gate.state !== 'closed') mark(`破門 ${id}`)
    for (const [id, ramp] of siege.ramps) {
      const label = id.replace('town-siege-ramp:', '')
      if (ramp.controller.state === 'DOCKED') mark(`靠牆 ${label}`)
      else if (ramp.controller.state === 'DESTROYED') mark(`毀車 ${label}`)
    }
    let onWall = 0, entered = 0
    for (const npc of defense.enemies) {
      if (!npc.dead && !npc.mount && npc.combatPosition.y > 6) onWall++
      if (npc.campaignBreachCompleted) entered++
    }
    for (const count of [100, 300]) if (onWall >= count) mark(`登城 ${count} 人`)
    for (const count of [100, 500, 1000, 2000]) if (entered >= count) mark(`進城 ${count} 人`)
    const guards = garrison()
    for (const share of [.75, .5, .25]) if (guards <= garrisonAtStart * share) mark(`守軍剩 ${share * 100}%`)
    if (log.seconds >= next - 1e-6) {
      const now = performance.now()
      log.samples.push({ at: next, fps: Math.round(frames * 10000 / (now - wallClock)) / 10, enemies: alive(defense.enemies),
        garrison: guards, relief: alive(defense.reinforcements), entered, townShots })
      frames = 0; wallClock = now; next += sampleSeconds
    }
    return result
  }
}

const browser = await keepFocus(() => chromium.launch({ executablePath: chromePath, headless: false, args: ['--mute-audio'] }))

async function runOne(run) {
  // A fresh context per run: empty storage, so no earlier save is resumed.
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } }), page = await keepFocus(() => context.newPage()), errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('favicon')) errors.push(message.text()) })
  const startedAt = new Date().toISOString()
  let timeline = { events: {}, samples: [] }
  try {
    await page.goto(`http://${host}/`, { waitUntil: 'load' })
    await page.evaluate(saveFullSiegeCareer)
    await page.goto(`http://${host}/${query ? `?${query}` : ''}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__townScene?.scene?.defense?.deployment && !document.getElementById('career-town-loading')
      && window.__townScene.scene.defense.phase === 'PREPARING', undefined, { timeout: loadTimeoutMs, polling: 500 })
    await page.keyboard.press('KeyH')
    await page.waitForFunction(() => window.__townScene.scene.defense.phase === 'ATTACKING'
      && window.__townScene.scene.defense.attackersReady, undefined, { timeout: loadTimeoutMs, polling: 100 })
    await page.evaluate(recordTimeline, sampleSeconds)
    const deadline = Date.now() + runTimeoutMs
    for (let printed = 0; ;) {
      await page.waitForTimeout(1000)
      timeline = await page.evaluate(() => ({ events: window.__siegeTimeline.events, samples: window.__siegeTimeline.samples }))
      for (; printed < timeline.samples.length; printed++) console.log(`run ${run}`, JSON.stringify(timeline.samples[printed]))
      if (timeline.samples.at(-1)?.at >= until) break
      if (Date.now() > deadline) throw new Error(`戰鬥未在 ${runTimeoutMs}ms 內到達 ${until} 遊戲秒`)
    }
    timeline.samples = timeline.samples.filter(sample => sample.at <= until)
    timeline.events = Object.fromEntries(Object.entries(timeline.events).filter(([, at]) => at <= until))
    return { run, startedAt, ok: errors.length === 0, errors, ...timeline }
  } catch (error) {
    return { run, startedAt, ok: false, errors: [...errors, error.message], ...timeline }
  } finally {
    await context.close().catch(() => {})
  }
}

const results = []
try {
  for (let run = 1; run <= runs; run++) {
    const result = await runOne(run)
    results.push(result)
    console.log(`run ${run}: ${result.ok ? 'ok' : `FAILED | ${result.errors.slice(0, 2).join(' ; ')}`}`)
    console.log(JSON.stringify(result.events))
    // Written after every run, so stopping early keeps the finished ones.
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, JSON.stringify({ tag, commit, host, until, query, results }, null, 2))
  }
} finally {
  await browser.close()
}
console.log(out)
if (results.some(result => !result.ok)) process.exitCode = 1
