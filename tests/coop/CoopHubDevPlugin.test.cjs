const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { COOP_HUB_ENDPOINT, coopHubDevPlugin } = require('../../electron/coop-hub-dev.cjs')

/** The dev server's middleware stack, reduced to the one route the plugin registers. */
function serve(plugin) {
  let handler = null
  plugin.configureServer({ config: { server: { port: 5173 } }, httpServer: null, middlewares: { use: (path, fn) => { assert.equal(path, COOP_HUB_ENDPOINT); handler = fn } } })
  return body => new Promise(resolve => {
    const request = Object.assign(new EventEmitter(), { method: 'POST' })
    const response = { statusCode: 200, setHeader() {}, end: text => resolve({ status: response.statusCode, json: JSON.parse(text) }) }
    void handler(request, response)
    request.emit('data', JSON.stringify(body)); request.emit('end')
  })
}

test('opens the hub once with the host room, and joins a hub that already owns the port', async () => {
  const calls = []
  const plugin = coopHubDevPlugin({ start: (port, _log, options) => { calls.push(options.room()); return Promise.resolve({ close: async () => {} }) } })
  const post = serve(plugin)
  const [first, second] = await Promise.all([post({ name: 'Tent', faction: 'roman' }), post({ name: 'Tent' })])
  assert.equal(calls.length, 1)
  assert.equal(first.status, 200)
  assert.equal(second.json.pagePort, 5173)

  const busy = serve(coopHubDevPlugin({ start: () => Promise.reject(Object.assign(new Error('in use'), { code: 'EADDRINUSE' })) }))
  assert.deepEqual((await busy({})).json.external, true)
  // Any other failure is reported, and the next click tries again.
  let attempts = 0
  const broken = serve(coopHubDevPlugin({ start: () => { attempts++; return Promise.reject(new Error('denied')) } }))
  assert.equal((await broken({})).status, 500)
  await broken({})
  assert.equal(attempts, 2)
})
