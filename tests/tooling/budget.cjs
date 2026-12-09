const { readFileSync } = require('node:fs')

// Full logic test suite limit across Vitest + Node runner.
const MAX_LOGIC_CASES = 600
const MAX_CASE_MS = 100

// Full four-gate deployment and attacking-profile saves are about 39–67ms on a
// quiet machine. The same leaves have reached 100–142ms on the logic gate with
// every assertion still passing: that runner is slower and noisy, about 2–2.6×
// the quiet timing. beforeAll is excluded from the leaf (see
// vitest-budget-reporter), so moving the work there would hide the cost.
// These names keep a 250ms ceiling. Every other leaf stays at MAX_CASE_MS.
const HEAVY_LEAF_MS = 250
const HEAVY_LEAVES = new Set([
  'tests/missions/TownSiegePolicy.test.ts\0Siege deployment and shared rule ownership > deploys and releases the same wall and ground identities reserved by the mission board',
  'tests/persistence/CareerMissionCheckpoint.test.ts\0CareerMissionCheckpoint > acknowledges fresh native deployment with the actual HR service resident without cancelling the mission',
  'tests/persistence/CareerMissionCheckpoint.test.ts\0CareerMissionCheckpoint > HUD source counts a gate\'s ground defenders by their original gate and reports their deaths',
  'tests/persistence/CareerMissionCheckpoint.test.ts\0CareerMissionCheckpoint > writes the latest Four-gate death snapshot on manual save and preserves the earlier save during regular frames',
  'tests/persistence/CareerMissionCheckpoint.test.ts\0CareerMissionCheckpoint > does not carry prior Town soldier, civilian, or merchant deaths into a fresh four-gate entry while preserving mid-mission reload deaths',
  'tests/persistence/TownSiegeRosterPersistence.test.ts\0siege checkpoint ownership > validates a deadline victory reason against the actual living defense',
  'tests/persistence/TownSiegeRosterPersistence.test.ts\0siege checkpoint ownership > keeps each gate reserve phase and arrival across a save and refuses the previous enemy roster without rewriting it',
  'tests/persistence/CareerMissionSettlement.test.ts\0Town mission settlement transactions > leaves Commander V storage and runtime untouched when the home return save fails',
  'tests/persistence/CareerMissionSettlement.test.ts\0Town mission settlement transactions > atomically captures Commander V final casualties and grants defense merit and Tier 5 completion once after retry',
])

function leafBudgetMs(item) {
  return HEAVY_LEAVES.has(`${item.file}\0${item.name}`) ? HEAVY_LEAF_MS : MAX_CASE_MS
}

function validateReports(reports, { runId, runners = ['vitest', 'node'], maxCases = MAX_LOGIC_CASES } = {}) {
  const errors = []
  if (!Array.isArray(reports)) throw new Error('Missing test reports')
  for (const runner of runners) {
    if (reports.filter(report => report?.runner === runner).length !== 1) errors.push(`Missing or duplicate ${runner} report`)
  }
  let count = 0
  for (const report of reports) {
    if (!report || !runners.includes(report.runner)) { errors.push('Unexpected runner report'); continue }
    if (runId && report.runId !== runId) errors.push(`${report.runner}: stale report`)
    if (report.complete !== true || report.errors?.length || !Array.isArray(report.cases) || !report.cases.length) {
      errors.push(`${report.runner}: empty, incomplete or failed collection/run`)
    }
    errors.push(...(report.errors ?? []).map(message => `${report.runner}: ${message}`))
    const identities = new Set()
    for (const item of report.cases ?? []) {
      count++
      const identity = `${item.file} > ${item.name}`
      if (!item.file || !item.name || identities.has(item.id ?? identity)) errors.push(`${report.runner}: missing/duplicate case identity: ${identity}`)
      identities.add(item.id ?? identity)
      if (item.state !== 'passed') errors.push(`${identity}: ${item.state}`)
      if (!Number.isFinite(item.ms) || item.ms < 0) errors.push(`${identity}: missing duration`)
      else if (item.ms > leafBudgetMs(item)) errors.push(`${identity}: ${item.ms.toFixed(3)}ms > ${leafBudgetMs(item)}ms (hooks and cleanup included)`)
      if (item.retry || item.repeats || item.mode === 'only') errors.push(`${identity}: retry, repeat or focused case is prohibited`)
    }
  }
  if (count === 0 || count > maxCases) errors.push(`Logic case count ${count}; required 1–${maxCases}`)
  if (errors.length) throw new Error(errors.join('\n'))
  return { count, maxMs: Math.max(...reports.flatMap(report => report.cases.map(item => item.ms))) }
}

function readReport(file, runId) {
  const report = JSON.parse(readFileSync(file, 'utf8'))
  if (report.runId !== runId) throw new Error(`Stale report: ${file}`)
  return report
}

module.exports = { MAX_LOGIC_CASES, MAX_CASE_MS, HEAVY_LEAF_MS, HEAVY_LEAVES, leafBudgetMs, validateReports, readReport }
