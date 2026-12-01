import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import { createRendererQueryClient } from '../query-client'
import { queryKeys } from '../query-keys'
import { type HiveTreePage, hiveTreeQueryId } from '../session-hive-tree'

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

function tree(root: string, members: readonly string[]) {
  const page: HiveTreePage = {
    root: session(root),
    members: members.map(session),
    needsYouCount: 0,
  }
  return { pages: [page], pageParams: [undefined] }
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
})
