import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import { sessionLinkChoices } from '../session-link-choices'

/* Which Sessions "Link to session…" offers (story 21). */

const PROJECT = '/work/tools'

function session(id: string, updatedAt: number, extra: Partial<SessionSummary> = {}) {
  const value: SessionSummary = {
    id: SessionId(id),
    title: `Session ${id}`,
    projectPath: PROJECT,
    createdAt: 1,
    updatedAt,
    ...extra,
  }
  return value
}

function linked(id: string, extra: { projectPath?: string; archived?: boolean } = {}) {
  return {
    sessionId: SessionId(id),
    title: `Session ${id}`,
    projectPath: extra.projectPath ?? PROJECT,
    watching: false,
    archived: extra.archived ?? false,
    onRequestBranch: false,
  }
}

describe('sessionLinkChoices', () => {
  // Checked against the `.sort(...)` and the `archived` filter in session-link-choices.ts.
  it("keeps the project's unarchived Sessions, newest first, and marks the linked ones", () => {
    const choices = sessionLinkChoices({
      projectPath: PROJECT,
      sessions: [
        session('a', 1),
        session('b', 3),
        session('c', 2, { archived: true }),
        session('d', 4, { projectPath: '/elsewhere' }),
        session('e', 5, { projectPath: null }),
      ],
      linked: [linked('a')],
      typed: '',
    })

    expect(choices.map((choice) => [choice.sessionId, choice.linked])).toEqual([
      ['b', false],
      ['a', true],
    ])
  })

  it('lists a linked Session the window has not loaded last, but not an archived one', () => {
    const choices = sessionLinkChoices({
      projectPath: PROJECT,
      sessions: [session('a', 1)],
      linked: [
        linked('paged-out'),
        linked('gone', { archived: true }),
        linked('x', { projectPath: '/y' }),
      ],
      typed: '',
    })

    expect(choices.map((choice) => choice.sessionId)).toEqual(['a', 'paged-out'])
  })

  it('matches what was typed anywhere in the title, in any case', () => {
    const choices = sessionLinkChoices({
      projectPath: PROJECT,
      sessions: [session('glab', 2, { title: 'Bound GLAB calls' }), session('ui', 1)],
      linked: [],
      typed: '  glab ',
    })

    expect(choices.map((choice) => choice.sessionId)).toEqual(['glab'])
  })
})
