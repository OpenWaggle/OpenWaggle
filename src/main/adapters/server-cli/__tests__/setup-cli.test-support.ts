import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import type { ProviderCliInfo } from '../../pi/pi-provider-cli'
import type { SetupCliDependencies } from '../setup-cli'
import type { createFakeServerSystem } from './server-cli.test-support'

/** Setup dependencies around a fake system, recording what setup prints. */
export function makeSetupDeps(input: {
  readonly system: ReturnType<typeof createFakeServerSystem>['system']
  readonly providers?: readonly ProviderCliInfo[]
  readonly hostRunning?: boolean
  readonly stopState?: string
}) {
  let stdout = ''
  let stderr = ''
  const deps: SetupCliDependencies = {
    system: Effect.succeed(input.system),
    providers: {
      runtime: {
        listProviders: vi.fn(async () => input.providers ?? []),
        loginOAuth: vi.fn(async () => undefined),
        loginApiKey: vi.fn(async () => undefined),
        logout: vi.fn(async () => undefined),
      },
      writeStdout: async (text) => {
        stdout += text
      },
      writeStderr: (text) => {
        stderr += text
      },
      openTerminal: () => null,
      readStdin: async () => '',
    },
    stopHost: vi.fn(async () => input.stopState ?? 'stopped'),
    probeHost: vi.fn(async () =>
      input.hostRunning === false
        ? { state: 'not-running' as const }
        : { state: 'running' as const, hostInstanceId: 'host-1' },
    ),
    startAndProbeHost: vi.fn(async () =>
      input.hostRunning === false
        ? { state: 'failed' as const, detail: 'socket missing' }
        : { state: 'running' as const, hostInstanceId: 'host-2' },
    ),
    wait: async () => undefined,
    openTerminal: () => null,
    writeStdout: async (text) => {
      stdout += text
    },
    writeStderr: (text) => {
      stderr += text
    },
  }
  return { deps, stdout: () => stdout, stderr: () => stderr }
}
