#!/usr/bin/env node
// Applies TypeScript's own "delete unused" code fixes to test files after cases are removed,
// repeating until no unused import or declaration remains. Only files under tests/ are written.
// Review the diff afterwards: the fix removes declarations, not just imports.
// Usage: node ai_share/skills/test-inventory/scripts/fix-unused.cjs <test files...>
const fs = require('node:fs')
const path = require('node:path')
const root = process.cwd()
const ts = require(require.resolve('typescript', { paths: [root] }))

const config = ts.readConfigFile(path.join(root, 'tsconfig.test.json'), ts.sys.readFile)
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
const versions = new Map(), contents = new Map()
const read = file => contents.has(file) ? contents.get(file) : fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined
const service = ts.createLanguageService({
  getScriptFileNames: () => parsed.fileNames,
  getScriptVersion: file => String(versions.get(file) ?? 0),
  getScriptSnapshot: file => { const text = read(file); return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text) },
  getCurrentDirectory: () => root,
  getCompilationSettings: () => parsed.options,
  getDefaultLibFileName: options => ts.getDefaultLibFilePath(options),
  fileExists: ts.sys.fileExists, readFile: ts.sys.readFile, readDirectory: ts.sys.readDirectory,
  directoryExists: ts.sys.directoryExists, getDirectories: ts.sys.getDirectories,
})
const UNUSED = new Set([6133, 6192, 6196, 6198])
const targets = process.argv.slice(2).map(file => path.resolve(root, file))

for (let round = 0; round < 10; round++) {
  let changed = false
  for (const file of targets) {
    if (!service.getSemanticDiagnostics(file).some(diagnostic => UNUSED.has(diagnostic.code))) continue
    for (const fixId of ['unusedIdentifier_deleteImports', 'unusedIdentifier_delete']) {
      for (const change of service.getCombinedCodeFix({ type: 'file', fileName: file }, fixId, {}, {}).changes) {
        let text = read(change.fileName)
        for (const edit of [...change.textChanges].sort((a, b) => b.span.start - a.span.start)) {
          text = text.slice(0, edit.span.start) + edit.newText + text.slice(edit.span.start + edit.span.length)
        }
        contents.set(change.fileName, text)
        versions.set(change.fileName, (versions.get(change.fileName) ?? 0) + 1)
        changed = true
      }
    }
  }
  if (!changed) break
}
for (const [file, text] of contents) {
  if (!path.relative(root, file).startsWith('tests' + path.sep)) { console.error(`skipped non-test file ${file}`); continue }
  fs.writeFileSync(file, text)
  console.log(`fixed ${path.relative(root, file)}`)
}
