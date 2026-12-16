import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { describe, expect, it, onTestFinished } from 'vitest'
import { SessionRepository, type SessionRepositoryShape } from '../../ports/session-repository'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { dispatchHostUiAgentDefinitionOperation } from '../host-ui-agent-definition-dispatcher'

const services = Layer.mergeAll(
  Layer.succeed(
    SettingsService,
    fromPartial<SettingsServiceShape>({ get: () => Effect.succeed(DEFAULT_SETTINGS) }),
  ),
  Layer.succeed(
    SessionRepository,
    fromPartial<SessionRepositoryShape>({ hasActiveProjectPath: () => Effect.succeed(false) }),
  ),
)

function discover(args: readonly unknown[]) {
  return Effect.runPromiseExit(
    Effect.provide(
      dispatchHostUiAgentDefinitionOperation('agent-definitions:discover-imports', args),
      services,
    ),
  )
}

/** The test file's own home (`isolate-user-home.ts`), which the Host reads by default. */
async function claudeAgent(name: string, frontmatter: string) {
  const directory = path.join(os.homedir(), '.claude', 'agents')
  await fs.mkdir(directory, { recursive: true })
  onTestFinished(() => fs.rm(path.join(os.homedir(), '.claude'), { recursive: true, force: true }))
  await fs.writeFile(
    path.join(directory, `${name}.md`),
    `---\nname: ${name}\ndescription: The ${name} role\n${frontmatter}---\nWork.\n`,
  )
}

describe('agent-definitions:discover-imports', () => {
  it('plans the Host user’s Agent definitions for the user scope before a project is chosen', async () => {
    await claudeAgent('reviewer', 'model: sonnet\ntools: [Read, Grep]\n')
    const exit = await discover([])
    if (Exit.isFailure(exit)) throw new Error('Discovery failed.')
    expect(exit.value).toMatchObject({
      errors: [],
      truncated: false,
      plans: [
        {
          sourceTool: 'claude-code',
          targetScope: 'user',
          status: 'ready',
          needsReview: false,
          reviewReasons: [],
          // Resolved through Pi's own catalog, with no project and no sign-in.
          document: {
            name: 'reviewer',
            model: 'anthropic/claude-sonnet-5-5',
            tools: ['read', 'grep'],
          },
        },
      ],
    })
  })

  it.each([
    [[{ targetScope: 'project' }], 'needs a project'],
    [[{ projectPath: '/not/an/openwaggle/project' }], 'Agent project'],
    [[{ extra: true }], 'invalid'],
    [[{}, {}], 'Host UI arguments'],
  ])('refuses %j', async (args, message) => {
    const exit = await discover(args)
    expect(Exit.isFailure(exit)).toBe(true)
    expect(String(Exit.isFailure(exit) ? exit.cause : '')).toContain(message)
  })
})
