import { SessionId } from '@shared/types/brand'
import type { ScheduledTask } from '@shared/types/scheduled-task'
import type { SessionDetail } from '@shared/types/session'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useScheduledTasksMonitor } from '@/features/scheduled-tasks'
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
vi.mock('@/features/git/hooks', () => ({ useGit: () => ({ workingPath: null }) }))
vi.mock('@/features/extensions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/extensions')>()),
  useExtensionSidePanelContributions: () => ({
    error: null,
    loading: false,
    projectPaths: [],
    refetch: vi.fn(),
    registry: null,
  }),
}))

import { useRightPanelModel } from '../useRightPanelModel'

const initialChat = useChatStore.getState()

afterEach(() => {
  useChatStore.setState(initialChat, true)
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

describe('The Right panel in a Chat (ADR 0075)', () => {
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
    })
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

describe('The Scheduled rail marker in a Chat (ADR 0075)', () => {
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

  /** Whether the marker lights once the monitor has read `tasks`. */
  async function scheduledAttention(session: SessionDetail, tasks: readonly ScheduledTask[]) {
    useChatStore.setState({ activeSessionId: session.id, activeSession: session })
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

  it('still lights in a project Session for a task of its project, and only those', async () => {
    expect(await scheduledAttention(PROJECT_SESSION, [IN_PROJECT])).toBe(true)
    expect(await scheduledAttention(PROJECT_SESSION, [NEW_CHAT_EACH_TIME])).toBe(false)
  })
})
