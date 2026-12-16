import { describe, expect, it } from 'vitest'
import { LiveActorIndex, LiveActorRegistry } from '../../src/world/LiveActorRegistry'

describe('LiveActorIndex', () => {
  it('follows replacements that reuse an id and forgets bodies that left', () => {
    const registry = new LiveActorRegistry<{ id: string; shown: boolean }>()
    const index = new LiveActorIndex(registry, actor => actor.id)
    const first = { id: 'guard', shown: true }, second = { id: 'guard', shown: true }
    registry.add(first)
    expect(index.find('guard', actor => actor.shown)).toBe(first)
    registry.add(second)
    expect(index.find('guard', actor => actor.shown)).toBe(second)
    second.shown = false
    expect(index.find('guard', actor => actor.shown)).toBe(first)
    registry.delete(first)
    expect(index.find('guard', actor => actor.shown)).toBeUndefined()
  })
})
