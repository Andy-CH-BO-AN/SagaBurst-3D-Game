import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  resolveShieldBash, ShieldBashState, SHIELD_BASH_COOLDOWN_SECONDS, SHIELD_BASH_GUARD_BREAK_MAX_TIER,
  SHIELD_BASH_IMPACT_SECONDS, SHIELD_BASH_RANGE, SHIELD_BASH_STAMINA, type ShieldBashOutcome, type ShieldBashTarget,
} from '../../src/combat/ShieldBash'

interface Soldier extends ShieldBashTarget { name: string; guardBreaks: number }

function soldier(name: string, x: number, z: number, shieldRaised: boolean, tier = 1, isMounted = false): Soldier {
  return {
    name, combatPosition: new THREE.Vector3(x, 0, z), dead: false, isMounted, shieldRaised, tier, guardBreaks: 0,
    applyGuardBreak() { this.guardBreaks++ },
  }
}

describe('Shield bash', () => {
  it('breaks a raised guard only on frontal on-foot targets in reach; a veteran shield and an open body only reel', () => {
    // Player at the origin facing +Z (heading 0).
    const guarded = soldier('guarded', 0, 1, true)
    const veteran = soldier('veteran', 0.4, 1.2, true, SHIELD_BASH_GUARD_BREAK_MAX_TIER + 1)
    const behind = soldier('behind', 0, -1, true)
    const beyond = soldier('beyond', 0, SHIELD_BASH_RANGE + 0.5, true)
    const rider = soldier('rider', -0.2, 0.8, true, 1, true)
    const struck: [string, ShieldBashOutcome][] = []
    const count = resolveShieldBash(new THREE.Vector3(), 0, [behind, beyond, rider, veteran, guarded], {
      hit: () => true,
      feedback: (target, outcome) => struck.push([target.name, outcome]),
    })
    expect(count).toBe(2)
    expect(struck).toEqual([['guarded', 'guard-break'], ['veteran', 'shove']])
    expect([guarded.guardBreaks, veteran.guardBreaks, behind.guardBreaks, beyond.guardBreaks, rider.guardBreaks]).toEqual([1, 0, 0, 0, 0])
  })

  it('lands once per shove and refuses a new one without stamina or inside the cooldown', () => {
    const bash = new ShieldBashState()
    expect(bash.tryStart(SHIELD_BASH_STAMINA - 1, true)).toBe(false)
    expect(bash.tryStart(SHIELD_BASH_STAMINA, false)).toBe(false)
    expect(bash.tryStart(SHIELD_BASH_STAMINA, true)).toBe(true)

    bash.update(SHIELD_BASH_IMPACT_SECONDS * 0.5)
    expect(bash.consumeImpact()).toBe(false)
    bash.update(SHIELD_BASH_IMPACT_SECONDS)
    expect(bash.consumeImpact()).toBe(true)
    expect(bash.consumeImpact()).toBe(false)

    // The shove is over but the cooldown still holds the next one.
    bash.update(SHIELD_BASH_COOLDOWN_SECONDS - SHIELD_BASH_IMPACT_SECONDS * 2)
    expect(bash.busy).toBe(false)
    expect(bash.tryStart(SHIELD_BASH_STAMINA, true)).toBe(false)
    bash.update(SHIELD_BASH_IMPACT_SECONDS)
    expect(bash.tryStart(SHIELD_BASH_STAMINA, true)).toBe(true)
  })
})
