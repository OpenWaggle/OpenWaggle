import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createMessageRow } from '../../lib/chat-message-row-model'
import { ChatPanelContent } from '../ChatPanel'
import { createSections, makeMessage, PROJECT_PATH } from './ChatPanel.test-utils'

const mocks = vi.hoisted(() => ({
  popOut: false,
  runSessionTerminalCommand: vi.fn(),
}))

vi.mock('@/shared/lib/window-role', () => ({
  isPopOutWindow: () => mocks.popOut,
  popOutSessionId: () => null,
  windowRole: () => ({ kind: 'main' as const }),
}))

vi.mock('@/features/terminal', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/features/terminal')>()
  return {
    ...original,
    runSessionTerminalCommand: mocks.runSessionTerminalCommand,
  }
})

vi.mock('@/shared/lib/syntax/syntax-service', () => ({
  syntaxService: {
    highlight: vi.fn(async (input?: { source: string; language: string; theme: string }) => ({
      status: 'plain-text' as const,
      language: input?.language ?? 'text',
      theme: input?.theme ?? 'dark-plus',
      lines: (input?.source ?? '').split('\n').map((line: string) => [{ content: line }]),
      elapsedMs: 0,
    })),
  },
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    activateSessionResourceOwner: vi.fn(),
    getSettings: vi.fn().mockResolvedValue({}),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getProjectPreferences: vi.fn().mockResolvedValue({}),
    getGitStatus: vi.fn().mockResolvedValue(null),
    listGitBranches: vi.fn().mockResolvedValue({ currentBranch: 'main', branches: [] }),
    onGitWorkingTreeChanged: vi.fn(() => () => undefined),
    onWaggleEvent: vi.fn(() => () => undefined),
    onWaggleTurnEvent: vi.fn(() => () => undefined),
  }),
}))

const SESSION_ID = SessionId('session-run-1')
const WORKTREE_PATH = '/test/worktrees/session-run-1'
const CHAT_FOLDER_PATH = '/test/chats/chat-1'

function renderWithSession(
  sessionOverrides: Partial<SessionDetail> | null = {},
  options: { readonly projectPath?: string | null } = {},
) {
  const message = makeMessage({
    id: 'assistant-1',
    role: 'assistant',
    parts: [
      { type: 'thinking', content: '```bash\necho from-thinking\n```' },
      {
        type: 'tool-result',
        toolCallId: 'orphan-tool-1',
        state: 'output-available',
        content: '```bash\necho from-tool-result\n```',
      },
      { type: 'text', content: 'Run this:\n\n```bash\nbun run typecheck\n```' },
    ],
  })
  const projectPath = options.projectPath === undefined ? PROJECT_PATH : options.projectPath
  const session =
    sessionOverrides === null
      ? null
      : fromPartial<SessionDetail>({
          id: SESSION_ID,
          projectPath,
          workspaceKind: 'worktree',
          worktreePath: WORKTREE_PATH,
          archived: false,
          messages: [],
          ...sessionOverrides,
        })
  const sections = createSections(
    {
      activeSessionId: SESSION_ID,
      projectPath,
      worktreePath: session?.worktreePath ?? null,
      workingPath: session ? (session.worktreePath ?? session.chatFolderPath ?? projectPath) : null,
      messages: [message],
      chatRows: [
        createMessageRow({
          message,
          meta: undefined,
          previousVisibleWaggleMeta: undefined,
          isStreaming: false,
          isLoading: false,
        }),
      ],
    },
    { session, projectPath },
  )
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ChatPanelContent sections={sections} />
    </QueryClientProvider>,
  )
  return { ...view, queryClient }
}

beforeEach(() => {
  mocks.popOut = false
  mocks.runSessionTerminalCommand.mockReset().mockReturnValue('term-1')
  useComposerStore.setState(useComposerStore.getInitialState())
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: { ...DEFAULT_SETTINGS, selectedModel: SupportedModelId('openai/gpt-5') },
    isLoaded: true,
  })
})

describe('ChatPanelContent transcript shell command runner', () => {
  it('runs a reply shell fence in the Session working path and skips reasoning fences', () => {
    const { queryClient } = renderWithSession()

    const button = screen.getByRole('button', { name: 'Run in terminal' })
    fireEvent.click(button)

    expect(mocks.runSessionTerminalCommand).toHaveBeenCalledExactlyOnceWith({
      ownerKey: String(SESSION_ID),
      cwd: WORKTREE_PATH,
      command: 'bun run typecheck',
      reuseIdle: true,
    })
    queryClient.clear()
  })

  it('omits Run in terminal in a Session pop-out window', () => {
    mocks.popOut = true
    const { queryClient } = renderWithSession()
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull()
    queryClient.clear()
  })

  it('runs a reply shell fence in a Chat session folder', () => {
    const { queryClient } = renderWithSession(
      {
        projectPath: null,
        workspaceKind: 'local',
        worktreePath: null,
        chatFolderPath: CHAT_FOLDER_PATH,
      },
      { projectPath: null },
    )

    fireEvent.click(screen.getByRole('button', { name: 'Run in terminal' }))
    expect(mocks.runSessionTerminalCommand).toHaveBeenCalledExactlyOnceWith({
      ownerKey: String(SESSION_ID),
      cwd: CHAT_FOLDER_PATH,
      command: 'bun run typecheck',
      reuseIdle: true,
    })
    queryClient.clear()
  })

  it('omits Run in terminal when the Session has no Working path', () => {
    const { queryClient } = renderWithSession(
      { projectPath: null, workspaceKind: 'local', worktreePath: null },
      { projectPath: null },
    )
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull()
    queryClient.clear()
  })

  it('omits Run in terminal in an archived Session', () => {
    const { queryClient } = renderWithSession({ archived: true })
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull()
    queryClient.clear()
  })

  it('omits Run in terminal while Session detail is still null', () => {
    const { queryClient } = renderWithSession(null)
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull()
    queryClient.clear()
  })
})
