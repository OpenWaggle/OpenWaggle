import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { decodeLocalSessionCommandPayload } from '@shared/schemas/local-session-protocol'
import type { ParallelWaggleOperationCommand } from '@shared/types/parallel-waggle-operations'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalSessionCliClientInput } from '../local-session-cli-client'
import { createLocalSessionAuthenticator } from '../session-host/local-session-authenticator'
import { ensureLocalUserCredential } from '../session-host/local-user-credential'
import {
  type LocalSessionHostRuntime,
  startLocalSessionHost,
} from '../session-host/local-session-host-runtime'
import {
  prepareLocalSessionHostPaths,
  resolveLocalSessionHostPaths,
} from '../session-host/local-session-paths'

const mocks = vi.hoisted<{ clientInput: LocalSessionCliClientInput | undefined }>(() => ({
  clientInput: undefined,
}))

vi.mock('../local-session-cli-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../local-session-cli-client')>()),
  createLocalSessionCliClientInput: vi.fn(async () => {
    if (!mocks.clientInput) throw new Error('Missing waggle CLI integration client input.')
    return mocks.clientInput
  }),
}))

import { runWaggleCli } from '../waggle-cli'
import { GROUP, GROUP_OUTCOME, respond, SUMMARY } from './waggle-cli.test-support'

/** A `write` that keeps the text and calls back, as a stream does: the CLI waits for the callback. */
function capture(keep: (text: string) => void) {
  return (chunk: unknown, ...rest: unknown[]) => {
    keep(String(chunk))
    const callback = rest.find((entry) => typeof entry === 'function')
    if (typeof callback === 'function') callback()
    return true
  }
}

