import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderBlastRadius } from '../blast-radius'
import { runGateScripts } from '../gate'

function gate(failing?: string) {
  const ran: string[] = []
  const passed = runGateScripts((script) => {
    ran.push(script)
    return script === failing
      ? { logPath: `.tmp/pr/gate-${script}.log`, seconds: 1, passed: false, error: new Error('x') }
      : { logPath: `.tmp/pr/gate-${script}.log`, seconds: 1, passed: true }
  })
  return { ran, passed }
}

/** The bullets of the "### Verification" section that `pr:ready` publishes in the PR. */
function publishedVerification(...changedPaths: string[]) {
  const { report } = renderBlastRadius({
    changedFiles: changedPaths.map((path) => ({ path, status: 'M' as const })),
    headSha: 'a'.repeat(40),
    packageJson: {},
    range: 'a...b',
  })
  const section = report.split('### Verification').at(1) ?? ''
  return section
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => line.replace(/^- /, ''))
}

/** The commands the gate runs, as the report publishes them. */
function gateCommands() {
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  return gate().ran.map((script) => `bun run ${script}`)
}

const IPC_BULLET = 'Desktop QA of the changed IPC path'

/** One changed path per `touches(...)` prefix of `verificationFor`, in branch order. */
const BRANCHES = [
  {
    path: 'src/renderer/src/app.tsx',
    bullet:
      'React Doctor, and hidden Electron QA (`bun run dev:debug`, `electron-qa` skill) for visible renderer UI changes',
  },
  { path: 'src/preload/index.ts', bullet: IPC_BULLET },
  { path: 'src/main/ipc/handlers.ts', bullet: IPC_BULLET },
  {
    path: 'packages/pi-tools/src/index.ts',
    bullet: '`api:snapshot:check` and `package-docs:check`; a `feat`, `fix` or `revert` title',
  },
  {
    path: 'src/main/adapters/pi/session.ts',
    bullet: 'Pi integration review against `.agents/skills/pi-integration/SKILL.md`',
  },
  {
    path: 'website/src/content/docs/index.md',
    bullet: 'Docs review against `.agents/skills/write-docs/SKILL.md`',
  },
] as const

describe('the pr:ready gate', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // The hook runs the affected unit tests on each push and CI every tier, so no test runs here.
  it('runs check, then build, and no test', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    expect(gate()).toEqual({ ran: ['check', 'build'], passed: true })
  })

  it('stops at the first script that fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(gate('check')).toEqual({ ran: ['check'], passed: false })
  })

  // The PR body must not claim a command the gate did not run.
  it('publishes exactly the commands it runs', () => {
    expect(publishedVerification('README.md')).toEqual(gateCommands())
  })

  // Each conditional branch of `verificationFor` adds its own advisory bullet after the commands.
  it.each(BRANCHES)('publishes the commands and one bullet for $path', ({ path, bullet }) => {
    expect(publishedVerification(path)).toEqual([...gateCommands(), bullet])
  })

  it('publishes every advisory bullet once, in order, when every branch applies', () => {
    const bullets = [...new Set(BRANCHES.map(({ bullet }) => bullet))]
    const paths = BRANCHES.map(({ path }) => path)
    expect(publishedVerification('README.md', ...paths)).toEqual([...gateCommands(), ...bullets])
  })
})
