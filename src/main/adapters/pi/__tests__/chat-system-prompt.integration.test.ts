import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  type Context,
  fauxAssistantMessage,
  fauxProvider,
  getCurrentSystemMessage,
  getCurrentSystemPrompt,
  getSystemMessageText,
} from '@earendil-works/pi-ai'
import {
  createAgentSessionFromServices,
  type ExtensionFactory,
  SessionManager,
} from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionId } from '@shared/types/brand'
import { chatOpening } from '../chat-system-prompt'
import { createRunTrustedExtensionFactories } from '../pi-agent-kernel-run'
import { createPiRuntimeServices, getPiAgentDir } from '../pi-provider-catalog'
import type { PiRuntimeServicesOptions } from '../pi-provider-resources'

/**
 * The agent in a Chat gets OpenWaggle's opening in place of Pi's coding one, and keeps
 * everything Pi writes after it (ADR 0076). These run the real OpenWaggle runtime against a faux
 * model and read the system prompt of the request it receives.
 */

const directories: string[] = []
const agentFiles: string[] = []

afterEach(() => {
  for (const entry of [...directories.splice(0), ...agentFiles.splice(0)]) {
    rmSync(entry, { recursive: true, force: true })
  }
})

const PI_OPENING =
  'You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.'
const SCRATCH_APPENDIX = '## Session scratch directory\nScratch guidance.'

function temporaryDirectory(prefix: string) {
  const directory = mkdtempSync(path.join(tmpdir(), prefix))
  directories.push(directory)
  return directory
}

/** A file in Pi's own folder, as a user writes `SYSTEM.md` or `APPEND_SYSTEM.md` there. */
function writeAgentFile(relativePath: string, content: string) {
  const file = path.join(getPiAgentDir(), relativePath)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content)
  agentFiles.push(path.join(getPiAgentDir(), relativePath.split('/')[0] ?? relativePath))
}

/** The tools OpenWaggle gives every Run, built as the Host builds them; none is executed here. */
function runTrustedTools(cwd: string, chat: boolean) {
  return createRunTrustedExtensionFactories({
    sessionId: SessionId('7c9e6679-7425-40de-944b-e07fc1f90ae7'),
    runId: '0d8bec21-9e09-4ace-bb66-66b1677cc926',
    projectPath: cwd,
    chat,
    browserPreview: { trustedExtensionFactories: [], systemPromptAppendices: [] },
    projectActions: fromPartial({}),
    docs: fromPartial({}),
    docsBundlePath: null,
    visualizationCheck: fromPartial({}),
  })
}

/** The leading system message of the first request a Run in `cwd` sends its model. */
async function firstRequestSystemMessage(cwd: string, options: PiRuntimeServicesOptions = {}) {
  const services = await createPiRuntimeServices(cwd, options)
  const faux = fauxProvider({
    provider: 'chat-prompt-provider',
    models: [{ id: 'chat-prompt-model', contextWindow: 200_000, maxTokens: 1_000 }],
  })
  services.modelRuntime.registerNativeProvider(faux.provider)
  await services.modelRuntime.setRuntimeApiKey(faux.provider.id, 'test-key')
  const requests: Context[] = []
  faux.setResponses([
    (context) => {
      requests.push(context)
      return fauxAssistantMessage('OK')
    },
  ])
  const { session } = await createAgentSessionFromServices({
    services,
    sessionManager: SessionManager.inMemory(cwd),
    model: faux.getModel(),
  })
  try {
    await session.prompt('hello')
  } finally {
    session.dispose()
    await services.modelRuntime.refresh({ allowNetwork: false })
  }
  const leading = requests[0]?.messages[0]
  if (leading?.role !== 'system') throw new Error('The request has no leading system message')
  return leading
}

/** The context of each Run's first request, every Run continuing the same Session. */
async function runsOfOneSession(cwd: string, runs: readonly PiRuntimeServicesOptions[]) {
  const sessionManager = SessionManager.inMemory(cwd)
  const requests: Context[] = []
  for (const options of runs) {
    const services = await createPiRuntimeServices(cwd, options)
    const faux = fauxProvider({
      provider: 'chat-prompt-provider',
      models: [{ id: 'chat-prompt-model', contextWindow: 200_000, maxTokens: 1_000 }],
    })
    services.modelRuntime.registerNativeProvider(faux.provider)
    await services.modelRuntime.setRuntimeApiKey(faux.provider.id, 'test-key')
    faux.setResponses([
      (context) => {
        requests.push(structuredClone(context))
        return fauxAssistantMessage('OK')
      },
    ])
    const { session } = await createAgentSessionFromServices({
      services,
      sessionManager,
      model: faux.getModel(),
    })
    try {
      await session.prompt('hello')
    } finally {
      session.dispose()
      await services.modelRuntime.refresh({ allowNetwork: false })
    }
  }
  return requests
}

