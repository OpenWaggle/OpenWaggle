// @vitest-environment jsdom

import {
  MessageId,
  SessionBranchId,
  SessionId,
  SessionNodeId,
  SupportedModelId,
} from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionDetail, SessionNode } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '@/features/sessions/state'
import { hiveWakeRunError } from '../../lib/hive-wake-run-error'
import { type TranscriptSectionParams, useTranscriptSection } from '../useTranscriptSection'

vi.mock('@/shared/lib/ipc', () => ({
  api: {},
}))

const SESSION_ID = SessionId('session-1')
const CONVERSATION_ID = SessionId('session-1')
const MAIN_BRANCH_ID = SessionBranchId('session-1:main')

function uiMessage(id: string, role: 'user' | 'assistant', content: string) {
  return {
    id,
    role,
    parts: [{ type: 'text', content }],
    createdAt: new Date(1),
  } satisfies UIMessage
}

function sessionNode(
  id: string,
  parentId: string | null,
  role: 'user' | 'assistant',
  content: string,
  createdOrder: number,
) {
  return {
    id: SessionNodeId(id),
    sessionId: SESSION_ID,
    parentId: parentId ? SessionNodeId(parentId) : null,
    piEntryType: 'message',
    kind: role === 'user' ? 'user_message' : 'assistant_message',
    role,
    timestampMs: createdOrder + 1,
    createdOrder,
    pathDepth: createdOrder,
    branchId: MAIN_BRANCH_ID,
    hasMessage: true,
    message: {
      id: MessageId(id),
      role,
      parts: [{ type: 'text', text: content }],
      createdAt: createdOrder + 1,
    },
    contentJson: JSON.stringify({ parts: [{ type: 'text', text: content }], model: null }),
    metadataJson: '{}',
  } satisfies SessionNode
}

function transcriptPathForActiveNode(nodes: readonly SessionNode[], activeNodeId: SessionNodeId) {
  const nodesById = new Map(nodes.map((node) => [String(node.id), node]))
  const path: SessionNode[] = []
  const seen = new Set<string>()
  let current = nodesById.get(String(activeNodeId)) ?? null

  while (current && !seen.has(String(current.id))) {
    path.unshift(current)
    seen.add(String(current.id))
    current = current.parentId ? (nodesById.get(String(current.parentId)) ?? null) : null
  }

  return path.map((node) => ({
    node,
    ...(node.branchId === undefined ? {} : { branchId: node.branchId }),
    isActive: node.id === activeNodeId,
  }))
}

function workspaceWithPath(nodes: readonly SessionNode[], activeNodeId: SessionNodeId) {
  return {
    tree: {
      session: {
        id: SESSION_ID,
        title: 'Branch test',
        projectPath: '/tmp/project',
        createdAt: 1,
        updatedAt: 4,
        lastActiveNodeId: activeNodeId,
        lastActiveBranchId: MAIN_BRANCH_ID,
      },
      nodes,
      branches: [
        {
          id: MAIN_BRANCH_ID,
          sessionId: SESSION_ID,
          sourceNodeId: null,
          headNodeId: activeNodeId,
          name: 'main',
          isMain: true,
          createdAt: 1,
          updatedAt: 4,
        },
      ],
      branchStates: [],
      uiState: null,
    },
    activeBranchId: MAIN_BRANCH_ID,
    activeNodeId,
    transcriptPath: transcriptPathForActiveNode(nodes, activeNodeId),
  }
}

const phase = {
  current: null,
  completed: [],
  totalElapsedMs: 0,
  reset: vi.fn(),
}

function transcriptParams(overrides: Partial<TranscriptSectionParams> = {}) {
  const params: TranscriptSectionParams = {
    messages: [],
    customMessages: [],
    interactionEvents: [],
    isLoading: false,
    isSteering: false,
    error: undefined,
    streamSignalVersion: 0,
    projectPath: '/tmp/project',
    recentProjects: [],
    activeSessionId: CONVERSATION_ID,
    activeSession: null,
    model: SupportedModelId('openai/gpt-5'),
    waggleStatus: 'idle',
    phase,
    extensionRegistry: null,
    extensionProjectPaths: [],
    handleOpenProject: vi.fn(),
    handleSelectProjectPath: vi.fn(),
    handleSendText: vi.fn(),
    openSettings: vi.fn(),
    handleBranchFromMessage: vi.fn(),
    handleForkFromMessage: vi.fn(),
    handleForkFromResponse: vi.fn(),
    handleDismissInterruptedRun: vi.fn(),
    pendingSend: null,
    onPendingSendConsumed: vi.fn(),
    handleViewTurnDiff: vi.fn(),
    turnAnchorMessageIds: new Set<string>(),
    turnsByAnchorNodeId: new Map(),
    compactionStatus: null,
    ...overrides,
  }
  return params
}

