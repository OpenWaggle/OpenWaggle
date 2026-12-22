import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { NoteId, type Note, type NoteScope, PERSONAL_NOTES } from '../../../domain/memory/note'
import type { AgentKernelMemoryTool } from '../../../ports/agent-kernel-memory'
import type {
  MemoryProviderShape,
  SaveNoteRequest,
  SearchNotesRequest,
} from '../../../ports/memory-provider'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { prepareRunMemory } from '../run-memory'
import { withReturnedNoteScrubbing, withSecretScrubbing } from '../secret-scrubbing-memory-provider'

/* Joined at run time so secret scanners never see a whole fake secret in the source. */
const API_KEY = ['sk-', 'proj-', 'A1b2C3d4E5f6G7h8I9j0'].join('')
const AWS_KEY = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('')

const note: Note = {
  id: NoteId('n_01jf3k5m7p9r2t4v6x8z0b2d4f'),
  environmentId: 'env-home',
  text: `OpenAI key is ${API_KEY}`,
  details: `Backup AWS key ${AWS_KEY}`,
  load: 'always',
  createdAt: 1,
  updatedAt: 1,
  generatedBy: 'user',
}

function recordingProvider() {
  const saves: SaveNoteRequest[] = []
  const searches: SearchNotesRequest[] = []
  const provider: MemoryProviderShape = {
    kind: 'comb',
    save: (request) =>
      Effect.sync(() => {
        saves.push(request)
        return { note: request.note, replaced: [] }
      }),
    list: () => Effect.succeed({ notes: [] }),
    search: (request) =>
      Effect.sync(() => {
        searches.push(request)
        return { results: [] }
      }),
    delete: () => Effect.succeed({ deleted: [] }),
    listBySourceSession: () => Effect.succeed({ notes: [] }),
  }
  return { provider, saves, searches }
}

describe('withSecretScrubbing', () => {
  it('scrubs the text and details of every note before the provider saves it', async () => {
    const { provider, saves } = recordingProvider()
    await Effect.runPromise(withSecretScrubbing(provider).save({ scope: PERSONAL_NOTES, note }))
    expect(saves).toEqual([
      {
        scope: PERSONAL_NOTES,
        note: {
          ...note,
          text: 'OpenAI key is [REDACTED_API_KEY]',
          details: 'Backup AWS key [REDACTED_ACCESS_KEY]',
        },
      },
    ])
  })

  it('keeps the kind of the provider it wraps, for usage statistics', () => {
    const { provider } = recordingProvider()
    expect(withSecretScrubbing({ ...provider, kind: 'extension' }).kind).toBe('extension')
  })

  it('reads the kind the wrapped provider reports now, never a copy made when it was wrapped', () => {
    const { provider } = recordingProvider()
    let kind: MemoryProviderShape['kind'] = 'comb'
    const changing: MemoryProviderShape = {
      ...provider,
      get kind() {
        return kind
      },
    }
    const wrapped = withSecretScrubbing(changing)
    kind = 'extension'
    expect(wrapped.kind).toBe('extension')
    expect(withReturnedNoteScrubbing(changing).kind).toBe('extension')
  })

  it('scrubs the search words before the provider searches', async () => {
    const { provider, searches } = recordingProvider()
    await Effect.runPromise(
      withSecretScrubbing(provider).search({ scope: PERSONAL_NOTES, query: `key ${API_KEY}` }),
    )
    expect(searches).toEqual([{ scope: PERSONAL_NOTES, query: 'key [REDACTED_API_KEY]' }])
  })

  it('keeps every secret out of the files Comb writes', async () => {
    const folder = path.join(await temporaryTestDirectory('scrubbing-comb-'), 'personal')
    const comb = withSecretScrubbing(createCombMemoryProvider({ personalFolder: folder }))
    await Effect.runPromise(comb.save({ scope: PERSONAL_NOTES, note }))
    // The note's file, its index line and the log.
    const files = await readdir(folder)
    expect(files.toSorted()).toEqual(['index.md', 'log.md', `${note.id}.md`])
    const written = await Promise.all(
      files.map((name) => readFile(path.join(folder, name), 'utf8')),
    )
    expect(written.join('\n')).toContain('[REDACTED_API_KEY]')
    expect(written.join('\n')).not.toContain(API_KEY)
    expect(written.join('\n')).not.toContain(AWS_KEY)
  })
})

describe('withSecretScrubbing over notes it already holds', () => {
  /** Comb with `note` written straight to its files, as a person hand-editing them would. */
  async function combHolding(scope: NoteScope = PERSONAL_NOTES) {
    const root = await temporaryTestDirectory('scrubbing-held-')
    const comb = createCombMemoryProvider({ personalFolder: path.join(root, 'personal') })
    await Effect.runPromise(comb.save({ scope, note }))
    const held = async (heldScope: NoteScope = PERSONAL_NOTES) =>
      (await Effect.runPromise(comb.list({ scope: heldScope, expiry: 'all' }))).notes
    return { scrubbing: withSecretScrubbing(comb), held }
  }

  it('keeps the stored text and details when a pin toggle sends them back unchanged', async () => {
    const { scrubbing, held } = await combHolding()

    await Effect.runPromise(
      scrubbing.save({ scope: PERSONAL_NOTES, note: { ...note, load: 'on-demand' } }),
    )

    expect(await held()).toEqual([{ ...note, load: 'on-demand' }])
  })

  it('scrubs a text the save changes, and keeps the unchanged details', async () => {
    const { scrubbing, held } = await combHolding()

    await Effect.runPromise(
      scrubbing.save({ scope: PERSONAL_NOTES, note: { ...note, text: `New key ${API_KEY}` } }),
    )

    expect(await held()).toEqual([
      { ...note, text: 'New key [REDACTED_API_KEY]', details: note.details },
    ])
  })

  it('keeps the text of a note it moves from another scope', async () => {
    const project: NoteScope = { kind: 'project', projectPath: '/work/jotter' }
    const { scrubbing, held } = await combHolding(project)

    await Effect.runPromise(
      scrubbing.save({
        scope: PERSONAL_NOTES,
        note: { ...note, load: 'on-demand' },
        movedFrom: project,
      }),
    )

    expect(await held()).toEqual([{ ...note, load: 'on-demand' }])
  })
})

