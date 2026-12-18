/**
 * The Session Host's half of a feedback report (ADR 0079): its own versions and its own log,
 * read where the Host runs. The window used to read the Host log from its own disk, which only
 * finds it while both run on one computer.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { bindHostShellIdentityForTest } from '../../test-support/host-shell-bindings'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'

bindHostShellIdentityForTest({ version: '9.9.9-host' })

const { state } = vi.hoisted(() => ({ state: { logPath: '' } }))

vi.mock('../../logger', async (importActual) => ({
  ...(await importActual<typeof import('../../logger')>()),
  getLogFilePath: () => state.logPath,
}))

const { dispatchHostUiRequest } = await import('../host-ui-request-dispatcher')

async function hostDiagnostics(lineCount: unknown) {
  const effect = dispatchHostUiRequest({
    caller: { callerId: 'gui:local-user' },
    negotiatedRevision: 35,
    request: {
      contractVersion: 1,
      requestId: 'host-diagnostics',
      channel: 'feedback:get-host-diagnostics',
      args: [{ kind: 'value', value: lineCount }],
    },
  })
  // The operation reads only the process and its log file; it needs no Host service.
  const response = await Effect.runPromise(
    fromAny<Effect.Effect<Effect.Success<typeof effect>, unknown>, typeof effect>(effect),
  )
  if (response.contract !== 'host-ui-v1' || response.response.result.kind !== 'value') {
    throw new Error('Expected a Host UI value.')
  }
  return response.response.result.value
}

describe('feedback:get-host-diagnostics', () => {
  it("returns the Host's versions and the recent distinct lines of its own log, redacted", async () => {
    const logDirectory = await temporaryTestDirectory('host-diagnostics-')
    state.logPath = path.join(logDirectory, 'openwaggle-host-2026-12-07.log')
    await fs.writeFile(
      state.logPath,
      [
        'host start',
        'host request Authorization: Bearer abcdef0123456789secret',
        `host read ${os.homedir()}/project/file.ts`,
      ].join('\n'),
    )

    await expect(hostDiagnostics(2)).resolves.toEqual({
      os: expect.any(String),
      appVersion: '9.9.9-host',
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      arch: process.arch,
      logName: 'openwaggle-host-2026-12-07.log',
      recentLogs:
        'host request Authorization: Bearer [REDACTED_TOKEN]\nhost read ~/project/file.ts',
    })
  })

  it('reads no log when the report asks for no lines', async () => {
    const logDirectory = await temporaryTestDirectory('host-diagnostics-none-')
    state.logPath = path.join(logDirectory, 'openwaggle-host-2026-12-07.log')
    await fs.writeFile(state.logPath, 'host start')

    await expect(hostDiagnostics(0)).resolves.toMatchObject({ recentLogs: '' })
  })

  it.each([-1, 1.5, 1_001, '100'])('refuses %s log lines', async (lineCount) => {
    await expect(hostDiagnostics(lineCount)).rejects.toThrow('Log line count must be')
  })
})
