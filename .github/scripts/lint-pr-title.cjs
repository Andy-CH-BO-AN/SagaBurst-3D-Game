'use strict'
// Pull request text must follow git-change-conventions: a `<TYPE>: <summary>` title, and a
// description that has the five section headings. Push and workflow_dispatch have no pull
// request, so this check passes there.
const PR_TITLE = /^(FEATURE|FIX|REFACTOR|DOCS|TEST|STYLE|PERF|CHORE|CI):\s+\S/
const SKILL = 'ai_share/skills/git-change-conventions/SKILL.md'
const SECTIONS = [
  { label: '摘要 (Summary)', words: ['摘要', 'Summary'] },
  { label: '原因 (Why)', words: ['原因', 'Why'] },
  { label: '變更內容 (What Changed)', words: ['變更內容', 'What Changed'] },
  { label: '驗證方式 (Validation / How to Test)', words: ['驗證方式', 'Validation', 'How to Test'] },
  { label: '刻意未包含內容 (Intentionally Omitted)', words: ['刻意未包含內容', '刻意未包含', 'Intentionally Omitted'] },
]
const HEADING_REST = /^(?:$|[（(:：/].*)/

/** True when `title` is `<TYPE>: <summary>` with a TYPE from git-change-conventions. */
function isConventionalPrTitle(title) {
  return PR_TITLE.test(String(title ?? '').trim())
}

/** Drop comments and fenced blocks so a quoted template is not a real heading. */
function visibleBody(body) {
  return String(body ?? '').replace(/<!--[\s\S]*?-->/g, '').replace(/```[\s\S]*?```/g, '')
}

/** Heading text after hashes, bullets and bold markers. */
function headingText(line) {
  return line.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/^\s*[-*+]\s+/, '').replace(/\*\*/g, '').trim()
}

/** True when a line is the section label, not a sentence that merely starts with the word. */
function isSectionHeading(line, words) {
  const text = headingText(line)
  return words.some(word => text.startsWith(word) && HEADING_REST.test(text.slice(word.length).trim()))
}

/** Labels of the five description sections that have no heading. */
function missingSections(body) {
  const lines = visibleBody(body).split(/\r?\n/)
  return SECTIONS.filter(section => !lines.some(line => isSectionHeading(line, section.words))).map(section => section.label)
}

function titleProblem(title) {
  return [
    'PR 標題不符合 git-change-conventions。請閱讀 ' + SKILL + ' 後改標題。',
    'Required: ' + PR_TITLE,
    'Got: ' + JSON.stringify(String(title ?? '').trim()),
    'Commit messages stay lowercase (`fix:`, `feat(scope):`). The pull request title uses FEATURE, FIX, REFACTOR, DOCS, TEST, STYLE, PERF, CHORE or CI.',
  ].join('\n')
}

function bodyProblem(missing) {
  return [
    'PR 內文不符合 git-change-conventions。請閱讀 ' + SKILL + ' 後補上這些段落：',
    ...missing.map(label => '  - ' + label),
  ].join('\n')
}

/** `{ ok, stdout, stderr }` for one event. A non-pull_request event has no text to check. */
function lintPrText(title, body, event) {
  if (event && event !== 'pull_request') return { ok: true, stdout: `No pull request text to check on ${event}.`, stderr: '' }
  const problems = []
  if (title === undefined) problems.push('PR_TITLE is not set. A pull request check must receive github.event.pull_request.title.')
  else if (!isConventionalPrTitle(title)) problems.push(titleProblem(title))
  if (body === undefined) problems.push('PR_BODY is not set. A pull request check must receive github.event.pull_request.body.')
  else {
    const missing = missingSections(body)
    if (missing.length) problems.push(bodyProblem(missing))
  }
  if (!problems.length) return { ok: true, stdout: 'Pull request title and description match git-change-conventions.', stderr: '' }
  return { ok: false, stdout: '', stderr: problems.join('\n\n') }
}

const SAMPLE_BODY = [
  '## 摘要 (Summary)',
  'The gate rejects a bad title.',
  '## 原因 (Why)',
  'Commit titles were copied onto pull requests.',
  '## 變更內容 (What Changed)',
  'A lint script.',
  '## 驗證方式 (Validation / How to Test)',
  'Run the script.',
  '## 刻意未包含內容 (Intentionally Omitted)',
  'Branch names.',
].join('\n')

/** Throws when the title rule, the five headings, or the failure message drifts. Not a logic-suite case. */
function assertExamples() {
  for (const type of ['FEATURE', 'FIX', 'REFACTOR', 'DOCS', 'TEST', 'STYLE', 'PERF', 'CHORE', 'CI']) {
    if (!isConventionalPrTitle(`${type}: keep the gate`)) throw new Error(`expected ${type} to pass`)
  }
  if (!isConventionalPrTitle('  FIX: trim surrounding space  ')) throw new Error('expected surrounding space to be ignored')
  for (const title of ['feat: add a gate', 'FEAT: add a gate', 'fix(worker): take the blow', 'FIX:', 'FIX: ', 'FEATURE:foo', '', 'Fix: mixed case']) {
    if (isConventionalPrTitle(title)) throw new Error(`expected reject: ${JSON.stringify(title)}`)
  }
  const badTitle = lintPrText('fix(worker): take the blow', SAMPLE_BODY, 'pull_request')
  if (badTitle.ok || !badTitle.stderr.includes(SKILL) || !badTitle.stderr.includes('fix(worker): take the blow')) throw new Error('failure message must name the skill and the title')
  const good = lintPrText('FIX: keep waiting path requests', SAMPLE_BODY, 'pull_request')
  if (!good.ok || !good.stdout.includes('match git-change-conventions')) throw new Error('a matching title and the five headings must pass')
  const english = lintPrText('FIX: keep the gate', ['## Summary', '## Why', '## What Changed', '## How to Test', '## Intentionally Omitted'].join('\n'), 'pull_request')
  if (!english.ok) throw new Error('English section headings must pass')
  const bold = lintPrText('FIX: keep the gate', SECTIONS.map(section => `**${section.label}**`).join('\n\n'), 'pull_request')
  if (!bold.ok) throw new Error('bold section labels must pass')
  const prose = lintPrText('FIX: keep the gate', 'Before: the town was empty.\n\nAfter: soldiers appear.', 'pull_request')
  if (prose.ok || !prose.stderr.includes('摘要 (Summary)') || !prose.stderr.includes('刻意未包含內容 (Intentionally Omitted)')) throw new Error('prose must list every missing section')
  const quoted = lintPrText('FIX: keep the gate', '```\n## 摘要 (Summary)\n## 原因 (Why)\n## 變更內容 (What Changed)\n## 驗證方式 (Validation / How to Test)\n## 刻意未包含內容 (Intentionally Omitted)\n```', 'pull_request')
  if (quoted.ok) throw new Error('headings inside a code fence must not count')
  const push = lintPrText('feat: not a pull request', 'Before: empty.', 'push')
  if (!push.ok || !push.stdout.includes('No pull request text')) throw new Error('push events have no pull request text')
}

function main() {
  try {
    assertExamples()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
    return
  }
  const result = lintPrText(process.env.PR_TITLE, process.env.PR_BODY, process.env.GITHUB_EVENT_NAME)
  if (result.stdout) console.log(result.stdout)
  if (result.stderr) console.error(result.stderr)
  if (!result.ok) process.exitCode = 1
}

if (require.main === module) main()

module.exports = { PR_TITLE, SECTIONS, isConventionalPrTitle, missingSections, lintPrText, SKILL }
