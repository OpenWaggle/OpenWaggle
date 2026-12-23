/**
 * The Parallel Waggle actions of the hive tool (ADR 0105) as the `parallel-waggle-v1` request they
 * send: the field mapping, the idempotency key of a retried tool call, the project a call defaults
 * to (never one for a Chat), Session links, and the thinking levels a model may name.
 */
import { PARALLEL_WAGGLE_TOOL_MAX_WAIT_MS } from '@shared/constants/parallel-waggle'
import { sessionLink } from '@shared/utils/session-link'
import { describe, expect, it } from 'vitest'
import type { SessionsToolSource } from '../sessions-tool-payload'
import {
  buildSessionsToolWagglePayload,
  isSessionsToolWaggleAction,
  type SessionsToolWaggleInput,
} from '../sessions-tool-waggle-payload'
import type { SessionsToolParameters } from '../sessions-tool-parameters'

const source: SessionsToolSource = {
  sessionId: 'session-self',
  runId: 'run-7',
  projectPath: '/repo',
  toolCallId: 'call-3',
}

function commandOf(input: SessionsToolWaggleInput, from: SessionsToolSource = source) {
  return buildSessionsToolWagglePayload(input, from).request.command
}

describe('the waggle_* hive actions', () => {
  it('sends a parallel-waggle-v1 request with a fresh id each time', () => {
    const one = buildSessionsToolWagglePayload({ action: 'waggle_list' }, source)
    const two = buildSessionsToolWagglePayload({ action: 'waggle_list' }, source)
    expect(one).toMatchObject({
      contract: 'parallel-waggle-v1',
      request: { contractVersion: 1, command: { operation: 'list' } },
    })
    expect(one.request.requestId).not.toBe(two.request.requestId)
  })

  it('recognizes its own actions only', () => {
    const waggle: SessionsToolParameters = { action: 'waggle_read', groupId: 'group-1' }
    const other: SessionsToolParameters = { action: 'list' }
    expect(isSessionsToolWaggleAction(waggle)).toBe(true)
    expect(isSessionsToolWaggleAction(other)).toBe(false)
  })

  it('maps every field of run', () => {
    expect(
      commandOf({
        action: 'waggle_run',
        prompt: 'Fix it',
        projectPath: '/other',
        models: [
          { model: 'openai/gpt-5.4', thinking: 'high', attempts: 2 },
          { model: 'anthropic/claude-sonnet-5-5' },
        ],
        lineup: 'Pair',
        workspaceMode: 'shared-folder',
        fusion: { autoFuse: true, fusionModel: 'openai/gpt-5.4', fusionThinkingLevel: 'low' },
        title: 'Compare',
        idempotencyKey: 'mine',
      }),
    ).toEqual({
      operation: 'run',
      idempotencyKey: 'mine',
      prompt: 'Fix it',
      projectPath: '/other',
      models: [
        { model: 'openai/gpt-5.4', thinkingLevel: 'high', attempts: 2 },
        { model: 'anthropic/claude-sonnet-5-5' },
      ],
      lineup: 'Pair',
      workspace: 'shared-folder',
      fusion: { autoFuse: true, fusionModel: 'openai/gpt-5.4', fusionThinkingLevel: 'low' },
      title: 'Compare',
    })
  })

  it('maps the other actions to their operations', () => {
    expect(commandOf({ action: 'waggle_wait', groupId: 'g', timeoutMs: 5000 })).toEqual({
      operation: 'wait',
      groupId: 'g',
      timeoutMs: 5000,
    })
    expect(commandOf({ action: 'waggle_wait', groupId: 'g' })).toEqual({
      operation: 'wait',
      groupId: 'g',
    })
    expect(commandOf({ action: 'waggle_read', groupId: 'g' })).toEqual({
      operation: 'read',
      groupId: 'g',
    })
    expect(
      commandOf({
        action: 'waggle_keep',
        groupId: 'g',
        sessionId: 's',
        removeOtherWorktrees: true,
      }),
    ).toEqual({ operation: 'keep', groupId: 'g', sessionId: 's', removeOtherWorktrees: true })
    expect(commandOf({ action: 'waggle_archive', groupId: 'g' })).toEqual({
      operation: 'archive',
      groupId: 'g',
    })
    expect(commandOf({ action: 'waggle_rename', groupId: 'g', title: 'New' })).toEqual({
      operation: 'rename',
      groupId: 'g',
      title: 'New',
    })
    expect(commandOf({ action: 'waggle_retry', sessionId: 's' })).toEqual({
      operation: 'retry',
      sessionId: 's',
    })
  })

  it('maps fuse, naming the Attempts to fuse, a model and a thinking level', () => {
    expect(
      commandOf({
        action: 'waggle_fuse',
        groupId: 'g',
        memberSessionIds: ['a', 'b'],
        model: 'openai/gpt-5.4',
        thinking: 'xhigh',
      }),
    ).toMatchObject({
      operation: 'fuse',
      groupId: 'g',
      sessionIds: ['a', 'b'],
      model: 'openai/gpt-5.4',
      thinkingLevel: 'xhigh',
    })
  })

  it('bounds wait the way its guideline says', () => {
    expect(PARALLEL_WAGGLE_TOOL_MAX_WAIT_MS).toBe(270_000)
  })
})

