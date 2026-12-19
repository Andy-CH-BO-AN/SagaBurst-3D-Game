// Temporary diagnostic (draft PR only): launch the packaged app several times and report menu state.
import { _electron } from 'playwright'
import { mkdtemp } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
export async function diagnoseLaunches(packaged, runs = 8) {
  for (let run = 1; run <= runs; run++) {
    const userData = await mkdtemp(path.join(os.tmpdir(), 'sb-diag-'))
    const { ELECTRON_RUN_AS_NODE, ...env } = process.env
    const t0 = Date.now()
    const app = await _electron.launch({ executablePath: path.resolve(packaged), args: [`--user-data-dir=${userData}`], env, timeout: 60000 })
    const page = await app.firstWindow()
    const log = []
    page.on('console', m => log.push(`${m.type()}: ${m.text().slice(0, 200)}`))
    page.on('pageerror', e => log.push(`pageerror: ${e.message}`))
    let ok = true
    try { await page.locator('#main-menu-container').waitFor({ state: 'visible', timeout: 20000 }) } catch { ok = false }
    const state = await page.evaluate(() => {
      const m = document.querySelector('#main-menu-container')
      return { vis: document.visibilityState, focus: document.hasFocus(), vp: [innerWidth, innerHeight], menus: document.querySelectorAll('#main-menu-container').length,
        rect: m?.getBoundingClientRect().toJSON(), disp: m && getComputedStyle(m).display, cv: m?.checkVisibility?.(), raf: 0 }
    }).catch(e => String(e))
    const raf = await page.evaluate(() => new Promise(r => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 1000) requestAnimationFrame(f); else r(n) }; requestAnimationFrame(f); setTimeout(() => r(-n), 3000) })).catch(e => String(e))
    const utility = await page.locator('#main-menu-container').isVisible().catch(e => 'isVisible error: ' + e.message.split('\n')[0])
    const wins = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => ({ b: w.getBounds(), vis: w.isVisible(), min: w.isMinimized(), focused: w.isFocused(), pid: w.webContents.getOSProcessId() }))).catch(e => String(e))
    console.log(`[diag ${run}] ${ok ? 'OK' : 'TIMEOUT'} ${Date.now() - t0}ms state=${JSON.stringify(state)} raf1s=${raf} isVisibleNow=${utility} windows=${JSON.stringify(wins)}`)
    if (!ok) console.log(`[diag ${run}] console:\n  ${log.slice(-15).join('\n  ')}`)
    await app.close()
  }
}
