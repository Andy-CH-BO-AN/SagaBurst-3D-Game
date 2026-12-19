/**
 * ShieldBashFeedback.ts
 * What a landed player shield bash sounds and reads like, shared by every scene that resolves one.
 */
import type * as THREE from 'three'
import type { SoundManager } from '../audio/SoundManager'
import type { DamageNumbers } from '../ui/DamageNumbers'
import type { ShieldBashOutcome } from './ShieldBash'

/** A broken guard rings on the shield and is labelled; a plain shove is a dull body thud. */
export function playShieldBashFeedback(sound: Pick<SoundManager, 'combatSoundscape' | 'playPunchHit'>,
  numbers: Pick<DamageNumbers, 'spawnLabel'>, at: THREE.Vector3, outcome: ShieldBashOutcome): void {
  if (outcome === 'guard-break') {
    sound.combatSoundscape.playShieldBlock(at.x, at.z, 1)
    numbers.spawnLabel('破防', at, 'guardbreak')
  } else sound.playPunchHit(0, true, at)
}
