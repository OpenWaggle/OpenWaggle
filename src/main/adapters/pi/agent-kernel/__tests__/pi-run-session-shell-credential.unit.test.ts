import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Redacted from 'effect/Redacted'
import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  operations: new Map<string, BashOperations | undefined>(),
  /** Pi's local shell: prints the GH_TOKEN the command got. */
  localShell: {
    exec: async (
      _command: string,
      _cwd: string,
      options: { onData: (data: Buffer) => void; env?: NodeJS.ProcessEnv },
    ) => {
      options.onData(Buffer.from(`GH_TOKEN=${options.env?.GH_TOKEN ?? ''}`))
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
vi.mock('../powershell-availability', () => ({ offersPowerShellTool: () => true }))
vi.mock('../../pi-session-lifecycle', () => ({
  createOpenWaggleAgentSessionFromServices: async () => ({
    session: { setThinkingLevel: vi.fn() },
  }),
}))

const { createPiSessionForRun } = await import('../pi-run-session')

// ADR 0098: the agent acts as the same account, and the token never reaches its output.
it("gives both Pi shell tools' commands the Run's shell credential, redacted in their output", async () => {
  await createPiSessionForRun(
    fromPartial({
      projectRoot: '/project',
      workspacePath: '/workspace',
      services: { cwd: '/workspace' },
      sessionManager: { buildSessionContext: () => ({ messages: [] }) },
      shellCredential: async () => [{ name: 'GH_TOKEN', value: Redacted.make('gho_run') }],
    }),
  )
  for (const name of ['bash', 'powershell']) {
    const operations = mocks.operations.get(name)
    if (!operations) throw new Error(`Missing ${name} operations`)
    const output: Buffer[] = []
    await operations.exec('env', '/workspace', {
      env: { PATH: '/bin' },
      onData: (data) => output.push(data),
    })
    expect(Buffer.concat(output).toString()).toBe('GH_TOKEN=[redacted]')
  }
})
