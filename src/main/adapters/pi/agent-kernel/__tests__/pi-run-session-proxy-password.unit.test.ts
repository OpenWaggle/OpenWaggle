import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Redacted from 'effect/Redacted'
import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  proxyApplied: Promise.resolve(),
  operations: new Map<string, BashOperations | undefined>(),
  /** Pi's local shell: prints the proxy address and the GH_TOKEN the command got. */
  localShell: {
    exec: async (
      _command: string,
      _cwd: string,
      options: { onData: (data: Buffer) => void; env?: NodeJS.ProcessEnv },
    ) => {
      const env = options.env ?? {}
      options.onData(Buffer.from(`${env.HTTPS_PROXY ?? ''} ${env.GH_TOKEN ?? ''}`))
      return { exitCode: 0 }
    },
  },
}))

vi.mock('@earendil-works/pi-coding-agent', () => ({
  createBashToolDefinition: (_cwd: string, options: { operations?: BashOperations }) => {
    mocks.operations.set('bash', options.operations)
    return { name: 'bash' }
  },
  createPowerShellToolDefinition: (_cwd: string, options: { operations?: BashOperations }) => {
    mocks.operations.set('powershell', options.operations)
    return { name: 'powershell' }
  },
  createLocalBashOperations: () => mocks.localShell,
  createLocalPowerShellOperations: () => mocks.localShell,
  defineTool: (definition: unknown) => definition,
}))
vi.mock('../../../network-proxy/network-proxy-module', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../network-proxy/network-proxy-module')>()),
  hostProxyApplied: () => mocks.proxyApplied,
}))
vi.mock('../powershell-availability', () => ({ offersPowerShellTool: () => true }))
vi.mock('../../pi-session-lifecycle', () => ({
  createOpenWaggleAgentSessionFromServices: async () => ({
    session: { setThinkingLevel: vi.fn() },
  }),
}))

const { createPiSessionForRun } = await import('../pi-run-session')

// ADR 0107: the proxy's password stays in the command's environment and out of its output.
it.each([
  ['without', undefined, ''],
  ['with', async () => [{ name: 'GH_TOKEN', value: Redacted.make('gho_run') }], '[redacted]'],
])(
  "hides a proxy password in both Pi shell tools' output, %s a shell credential",
  async (_with, shellCredential, token) => {
    await createPiSessionForRun(
      fromPartial({
        projectRoot: '/project',
        workspacePath: '/workspace',
        services: { cwd: '/workspace' },
        sessionManager: { buildSessionContext: () => ({ messages: [] }) },
        shellCredential,
      }),
    )
    for (const name of ['bash', 'powershell']) {
      const operations = mocks.operations.get(name)
      if (!operations) throw new Error(`Missing ${name} operations`)
      const output: Buffer[] = []
      await operations.exec('env', '/workspace', {
        env: { HTTPS_PROXY: 'http://ana:s3cret@proxy.example:3128' },
        onData: (data) => output.push(data),
      })
      expect(Buffer.concat(output).toString()).toBe(
        `http://ana:[redacted]@proxy.example:3128 ${token}`,
      )
    }
  },
)

// ADR 0107: the Run's first request leaves through the proxy, not before it is applied.
it('starts a Run once the Host proxy is applied', async () => {
  let apply = () => undefined
  mocks.proxyApplied = new Promise<void>((resolve) => {
    apply = () => {
      resolve()
      return undefined
    }
  })
  mocks.operations.clear()
  const created = createPiSessionForRun(
    fromPartial({
      projectRoot: '/project',
      workspacePath: '/workspace',
      services: { cwd: '/workspace' },
      sessionManager: { buildSessionContext: () => ({ messages: [] }) },
    }),
  )

  await new Promise((resolve) => setImmediate(resolve))
  expect(mocks.operations.size).toBe(0)
  apply()
  await created
  expect(mocks.operations.size).toBe(2)
})
