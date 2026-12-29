import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { type FoundSession, sessionLinkChoices } from '../session-link-choices'

/* Which Sessions "Link to session…" offers (story 21). */

const PROJECT = '/work/tools'

function found(id: string, extra: Partial<FoundSession> = {}) {
  const session: FoundSession = {
    sessionId: SessionId(id),
    title: `Session ${id}`,
    projectPath: PROJECT,
    archived: false,
    ...extra,
  }
  return session
}

function linked(
  id: string,
  extra: { projectPath?: string; archived?: boolean; title?: string } = {},
) {
  return {
    sessionId: SessionId(id),
    title: extra.title ?? `Session ${id}`,
    projectPath: extra.projectPath ?? PROJECT,
    watching: false,
    archived: extra.archived ?? false,
    onRequestBranch: false,
  }
}

function ids(choices: readonly { readonly sessionId: SessionId }[]) {
  return choices.map((choice) => String(choice.sessionId))
}

describe('sessionLinkChoices', () => {
  // Checked against the `found` filter in session-link-choices.ts: the Host's order is kept.
  it("keeps the Host's order, drops archived, other projects and repeats, marks the linked", () => {
    const choices = sessionLinkChoices({
      projectPath: PROJECT,
      found: [
        found('b'),
        found('a'),
        found('c', { archived: true }),
        found('d', { projectPath: '/elsewhere' }),
        found('b'),
      ],
      linked: [linked('a')],
      typed: '',
    })

    expect(choices.map((choice) => [choice.sessionId, choice.linked, choice.fromHost])).toEqual([
      ['b', false, true],
      ['a', true, true],
    ])
  })

  it('lists a linked Session the pages lack last, but not an archived or foreign one', () => {
    const choices = sessionLinkChoices({
      projectPath: PROJECT,
      found: [found('a')],
      linked: [
        linked('paged-out'),
        linked('gone', { archived: true }),
        linked('x', { projectPath: '/y' }),
      ],
      typed: '',
    })

    expect(ids(choices)).toEqual(['a', 'paged-out'])
    expect(choices.at(-1)?.fromHost).toBe(false)
  })

  // The Host matched `found` already; only the linked Sessions it did not return are checked.
  it('keeps a linked Session the pages lack only when its title holds what was typed', () => {
    const choices = sessionLinkChoices({
      projectPath: PROJECT,
      found: [found('host-match', { title: 'Anything the Host matched' })],
      linked: [linked('glab', { title: 'Bound GLAB calls' }), linked('ui', { title: 'UI pass' })],
      typed: '  glab ',
    })

    expect(ids(choices)).toEqual(['host-match', 'glab'])
  })
})