describe('openwaggle waggle', () => {
  let temporaryRoot = ''
  let fallbackEndpointDirectory: string | null = null
  let runtime: LocalSessionHostRuntime | null = null
  let received: { operation: string; command: ParallelWaggleOperationCommand }[] = []
  let answers: Record<string, object> = {}
  let stdout = ''
  let stderr = ''

  async function startHost() {
    const paths = resolveLocalSessionHostPaths({
      userDataRoot: temporaryRoot,
      temporaryRoot: '/tmp',
      platform: 'darwin',
    })
    await prepareLocalSessionHostPaths(paths)
    fallbackEndpointDirectory =
      paths.endpointDirectory === paths.stateRoot ? null : paths.endpointDirectory
    const credential = await ensureLocalUserCredential(paths.credentialPath)
    runtime = await startLocalSessionHost({
      endpoint: paths.endpoint,
      databasePath: paths.databasePath,
      idleGracePeriodMs: 60_000,
      authenticate: createLocalSessionAuthenticator({ localUserCredential: credential }),
      dispatch: async ({ payload: frame }) => {
        const payload = decodeLocalSessionCommandPayload(frame)
        if (payload.contract !== 'parallel-waggle-v1') throw new Error('Unexpected contract.')
        const { command } = payload.request
        const operation = command.operation
        received.push({ operation, command })
        return respond(operation, answers[operation] ?? { effect: 'listed', groups: [] })
      },
    })
    mocks.clientInput = {
      paths,
      clientKind: 'cli',
      clientVersion: 'test',
      workingDirectory: temporaryRoot,
    }
  }

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-waggle-cli-'))
    fallbackEndpointDirectory = null
    runtime = null
    received = []
    answers = {}
    stdout = ''
    stderr = ''
    mocks.clientInput = undefined
    vi.spyOn(process.stdout, 'write').mockImplementation(capture((text) => (stdout += text)))
    vi.spyOn(process.stderr, 'write').mockImplementation(capture((text) => (stderr += text)))
    await startHost()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await runtime?.stop()
    if (fallbackEndpointDirectory) {
      await fs.rm(fallbackEndpointDirectory, { recursive: true, force: true })
    }
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('run starts the group, waits for it, and prints each Attempt’s status, reply, diff and Session', async () => {
    answers = {
      run: { effect: 'started', groupId: GROUP, group: SUMMARY, createdSessionIds: [] },
      wait: GROUP_OUTCOME,
    }
    const exitCode = await runWaggleCli([
      'run',
      'Fix',
      'the',
      'bug',
      '--project',
      temporaryRoot,
      '--models',
      'anthropic/claude-sonnet-5-5x2,openai/gpt-5.4',
      '--thinking',
      'high',
    ])
    expect(exitCode).toBe(0)
    expect(received.map((entry) => entry.operation)).toEqual(['run', 'wait'])
    expect(received[0]?.command).toMatchObject({
      operation: 'run',
      prompt: 'Fix the bug',
      projectPath: temporaryRoot,
      models: [
        { model: 'anthropic/claude-sonnet-5-5', thinkingLevel: 'high', attempts: 2 },
        { model: 'openai/gpt-5.4', thinkingLevel: 'high' },
      ],
    })
    expect(received[1]?.command).toMatchObject({ operation: 'wait', groupId: GROUP })
    expect(stdout).toContain('Group group-1  Fix the bug  [settled]')
    expect(stdout).toContain('+3 -1 in 2 files')
    expect(stdout).toContain('session session-0')
    expect(stdout).toContain('Fixed it in two files.')
    expect(stderr).toContain('Started group group-1')
  })

  it('run --no-wait prints the group and returns', async () => {
    answers = { run: { effect: 'started', groupId: GROUP, group: null, createdSessionIds: [] } }
    const exitCode = await runWaggleCli([
      'run',
      'Fix it',
      '--lineup',
      'Pair',
      '--no-wait',
      '--json',
    ])
    expect(exitCode).toBe(0)
    expect(received.map((entry) => entry.operation)).toEqual(['run'])
    expect(received[0]?.command).toMatchObject({ lineup: 'Pair' })
    expect(JSON.parse(stdout)).toMatchObject({
      schemaVersion: 1,
      type: 'response',
      command: 'waggle run',
      result: {
        contract: 'parallel-waggle-v1',
        response: { operation: 'run', outcome: { effect: 'started', groupId: GROUP } },
      },
    })
  })

  it('run --from-session sends the Session and the message to ask about', async () => {
    answers = { run: { effect: 'started', groupId: GROUP, group: null, createdSessionIds: [] } }
    await runWaggleCli([
      'run',
      '--from-session',
      'openwaggle://sessions/session-9',
      '--message',
      'node-3',
      '--models',
      'openai/gpt-5.4',
      '--no-wait',
    ])
    expect(received[0]?.command).toMatchObject({
      operation: 'run',
      fromSession: 'session-9',
      messageNodeId: 'node-3',
      models: [{ model: 'openai/gpt-5.4' }],
    })
    expect(received[0]?.command).not.toHaveProperty('prompt')
    expect(received[0]?.command).not.toHaveProperty('projectPath')
  })

  it('exits with the refusal’s kind and prints its sentence when run has no models', async () => {
    answers = {
      run: {
        effect: 'rejected',
        code: 'models-required',
        kind: 'usage',
        message: 'Name models with --models or --lineup, or set a default lineup',
      },
    }
    const exitCode = await runWaggleCli(['run', 'Fix it'])
    expect(exitCode).toBe(2)
    expect(received.map((entry) => entry.operation)).toEqual(['run'])
    expect(stdout).toContain('Name models with --models or --lineup, or set a default lineup')
  })

  it('exits 7 when the wait ran out before the group settled', async () => {
    answers = {
      run: { effect: 'started', groupId: GROUP, group: SUMMARY, createdSessionIds: [] },
      wait: { ...GROUP_OUTCOME, settled: false, timedOut: true },
    }
    const exitCode = await runWaggleCli([
      'run',
      'Fix it',
      '--models',
      'a/b,c/d',
      '--timeout-ms',
      '50',
    ])
    expect(exitCode).toBe(7)
    expect(received[1]?.command).toMatchObject({ operation: 'wait', timeoutMs: 50 })
    expect(stdout).toContain('still running (timed out)')
  })

  it('sends wait, read, fuse, keep, list, archive, rename and retry as their operations', async () => {
    answers = {
      wait: GROUP_OUTCOME,
      read: GROUP_OUTCOME,
      fuse: { effect: 'changed', group: SUMMARY, createdSessionIds: ['session-2'] },
      keep: {
        effect: 'kept',
        keptSessionId: 'session-0',
        worktrees: { removed: 1, kept: 0, keptReasons: [] },
      },
      archive: { effect: 'changed', group: null, createdSessionIds: [] },
      rename: { effect: 'changed', group: SUMMARY, createdSessionIds: [] },
      retry: { effect: 'changed', group: SUMMARY, createdSessionIds: [] },
    }
    for (const args of [
      ['wait', GROUP, '--timeout-ms', '1000'],
      ['read', GROUP],
      ['fuse', GROUP, '--sessions', 'session-0,session-1', '--model', 'openai/gpt-5.4'],
      ['keep', GROUP, 'session-0', '--remove-other-worktrees'],
      ['list'],
      ['archive', GROUP],
      ['rename', GROUP, 'A', 'better', 'name'],
      ['retry', 'session-1'],
    ]) {
      expect(await runWaggleCli(args)).toBe(0)
    }
    expect(received.map((entry) => entry.command)).toMatchObject([
      { operation: 'wait', groupId: GROUP, timeoutMs: 1000 },
      { operation: 'read', groupId: GROUP },
      {
        operation: 'fuse',
        groupId: GROUP,
        sessionIds: ['session-0', 'session-1'],
        model: 'openai/gpt-5.4',
      },
      { operation: 'keep', groupId: GROUP, sessionId: 'session-0', removeOtherWorktrees: true },
      { operation: 'list' },
      { operation: 'archive', groupId: GROUP },
      { operation: 'rename', groupId: GROUP, title: 'A better name' },
      { operation: 'retry', sessionId: 'session-1' },
    ])
    expect(stdout).toContain('Kept session session-0')
  })

  it.each([
    [['run'], /Missing the message/],
    [['run', 'x', '--models', 'gpt'], /--models takes provider\/model/],
    [['run', 'x', '--models', 'a/bx9'], /1 to 4 times/],
    [['run', 'x', '--models', 'a/b', '--lineup', 'L'], /not both/],
    [['run', 'x', '--from-session', 's'], /leave out the words/],
    [['run', '--message', 'n', '--models', 'a/b'], /--message needs --from-session/],
    [['wait', GROUP, '--timeout-ms', 'soon'], /--timeout-ms/],
    [['frobnicate'], /Unsupported OpenWaggle Waggle command/],
  ])('refuses %j as a usage error before it reaches the Host', async (args, message) => {
    expect(await runWaggleCli(args)).toBe(2)
    expect(stderr).toMatch(message)
    expect(received).toEqual([])
  })
})