describe('note tools given a secret', () => {
  async function noteTools() {
    const recording = recordingProvider()
    const memory = await Effect.runPromise(
      prepareRunMemory({
        settings: { ...DEFAULT_SETTINGS, memoryInChats: true },
        session: { id: SessionId('chat-1'), projectPath: null, chatFolderPath: '/chats/c1' },
        worker: false,
        scheduledTask: false,
        provider: recording.provider,
        environment: { current: () => Effect.succeed('env-home') },
        approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
      }),
    )
    const tool = (name: string) => {
      const found = memory?.tools.find((candidate) => candidate.name === name)
      if (!found) throw new Error(`The Run has no ${name} tool`)
      return found satisfies AgentKernelMemoryTool
    }
    return { tool, saves: recording.saves, searches: recording.searches }
  }

  async function saveNoteTool() {
    const tools = await noteTools()
    return { ...tools, tool: tools.tool('save_note') }
  }

  it('saves the scrubbed text and tells the agent what kind of secret it removed', async () => {
    const { tool, saves } = await saveNoteTool()
    const result = await tool.execute({
      text: `OpenAI key for side projects is ${API_KEY}`,
      details: 'Mail password=hunter22hunter',
    })
    expect(saves.map((save) => save.note)).toEqual([
      expect.objectContaining({
        text: 'OpenAI key for side projects is [REDACTED_API_KEY]',
        details: 'Mail password=[REDACTED]',
      }),
    ])
    expect(result.isError).toBeUndefined()
    expect(result.details).toMatchObject({
      text: 'OpenAI key for side projects is [REDACTED_API_KEY]',
      removedSecrets: ['api-key', 'labelled-credential'],
    })
    expect(result.text).toContain('Removed before saving: an API key and a password')
    expect(JSON.stringify(result)).not.toMatch(/hunter22hunter|A1b2C3d4E5f6/u)
  })

  it('saves nothing when the text was only a secret', async () => {
    const { tool, saves } = await saveNoteTool()
    const result = await tool.execute({ text: API_KEY })
    expect(saves).toEqual([])
    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toContain('was only an API key')
    expect(result.text).not.toContain(API_KEY)
  })

  it('tells the agent, by kind only, when it scrubbed a secret from a search', async () => {
    const { tool, searches } = await noteTools()
    const result = await tool('search_notes').execute({ query: `key ${API_KEY}` })
    expect(searches.map((search) => search.query)).toEqual(['key [REDACTED_API_KEY]'])
    expect(result.details).toMatchObject({
      kind: 'searched',
      query: 'key [REDACTED_API_KEY]',
      removedSecrets: ['api-key'],
    })
    expect(result.text).toMatch(/^Removed from the search before it reached the notes: an API key/)
    expect(JSON.stringify(result)).not.toContain(API_KEY)

    const plain = await tool('search_notes').execute({ query: 'tea' })
    expect(plain.text).not.toMatch(/removed|secret/iu)
  })

  it('says nothing about secrets when the note held none', async () => {
    const { tool } = await saveNoteTool()
    const result = await tool.execute({ text: 'Answers in Spanish.' })
    expect(result.text).not.toMatch(/removed|secret/iu)
  })
})

describe('withReturnedNoteScrubbing (ADR 0097)', () => {
  it("scrubs a listed or found note's text, details and passage before they reach the agent", async () => {
    const { provider } = recordingProvider()
    const page: Note = { ...note, readOnly: true, text: `Keys ${AWS_KEY}` }
    const holding: MemoryProviderShape = {
      ...provider,
      kind: 'extension',
      list: () => Effect.succeed({ notes: [page] }),
      search: () =>
        Effect.succeed({ results: [{ note: page, score: 2, passage: `the key ${API_KEY}` }] }),
    }
    const scrubbed: Note = {
      ...page,
      text: 'Keys [REDACTED_ACCESS_KEY]',
      details: 'Backup AWS key [REDACTED_ACCESS_KEY]',
    }

    const wrapped = withReturnedNoteScrubbing(holding)
    const { results } = await Effect.runPromise(
      wrapped.search({ scope: PERSONAL_NOTES, query: 'key' }),
    )
    const { notes } = await Effect.runPromise(wrapped.list({ scope: PERSONAL_NOTES }))

    expect(results).toEqual([{ note: scrubbed, score: 2, passage: 'the key [REDACTED_API_KEY]' }])
    expect(notes).toEqual([scrubbed])
  })
})
