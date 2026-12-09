const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { HEAVY_LEAF_MS, HEAVY_LEAVES, MAX_CASE_MS, leafBudgetMs, validateReports } = require('./budget.cjs')

const root = resolve(__dirname, '../..')

function leaf(key) {
  const split = key.indexOf('\0')
  return { file: key.slice(0, split), name: key.slice(split + 1) }
}

test('named four-gate leaves use 250ms and every other leaf stays at 100ms', () => {
  assert.equal(leafBudgetMs({ file: 'tests/other.test.ts', name: 'suite > fast case' }), MAX_CASE_MS)
  assert.equal(HEAVY_LEAF_MS, 250)
  for (const key of HEAVY_LEAVES) {
    const item = leaf(key)
    const title = item.name.slice(item.name.lastIndexOf(' > ') + 3)
    const source = readFileSync(resolve(root, item.file), 'utf8')
    assert.equal(source.includes(title) || source.includes(title.replaceAll("'", "\\'")), true, title)
    assert.equal(leafBudgetMs(item), HEAVY_LEAF_MS)
  }
})

test('validation keeps the named ceiling and still fails a default leaf over 100ms', () => {
  const heavy = leaf([...HEAVY_LEAVES][0])
  const passed = cases => validateReports([{
    runner: 'vitest', complete: true, errors: [],
    cases: cases.map((item, index) => ({ id: String(index), state: 'passed', ...item })),
  }], { runners: ['vitest'] })
  assert.equal(passed([{ ...heavy, ms: 200 }]).count, 1)
  assert.throws(() => passed([{ ...heavy, ms: HEAVY_LEAF_MS + 1 }]), /250ms/)
  assert.throws(() => passed([{ file: 'tests/other.test.ts', name: 'suite > fast case', ms: 101 }]), /100ms/)
})
