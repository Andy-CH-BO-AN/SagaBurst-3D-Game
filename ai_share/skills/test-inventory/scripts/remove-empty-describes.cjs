#!/usr/bin/env node
// Removes describe() blocks that no longer register any it/test (Vitest fails an empty suite).
// Prints the files that are left without any test case: delete those files with git rm.
// Usage: node ai_share/skills/test-inventory/scripts/remove-empty-describes.cjs <test files...>
const fs = require('node:fs')
const ts = require(require.resolve('typescript', { paths: [process.cwd()] }))

function calleeName(call) {
  let callee = call.expression
  while (ts.isPropertyAccessExpression(callee) || ts.isCallExpression(callee)) callee = callee.expression
  return ts.isIdentifier(callee) ? callee.text : ''
}
function registersTest(node) {
  let found = false
  const visit = child => {
    if (found) return
    if (ts.isCallExpression(child) && ['it', 'test'].includes(calleeName(child))) found = true
    else ts.forEachChild(child, visit)
  }
  visit(node)
  return found
}

for (const file of process.argv.slice(2)) {
  for (;;) {
    const source = fs.readFileSync(file, 'utf8')
    const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    let empty
    const visit = node => {
      if (empty) return
      if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
          calleeName(node.expression) === 'describe' && !registersTest(node)) { empty = node; return }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
    if (!empty) {
      if (!registersTest(sourceFile)) console.log(`NO TESTS LEFT ${file}`)
      break
    }
    fs.writeFileSync(file, (source.slice(0, empty.getFullStart()) + source.slice(empty.getEnd())).replace(/\n{3,}/g, '\n\n'))
    console.log(`removed empty describe in ${file}`)
  }
}
