import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SIDEBAR_PAGE_IDS, SIDEBAR_PAGE_LABELS } from '@/shared/lib/sidebar-pages'
import { formatShortcutBinding } from '@/shared/lib/shortcut-display'
import {
  type CoreCommandActions,
  createCoreCommandItems,
  createRecentProjectItems,
} from '../global-command-core-items'
import { createRecentSessionItems } from '../recent-session-items'

const loggerWarn = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/logger', () => ({
  createRendererLogger: () => ({ warn: loggerWarn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

function actions(overrides: Partial<CoreCommandActions> = {}) {
  return {
    compactSession: vi.fn().mockResolvedValue(undefined),
    copySessionLink: vi.fn(),
    finish: (action) => action(),
    navigateTo: vi.fn(),
    newSession: vi.fn(),
    openBuiltInPanel: vi.fn(),
    openCommandSurface: vi.fn(),
    openFeedbackModal: vi.fn(),
    openNewSessionModal: vi.fn(),
    openCloneRepositoryModal: vi.fn(),
    requestSessionCommand: vi.fn(),
    routeToSession: vi.fn(),
    prefetchSession: vi.fn(),
    selectProject: vi.fn().mockResolvedValue(undefined),
    setProjectPath: vi.fn().mockResolvedValue(undefined),
    toggleSidebar: vi.fn(),
    toggleSessionSummary: vi.fn(),
    toggleTerminal: vi.fn(),
    newTerminal: vi.fn(),
    newSideTerminal: vi.fn(),
    splitTerminal: vi.fn(),
    splitTerminalVertical: vi.fn(),
    toggleSidePanelMaximized: vi.fn(),
    closeActiveTerminal: vi.fn(async () => undefined),
    ...overrides,
  } satisfies CoreCommandActions
}

describe('global command core items', () => {
  it('offers compaction as a global application action', () => {
    const commandActions = actions()
    const compact = createCoreCommandItems(DEFAULT_SETTINGS, commandActions).find(
      (item) => item.id === 'compact-session',
    )

    expect(compact?.label).toBe('Compact session')
    compact?.action()
    expect(commandActions.compactSession).toHaveBeenCalledOnce()
  })

  it('offers Clone a repository… wherever a project is added, and opens its dialog', () => {
    const commandActions = actions()
    const clone = createCoreCommandItems(DEFAULT_SETTINGS, commandActions).find(
      (item) => item.id === 'clone-repository',
    )

    expect(clone?.label).toBe('Clone a repository…')
    expect(clone?.section).toBe('Project')
    clone?.action()
    expect(commandActions.openCloneRepositoryModal).toHaveBeenCalledOnce()
  })

  it('offers the open Session link with its shortcut, and nothing without a Session', () => {
    const commandActions = actions()
    const copy = createCoreCommandItems(DEFAULT_SETTINGS, commandActions, {
      sessionId: 'session-1',
      openablePanelIds: new Set(),
    }).find((item) => item.id === 'copy-session-link')

    expect(copy?.label).toBe('Copy session link')
    expect(copy?.trailing).toBe(
      formatShortcutBinding(DEFAULT_SETTINGS.shortcutBindings['session.copyLink']),
    )
    expect(copy?.trailing).not.toBe('')
    copy?.action()
    expect(commandActions.copySessionLink).toHaveBeenCalledWith('session-1')
    expect(
      createCoreCommandItems(DEFAULT_SETTINGS, commandActions, {
        sessionId: null,
        openablePanelIds: new Set(),
      }).some((item) => item.id === 'copy-session-link'),
    ).toBe(false)
  })

  it('shows Copy session link as unassigned only while an openable panel takes its chord', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      extensionPanelShortcutBindings: {
        'extension:acme:notes': { key: 'L', mod: true, alt: true },
      },
    }
    const hint = (openablePanelIds: ReadonlySet<string>) =>
      createCoreCommandItems(settings, actions(), {
        sessionId: 'session-1',
        openablePanelIds,
      }).find((item) => item.id === 'copy-session-link')?.trailing

    expect(hint(new Set(['extension:acme:notes']))).toBe(formatShortcutBinding(null))
    // The panel cannot open in this project, so the chord still copies the link.
    expect(hint(new Set())).toBe(
      formatShortcutBinding(DEFAULT_SETTINGS.shortcutBindings['session.copyLink']),
    )
  })

  it('offers every Sidebar page under Open, named as its row is', () => {
    const commandActions = actions()
    const items = createCoreCommandItems(DEFAULT_SETTINGS, commandActions)
    const open = items.filter((item) => item.section === 'Open').map((item) => item.label)

    expect(open).toEqual(['Settings', ...SIDEBAR_PAGE_IDS.map((page) => SIDEBAR_PAGE_LABELS[page])])
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length)

    items.find((item) => item.label === 'Scheduled tasks')?.action()
    expect(commandActions.navigateTo).toHaveBeenCalledExactlyOnceWith('scheduled')
  })

  it('offers Session Summary as a view command', () => {
    const commandActions = actions()
    const toggle = createCoreCommandItems(DEFAULT_SETTINGS, commandActions).find(
      (item) => item.id === 'toggle-session-summary',
    )

    expect(toggle?.label).toBe('Toggle Session Summary')
    toggle?.action()
    expect(commandActions.toggleSessionSummary).toHaveBeenCalledOnce()
  })

  it('offers side-panel terminal creation and maximize routes without an existing terminal', () => {
    const commandActions = actions()
    const items = createCoreCommandItems(DEFAULT_SETTINGS, commandActions)

    items.find((item) => item.id === 'new-side-terminal')?.action()
    items.find((item) => item.id === 'toggle-side-panel-maximized')?.action()

    expect(commandActions.newSideTerminal).toHaveBeenCalledOnce()
    expect(commandActions.toggleSidePanelMaximized).toHaveBeenCalledOnce()
  })

  it('shows running-terminal status on the matching recent session only', () => {
    const commandActions = actions()
    const items = createRecentSessionItems(
      [
        {
          id: SessionId('session-running'),
          title: 'Dev server',
          projectPath: '/repo',
          createdAt: 1,
          updatedAt: 2,
        },
        {
          id: SessionId('session-idle'),
          title: 'Idle task',
          projectPath: '/repo',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      commandActions,
      new Map([['session-running', 2]]),
    )

    expect(items.find((item) => item.id === 'session:session-running')?.trailingBadge).toBe(
      '2 terminals running',
    )
    expect(items.find((item) => item.id === 'session:session-idle')?.trailingBadge).toBeUndefined()
  })

  it('reads a recent Session ahead through its intent, without opening it', () => {
    const commandActions = actions()
    const [item] = createRecentSessionItems(
      [
        {
          id: SessionId('session-1'),
          title: 'Task',
          projectPath: '/repo',
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      commandActions,
    )

    item?.onIntent?.()

    expect(commandActions.prefetchSession).toHaveBeenCalledWith('session-1', '/repo')
    expect(commandActions.routeToSession).not.toHaveBeenCalled()
  })

  it("searches a Chat's own folder, and names it as the chat's (ADR 0076)", () => {
    const commandActions = actions()
    const items = createCoreCommandItems(DEFAULT_SETTINGS, commandActions, undefined, {
      chat: true,
    })
    const byId = (id: string) => items.find((item) => item.id === id)

    expect(byId('go-to-file')).toMatchObject({
      label: 'Go to file',
      description: "Fuzzy search files in this chat's folder",
      section: 'Chat',
    })
    expect(byId('search-project-contents')).toMatchObject({
      label: 'Search chat contents',
      description: "Find matching lines across this chat's files",
      section: 'Chat',
    })
    // A Chat is not in a project, so there is no other project to start in.
    expect(byId('new-session-other-project')?.label).toBe('New session in a project')
    expect(byId('new-session')?.description).toBe('Choose a project or start a chat')
    byId('new-session')?.action()
    expect(commandActions.openNewSessionModal).toHaveBeenCalledOnce()
    byId('search-project-contents')?.action()
    expect(commandActions.openCommandSurface).toHaveBeenCalledWith('content')
  })

  it('describes a recent Chat as a chat, not as a Session with no project', () => {
    const [chat, project] = createRecentSessionItems(
      [
        {
          id: SessionId('chat-1'),
          title: 'Split the rent',
          projectPath: null,
          chatFolderPath: '/home/me/.openwaggle/chats/2026-12-04-split-the-rent-chat0001',
          createdAt: 1,
          updatedAt: 3,
        },
        {
          id: SessionId('session-1'),
          title: 'Task',
          projectPath: '/repo',
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      actions(),
    )

    expect(chat?.description).toBe('Chat')
    expect(project?.description).toBe('repo')
  })

  it('settles a failed recent-project open instead of floating its rejection', async () => {
    // The palette fires setProjectPath with `void`, so a transient Settings IPC failure used
    // to surface as an unhandled renderer rejection (Sentry issue OPENWAGGLE-6).
    const commandActions = actions({
      setProjectPath: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:443')),
    })
    const settings = { ...DEFAULT_SETTINGS, recentProjects: ['/other-project'] }
    const item = createRecentProjectItems(settings, [], commandActions).find(
      (entry) => entry.id === 'project:/other-project',
    )

    item?.action()

    await waitFor(() =>
      expect(loggerWarn).toHaveBeenCalledWith('Failed to open the recent project', {
        error: expect.stringContaining('ECONNREFUSED'),
      }),
    )
    // The Session is neither routed nor started, so nothing else runs.
    expect(commandActions.routeToSession).not.toHaveBeenCalled()
    expect(commandActions.newSession).not.toHaveBeenCalled()
  })
})
