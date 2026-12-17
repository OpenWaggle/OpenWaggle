import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { SessionRepository, type SessionRepositoryShape } from '../../../ports/session-repository'
import { noteSourcesOf } from '../note-sources'

const SESSIONS: readonly SessionSummary[] = [
  fromPartial({
    id: 'chat-a',
    title: 'Plan the Lisbon trip',
    projectPath: null,
    chatFolderPath: '/chats/a',
  }),
  fromPartial({ id: 'session-b', title: 'Fix the build', projectPath: '/projects/site' }),
]

function sourcesOf(sessionIds: readonly string[]) {
  const listByIds = vi.fn((ids: readonly SessionId[]) =>
    Effect.succeed(SESSIONS.filter((session) => ids.includes(session.id))),
  )
  const repository = SessionRepository.of(
    fromAny<SessionRepositoryShape, { listByIds: typeof listByIds }>({ listByIds }),
  )
  const effect = noteSourcesOf(sessionIds).pipe(
    Effect.provideService(SessionRepository, repository),
  )
  return { listByIds, sources: Effect.runPromise(effect) }
}

describe('where notes came from', () => {
  it('names a Chat, a Session in a project, and a Session deleted since', async () => {
    const { sources } = sourcesOf(['chat-a', 'session-b', 'gone', 'chat-a'])

    expect([...(await sources)]).toEqual([
      [
        'chat-a',
        { kind: 'session', sessionId: 'chat-a', title: 'Plan the Lisbon trip', chat: true },
      ],
      [
        'session-b',
        { kind: 'session', sessionId: 'session-b', title: 'Fix the build', chat: false },
      ],
      ['gone', { kind: 'deleted-session', sessionId: 'gone' }],
    ])
  })

  it('reads no Sessions for notes with none', async () => {
    const { listByIds, sources } = sourcesOf([])

    expect((await sources).size).toBe(0)
    expect(listByIds).not.toHaveBeenCalled()
  })
})