describe('the idempotency key of waggle_run and waggle_fuse', () => {
  it('names the tool call, so a retried call starts one group, not two', () => {
    expect(commandOf({ action: 'waggle_run', prompt: 'Fix it' })).toMatchObject({
      idempotencyKey: 'sessions-tool:run-7:call-3',
    })
    expect(commandOf({ action: 'waggle_fuse', groupId: 'g' })).toMatchObject({
      idempotencyKey: 'sessions-tool:run-7:call-3',
    })
  })

  it('prefers the key the agent gives, and sends none without either', () => {
    expect(
      commandOf({ action: 'waggle_run', prompt: 'Fix it', idempotencyKey: 'mine' }),
    ).toMatchObject({ idempotencyKey: 'mine' })
    const { toolCallId: _unused, ...withoutCall } = source
    expect(commandOf({ action: 'waggle_run', prompt: 'Fix it' }, withoutCall)).not.toHaveProperty(
      'idempotencyKey',
    )
  })
})

describe('the project of waggle_run', () => {
  it('defaults to the calling Session’s project', () => {
    expect(commandOf({ action: 'waggle_run', prompt: 'Fix it' })).toMatchObject({
      projectPath: '/repo',
    })
    expect(
      commandOf({ action: 'waggle_run', prompt: 'Fix it', projectPath: '/other' }),
    ).toMatchObject({ projectPath: '/other' })
  })

  it('defaults to none for a Chat, whose folder is no project', () => {
    const chat = { ...source, projectPath: '/home/me/.openwaggle/chats/one', chat: true }
    expect(commandOf({ action: 'waggle_run', prompt: 'Fix it' }, chat)).not.toHaveProperty(
      'projectPath',
    )
    expect(
      commandOf({ action: 'waggle_run', prompt: 'Fix it', projectPath: '/repo' }, chat),
    ).toMatchObject({ projectPath: '/repo' })
  })

  it('is left out with fromSession, which takes its project from the source Session', () => {
    expect(commandOf({ action: 'waggle_run', fromSession: 'source-1' })).toMatchObject({
      operation: 'run',
      fromSession: 'source-1',
    })
    expect(commandOf({ action: 'waggle_run', fromSession: 'source-1' })).not.toHaveProperty(
      'projectPath',
    )
    expect(
      commandOf({
        action: 'waggle_run',
        fromSession: 'source-1',
        projectPath: '/other',
        messageNodeId: 'node-1',
      }),
    ).not.toHaveProperty('projectPath')
  })
})

describe('Session links in the waggle_* actions', () => {
  const link = sessionLink('session-abc')

  it('reduces a link to the Session id, and leaves a bare id as it is', () => {
    expect(commandOf({ action: 'waggle_run', fromSession: link ?? '' })).toMatchObject({
      fromSession: 'session-abc',
    })
    expect(commandOf({ action: 'waggle_retry', sessionId: link ?? '' })).toMatchObject({
      sessionId: 'session-abc',
    })
    expect(commandOf({ action: 'waggle_keep', groupId: 'g', sessionId: link ?? '' })).toMatchObject(
      { sessionId: 'session-abc' },
    )
    expect(
      commandOf({
        action: 'waggle_fuse',
        groupId: 'g',
        memberSessionIds: [link ?? '', 'session-def'],
      }),
    ).toMatchObject({ sessionIds: ['session-abc', 'session-def'] })
  })

  it('refuses an openwaggle: value that is no Session link, naming the field', () => {
    expect(() =>
      commandOf({ action: 'waggle_run', fromSession: 'openwaggle://app/index.html' }),
    ).toThrow('fromSession is not a Session link.')
    expect(() =>
      commandOf({ action: 'waggle_keep', groupId: 'g', sessionId: 'openwaggle://sessions/' }),
    ).toThrow('sessionId is not a Session link.')
    expect(() =>
      commandOf({ action: 'waggle_fuse', groupId: 'g', memberSessionIds: ['openwaggle://x', 'b'] }),
    ).toThrow('memberSessionIds is not a Session link.')
  })
})

describe('thinking levels in the waggle_* actions', () => {
  it('accepts every thinking level', () => {
    for (const thinking of ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) {
      expect(
        commandOf({ action: 'waggle_run', prompt: 'p', models: [{ model: 'a/b', thinking }] }),
      ).toMatchObject({ models: [{ thinkingLevel: thinking }] })
    }
  })

  it('refuses an unknown level in a model, in the fusion settings and in fuse', () => {
    const message = 'thinking must be one of off, minimal, low, medium, high, xhigh, max.'
    expect(() =>
      commandOf({
        action: 'waggle_run',
        prompt: 'p',
        models: [{ model: 'a/b', thinking: 'ultra' }],
      }),
    ).toThrow(message)
    expect(() =>
      commandOf({
        action: 'waggle_run',
        prompt: 'p',
        fusion: { autoFuse: true, fusionModel: 'a/b', fusionThinkingLevel: 'ultra' },
      }),
    ).toThrow(message)
    expect(() => commandOf({ action: 'waggle_fuse', groupId: 'g', thinking: 'ultra' })).toThrow(
      message,
    )
  })

  it('keeps the model of a Fusion that has none, and its default level', () => {
    expect(
      commandOf({
        action: 'waggle_run',
        prompt: 'p',
        fusion: { autoFuse: false, fusionModel: null, fusionThinkingLevel: 'medium' },
      }),
    ).toMatchObject({
      fusion: { autoFuse: false, fusionModel: null, fusionThinkingLevel: 'medium' },
    })
  })
})
