import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import type { InfiniteData } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '../query-client'
import { queryKeys } from '../query-keys'
import { type HiveTreePage, hiveTreeQueryId, subscribeHiveTrees } from '../session-hive-tree'

function session(id: string) {
  const result: SessionSummary = {
    id: SessionId(id),
    title: id,
    projectPath: '/project',
    createdAt: 1,
    updatedAt: 1,
  }
  return result
}

function page(root: string, members: readonly string[], nextCursor?: string) {
  const result: HiveTreePage = {
    root: session(root),
    members: members.map(session),
    needsYouCount: 0,
    ...(nextCursor === undefined ? {} : { nextCursor }),
  }
  return result
}

function tree(root: string, members: readonly string[]) {
  return { pages: [page(root, members)], pageParams: [undefined] }
}

describe('hiveTreeQueryId', () => {
  it('reads a Session with no cached Hive under its own id', () => {
    const client = createRendererQueryClient()
    expect(hiveTreeQueryId(client, SessionId('a'))).toBe('a')
  })

  it('reuses the cached tree that holds the Session, preferring its Queen’s', () => {
    const client = createRendererQueryClient()
    client.setQueryData(queryKeys.sessionHiveTree(SessionId('a')), tree('queen', ['a', 'b']))
    expect(hiveTreeQueryId(client, SessionId('b'))).toBe('a')
    expect(hiveTreeQueryId(client, SessionId('queen'))).toBe('a')

    client.setQueryData(queryKeys.sessionHiveTree(SessionId('queen')), tree('queen', ['a', 'b']))
    expect(hiveTreeQueryId(client, SessionId('b'))).toBe('queen')
    expect(hiveTreeQueryId(client, SessionId('other'))).toBe('other')
  })

  it('ignores the Hive relations query, which shares the key root', () => {
    const client = createRendererQueryClient()
    client.setQueryData(queryKeys.sessionHive(SessionId('queen')), tree('queen', ['a']))
    expect(hiveTreeQueryId(client, SessionId('a'))).toBe('a')
  })

  // #542: a resync keeps only the first page; a member of a later page fell back to its own key.
  it('keeps a member of a later page under its Hive while the trimmed pages are unread', () => {
    const client = createRendererQueryClient()
    const key = queryKeys.sessionHiveTree(SessionId('queen'))
    client.setQueryData(key, {
      pages: [page('queen', ['a'], 'cursor-2'), page('queen', ['late'])],
      pageParams: [undefined, 'cursor-2'],
    })
    expect(hiveTreeQueryId(client, SessionId('late'))).toBe('queen')

    client.setQueriesData<InfiniteData<HiveTreePage>>(
      { queryKey: queryKeys.sessionHives },
      (data) =>
        data ? { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) } : data,
    )
    expect(hiveTreeQueryId(client, SessionId('late'))).toBe('queen')

    // Read to its end without it, the tree no longer holds it.
    client.setQueryData(key, tree('queen', ['a']))
    expect(hiveTreeQueryId(client, SessionId('late'))).toBe('late')
    client.removeQueries({ queryKey: key })
    expect(hiveTreeQueryId(client, SessionId('a'))).toBe('a')
  })

  // #542: every consumer re-ran its lookup on every query-cache event.
  it('notifies only when a Hive tree’s data changes', () => {
    const client = createRendererQueryClient()
    const onChange = vi.fn()
    const unsubscribe = subscribeHiveTrees(client, onChange)
    client.setQueryData(['session', 'a'], { id: 'a' })
    client.setQueryData(queryKeys.sessionHive(SessionId('queen')), tree('queen', ['a']))
    expect(onChange).not.toHaveBeenCalled()

    client.setQueryData(queryKeys.sessionHiveTree(SessionId('queen')), tree('queen', ['a']))
    expect(onChange).toHaveBeenCalledOnce()

    unsubscribe()
    client.setQueryData(queryKeys.sessionHiveTree(SessionId('queen')), tree('queen', ['b']))
    expect(onChange).toHaveBeenCalledOnce()
  })
})
