/**
 * Web Worker entry for single-player four-gate siege simulation.
 * Installs a minimal headless DOM + no-op WebGL shim so the existing TownScene
 * runs unmodified as co-op host (seat 0) while the main page draws as guest (seat 1).
 */

type WorkerGlobal = typeof globalThis & Record<string, unknown>
const g = self as unknown as WorkerGlobal

const noopProxy: unknown = (() => {
  const fn = function () {}
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => key === 'then' ? undefined
      : key === Symbol.toPrimitive ? () => 0
      : key === Symbol.iterator ? function* () {}
      : key === 'length' ? 0 : proxy,
    set: () => true,
    apply: () => proxy,
    construct: () => proxy as object,
    has: () => true,
  })
  return proxy
})()

class StubElement extends EventTarget {
  tagName: string
  nodeName: string
  nodeType = 1
  children: StubElement[] = []
  parentNode: StubElement | null = null
  attrs = new Map<string, string>()
  dataset: Record<string, string> = {}
  className = ''
  id = ''
  value = ''
  hidden = false
  private _text = ''
  private _html = ''
  private found = new Map<string, StubElement>()
  style: Record<string, unknown>
  classList: {
    add(...names: string[]): void
    remove(...names: string[]): void
    contains(name: string): boolean
    toggle(name: string, force?: boolean): boolean
    replace(): void
  }
  offsetWidth = 1280
  clientWidth = 1280
  offsetHeight = 720
  clientHeight = 720
  scrollTop = 0
  width = 0
  height = 0
  complete = false

  constructor(tag = 'div') {
    super()
    this.tagName = tag.toUpperCase()
    this.nodeName = this.tagName
    this.style = new Proxy<Record<string, unknown>>({}, {
      get: (t, k) => k === 'setProperty' ? (a: string, b: unknown) => { t[a] = b }
        : k === 'removeProperty' ? (a: string) => { delete t[a] }
        : k === 'getPropertyValue' ? (a: string) => t[a] ?? ''
        : typeof k === 'string' ? t[k] ?? '' : '',
    })
    const cls = new Set<string>()
    this.classList = {
      add: (...a) => { a.forEach(x => cls.add(x)) },
      remove: (...a) => { a.forEach(x => cls.delete(x)) },
      contains: x => cls.has(x),
      toggle: (x, on = !cls.has(x)) => { if (on) cls.add(x); else cls.delete(x); return on },
      replace() {},
    }
  }

  get childNodes() { return this.children }
  get firstChild() { return this.children[0] ?? null }
  get lastChild() { return this.children[this.children.length - 1] ?? null }
  get firstElementChild() { return this.firstChild }
  get lastElementChild() { return this.lastChild }
  get childElementCount() { return this.children.length }
  get parentElement() { return this.parentNode }
  get isConnected() { let n: StubElement | null = this; while (n.parentNode) n = n.parentNode; return n === rootEl }
  get ownerDocument() { return g.document }
  get nextSibling() { return null }
  get previousSibling() { return null }
  get nextElementSibling() { return null }
  get options() { return this.children }
  get textContent() { return this._text }
  set textContent(v: string | null) { this.children.length = 0; this._text = String(v ?? '') }
  get innerText() { return this._text }
  set innerText(v: string) { this._text = String(v) }
  get innerHTML() { return this._html }
  set innerHTML(v: string) { this.children.length = 0; this.found.clear(); this._html = v }

