import { SessionId } from '@shared/types/brand'
import type { ScheduledTask } from '@shared/types/scheduled-task'
import type { SessionDetail } from '@shared/types/session'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useScheduledTasksMonitor } from '@/features/scheduled-tasks'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { scheduledTasksQueryKeys } from '@/queries/scheduled-tasks'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { heartbeatTask, scheduledTask } from '@/test-utils/scheduled-task-fixtures'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    manageProjectActions: vi.fn(async () => ({ type: 'runs', runs: [] })),
    listHiveTreeSessionCatalogPage: vi.fn(() => new Promise(() => undefined)),
  },
}))
/** The git working path, which follows the saved project in a draft, and the panels' inputs. */
const workspace = vi.hoisted(() => {
  const git: { workingPath: string | null } = { workingPath: null }
  return { git, sidePanelInputs: vi.fn() }
})
vi.mock('@/features/git/hooks', () => ({ useGit: () => workspace.git }))
vi.mock('@/features/extensions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/extensions')>()),
  useExtensionSidePanelContributions: (input: unknown) => {
    workspace.sidePanelInputs(input)
    return { error: null, loading: false, projectPaths: [], refetch: vi.fn(), registry: null }
  },
}))

import { useRightPanelModel } from '../useRightPanelModel'

const initialChat = useChatStore.getState()
const initialPreferences = usePreferencesStore.getState()

afterEach(() => {
  workspace.git.workingPath = null
  workspace.sidePanelInputs.mockClear()
  useChatStore.setState(initialChat, true)
  usePreferencesStore.setState(initialPreferences, true)
})

const CHAT = fromPartial<SessionDetail>({
  id: SessionId('chat-1'),
  title: 'Split the rent',
  projectPath: null,
  chatFolderPath: '/home/me/.openwaggle/chats/2026-11-12-split-the-rent-chat0001',
  messages: [],
})

function modelFor(session: SessionDetail) {
  useChatStore.setState({ activeSessionId: session.id, activeSession: session })
  return renderHookWithQueryClient(() => useRightPanelModel(false)).result.current
}

function reasons(session: SessionDetail) {
  return Object.fromEntries(
    modelFor(session).surfaces.map((surface) => [surface.id, surface.disabledReason]),
  )
}

describe('The Right panel in a Chat (ADR 0076)', () => {
  it('offers neither Changes nor Project Actions, which act on a project', () => {
    const model = modelFor(CHAT)
    expect(model.chat).toBe(true)

    const ids = model.surfaces.map((surface) => surface.id)
    expect(ids).not.toContain('changes')
    expect(ids).not.toContain('project-actions')
    expect(model.railSurfaces.map((surface) => surface.id)).not.toContain('changes')
  })

  it('opens Files, Browser, Scheduled, the Session Tree and Resources', () => {
    expect(reasons(CHAT)).toMatchObject({
      'all-panels': null,
      files: null,
      browser: null,
      'scheduled-tasks': null,
      'session-tree': null,
      resources: null,
      'linked-items': null,
    })
  })

  it('tells a new Chat its panels open after the first message, and offers no project panels', () => {
    useChatStore.setState({ activeSessionId: null, activeSession: null })
    const model = renderHookWithQueryClient(() => useRightPanelModel(false)).result.current

    const ids = model.surfaces.map((surface) => surface.id)
    expect(model.chat).toBe(true)
    expect(ids).not.toContain('changes')
    expect(ids).not.toContain('project-actions')
    expect(
      Object.fromEntries(model.surfaces.map((surface) => [surface.id, surface.disabledReason])),
    ).toMatchObject({
      'all-panels': 'Available after the first message',
      files: 'Available after the first message',
      browser: 'Available after the first message',
      'scheduled-tasks': 'Available after the first message',
      'session-tree': 'Available after the first message',
      resources: 'Available after the first message',
      'linked-items': 'Available after the first message',
    })
  })

  // The chat route clears the saved project for a Chat in the background, so it can still name the
  // project the person left: the draft decides that this is a Chat.
  it('treats a New chat draft as a new Chat while the saved project is still the previous one', () => {
    usePreferencesStore.setState({
      settings: { ...initialPreferences.settings, projectPath: '/repo/previous' },
    })
    workspace.git.workingPath = '/repo/previous'
    useChatStore.setState({
      activeSessionId: null,
      activeSession: null,
      draftSession: { projectPath: null },
    })
    const model = renderHookWithQueryClient(() => useRightPanelModel(false)).result.current

    expect(model.chat).toBe(true)
    expect(model.projectPath).toBeNull()
    expect(workspace.sidePanelInputs).toHaveBeenLastCalledWith(
      expect.objectContaining({ projectPath: null }),
    )
    expect(model.surfaces.map((surface) => surface.id)).not.toContain('changes')
    expect(
      Object.fromEntries(model.surfaces.map((surface) => [surface.id, surface.disabledReason])),
    ).toMatchObject({
      'all-panels': 'Available after the first message',
      files: 'Available after the first message',
      browser: 'Available after the first message',
      'scheduled-tasks': 'Available after the first message',
    })
  })

  it('keeps a project draft on the saved project', () => {
    usePreferencesStore.setState({
      settings: { ...initialPreferences.settings, projectPath: '/repo/previous' },
    })
    useChatStore.setState({
      activeSessionId: null,
      activeSession: null,
      draftSession: { projectPath: '/repo/previous' },
    })
    const model = renderHookWithQueryClient(() => useRightPanelModel(false)).result.current

    expect(model.chat).toBe(false)
    expect(model.projectPath).toBe('/repo/previous')
    expect(model.surfaces.map((surface) => surface.id)).toContain('changes')
    // A draft has a folder but no Session yet, so nothing is linked to it.
    const linkedItems = model.surfaces.find((surface) => surface.id === 'linked-items')
    expect(linkedItems?.disabledReason).toBe('Available after the first message')
  })

  it('keeps every panel in a project Session', () => {
    const session = fromPartial<SessionDetail>({
      id: SessionId('project-session'),
      title: 'Fix provider scoping',
      projectPath: '/repo/openwaggle',
      messages: [],
    })

    const model = modelFor(session)
    const ids = model.surfaces.map((surface) => surface.id)
    expect(model.chat).toBe(false)
    expect(ids).toContain('changes')
    expect(ids).toContain('project-actions')
  })
})

