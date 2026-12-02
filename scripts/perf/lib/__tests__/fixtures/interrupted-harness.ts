/**
 * A harness that launches a stand-in app in its own process group and creates a perf profile,
 * prints both, then waits to be interrupted (interrupt-cleanup.integration.test.ts).
 */
import { launchApp } from '../../perf-app'
import { createPerfProfile } from '../../perf-profile'
import { scriptEnv } from '../../../../support/env'
import { childProcessFixture } from '../../../../test-support/child-process-fixtures'

const IDLE_MS = 600_000

async function main() {
  const profile = await createPerfProfile({ label: 'interrupt' })
  const app = {
    label: 'stand-in',
    executable: process.execPath,
    leadingArguments: [childProcessFixture('idle.ts')],
  }
  const launched = launchApp(app, { PATH: scriptEnv().PATH ?? '' }, [])
  process.stdout.write(`${JSON.stringify({ pid: launched.child.pid, root: profile.root })}\n`)
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS))
}

void main()