  appendChild(c: StubElement): StubElement {
    if (c instanceof StubElement) { c.remove(); c.parentNode = this }
    this.children.push(c)
    return c
  }
  append(...c: StubElement[]) { c.forEach(x => this.appendChild(x)) }
  prepend(...c: StubElement[]) { this.append(...c) }
  insertBefore(c: StubElement) { return this.appendChild(c) }
  insertAdjacentElement(_pos: string, c: StubElement) { return c }
  insertAdjacentHTML() {}
  before() {}
  after() {}
  replaceWith() { this.remove() }
  replaceChildren(...c: StubElement[]) { this.children.length = 0; this.append(...c) }
  removeChild(c: StubElement) {
    const i = this.children.indexOf(c)
    if (i >= 0) this.children.splice(i, 1)
    if (c) c.parentNode = null
    return c
  }
  remove() { this.parentNode?.removeChild(this) }
  contains(x: unknown): boolean { return x === this || this.children.some(c => c instanceof StubElement && c.contains(x)) }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)) }
  getAttribute(k: string) { return this.attrs.get(k) ?? null }
  removeAttribute(k: string) { this.attrs.delete(k) }
  hasAttribute(k: string) { return this.attrs.has(k) }
  toggleAttribute() {}
  querySelector(s: string) {
    let e = this.found.get(s)
    if (!e) { e = new StubElement(); this.found.set(s, e) }
    return e
  }
  querySelectorAll() { return [] }
  closest() { return null }
  matches() { return false }
  getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720 } }
  focus() {}
  blur() {}
  click() {}
  select() {}
  scrollIntoView() {}
  scrollTo() {}
  showModal() {}
  close() {}
  play() { return Promise.resolve() }
  pause() {}
  load() {}
  cloneNode() { return new StubElement(this.tagName) }
  getRootNode() { return g.document }
  requestPointerLock() { return Promise.resolve() }
  animate() { return noopProxy }
  setPointerCapture() {}
  releasePointerCapture() {}
  attachShadow() { return new StubElement() }
  canPlayType() { return '' }
}

class StubImage extends StubElement {
  private _src = ''
  naturalWidth = 4
  naturalHeight = 4
  onload?: ((this: StubImage, ev: Event) => void) | null

  constructor() {
    super('img')
    this.width = 4
    this.height = 4
    this.complete = true
  }
  get src() { return this._src }
  set src(v: string) {
    this._src = v
    setTimeout(() => {
      this.complete = true
      const ev = new Event('load')
      this.onload?.call(this, ev)
      this.dispatchEvent(ev)
    })
  }
  decode() { return Promise.resolve() }
}

const QUIET_GL_CALLS = [
  'bufferData', 'bufferSubData', 'texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D',
  'texStorage2D', 'texStorage3D', 'compressedTexImage2D', 'compressedTexSubImage2D',
  'compressedTexImage3D', 'compressedTexSubImage3D', 'generateMipmap', 'drawArrays',
  'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements',
  'copyTexSubImage2D', 'readPixels', 'blitFramebuffer',
]

function createStubCanvas(): OffscreenCanvas {
  const c = new OffscreenCanvas(16, 16) as OffscreenCanvas & Record<string, unknown>
  const e = new StubElement('canvas') as StubElement & Record<string, unknown>
  const get = c.getContext.bind(c)
  for (const k of [...Object.getOwnPropertyNames(StubElement.prototype), ...Object.keys(e)]) {
    if (k in c || k === 'constructor') continue
    try {
      const val = e[k]
      Object.defineProperty(c, k, { configurable: true, writable: true, value: typeof val === 'function' ? val.bind(e) : val })
    } catch { /* non-configurable canvas properties */ }
  }
  ;(c as unknown as Record<string, unknown>).getContext = (kind: string, options?: unknown) => {
    const ctx = get(kind as OffscreenRenderingContextId, options as Record<string, unknown>) as Record<string, unknown> | null
    if (ctx && kind.startsWith('webgl')) {
      for (const name of QUIET_GL_CALLS) if (name in ctx) ctx[name] = () => {}
    }
    return ctx
  }
  c.toDataURL = () => 'data:image/png;base64,'
  c.toBlob = (cb: (blob: Blob) => void) => cb(new Blob())
  c.requestPointerLock = () => Promise.resolve()
  return c
}

function createStubNode(tag: string): unknown {
  const lower = tag.toLowerCase()
  return lower === 'canvas' ? createStubCanvas() : lower === 'img' ? new StubImage() : new StubElement(lower)
}

