'use strict'
// Pull request titles must be `<TYPE>: <summary>` from git-change-conventions.
// Push and workflow_dispatch have no pull request title, so this check passes there.
const PR_TITLE = /^(FEATURE|FIX|REFACTOR|DOCS|TEST|STYLE|PERF|CHORE|CI):\s+\S/
const SKILL = 'ai_share/skills/git-change-conventions/SKILL.md'

/** True when `title` is `<TYPE>: <summary>` with a TYPE from git-change-conventions. */
function isConventionalPrTitle(title) {
  return PR_TITLE.test(String(title ?? '').trim())
}

/** `{ ok, stdout, stderr }` for one event. A non-pull_request event has no title to check. */
function lintPrTitle(title, event) {
  if (event && event !== 'pull_request') return { ok: true, stdout: `No pull request title to check on ${event}.`, stderr: '' }
  if (title === undefined) return { ok: false, stdout: '', stderr: 'PR_TITLE is not set. A pull request check must receive github.event.pull_request.title.' }
  const text = String(title).trim()
  if (isConventionalPrTitle(text)) return { ok: true, stdout: 'Pull request title matches git-change-conventions.', stderr: '' }
  return {
    ok: false,
    stdout: '',
    stderr: [
      'PR 標題不符合 git-change-conventions。請閱讀 ' + SKILL + ' 後改標題。',
      'Required: ' + PR_TITLE,
      'Got: ' + JSON.stringify(text),
      'Commit messages stay lowercase (`fix:`, `feat(scope):`). The pull request title uses FEATURE, FIX, REFACTOR, DOCS, TEST, STYLE, PERF, CHORE or CI.',
    ].join('\n'),
  }
}

function main() {
  const result = lintPrTitle(process.env.PR_TITLE, process.env.GITHUB_EVENT_NAME)
  if (result.stdout) console.log(result.stdout)
  if (result.stderr) console.error(result.stderr)
  if (!result.ok) process.exitCode = 1
}

if (require.main === module) main()

module.exports = { PR_TITLE, isConventionalPrTitle, lintPrTitle, SKILL }
