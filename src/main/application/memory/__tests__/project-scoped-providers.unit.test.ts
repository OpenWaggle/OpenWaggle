import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import type { CoordinatedMemoryProvider } from '../../../ports/memory-providers'
import { createMemoryProviderCoordinator } from '../memory-provider-coordinator'
import { prepareRunMemory } from '../run-memory'
import { inSessionProject, withSessionProject } from '../with-session-project'
import { inMemoryProvider, testNote } from './memory-providers.test-support'

const TEAM = 'ext:team/pages'
const GLOBAL = 'ext:wiki/pages'
const COMB_ID = 'n_01kcm3x5r0a1b2c3d4e5f6g7h8'

function setup() {
  const comb = inMemoryProvider({
    key: 'comb',
    name: 'Comb',
    notes: [testNote(COMB_ID, 'Comb note.')],
  })
  const team = inMemoryProvider({
    key: TEAM,
    name: 'Team pages',
    notes: [testNote(`${TEAM}:a`, 'Team of repo A.')],
  })
  const wiki = inMemoryProvider({
    key: GLOBAL,
    name: 'Wiki',
    notes: [testNote(`${GLOBAL}:a`, 'Wiki page.')],
  })
  const projectProvider: CoordinatedMemoryProvider = { ...team.coordinated, projectPath: '/repo-a' }
  const made = createMemoryProviderCoordinator({
    comb: comb.coordinated,
    extensions: () => [projectProvider, wiki.coordinated],
    choices: () =>
      Effect.succeed({
        memoryProvidersEnabled: { [TEAM]: true, [GLOBAL]: true },
        memorySaveDestination: TEAM,
      }),
  })
  return made
}

function texts(provider: ReturnType<typeof setup>['provider'], projectPath: string | null) {
  return Effect.runPromise(
    withSessionProject(provider, projectPath)
      .list({ scope: PERSONAL_NOTES })
      .pipe(Effect.map(({ notes }) => notes.map((note) => note.text))),
  )
}

describe('a provider a project’s own extension registered (ADR 0097)', () => {
  it('is offered only to Sessions of that project', async () => {
    const { provider } = setup()

    expect(await texts(provider, '/repo-a')).toEqual([
      'Comb note.',
      'Team of repo A.',
      'Wiki page.',
    ])
    expect(await texts(provider, '/repo-b')).toEqual(['Comb note.', 'Wiki page.'])
    expect(await texts(provider, null)).toEqual(['Comb note.', 'Wiki page.'])
  })

  it('is offered to a caller that names no Session, as Settings is', async () => {
    const { provider, directory } = setup()

    const listed = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))
    const registered = await Effect.runPromise(directory.registered())

    expect(listed.notes).toHaveLength(3)
    expect(registered.map((entry) => entry.key)).toEqual(['comb', TEAM, GLOBAL])
  })

  it('is left out of the providers the note tools offer another project', async () => {
    const { directory } = setup()

    const other = await Effect.runPromise(
      inSessionProject('/repo-b', directory.enabled()).pipe(
        Effect.map((providers) => providers.map((entry) => entry.key)),
      ),
    )
    const own = await Effect.runPromise(
      inSessionProject('/repo-a', directory.enabled()).pipe(
        Effect.map((providers) => providers.map((entry) => entry.key)),
      ),
    )

    expect(other).toEqual(['comb', GLOBAL])
    expect(own).toEqual(['comb', TEAM, GLOBAL])
  })

  it('cannot be the destination of a save from another project, and says so', async () => {
    const { provider } = setup()
    const other = withSessionProject(provider, '/repo-b')

    const failure = await Effect.runPromise(
      Effect.flip(other.checkSaveTarget?.({ scope: PERSONAL_NOTES }) ?? Effect.void),
    )
    const own = await Effect.runPromise(
      Effect.result(
        withSessionProject(provider, '/repo-a').checkSaveTarget?.({ scope: PERSONAL_NOTES }) ??
          Effect.void,
      ),
    )

    expect(failure).toMatchObject({ reason: 'unavailable' })
    expect(failure.message).toContain('not running')
    expect(own._tag).toBe('Success')
  })

  it('opens a Run of its project with its notes, and no other Run', async () => {
    const { provider } = setup()
    const open = async (projectPath: string | null) => {
      const memory = await Effect.runPromise(
        prepareRunMemory({
          settings: {
            ...DEFAULT_SETTINGS,
            memoryInChats: true,
            memoryPersonalNotesInProjects: true,
          },
          session: { id: SessionId('s-1'), projectPath, chatFolderPath: '/chats/one' },
          worker: false,
          scheduledTask: false,
          provider,
          environment: { current: () => Effect.succeed('env-home') },
          approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
        }),
      )
      return memory?.opening.kind === 'loaded' ? memory.opening.text : ''
    }

    expect(await open('/repo-a')).toContain('Team of repo A.')
    expect(await open('/repo-b')).not.toContain('Team of repo A.')
    expect(await open('/repo-b')).toContain('Wiki page.')
    expect(await open(null)).not.toContain('Team of repo A.')
  })
})
