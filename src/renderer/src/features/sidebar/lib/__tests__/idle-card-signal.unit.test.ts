import type { PreparedAttachment } from '@shared/types/agent'
import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import { useComposerStore } from '@/features/composer/state'
import { resolveIdleCardSignal, sessionHasUnsentDraft } from '../idle-card-signal'
import { NO_QUEEN_WORKER_ATTENTION } from '../worker-attention'

const SESSION_ID = SessionId('session-1')

function makeSession(overrides: Partial<SessionSummary> = {}) {
  return {
    id: SESSION_ID,
    title: 'Explain LF line ending enforcement',
    projectPath: '/repo',
    workspaceKind: 'worktree',
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  } satisfies SessionSummary
}

const ATTACHMENT: PreparedAttachment = {
  id: 'att-1',
  kind: 'text',
  name: 'notes.txt',
  mimeType: 'text/plain',
  sizeBytes: 12,
  path: '/tmp/notes.txt',
  extractedText: 'hello',
}

describe('sessionHasUnsentDraft', () => {
  it('returns false when the session has no non-empty drafts', () => {
    const state = useComposerStore.getInitialState()
    expect(sessionHasUnsentDraft(state, String(SESSION_ID))).toBe(false)
  })

  it('reads saved scopedDrafts for non-active sessions (text or attachments)', () => {
    const base = useComposerStore.getInitialState()
    expect(
      sessionHasUnsentDraft(
        {
          ...base,
          activeDraftContextKey: '/repo:session:other:branch:main',
          scopedDrafts: {
            '/repo:session:session-1:branch:main': { input: '  fix it  ', attachments: [] },
          },
        },
        String(SESSION_ID),
      ),
    ).toBe(true)

    expect(
      sessionHasUnsentDraft(
        {
          ...base,
          activeDraftContextKey: '/repo:session:other:branch:main',
          scopedDrafts: {
            '/repo:session:session-1:branch:main': { input: '   ', attachments: [ATTACHMENT] },
          },
        },
        String(SESSION_ID),
      ),
    ).toBe(true)
  })

  it('uses live input/attachments instead of a stale scopedDrafts entry for activeDraftContextKey', () => {
    const base = useComposerStore.getInitialState()
    const key = '/repo:session:session-1:branch:main'
    expect(
      sessionHasUnsentDraft(
        {
          ...base,
          activeDraftContextKey: key,
          input: '',
          attachments: [],
          scopedDrafts: { [key]: { input: 'stale saved text', attachments: [] } },
        },
        String(SESSION_ID),
      ),
    ).toBe(false)

    expect(
      sessionHasUnsentDraft(
        {
          ...base,
          activeDraftContextKey: key,
          input: 'typing now',
          attachments: [],
          scopedDrafts: {},
        },
        String(SESSION_ID),
      ),
    ).toBe(true)
  })

  it('ignores the internal follow-up-edit stash key', () => {
    const base = useComposerStore.getInitialState()
    expect(
      sessionHasUnsentDraft(
        {
          ...base,
          scopedDrafts: {
            'follow-up-edit:session:session-1:stash': { input: 'stashed', attachments: [] },
          },
        },
        String(SESSION_ID),
      ),
    ).toBe(false)
  })
})

describe('resolveIdleCardSignal', () => {
  const queen = makeSession({
    lineage: { role: 'queen', directWorkerCount: 2, activeDirectWorkerCount: 1 },
  })

  it('returns null when an idle session has no active signals', () => {
    expect(
      resolveIdleCardSignal({
        session: makeSession(),
        workerAttention: NO_QUEEN_WORKER_ATTENTION,
        poppedOut: false,
        hasUnsentDraft: false,
        terminalCount: 0,
      }),
    ).toBeNull()
  })

  it('ranks signals: edit-wait > workers-need-you > popped-out > unsent-draft > terminals-running', () => {
    expect(
      resolveIdleCardSignal({
        session: { ...queen, followUpEditHeldAt: 100 },
        workerAttention: { needYou: 2, waiting: 0 },
        poppedOut: true,
        hasUnsentDraft: true,
        terminalCount: 2,
      }),
    ).toEqual({ kind: 'edit-wait', label: 'Waiting on your edit', tone: 'warning' })

    expect(
      resolveIdleCardSignal({
        session: queen,
        workerAttention: { needYou: 2, waiting: 0 },
        poppedOut: true,
        hasUnsentDraft: true,
        terminalCount: 2,
      }),
    ).toEqual({ kind: 'workers-need-you', label: '2 Workers need you', tone: 'warning' })

    expect(
      resolveIdleCardSignal({
        session: makeSession(),
        workerAttention: NO_QUEEN_WORKER_ATTENTION,
        poppedOut: true,
        hasUnsentDraft: true,
        terminalCount: 2,
      }),
    ).toEqual({ kind: 'popped-out', label: 'Popped out', tone: 'info' })

    expect(
      resolveIdleCardSignal({
        session: makeSession(),
        workerAttention: NO_QUEEN_WORKER_ATTENTION,
        poppedOut: false,
        hasUnsentDraft: true,
        terminalCount: 2,
      }),
    ).toEqual({ kind: 'unsent-draft', label: 'Unsent draft', tone: 'info' })

    expect(
      resolveIdleCardSignal({
        session: makeSession(),
        workerAttention: NO_QUEEN_WORKER_ATTENTION,
        poppedOut: false,
        hasUnsentDraft: false,
        terminalCount: 1,
      }),
    ).toEqual({ kind: 'terminals-running', label: '1 terminal running', tone: 'info' })
  })
})
