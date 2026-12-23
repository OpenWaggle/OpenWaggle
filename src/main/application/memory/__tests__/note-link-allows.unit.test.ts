import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { forgetExtensionNoteLinkAllows, revokeMemoryNoteLinkScheme } from '../note-links'
import {
  EXTENSION_ID,
  extensionNote,
  GLOBAL_KEY,
  harness,
  OBSIDIAN_URL,
} from './note-links.test-support'

const PROJECT_PATH = '/work/handbook'
const PROJECT_KEY = `project:${PROJECT_PATH}:${EXTENSION_ID}`
const PROJECT_SCOPE = { kind: 'project', projectPath: PROJECT_PATH } as const

// Review round 2, P3-1: a project's package may share its ID with a global one.
describe('note link Allows are kept per package, by scope and ID', () => {
  it('does not let a project package use the Allow a global package of the same ID got', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({
      notes: [note],
      schemes: ['obsidian'],
      projectPath: PROJECT_PATH,
      allowed: { [GLOBAL_KEY]: ['obsidian'] },
    })

    await expect(host.resolve({ noteId: note.id })).resolves.toMatchObject({
      kind: 'needs-approval',
      extensionId: EXTENSION_ID,
    })
    const approvalToken = await host.allow(note.id)
    await expect(host.resolve({ noteId: note.id, approvalToken })).resolves.toMatchObject({
      kind: 'open',
      allowed: true,
    })
    expect(host.allowed()).toEqual({ [GLOBAL_KEY]: ['obsidian'], [PROJECT_KEY]: ['obsidian'] })
  })

  it('takes back and forgets only the package of the scope it names', async () => {
    const host = harness({
      notes: [],
      allowed: { [GLOBAL_KEY]: ['obsidian'], [PROJECT_KEY]: ['obsidian', 'zotero'] },
    })

    await expect(
      host.run(
        revokeMemoryNoteLinkScheme({
          extensionId: EXTENSION_ID,
          scope: PROJECT_SCOPE,
          scheme: 'zotero',
        }),
      ),
    ).resolves.toEqual({ kind: 'revoked' })
    expect(host.allowed()).toEqual({ [GLOBAL_KEY]: ['obsidian'], [PROJECT_KEY]: ['obsidian'] })

    // Uninstalling the project's copy leaves the global one's Allow.
    await host.run(forgetExtensionNoteLinkAllows(EXTENSION_ID, PROJECT_SCOPE))
    expect(host.allowed()).toEqual({ [GLOBAL_KEY]: ['obsidian'] })
  })
})

// Review round 2, P2-3: each writer reads, changes and writes the whole map.
describe('writes of the note link Allows', () => {
  it('keeps an Allow of one package that races a Take back of another', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({
      notes: [note],
      schemes: ['obsidian'],
      allowed: { 'global:other': ['logseq'] },
      interleave: true,
    })
    const approvalToken = await host.allow(note.id)

    await host.run(
      Effect.all(
        [
          host.resolveEffect({ noteId: note.id, approvalToken }),
          revokeMemoryNoteLinkScheme({
            extensionId: 'other',
            scope: { kind: 'global' },
            scheme: 'logseq',
          }),
        ],
        { concurrency: 'unbounded' },
      ),
    )

    expect(host.allowed()).toEqual({ [GLOBAL_KEY]: ['obsidian'] })
  })
})