class WorkerMemoryStorage implements Storage {
  private readonly map: Map<string, string>
  constructor(entries: Record<string, string>) {
    this.map = new Map(Object.entries(entries))
  }
  get length(): number { return this.map.size }
  getItem(key: string): string | null { return this.map.get(key) ?? null }
  setItem(key: string, value: string): void { this.map.set(key, String(value)) }
  removeItem(key: string): void { this.map.delete(key) }
  key(index: number): string | null { return [...this.map.keys()][index] ?? null }
  clear(): void { this.map.clear() }
}

const rootEl = new StubElement('html')
const bodyEl = new StubElement('body')
const headEl = new StubElement('head')
rootEl.append(headEl, bodyEl)

class StubDocument extends StubElement {
  body = bodyEl
  head = headEl
  documentElement = rootEl
  visibilityState = 'visible'
  override hidden = false
  pointerLockElement: unknown = null
  fullscreenElement: unknown = null
  activeElement = bodyEl
  readyState = 'complete'
  private ids = new Map<string, StubElement>()
  fonts = { load: () => Promise.resolve([]), ready: Promise.resolve(), add() {} }

  constructor() { super('#document') }
  createElement(t: string) { return createStubNode(t) }
  createElementNS(_ns: string, t: string) { return createStubNode(t) }
  createTextNode(t: string) { const e = new StubElement('#text'); e.textContent = t; return e }
  createDocumentFragment() { return new StubElement('#fragment') }
  createRange() { return noopProxy }
  getElementById(id: string): StubElement | null {
    const find = (node: StubElement): StubElement | null => {
      if (node.id === id) return node
      for (const child of node.children) {
        if (child instanceof StubElement) {
          const hit = find(child)
          if (hit) return hit
        }
      }
      return null
    }
    return find(rootEl)
  }
  override querySelector(s: string) {
    let e = this.ids.get(s)
    if (!e) { e = new StubElement(); this.ids.set(s, e) }
    return e
  }
  exitPointerLock() {}
  hasFocus() { return true }
  elementFromPoint() { return null }
  getElementsByTagName() { return [] }
}

const REQUIRED_IDS = [
  'aim-reticle', 'arrow-count', 'arrow-count-box', 'canvas-container', 'character-modal', 'charge-ring',
  'combat-equipment-hud', 'controls-hint', 'crosshair', 'damage-container', 'death-banner', 'enemy-hp-bar',
  'enemy-hp-fill', 'enemy-hud', 'enemy-name', 'equipment-panel-items', 'equipment-panel-skills',
  'equipment-panel-squad', 'equipment-panel-town', 'equipment-tab-items', 'equipment-tab-skills',
  'equipment-tab-squad', 'equipment-tab-town', 'equipment-title', 'hp-fill', 'hud', 'inventory-list',
  'levelup-toast', 'lock-overlay', 'lock-overlay-prompt', 'lock-overlay-settings', 'lock-overlay-sub',
  'mount-armor', 'mount-hp-fill', 'mount-hud', 'mount-name', 'pickup-feedback', 'pickup-prompt',
  'quiver-hud', 'reticle-dot', 'save-notify', 'shield-fill', 'shield-hud', 'shield-value',
  'skill-list', 'spectator-badge', 'squad-list', 'stam-fill', 'town-equipment-list', 'vital-bars',
]
for (const id of REQUIRED_IDS) {
  const e = new StubElement()
  e.id = id
  bodyEl.append(e)
}

const putGlobal = (key: string, value: unknown): void => {
  Object.defineProperty(g, key, { configurable: true, writable: true, value })
}

