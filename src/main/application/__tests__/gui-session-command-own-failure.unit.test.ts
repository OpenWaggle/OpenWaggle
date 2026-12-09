import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { sessionHostFailureHealsByWaiting } from '@shared/domain/session-host-unreachable'
import { decodeScheduledTasksRequest } from '@shared/schemas/scheduled-task'
import { SCHEDULED_TASKS_CONTRACT_VERSION } from '@shared/types/scheduled-task'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localSessionClientProtocolError } from '../../session-host/local-session-client-protocol-error'
import {
  prepareLocalSessionHostPaths,
  resolveLocalSessionHostPaths,
} from '../../session-host/local-session-paths'
import { SessionHostUnreachableError } from '../../session-host/session-host-unreachable-error'
import {
  configureGuiSessionCommandClient,
  dispatchConfiguredGuiSessionCommand,
  type GuiSessionCommandDependencies,
  invokeConfiguredHostUiRaw,
} from '../gui-session-command-router'

const CHANNEL = 'scheduled-tasks:execute'

function rendererText(error: unknown, channel: string = CHANNEL) {
  return `Error invoking remote method '${channel}': ${String(error)}`
}

function listScheduledTasks() {
  return {
    caller: { callerId: 'gui:local-user' as const },
    payload: {
      contract: 'scheduled-tasks-v1' as const,
      request: decodeScheduledTasksRequest({
        contractVersion: SCHEDULED_TASKS_CONTRACT_VERSION,
        requestId: 'list',
        command: { operation: 'list' },
      }),
    },
  }
}

async function failureOf(overrides: Partial<GuiSessionCommandDependencies>) {
  const command = dispatchConfiguredGuiSessionCommand(listScheduledTasks(), overrides)
  if (!command) throw new Error('Expected the configured GUI Session client.')
  return Effect.runPromise(Effect.flip(command))
}

/** The window reads the failure's own reason, and no timer reads it again. */
function expectOwnFailure(failure: Error, reason: unknown, sentence: string | RegExp) {
  expect(failure.name).toBe('Error')
  expect(failure.cause).toBe(reason)
  expect(failure.message).toMatch(sentence)
  expect(sessionHostFailureHealsByWaiting(rendererText(failure))).toBe(false)
}

/*
 * Review of the named unreachable Host (P2a): any error carrying one of the five socket codes
 * became "The Session Host could not be reached.", so a missing credential file, a missing Host
 * executable or a Host answer with such a code read as a Host to wait for, and the real reason
 * was shown nowhere.
 */
describe.skipIf(process.platform === 'win32')('a window call that fails for its own reason', () => {
  let root = ''
  const sockets: net.Socket[] = []
  let server: net.Server | null = null

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-gui-own-failure-'))
  })

  afterEach(async () => {
    configureGuiSessionCommandClient(null)
    for (const socket of sockets) socket.destroy()
    if (server) await new Promise((resolve) => server?.close(resolve))
    server = null
    await fs.rm(root, { recursive: true, force: true })
  })

  /** A listening Host, with the credential file never written. */
  async function attachWithoutCredential() {
    const paths = resolveLocalSessionHostPaths({ userDataRoot: root })
    await prepareLocalSessionHostPaths(paths)
    const endpoint = path.join(root, 'host.sock')
    server = net.createServer((socket) => sockets.push(socket))
    server.listen(endpoint)
    await once(server, 'listening')
    configureGuiSessionCommandClient({ paths: { ...paths, endpoint }, clientVersion: 'test' })
    return paths
  }

  it('shows a missing credential file as itself on both window paths', async () => {
    const paths = await attachWithoutCredential()

    const command = await failureOf({})
    expect(command.cause).toMatchObject({ code: 'ENOENT', syscall: 'open' })
    expectOwnFailure(command, command.cause, /ENOENT: no such file or directory, open/u)
    expect(command.message).toContain(path.basename(paths.credentialPath))

    const relayed = await invokeConfiguredHostUiRaw('sessions:update-tree-ui-state', [{}]).then(
      () => null,
      (error: unknown) => error,
    )
    expect(relayed).toMatchObject({ code: 'ENOENT', syscall: 'open' })
    expect(relayed).not.toBeInstanceOf(SessionHostUnreachableError)
  })

  it('shows a Host executable that cannot be started as itself', async () => {
    await attachWithoutCredential()
    const missingEndpoint = await fs.readFile(path.join(root, 'no-endpoint')).then(
      () => null,
      (error: unknown) => error,
    )
    const child = spawn(path.join(root, 'missing-session-host'))
    const [launch] = await once(child, 'error')

    const failure = await failureOf({
      refreshPaths: async () => {
        throw missingEndpoint
      },
      ensure: async () => {
        throw launch
      },
    })

    expect(launch).toMatchObject({ code: 'ENOENT', syscall: expect.stringMatching(/^spawn/u) })
    expectOwnFailure(
      failure,
      launch,
      /ENOENT.*spawn.*missing-session-host|spawn.*missing-session-host ENOENT/u,
    )
  })

  it("shows the Host's own answer as itself, whatever code it carries", async () => {
    await attachWithoutCredential()
    const answer = localSessionClientProtocolError(
      { code: 'ENOENT', message: 'The Workspace folder is missing.' },
      'The Session Host refused the command.',
    )

    const failure = await failureOf({
      execute: async () => {
        throw answer
      },
    })

    expectOwnFailure(failure, answer, /^The Workspace folder is missing\.$/u)
  })
})
