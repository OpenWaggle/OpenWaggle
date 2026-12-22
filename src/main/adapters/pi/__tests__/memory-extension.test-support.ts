import path from 'node:path'
import {
  collapseSystemMessages,
  fauxAssistantMessage,
  fauxProvider,
  getInitialSystemMessage,
  getSystemMessageText,
  InMemoryCredentialStore,
  type TranscriptContext,
} from '@earendil-works/pi-ai'
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import type { NoteToolProvider } from '../../../application/memory/note-tool-providers'
import { prepareRunMemory } from '../../../application/memory/run-memory'
import type { AgentKernelRunMemory } from '../../../ports/agent-kernel-memory'
import type { MemoryProviderShape } from '../../../ports/memory-provider'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createCombMemoryProvider } from '../../memory/comb-memory-provider'
import { createFileSeenNotesStore } from '../../memory/file-seen-notes-store'
import { createMemoryExtension, MEMORY_PROMPT_SECTION } from '../memory-extension'

interface HarnessOptions {
  /** Pi's compaction settings; a small `maxThresholdTokens` compacts before a Run's request. */
  readonly compaction?: { readonly keepRecentTokens?: number; readonly maxThresholdTokens?: number }
  /** The Host's Memory over the harness's Comb, when a test runs more providers than Comb. */
  readonly memory?: (comb: MemoryProviderShape) => Promise<HarnessMemory>
}

/** The provider the Runs use and the providers their note tools may name (ADR 0097). */
export interface HarnessMemory {
  readonly provider: MemoryProviderShape
  readonly providers?: readonly NoteToolProvider[]
}

interface RunOptions {
  readonly worker?: boolean
}

