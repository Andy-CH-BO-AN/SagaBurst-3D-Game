import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const script = path.resolve('ai_share/skills/sagaburst-performance-benchmark/scripts/compare-benchmark.mjs')

function fourGate(segments: Record<string, { medianMs: number, p95Ms: number, maxMs: number }>) {
  return {
    tool: 'four-gate-benchmark',
    faction: 'roman',
    viewport: '1280x720',
    deviceScaleFactor: 1,
    skipPreparation: true,
    warmupMs: 3000,
    observationMs: 20000,
    tag: 'fixture',
    summary: {
      siege: {
        fps: 30, meanFps: 30, frameIntervalP95Ms: 40, frameIntervalP99Ms: 50, fps1PercentLow: 20,
        cpuFrameMs: 33, cpuFrameP95Ms: 40, cpuFrameP99Ms: 50,
        renderSubmitMs: 10, renderSubmitP95Ms: 12, renderSubmitP99Ms: 14,
        gpuRenderMedianMs: 8, gpuRenderP95Ms: 9, drawCalls: 100, triangles: 1000,
        segments,
      },
    },
  }
}

describe('four-gate compare segments', () => {
  it('keeps a null delta when older JSON has no actorOther or sceneGather children', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sagaburst-compare-'))
    const baseline = path.join(dir, 'old.json')
    const candidate = path.join(dir, 'new.json')
    const out = path.join(dir, 'out.json')
    const parent = { medianMs: 11, p95Ms: 16, maxMs: 80 }
    fs.writeFileSync(baseline, JSON.stringify(fourGate({
      actorOtherMs: parent,
      sceneGatherMs: { medianMs: 6, p95Ms: 8, maxMs: 12 },
    })))
    fs.writeFileSync(candidate, JSON.stringify(fourGate({
      actorOtherMs: parent,
      actorDeadUpdateMs: { medianMs: 2, p95Ms: 3, maxMs: 4 },
      actorOuterSkipRejectMs: { medianMs: 0.4, p95Ms: 1, maxMs: 2 },
      actorRuntimeUpdateMs: { medianMs: 3, p95Ms: 4, maxMs: 5 },
      actorOtherRemainderRestMs: { medianMs: 1, p95Ms: 2, maxMs: 3 },
      actorTownTravelMs: { medianMs: 1, p95Ms: 1, maxMs: 1 },
      actorTownPeaceMs: { medianMs: 1, p95Ms: 1, maxMs: 1 },
      actorOuterSkipMs: { medianMs: 4, p95Ms: 5, maxMs: 6 },
      actorOtherRemainderMs: { medianMs: 3, p95Ms: 4, maxMs: 5 },
      sceneGatherMs: { medianMs: 6, p95Ms: 8, maxMs: 12 },
      sceneGatherNpcListMs: { medianMs: 1, p95Ms: 1, maxMs: 1 },
      sceneGatherMatrixWorldMs: { medianMs: 2, p95Ms: 2, maxMs: 2 },
      sceneGatherLodInstanceMs: { medianMs: 1, p95Ms: 1, maxMs: 1 },
      sceneGatherLod1FlushMs: { medianMs: 1, p95Ms: 1, maxMs: 1 },
      sceneGatherRemainderMs: { medianMs: 1, p95Ms: 1, maxMs: 1 },
    })))
    try {
      execFileSync(process.execPath, [script, `--baseline=${baseline}`, `--candidate=${candidate}`, `--out=${out}`], { encoding: 'utf8' })
      const report = JSON.parse(fs.readFileSync(out, 'utf8'))
      const segments = report.windows.siege.segments as Array<{ segment: string, medianMs: { delta: number | null, candidate: number | null } }>
      const dead = segments.find(row => row.segment === 'actorDeadUpdateMs')
      const list = segments.find(row => row.segment === 'sceneGatherNpcListMs')
      const parentRow = segments.find(row => row.segment === 'actorOtherMs')
      const reject = segments.find(row => row.segment === 'actorOuterSkipRejectMs')
      expect(dead?.medianMs.delta).toBeNull()
      expect(reject?.medianMs.delta).toBeNull()
      expect(reject?.medianMs.candidate).toBe(0.4)
      expect(dead?.medianMs.candidate).toBe(2)
      expect(list?.medianMs.delta).toBeNull()
      expect(parentRow?.medianMs.delta).toBe(0)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
