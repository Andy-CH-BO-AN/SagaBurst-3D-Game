#!/usr/bin/env node
// Deletes whole test cases by title from Vitest files.
// List file lines: "tests/path/File.test.ts :: <exact title or unique title prefix>"; "#" starts a comment.
// An it.each/test.each registration is matched by its template title (e.g. "offers the %s HR officer").
// Usage: node ai_share/skills/test-inventory/scripts/delete-cases.cjs <list-file>
const fs = require('node:fs')
const path = require('node:path')
const ts = require(require.resolve('typescript', { paths: [process.cwd()] }))

const listPath = process.argv[2]
if (!listPath) {
  console.error('usage: delete-cases.cjs <list-file>')
  process.exit(2)
}
const byFile = new Map()
for (const raw of fs.readFileSync(listPath, 'utf8').split('\n')) {
  const line = raw.trim()
  if (!line || line.startsWith('#')) continue
  const at = line.indexOf(' :: ')
  if (at < 0) throw new Error(`missing " :: " in: ${line}`)
  const file = line.slice(0, at), title = line.slice(at + 4)
  if (!byFile.has(file)) byFile.set(file, [])
  byFile.get(file).push(title)
}

function calleeName(call) {
  let callee = call.expression
  while (ts.isPropertyAccessExpression(callee) || ts.isCallExpression(callee)) callee = callee.expression
  return ts.isIdentifier(callee) ? callee.text : ''
}

let deleted = 0, unmatched = 0
for (const [file, titles] of byFile) {
  const fullPath = path.resolve(file)
  const source = fs.readFileSync(fullPath, 'utf8')
  const sourceFile = ts.createSourceFile(fullPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const cases = []
  const visit = node => {
    if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)) {
      const name = calleeName(node.expression)
      const title = node.expression.arguments[0]
      if ((name === 'it' || name === 'test') && title && (ts.isStringLiteral(title) || ts.isNoSubstitutionTemplateLiteral(title))) {
        cases.push({ title: title.text, start: node.getFullStart(), end: node.getEnd() })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  const ranges = []
  for (const title of titles) {
    const exact = cases.filter(item => item.title === title)
    const matches = exact.length === 1 ? exact : cases.filter(item => item.title.startsWith(title))
    if (matches.length !== 1) {
      console.error(`NO UNIQUE MATCH (${matches.length}) ${file} :: ${title}`)
      unmatched++
      continue
    }
    ranges.push(matches[0])
  }
  let output = source
  for (const range of ranges.sort((a, b) => b.start - a.start)) output = output.slice(0, range.start) + output.slice(range.end)
  fs.writeFileSync(fullPath, output.replace(/\n{3,}/g, '\n\n'))
  deleted += ranges.length
}
console.log(`deleted ${deleted}, unmatched ${unmatched}`)
process.exitCode = unmatched ? 1 : 0
