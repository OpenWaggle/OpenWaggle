import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'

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