describe('useTranscriptSection', () => {
  beforeEach(() => {
    useSessionStore.setState({
      ...useSessionStore.getInitialState(),
      activeWorkspace: null,
    })
  })

  it('shows the selected session workspace path instead of later main-branch messages', () => {
    const beforeBranch = sessionNode('user-before-branch', null, 'user', 'Before branch', 0)
    const answerBeforeBranch = sessionNode(
      'assistant-before-branch',
      'user-before-branch',
      'assistant',
      'Answer before branch',
      1,
    )
    const branchPoint = sessionNode(
      'user-branch-point',
      'assistant-before-branch',
      'user',
      'Branch from here',
      2,
    )
    const afterBranch = sessionNode(
      'assistant-after-branch',
      'user-branch-point',
      'assistant',
      'Main branch continuation should be hidden',
      3,
    )

    useSessionStore.setState({
      activeWorkspace: workspaceWithPath(
        [beforeBranch, answerBeforeBranch, branchPoint, afterBranch],
        branchPoint.id,
      ),
    })

    const { result } = renderHook(() =>
      useTranscriptSection(
        transcriptParams({
          messages: [
            uiMessage('user-before-branch', 'user', 'Before branch'),
            uiMessage('assistant-before-branch', 'assistant', 'Answer before branch'),
            uiMessage('user-branch-point', 'user', 'Branch from here'),
            uiMessage(
              'assistant-after-branch',
              'assistant',
              'Main branch continuation should be hidden',
            ),
          ],
        }),
      ),
    )

    const renderedMessages: string[] = []
    for (const row of result.current.chatRows) {
      if (row.type === 'message') {
        renderedMessages.push(row.message.id)
      }
    }

    expect(renderedMessages).toEqual([
      'user-before-branch',
      'assistant-before-branch',
      'user-branch-point',
    ])
    expect(result.current.activeBranchId).toBe(MAIN_BRANCH_ID)
    expect(result.current.activePathNodeIds).toEqual([
      'user-before-branch',
      'assistant-before-branch',
      'user-branch-point',
    ])
  })

  // A wake's prompt is not the user's, so its error card offers no Retry that would resend
  // the user's own earlier message.
  it('offers no Retry for the error of a Run OpenWaggle started for worker updates', () => {
    function errorRowRetry(error: Error) {
      const { result } = renderHook(() =>
        useTranscriptSection(
          transcriptParams({
            messages: [uiMessage('user-1', 'user', 'Ask the workers')],
            error,
          }),
        ),
      )
      const row = result.current.chatRows.find((candidate) => candidate.type === 'error')
      return row?.type === 'error' ? row.lastUserMessage : undefined
    }

    expect(errorRowRetry(new Error('Provider failed'))).toBe('Ask the workers')
    expect(errorRowRetry(hiveWakeRunError(new Error('Provider failed')))).toBeNull()
  })

  it('offers fork in a project Session and none in a Chat (ADR 0075)', () => {
    const forkActions = (activeSession: TranscriptSectionParams['activeSession']) => {
      const { result } = renderHook(() => useTranscriptSection(transcriptParams({ activeSession })))
      return [result.current.onForkFromMessage, result.current.onForkFromResponse]
    }
    const project = fromPartial<SessionDetail>({
      id: SESSION_ID,
      projectPath: '/tmp/project',
      messages: [],
    })
    const chat = fromPartial<SessionDetail>({
      id: SESSION_ID,
      projectPath: null,
      chatFolderPath: '/home/.openwaggle/chats/2026-11-12-chat-session1',
      messages: [],
    })

    expect(forkActions(project).every((action) => action !== undefined)).toBe(true)
    expect(forkActions(chat)).toEqual([undefined, undefined])
  })
})