putGlobal('window', g)
putGlobal('document', new StubDocument())
putGlobal('HTMLElement', StubElement)
putGlobal('Element', StubElement)
putGlobal('Node', StubElement)
putGlobal('HTMLImageElement', StubImage)
putGlobal('Image', StubImage)
putGlobal('HTMLCanvasElement', class {})
putGlobal('HTMLVideoElement', class {})
for (const k of ['HTMLInputElement', 'HTMLSelectElement', 'HTMLButtonElement', 'HTMLTextAreaElement', 'HTMLDivElement', 'HTMLAudioElement', 'HTMLDialogElement', 'SVGElement']) {
  putGlobal(k, class {})
}
putGlobal('Audio', class extends StubElement { constructor() { super('audio') } })
putGlobal('AudioContext', noopProxy)
putGlobal('webkitAudioContext', noopProxy)
putGlobal('OfflineAudioContext', noopProxy)
putGlobal('innerWidth', 1280)
putGlobal('innerHeight', 720)
putGlobal('devicePixelRatio', 1)
putGlobal('screen', { width: 1280, height: 720 })
putGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} }))
putGlobal('getComputedStyle', () => new StubElement().style)
putGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
putGlobal('MutationObserver', g.ResizeObserver)
putGlobal('IntersectionObserver', g.ResizeObserver)
putGlobal('alert', () => {})
putGlobal('confirm', () => true)
putGlobal('scrollTo', () => {})

const tinyBitmapCanvas = new OffscreenCanvas(1, 1)
tinyBitmapCanvas.getContext('2d')
putGlobal('createImageBitmap', async () => tinyBitmapCanvas.transferToImageBitmap())

type FrameListener = (frame: string | Uint8Array) => void
const frameListeners = new Set<FrameListener>()
const workerLink = { role: 'host' as const, status: 'connected' as const, address: 'worker', port: 0, error: null, seat: 0, peers: [1] }

const postToPage = self.postMessage.bind(self) as (message: unknown, transfer?: Transferable[]) => void

putGlobal('sagaburstCoop', {
  status: async () => workerLink,
  host: async () => workerLink,
  join: async () => workerLink,
  leave: async () => {},
  onState: () => () => {},
  onMessage: (fn: FrameListener) => { frameListeners.add(fn); return () => frameListeners.delete(fn) },
  post(message: unknown) { postToPage({ message }) },
  send(frame: string | Uint8Array) {
    if (typeof frame === 'string') {
      postToPage({ frame: `0${frame.slice(1)}` })
    } else {
      frame[0] = 0
      postToPage({ frame }, [frame.buffer])
    }
  },
})

async function bootWorkerTown(local: Record<string, string>, session: Record<string, string>): Promise<void> {
  putGlobal('localStorage', new WorkerMemoryStorage(local))
  putGlobal('sessionStorage', new WorkerMemoryStorage(session))
  const { setSkipKtx2Textures } = await import('../../world/RuntimeGltfLoader')
  setSkipKtx2Textures(true)
  const { HumanoidAssetRegistry } = await import('../../world/HumanoidAssetRegistry')
  HumanoidAssetRegistry.undrawn = true
  const { coopSession } = await import('../../coop/CoopLink')
  await coopSession().init()
  const { CareerProfileStore } = await import('../../career/CareerProfileStore')
  const { TownScene } = await import('../TownScene')
  const profile = new CareerProfileStore().loadChecked().profile
  if (!profile) throw new Error('Worker 找不到可載入的生涯存檔')
  const box = new StubElement('div')
  bodyEl.append(box)
  const noop = (): void => {}
  const scene = await TownScene.create(box as unknown as HTMLElement, profile, noop, noop, noop, text => {
    self.postMessage({ progress: text })
  })
  const internal = scene as unknown as { renderer: { render(): void }; renderScene(): void }
  internal.renderer.render = noop
  internal.renderScene = noop
  scene.start()
  scene.startCommandRelay()
  self.postMessage({ started: true })
}

self.onmessage = (event: MessageEvent) => {
  const data = event.data as { frame?: string | Uint8Array; start?: { local: Record<string, string>; session: Record<string, string> } }
  if (data.frame !== undefined) {
    for (const fn of frameListeners) fn(data.frame)
    return
  }
  if (data.start) {
    void bootWorkerTown(data.start.local, data.start.session).catch(error => {
      self.postMessage({ error: error instanceof Error ? error.stack ?? error.message : String(error) })
    })
  }
}

self.addEventListener('unhandledrejection', event => {
  self.postMessage({ error: String(event.reason?.stack ?? event.reason) })
})
self.addEventListener('error', event => {
  self.postMessage({ error: `${event.message} (${event.filename}:${event.lineno})` })
})
self.postMessage({ ready: true })
