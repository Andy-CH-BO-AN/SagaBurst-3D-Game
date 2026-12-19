const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { assetPath } = require('../../electron/asset-path.cjs')
const root = path.resolve('dist-desktop')

test('serves entry and nested asset URLs with queries from the bundle', () => {
  assert.equal(assetPath(root, 'sagaburst://game/'), path.join(root, 'index.html'))
  assert.equal(assetPath(root, 'sagaburst://game/models/horse.glb?v=1'), path.join(root, 'models/horse.glb'))
})
test('rejects an external protocol', () => assert.equal(assetPath(root, 'https://game/index.html'), null))
test('rejects encoded POSIX and Windows traversal out of the bundle', () => {
  assert.equal(assetPath(root, 'sagaburst://game/%2e%2e%2fpackage.json'), null)
  assert.equal(assetPath(root, 'sagaburst://game/%2e%2e%5cpackage.json'), null)
})
