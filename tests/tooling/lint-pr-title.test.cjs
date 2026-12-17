const { test } = require('node:test')
const assert = require('node:assert/strict')
const { isConventionalPrTitle, lintPrTitle, SKILL } = require('../../.github/scripts/lint-pr-title.cjs')

test('pull request titles must be TYPE: summary from git-change-conventions', () => {
  for (const type of ['FEATURE', 'FIX', 'REFACTOR', 'DOCS', 'TEST', 'STYLE', 'PERF', 'CHORE', 'CI']) {
    assert.equal(isConventionalPrTitle(`${type}: keep the gate`), true, type)
  }
  assert.equal(isConventionalPrTitle('  FIX: trim surrounding space  '), true)
  assert.equal(isConventionalPrTitle('PERF: budget navigation searches by time'), true)
  for (const title of ['feat: add a gate', 'FEAT: add a gate', 'fix(worker): take the blow', 'FIX:', 'FIX: ', 'FEATURE:foo', '', 'Fix: mixed case']) {
    assert.equal(isConventionalPrTitle(title), false, title)
  }

  const bad = lintPrTitle('fix(worker): take the blow', 'pull_request')
  assert.equal(bad.ok, false)
  assert.match(bad.stderr, new RegExp(SKILL.replace(/[/.]/g, '\\$&')))
  assert.match(bad.stderr, /fix\(worker\): take the blow/)

  const good = lintPrTitle('FIX: keep waiting path requests', 'pull_request')
  assert.equal(good.ok, true)
  assert.match(good.stdout, /matches git-change-conventions/)

  const push = lintPrTitle('feat: not a pull request', 'push')
  assert.equal(push.ok, true)
  assert.match(push.stdout, /No pull request title/)
})
