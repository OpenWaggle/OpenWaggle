import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { noteApprovalReasonText } from '../../../domain/memory/outside-content'
import type { AgentKernelMemoryTool } from '../../../ports/agent-kernel-memory'
import { MemoryProviderRefusal, type MemoryProviderShape } from '../../../ports/memory-provider'
import { createMemoryProviderCoordinator } from '../memory-provider-coordinator'
import type { NoteMutationApproval } from '../note-mutation-approval'
import { prepareRunMemory } from '../run-memory'
import { createRunToolRecord } from '../run-tool-record'
import { inMemoryProvider, testNote } from './memory-providers.test-support'

const VAULT = 'ext:obsidian/vault'
const COMB_ID = 'n_01kcm3x5r0a1b2c3d4e5f6g7h8'
const NOTES_ON = { ...DEFAULT_SETTINGS, memoryInChats: true }

function harness(options: { vaultLoad: 'always' | 'on-demand' | null; destination?: string }) {
  const comb = inMemoryProvider({
    key: 'comb',
    name: 'Comb',
    notes: [testNote(COMB_ID, 'Answers in Spanish.', { load: 'on-demand' })],
  })
  const vault = inMemoryProvider({
    key: VAULT,
    name: 'Vault',
    notes:
      options.vaultLoad === null
        ? []
        : [testNote(`${VAULT}:Travel.md`, 'Window seat.', { load: options.vaultLoad })],
  })
  let refuses = false
  const save: MemoryProviderShape['save'] = (request) =>
    refuses
      ? Effect.fail(new MemoryProviderRefusal('Vault refused: It is locked.'))
      : vault.coordinated.provider.save(request)
  const { provider } = createMemoryProviderCoordinator({
    comb: comb.coordinated,
    extensions: () => [{ ...vault.coordinated, provider: { ...vault.coordinated.provider, save } }],
    choices: () =>
      Effect.succeed({
        memoryProvidersEnabled: { [VAULT]: true },
        memorySaveDestination: options.destination ?? 'comb',
      }),
  })
  const record = createRunToolRecord({
    sessionId: 'chat-1',
    hiveWake: false,
    changeRequestWatchWake: false,
    visualizationCheckWake: false,
  })
  const asked: unknown[] = []
  const approval: NoteMutationApproval = {
    decide: () => {
      asked.push(record.outsideContent())
      return Promise.resolve({ kind: 'go-ahead' })
    },
  }
  const prepare = () =>
    Effect.runPromise(
      prepareRunMemory({
        settings: NOTES_ON,
        session: { id: SessionId('chat-1'), projectPath: null, chatFolderPath: '/chats/one' },
        worker: false,
        scheduledTask: false,
        provider,
        environment: { current: () => Effect.succeed('env-home') },
        approval,
        onProviderNotesRead: record.providerNotesRead,
      }),
    )
  return {
    prepare,
    record,
    asked,
    refuseWrites: () => {
      refuses = true
    },
  }
}

function toolNamed(tools: readonly AgentKernelMemoryTool[] | undefined, name: string) {
  const tool = tools?.find((candidate) => candidate.name === name)
  if (tool === undefined) throw new Error(`No ${name} tool`)
  return tool
}

describe('notes from an extension’s Memory provider are outside content (ADR 0088, ADR 0097)', () => {
  it('counts a search that returns one of them, so a later save asks the user', async () => {
    const { prepare, record, asked } = harness({ vaultLoad: 'on-demand' })
    const memory = await prepare()
    expect(record.outsideContent()).toBeNull()

    await toolNamed(memory?.tools, 'search_notes').execute({ query: 'seat' })
    await toolNamed(memory?.tools, 'save_note').execute({ text: 'Prefers the window.' })

    expect(record.outsideContent()).toEqual({ kind: 'memory-provider' })
    expect(asked).toEqual([{ kind: 'memory-provider' }])
  })

  it('counts a save the provider refuses in its own words', async () => {
    const { prepare, record, refuseWrites } = harness({ vaultLoad: null, destination: VAULT })
    refuseWrites()
    const memory = await prepare()

    const result = await toolNamed(memory?.tools, 'save_note').execute({ text: 'Likes tea.' })

    expect(result.text).toContain('Vault refused: It is locked.')
    expect(record.outsideContent()).toEqual({ kind: 'memory-provider' })
  })

  it('does not count a search that returns only Comb’s notes', async () => {
    const { prepare, record } = harness({ vaultLoad: 'on-demand' })
    const memory = await prepare()

    await toolNamed(memory?.tools, 'search_notes').execute({ query: 'Spanish' })

    expect(record.outsideContent()).toBeNull()
  })

  it('counts a Run whose opening holds one of them from its start', async () => {
    const { prepare, record } = harness({ vaultLoad: 'always' })

    const memory = await prepare()

    expect(memory?.opening).toMatchObject({
      kind: 'loaded',
      text: expect.stringContaining('Window seat.'),
    })
    expect(record.outsideContent()).toEqual({ kind: 'memory-provider' })
  })

  it('does not count an opening that holds only Comb’s notes', async () => {
    const { prepare, record } = harness({ vaultLoad: null })

    await prepare()

    expect(record.outsideContent()).toBeNull()
  })

  it('keeps the first outside content the Run read', () => {
    const record = createRunToolRecord({
      sessionId: 'chat-1',
      hiveWake: true,
      changeRequestWatchWake: false,
      visualizationCheckWake: false,
    })

    record.providerNotesRead()

    expect(record.outsideContent()).toEqual({ kind: 'worker-result' })
  })

  it('tells the person why a save waits', () => {
    expect(
      noteApprovalReasonText({ kind: 'outside-content', content: { kind: 'memory-provider' } }),
    ).toBe("This turn read notes from an extension's Memory provider, so a save needs your OK.")
  })
})
