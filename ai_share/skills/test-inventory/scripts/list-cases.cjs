#!/usr/bin/env node
// Lists every Vitest leaf per file with its duration, from a Vitest JSON report.
// Usage: npx vitest run --reporter=json --outputFile=output/inventory/vitest.json
//        node ai_share/skills/test-inventory/scripts/list-cases.cjs output/inventory/vitest.json [--min-ms N]
const fs = require('node:fs')
const path = require('node:path')

const [reportPath, ...rest] = process.argv.slice(2)
if (!reportPath) {
  console.error('usage: list-cases.cjs <vitest-json-report> [--min-ms N]')
  process.exit(2)
}
const minIndex = rest.indexOf('--min-ms')
const minMs = minIndex >= 0 ? Number(rest[minIndex + 1]) : 0
const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
const root = process.cwd()
const files = report.testResults
  .map(result => ({ file: path.relative(root, result.name), cases: result.assertionResults }))
  .sort((a, b) => b.cases.length - a.cases.length || a.file.localeCompare(b.file))

console.log(`# ${report.numTotalTests} Vitest cases in ${files.length} files (failed: ${report.numFailedTests})`)
for (const { file, cases } of files) {
  const shown = cases.filter(item => (item.duration ?? 0) >= minMs)
  if (!shown.length) continue
  console.log(`## ${cases.length} ${file}`)
  for (const item of shown) console.log(`- [${Math.round(item.duration ?? 0)}ms] ${item.title}`)
}
