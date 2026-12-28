import { describe, expect, it } from 'vitest'
import { tryParseEmbeddedJson } from '@/shared/lib/structured-json'
import {
  buildRootTree,
  createInitialOpenPaths,
  MAX_RENDERED_TREE_NODES,
} from '../structured-json-tree'

describe('structured-json-tree', () => {
  it('caps rendered nodes for large arrays without materializing every element', () => {
    const largeArray = Array.from({ length: 1_000 }, (_, index) => index)
    const openPaths = createInitialOpenPaths(largeArray, tryParseEmbeddedJson)
    const { nodes, truncated } = buildRootTree(largeArray, openPaths, tryParseEmbeddedJson)

    expect(truncated).toBe(true)
    expect(nodes).toHaveLength(MAX_RENDERED_TREE_NODES)
    expect(nodes[0]).toMatchObject({ kind: 'primitive', keyLabel: '[0]', value: 0 })
  })

  it('caps rendered nodes for large objects without materializing every key', () => {
    const largeObject = Object.fromEntries(
      Array.from({ length: 1_000 }, (_, index) => [`key_${String(index)}`, index]),
    )
    const openPaths = createInitialOpenPaths(largeObject, tryParseEmbeddedJson)
    const { nodes, truncated } = buildRootTree(largeObject, openPaths, tryParseEmbeddedJson)

    expect(truncated).toBe(true)
    expect(nodes).toHaveLength(MAX_RENDERED_TREE_NODES)
    expect(nodes[0]).toMatchObject({ kind: 'primitive', keyLabel: 'key_0', value: 0 })
  })
})
