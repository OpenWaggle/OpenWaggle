import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionRunStopper } from '@shared/types/session-run-activity'
import { describe, expect, it } from 'vitest'
import { runStoppedLabel } from '../../lib/run-stopped-row'
import { buildChatRows } from './useBuildChatRows.test-utils'

/** The line under an interrupted turn that names who stopped it (#667). */

function message(id: string, role: 'user' | 'assistant') {
  return { id, role, parts: [{ type: 'text', content: id }] } satisfies UIMessage
}

function rowsOf(stoppers: ReadonlyMap<string, SessionRunStopper>) {
  return buildChatRows({
    messages: [
      message('ask', 'user'),
      message('partial', 'assistant'),
      message('again', 'user'),
      message('done', 'assistant'),
    ],
    isLoading: false,
    error: undefined,
    lastUserMessage: null,
    dismissedError: null,
    sessionId: 'session-stopped',
    waggleMetadataLookup: {},
    phase: { current: null, completed: [], totalElapsedMs: 0 },
    runStoppersByAnchorMessageId: stoppers,
  }).map((row) =>
    row.type === 'message'
      ? row.message.id
      : row.type === 'run-stopped'
        ? runStoppedLabel(row.stopper)
        : row.type,
  )
}

describe('buildChatRows for an interrupted turn', () => {
  it('names who stopped it under the turn’s last message', () => {
    expect(rowsOf(new Map([['partial', { kind: 'queen' }]]))).toEqual([
      'ask',
      'partial',
      'Interrupted by the Queen',
      'again',
      'done',
    ])
  })

  it('adds nothing to turns nobody stopped', () => {
    expect(rowsOf(new Map())).toEqual(['ask', 'partial', 'again', 'done'])
  })
})

describe('runStoppedLabel', () => {
  it.each([
    [{ kind: 'user' }, 'Stopped by you'],
    [{ kind: 'app-update' }, 'Stopped by the app update'],
    [{ kind: 'queen' }, 'Interrupted by the Queen'],
    [{ kind: 'session', title: 'Triage issues' }, 'Interrupted by Triage issues'],
    [{ kind: 'session' }, 'Interrupted by another session'],
    [{ kind: 'client', name: 'ci' }, 'Interrupted by ci'],
    [{ kind: 'client' }, 'Interrupted by a CLI or MCP client'],
  ] satisfies [SessionRunStopper, string][])('labels %j as "%s"', (stopper, label) => {
    expect(runStoppedLabel(stopper)).toBe(label)
  })
})
