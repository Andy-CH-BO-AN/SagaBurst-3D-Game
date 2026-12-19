import { describe, expect, it } from 'vitest'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { CareerProfileStore } from '../../src/career/CareerProfileStore'
import type { SkillState } from '../../src/rpg/SkillManager'
import { type PlayerSaveData } from '../../src/save/SaveManager'
import { MemoryStorage } from '../helpers/memoryStorage'
import { resolveSkillAdjustedMaxHp } from '../../src/rpg/CombatSkillProgression'

interface SkillStorageAdapter {
  save(skills: SkillState): boolean
  load(): SkillState | PlayerSaveData['skills'] | undefined
}

const implementations: Array<{
  name: string
  key: string
  skills: SkillState
  create(storage: MemoryStorage): SkillStorageAdapter
}> = [
  {
    name: 'persists all seven skills through Career save/reload',
    key: 'sagaburst_career_v2',
    skills: {
      unarmed: { level: 16, xp: 123 },
      blocking: { level: 12, xp: 42 },
      oneHanded: { level: 7, xp: 12 },
      twoHanded: { level: 8, xp: 23 },
      ranged: { level: 9, xp: 34 },
      mountedImpact: { level: 10, xp: 45 },
      armorBreak: { level: 14, xp: 56 },
    },
    create(storage) {
      const store = new CareerProfileStore(storage)
      return {
        save(skills) {
          const profile = createCareerProfile('roman')
          profile.skills = skills
          return store.save(profile)
        },
        load: () => store.load()?.skills,
      }
    },
  },
]

describe('Skill storage round-trip', () => {
  for (const { name, key, skills, create } of implementations) {
    it(`${name}（七技能往返）`, () => {
      const storage = new MemoryStorage(), adapter = create(storage)
      expect(adapter.save(skills)).toBe(true)
      const raw = storage.getItem(key)
      expect(raw).not.toBeNull()
      expect(JSON.parse(raw!).skills).toEqual(skills)
      expect(adapter.load()).toEqual(skills)

      expect(resolveSkillAdjustedMaxHp(200, adapter.load()!)).toBeGreaterThan(200)
    })
  }
})