async function firstRequestPrompt(cwd: string, options: PiRuntimeServicesOptions = {}) {
  return getSystemMessageText(await firstRequestSystemMessage(cwd, options))
}

function writeUserPiResources() {
  writeAgentFile('APPEND_SYSTEM.md', 'Always answer in metric units.')
  writeAgentFile('AGENTS.md', 'The user lives in Lisbon.')
  writeAgentFile(
    'skills/rent-split/SKILL.md',
    '---\nname: rent-split\ndescription: Use when splitting a bill between flatmates.\n---\nSplit it.',
  )
}

describe('the system prompt of a Chat', () => {
  it("puts OpenWaggle's opening, naming the Chat folder, where Pi's opening was", async () => {
    const folder = temporaryDirectory('openwaggle-chat-folder-')

    const prompt = await firstRequestPrompt(folder, { chat: { folderPath: folder } })

    expect(prompt.startsWith(`${chatOpening(folder)}\n\n<tools>\n`)).toBe(true)
    expect(prompt).not.toContain(PI_OPENING)
    expect(prompt).toContain(`Its folder is ${folder}. Put files you make`)
  })

  it('offers no project actions or source control, which act on a project', async () => {
    const folder = temporaryDirectory('openwaggle-chat-folder-')
    const projectActionsRule = "This Workspace's saved project actions and dev servers"
    const sourceControlRule = 'PRs (pull_request_*), issues (issue_*), host setup (source_control)'

    const project = await firstRequestPrompt(folder, {
      trustedExtensionFactories: runTrustedTools(folder, false),
    })
    const chat = await firstRequestPrompt(folder, {
      chat: { folderPath: folder },
      trustedExtensionFactories: runTrustedTools(folder, true),
    })

    expect(project).toContain(projectActionsRule)
    expect(project).toContain(sourceControlRule)
    expect(chat).not.toContain(projectActionsRule)
    expect(chat).not.toContain(sourceControlRule)
    // The rest of OpenWaggle's tools stay: a Chat reads the docs as a project Session does.
    expect(chat).toContain('openwaggle_docs')
  })

  it('keeps everything Pi writes after its opening, in its order and byte for byte', async () => {
    const folder = temporaryDirectory('openwaggle-chat-folder-')
    writeUserPiResources()

    const project = await firstRequestPrompt(folder)
    const chat = await firstRequestPrompt(folder, { chat: { folderPath: folder } })

    // The comparison means something only if Pi wrote all of these for the project Session.
    expect(project.startsWith(`${PI_OPENING}\n\n<tools>\n`)).toBe(true)
    for (const tag of ['<rules>', '<docs>', '<addendum>', '<project_context>', '<skills>']) {
      expect(project).toContain(tag)
    }
    expect(project).toContain('Always answer in metric units.')
    expect(chat).toBe(project.replace(PI_OPENING, chatOpening(folder)))
  })

  it('still tells the agent how to load web search, which every Run has (ADR 0077)', async () => {
    const folder = temporaryDirectory('openwaggle-chat-folder-')

    const prompt = await firstRequestPrompt(folder, {
      chat: { folderPath: folder },
      webAccess: true,
    })

    expect(prompt.startsWith(`${chatOpening(folder)}\n\n<tools>\n`)).toBe(true)
    expect(prompt).toContain('- Web search and page reading (web_search, fetch_content')
  })

  it("keeps OpenWaggle's Session sections and the global APPEND_SYSTEM.md, which a project Run leaves out", async () => {
    const folder = temporaryDirectory('openwaggle-chat-folder-')
    writeUserPiResources()
    const runOptions = { systemPromptAppendices: [SCRATCH_APPENDIX] }

    const project = await firstRequestSystemMessage(folder, runOptions)
    const chat = await firstRequestSystemMessage(folder, {
      ...runOptions,
      chat: { folderPath: folder },
    })

    expect(project.sections?.openwaggle_session_directories).toContain('Scratch guidance.')
    expect(chat.sections?.openwaggle_session_directories).toBe(
      project.sections?.openwaggle_session_directories,
    )
    // Unchanged for a project: OpenWaggle's Run has never loaded APPEND_SYSTEM.md there.
    expect(project.sections?.addendum).toBeUndefined()
    expect(chat.sections?.addendum).toBe('<addendum>\nAlways answer in metric units.\n</addendum>')
  })

  it('lists the tools an earlier extension narrowed the Run to, as Pi does', async () => {
    const folder = temporaryDirectory('openwaggle-chat-folder-')
    const readOnly: ExtensionFactory = (pi) => {
      pi.on('before_agent_start', () => {
        pi.setActiveTools(['read'])
        return undefined
      })
    }

    const project = await firstRequestPrompt(folder, { extensionFactories: [readOnly] })
    const chat = await firstRequestPrompt(folder, {
      extensionFactories: [readOnly],
      chat: { folderPath: folder },
    })

    expect(project).toContain('<tools>\n- read: Read file contents\n\nAdditional tools')
    expect(chat).toBe(project.replace(PI_OPENING, chatOpening(folder)))
  })

  it('changes the opening of a continuing Session from its next Run, with a system update', async () => {
    const folder = temporaryDirectory('openwaggle-chat-folder-')

    // A Chat, then the same Session after a move to a project.
    const [asChat, asProject] = await runsOfOneSession(folder, [
      { chat: { folderPath: folder } },
      {},
    ])
    const project = await firstRequestSystemMessage(folder)

    expect(getCurrentSystemPrompt(asChat?.messages ?? [])).toBe(
      getSystemMessageText(project).replace(PI_OPENING, chatOpening(folder)),
    )
    // The transcript keeps the Chat's prompt and the Run adds a system message that patches it.
    const update = asProject?.messages.filter((message) => message.role === 'system').at(-1)
    expect(Object.keys(update?.role === 'system' ? (update.sections ?? {}) : {})).toEqual([
      'preamble',
      'tools',
      'rules',
      'docs',
    ])
    // A model that takes no mid-conversation system message gets the replayed prompt instead:
    // a new Session's sections, with the added ones last.
    const replayed = getCurrentSystemMessage(asProject?.messages ?? [])
    expect(replayed?.sections).toEqual(project.sections)
    expect(Object.keys(replayed?.sections ?? {}).slice(-3)).toEqual(['tools', 'rules', 'docs'])
  })

  it('adds the Chat instructions right after the opening', async () => {
    const folder = temporaryDirectory('openwaggle-chat-folder-')

    const prompt = await firstRequestPrompt(folder, {
      chat: { folderPath: folder, instructions: '  Answer in Portuguese.\n' },
    })

    expect(
      prompt.startsWith(
        `${chatOpening(folder)}\n\n<chat_instructions>\nAnswer in Portuguese.\n</chat_instructions>\n\n<tools>\n`,
      ),
    ).toBe(true)
  })

  it('adds nothing for empty Chat instructions', async () => {
    const folder = temporaryDirectory('openwaggle-chat-folder-')

    const without = await firstRequestPrompt(folder, { chat: { folderPath: folder } })
    const blank = await firstRequestPrompt(folder, {
      chat: { folderPath: folder, instructions: ' \n ' },
    })

    expect(blank).toBe(without)
  })

  it("lets the user's own SYSTEM.md replace the Chat opening, still naming the Chat folder", async () => {
    const folder = temporaryDirectory('openwaggle-chat-folder-')
    writeAgentFile('SYSTEM.md', 'You are my butler.')

    const project = await firstRequestPrompt(folder)
    const chat = await firstRequestPrompt(folder, {
      chat: { folderPath: folder, instructions: 'Answer in Portuguese.' },
    })

    // As in a project Session, SYSTEM.md is the whole opening and Pi writes no tools or rules.
    expect(project.startsWith('You are my butler.\n\n<skills>')).toBe(true)
    expect(project).not.toContain('<tools>')
    expect(chat).toBe(
      project.replace(
        'You are my butler.',
        [
          'You are my butler.',
          `This is a chat with no project. Its folder is ${folder}.`,
          '<chat_instructions>\nAnswer in Portuguese.\n</chat_instructions>',
        ].join('\n\n'),
      ),
    )
  })
})
