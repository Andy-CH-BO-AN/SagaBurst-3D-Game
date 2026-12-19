// `--background`: Chrome stays headed (real display, GPU and compositor), but on macOS every
// window the runner opens hands focus straight back to the app that was in front, so the user
// can keep working during a run. Elsewhere, or without the flag, it does nothing.
import { execFileSync } from 'node:child_process'

export const backgroundRequested = process.argv.includes('--background')
export const BACKGROUND_HELP = '--background             Chrome 照常有畫面，但每次開視窗後把焦點還給原本在前面的 app（macOS）'

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
// Newer macOS prints a multi-line record for `-only`, with `[ NULL ]` for the other fields, so match the key itself.
const field = (asn, key, pattern) => pattern.exec(run('lsappinfo', ['info', '-only', key, asn]))?.[1] || null

function frontApp() {
  try {
    const asn = run('lsappinfo', ['front'])
    return asn ? {
      pid: Number(field(asn, 'pid', /"?pid"?\s*=\s*(\d+)/i)),
      bundleId: field(asn, 'bundleid', /bundle(?:ID|Identifier)"?\s*=\s*"([^"\n]+)"/i),
    } : null
  } catch { return null }
}

function activate(app) {
  try {
    // Two Chromes share one bundle id, so a Chrome in front is brought back by its own pid.
    if (app.bundleId && !/chrome|chromium/i.test(app.bundleId)) run('open', ['-b', app.bundleId])
    else if (Number.isInteger(app.pid) && app.pid > 0) run('osascript', ['-l', 'JavaScript', '-e',
      `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${app.pid}).activateWithOptions(2)`])
  } catch { /* focus is a convenience; never fail a run over it */ }
}

/** Run `open` (a launch or a new window) and return its result; with --background, give focus back afterwards. */
export async function keepFocus(open) {
  if (!backgroundRequested || process.platform !== 'darwin') return open()
  const front = frontApp()
  const result = await open()
  if (front) {
    // Chrome activates as its window appears, which can land just after the call resolves.
    for (const delay of [300, 1200]) { await new Promise(resolve => setTimeout(resolve, delay)); activate(front) }
  }
  return result
}