/** Pi Sessions that open their file again for each Run, as OpenWaggle's Runs do. */
export async function createHarness(options: HarnessOptions = {}) {
  const directory = await temporaryTestDirectory('memory-extension-')
  const faux = fauxProvider({
    provider: 'memory-provider',
    models: [{ id: 'memory-model', contextWindow: 100_000, maxTokens: 10_000 }],
  })
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    refreshOnCreate: false,
  })
  modelRuntime.registerNativeProvider(faux.provider)
  await modelRuntime.setRuntimeApiKey(faux.provider.id, 'memory-key')
  const settingsManager = SettingsManager.inMemory({
    retry: { enabled: false },
    compaction: { keepRecentTokens: 10, ...options.compaction },
  })
  const comb = createCombMemoryProvider({ personalFolder: path.join(directory, 'notes') })
  const hostMemory: HarnessMemory = options.memory ? await options.memory(comb) : { provider: comb }
  const { provider } = hostMemory
  const seenNotes = createFileSeenNotesStore(path.join(directory, 'seen-notes'))
  const sessionFiles = new Map<string, string>()
  const requests: TranscriptContext[] = []

  function sessionFileOf(chatId: string) {
    let file = sessionFiles.get(chatId)
    if (!file) {
      const created = SessionManager.create(
        directory,
        path.join(directory, chatId),
      ).getSessionFile()
      if (!created) throw new Error('Expected a file-backed Pi session')
      file = created
      sessionFiles.set(chatId, file)
    }
    return file
  }

  /** The Memory of a Chat Run (a Worker's, if asked), as the agent-run preflight prepares it. */
  const preparedChats = new Set<string>()

  async function prepare(chatId: string, runOptions: RunOptions = {}) {
    preparedChats.add(chatId)
    const memory = await Effect.runPromise(
      prepareRunMemory({
        settings: { ...DEFAULT_SETTINGS, memoryInChats: true },
        session: { id: SessionId(chatId), projectPath: null, chatFolderPath: directory },
        worker: runOptions.worker === true,
        scheduledTask: false,
        provider,
        ...(hostMemory.providers === undefined ? {} : { providers: hostMemory.providers }),
        environment: { current: () => Effect.succeed('env-home') },
        approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
        seenNotes,
      }),
    )
    if (!memory) throw new Error('Expected the Chat Run to get Memory')
    return memory
  }

  /** One Chat Run with Memory (a Worker's, if asked), answering with the given model turns. */
  async function run(
    chatId: string,
    prompt: string,
    turns: readonly ReturnType<typeof fauxAssistantMessage>[],
    runOptions: RunOptions = {},
  ) {
    await runWith(chatId, prompt, turns, await prepare(chatId, runOptions))
  }

  async function openSession(chatId: string, memory?: AgentKernelRunMemory) {
    const resourceLoader = new DefaultResourceLoader({
      cwd: directory,
      agentDir: directory,
      settingsManager,
      extensionFactories: memory ? [createMemoryExtension(memory)] : [],
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
    })
    await resourceLoader.reload()
    const { session } = await createAgentSession({
      cwd: directory,
      agentDir: directory,
      model: faux.getModel(),
      modelRuntime,
      resourceLoader,
      sessionManager: SessionManager.open(sessionFileOf(chatId), directory),
      settingsManager,
      noTools: 'builtin',
    })
    // Starts the session for its extensions, as OpenWaggle's Runs do (`pi-session-lifecycle.ts`).
    await session.bindExtensions({})
    return session
  }

  async function runWith(
    chatId: string,
    prompt: string,
    turns: readonly ReturnType<typeof fauxAssistantMessage>[],
    memory: AgentKernelRunMemory,
  ) {
    const session = await openSession(chatId, memory)
    faux.setResponses(
      turns.map((turn) => (context) => {
        requests.push(context)
        return turn
      }),
    )
    try {
      await session.prompt(prompt)
    } finally {
      session.dispose()
    }
  }

  /** Compacts a Chat between Runs, as the user's Compact command does. */
  async function compact(chatId: string) {
    const session = await openSession(chatId)
    faux.setResponses([fauxAssistantMessage('Summary of the conversation so far.')])
    try {
      await session.compact()
    } finally {
      session.dispose()
    }
  }

  async function dispose() {
    // A delivered update is recorded in the background; a read waits for the record's writes.
    await Promise.all([...preparedChats].map((chatId) => Effect.runPromise(seenNotes.read(chatId))))
    await modelRuntime.refresh({ allowNetwork: false })
  }

  /** The plain entries Memory appended to a Chat's Pi file, oldest first. */
  function memoryEntries(chatId: string) {
    return SessionManager.open(sessionFileOf(chatId), directory)
      .getEntries()
      .flatMap((entry) =>
        entry.type === 'custom' && entry.customType.startsWith('openwaggle-memory-')
          ? [{ customType: entry.customType, data: entry.data }]
          : [],
      )
  }

  return { prepare, run, runWith, compact, requests, provider, comb, memoryEntries, dispose }
}

/**
 * The opening as a provider without mid-conversation system messages receives it: a section added
 * after a Session's first request arrives as a later system message, which this folds in.
 */
export function openingOf(context: TranscriptContext | undefined) {
  if (!context) throw new Error('Expected a provider request')
  const leading = getInitialSystemMessage(collapseSystemMessages(context).messages)
  if (!leading) throw new Error('The provider request has no leading system message')
  return getSystemMessageText(leading)
}

export function memorySection(context: TranscriptContext | undefined) {
  const match = new RegExp(
    `<${MEMORY_PROMPT_SECTION}>\\n([\\s\\S]*?)\\n</${MEMORY_PROMPT_SECTION}>`,
  ).exec(openingOf(context))
  return match?.[1]
}

export const UPDATE_HEADING = '## Notes changed (Memory)'

/** Each conversation message of a provider request, as text, oldest first. */
export function conversationOf(context: TranscriptContext | undefined) {
  if (!context) throw new Error('Expected a provider request')
  return context.messages
    .filter((message) => message.role !== 'system')
    .map((message) => JSON.stringify(message))
}

export function updatesIn(context: TranscriptContext | undefined) {
  return conversationOf(context).filter((message) => message.includes(UPDATE_HEADING))
}

export async function savedNotes(harness: Awaited<ReturnType<typeof createHarness>>) {
  const { notes } = await Effect.runPromise(harness.provider.list({ scope: { kind: 'personal' } }))
  return notes
}