describe('The Scheduled rail marker in a Chat (ADR 0076)', () => {
  const NEEDS_YOU: ScheduledTask['attention'] = {
    reason: 'target-session-archived',
    message: 'The target Session was archived.',
    since: 1,
  }
  const PROJECT = '/repo/openwaggle'
  const PROJECT_SESSION = fromPartial<SessionDetail>({
    id: SessionId('project-session'),
    title: 'Fix provider scoping',
    projectPath: PROJECT,
    messages: [],
  })
  const intoChat = (sessionId: string) =>
    heartbeatTask({
      id: `into-${sessionId}`,
      projectPath: null,
      target: { kind: 'heartbeat', sessionId },
      attention: NEEDS_YOU,
    })
  const NEW_CHAT_EACH_TIME = scheduledTask({
    id: 'new-chat-each-time',
    projectPath: null,
    target: { kind: 'launch', projectPath: null, archiveFinishedSessions: false },
    attention: NEEDS_YOU,
  })
  const IN_PROJECT = scheduledTask({ projectPath: PROJECT, attention: NEEDS_YOU })

  /** The Scheduled rail marker, with the Scheduled task monitor the shell mounts. */
  function ScheduledRailMarker() {
    useScheduledTasksMonitor()
    const scheduled = useRightPanelModel(false).surfaces.find(
      (surface) => surface.id === 'scheduled-tasks',
    )
    return <output data-testid="scheduled-marker">{scheduled?.attention ? 'lit' : 'dark'}</output>
  }

  /** Whether the marker lights once the monitor has read `tasks`; no Session is a New chat draft. */
  async function scheduledAttention(
    session: SessionDetail | null,
    tasks: readonly ScheduledTask[],
  ) {
    useChatStore.setState(
      session === null
        ? { activeSessionId: null, activeSession: null, draftSession: { projectPath: null } }
        : { activeSessionId: session.id, activeSession: session },
    )
    const client = createRendererQueryClient()
    client.setQueryData(scheduledTasksQueryKeys.list(), tasks)
    const view = await renderInMemoryRouter(
      <QueryClientProvider client={client}>
        <ScheduledRailMarker />
      </QueryClientProvider>,
    )
    const lit = screen.getByTestId('scheduled-marker').textContent === 'lit'
    view.unmount()
    return lit
  }

  it("lights for a Heartbeat into this chat that needs you, as the chat's panel lists it", async () => {
    expect(await scheduledAttention(CHAT, [intoChat(String(CHAT.id))])).toBe(true)
  })

  it('lights for a task that starts a new chat each time and needs you', async () => {
    expect(await scheduledAttention(CHAT, [NEW_CHAT_EACH_TIME])).toBe(true)
  })

  it("stays dark for another chat's Heartbeat or a project's task, which the panel does not list", async () => {
    expect(await scheduledAttention(CHAT, [intoChat('other-chat'), IN_PROJECT])).toBe(false)
  })

  it('stays dark in a New chat draft for the project the saved preference still names', async () => {
    usePreferencesStore.setState({
      settings: { ...initialPreferences.settings, projectPath: PROJECT },
    })
    expect(await scheduledAttention(null, [IN_PROJECT])).toBe(false)
  })

  // The panel lists a Heartbeat by its Session (`placeInScope`), so one a moved Chat kept with no
  // project shows under Into this Session; the marker read only the task's project and stayed dark.
  it('lights in a Chat moved to a project for its own Heartbeat, as the panel lists it', async () => {
    expect(await scheduledAttention(PROJECT_SESSION, [intoChat(String(PROJECT_SESSION.id))])).toBe(
      true,
    )
  })

  it('still lights in a project Session for a task of its project, and only those', async () => {
    expect(await scheduledAttention(PROJECT_SESSION, [IN_PROJECT])).toBe(true)
    expect(await scheduledAttention(PROJECT_SESSION, [NEW_CHAT_EACH_TIME])).toBe(false)
  })
})
