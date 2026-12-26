import { SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionTreeNode } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import { filterSessionTreeNodes, searchSessionTreeNodes } from '../session-tree-filter'

function node(input: {
  readonly id: string
  readonly kind: SessionTreeNode['kind']
  readonly role?: SessionTreeNode['role']
  readonly parentId?: string | null
  readonly contentText?: string
}) {
  return {
    id: SessionNodeId(input.id),
    sessionId: SessionId('session-1'),
    parentId: input.parentId ? SessionNodeId(input.parentId) : null,
    piEntryType: input.kind === 'label' ? 'label' : 'message',
    kind: input.kind,
    ...(input.role === undefined ? {} : { role: input.role }),
    timestampMs: 1,
    createdOrder: 1,
    pathDepth: 0,
    ...(input.role ? { hasMessage: true, preview: input.contentText ?? input.id } : {}),
  } satisfies SessionTreeNode
}

describe('filterSessionTreeNodes', () => {
  const nodes = [
    node({ id: 'user-1', kind: 'user_message', role: 'user' }),
    node({ id: 'assistant-1', kind: 'assistant_message', role: 'assistant' }),
    node({ id: 'tool-1', kind: 'tool_result' }),
    node({ id: 'label-1', kind: 'label' }),
    node({ id: 'model-1', kind: 'model_change' }),
    node({ id: 'thinking-1', kind: 'thinking_level_change' }),
    node({ id: 'session-info-1', kind: 'session_info' }),
    node({ id: 'custom-1', kind: 'custom' }),
  ]

  it('mirrors Pi default filtering by hiding bookkeeping nodes', () => {
    expect(filterSessionTreeNodes(nodes, 'default').map((item) => String(item.id))).toEqual([
      'user-1',
      'assistant-1',
      'tool-1',
    ])
  })

  it('supports Pi filter modes', () => {
    expect(filterSessionTreeNodes(nodes, 'no-tools').map((item) => String(item.id))).toEqual([
      'user-1',
      'assistant-1',
    ])
    expect(filterSessionTreeNodes(nodes, 'user-only').map((item) => String(item.id))).toEqual([
      'user-1',
    ])
    // The Host's Hive wake notice is not one of the user's messages.
    const wake = {
      ...node({ id: 'wake-1', kind: 'user_message', role: 'user' }),
      hiveWake: true as const,
    }
    expect(
      filterSessionTreeNodes([...nodes, wake], 'user-only').map((item) => String(item.id)),
    ).toEqual(['user-1'])
    expect(filterSessionTreeNodes(nodes, 'labeled-only').map((item) => String(item.id))).toEqual([
      'label-1',
    ])
    expect(filterSessionTreeNodes(nodes, 'all').map((item) => String(item.id))).toEqual([
      'user-1',
      'assistant-1',
      'tool-1',
      'label-1',
      'model-1',
      'thinking-1',
      'session-info-1',
      'custom-1',
    ])
  })
})

describe('searchSessionTreeNodes', () => {
  it('searches visible node text with normalized whitespace and casing', () => {
    const nodes = [
      node({ id: 'root', kind: 'user_message', role: 'user', contentText: 'Design tree nodes' }),
      node({
        id: 'answer',
        kind: 'assistant_message',
        role: 'assistant',
        parentId: 'root',
        contentText: 'Natural branch animation',
      }),
    ]

    expect(
      searchSessionTreeNodes({ nodes, filteredNodes: nodes, query: '  BRANCH   animation ' }).map(
        (item) => String(item.id),
      ),
    ).toEqual(['root', 'answer'])
  })

  it('preserves visible ancestors for matching descendants', () => {
    const nodes = [
      node({ id: 'root', kind: 'user_message', role: 'user', contentText: 'Start' }),
      node({
        id: 'hidden-tool',
        kind: 'tool_result',
        parentId: 'root',
        contentText: 'tool output',
      }),
      node({
        id: 'leaf',
        kind: 'assistant_message',
        role: 'assistant',
        parentId: 'hidden-tool',
        contentText: 'Needle result',
      }),
    ]

    expect(
      searchSessionTreeNodes({
        nodes,
        filteredNodes: nodes.filter((item) => item.id !== 'hidden-tool'),
        query: 'needle',
      }).map((item) => String(item.id)),
    ).toEqual(['root', 'leaf'])
  })

  it('matches the nodes the Host found in their full text, which the tree does not carry', () => {
    const nodes = [
      node({ id: 'summary-node', kind: 'branch_summary' }),
      node({ id: 'other', kind: 'user_message', role: 'user', contentText: 'Unrelated' }),
    ]

    expect(
      searchSessionTreeNodes({
        nodes,
        filteredNodes: nodes,
        query: 'branch summary text',
        textMatchNodeIds: new Set(['summary-node']),
      }).map((item) => String(item.id)),
    ).toEqual(['summary-node'])
  })

  it('matches the start of a message the tree carries before the Host answers', () => {
    const nodes = [node({ id: 'root', kind: 'user_message', role: 'user', contentText: 'Fix it' })]

    expect(
      searchSessionTreeNodes({ nodes, filteredNodes: nodes, query: 'fix' }).map((item) =>
        String(item.id),
      ),
    ).toEqual(['root'])
  })

  it('searches branch ids so visible branch badges can be found', () => {
    const nodes = [
      {
        ...node({ id: 'head', kind: 'assistant_message', role: 'assistant' }),
        branchId: SessionBranchId('feature-search-branch'),
      },
    ]

    expect(
      searchSessionTreeNodes({ nodes, filteredNodes: nodes, query: 'search-branch' }).map((item) =>
        String(item.id),
      ),
    ).toEqual(['head'])
  })

  it('reads each node of a long path a few times, not once for every match below it', () => {
    let parentReads = 0
    const nodes = Array.from({ length: 2_000 }, (_, index) => {
      const parentId = index === 0 ? null : SessionNodeId(`node-${String(index - 1)}`)
      return {
        ...node({
          id: `node-${String(index)}`,
          ...(index % 2 === 0
            ? { kind: 'user_message', role: 'user', contentText: index === 0 ? 'Start' : 'Match' }
            : { kind: 'custom' }),
        }),
        get parentId() {
          parentReads += 1
          return parentId
        },
      }
    })
    const filteredNodes = filterSessionTreeNodes(nodes, 'default')
    const found = searchSessionTreeNodes({ nodes, filteredNodes, query: 'match' })

    // The root does not match and stays as an ancestor; the filtered-out custom nodes do not.
    expect(found.map((item) => item.id)).toEqual(filteredNodes.map((item) => item.id))
    expect(parentReads).toBeLessThan(nodes.length * 5)
  })

  it('returns the filtered nodes unchanged for blank searches', () => {
    const nodes = [node({ id: 'root', kind: 'user_message', role: 'user' })]

    expect(searchSessionTreeNodes({ nodes, filteredNodes: nodes, query: '   ' })).toBe(nodes)
  })
})
