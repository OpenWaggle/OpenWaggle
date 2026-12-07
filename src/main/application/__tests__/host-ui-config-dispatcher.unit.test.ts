/**
 * Pi and project configuration the Session Host answers from revision 34 (ADR 0079, package G),
 * driven through `dispatchHostUiRequest` against real files: Pi `settings.json`, a Waggle preset
 * file, an AGENTS.md chain, a Pi session file and a picked folder. The window used to read each of
 * these itself, which only worked while the window and the Host shared a disk.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { HOST_UI_REVISION_34_CONFIG_CHANNELS } from '@shared/types/host-ui-machine-channels/config'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { PiSessionTreePreferencesLive } from '../../adapters/pi/pi-session-tree-preferences-service'
import { SettingsWagglePresetsRepositoryLive } from '../../adapters/settings-waggle-presets-repository'
import { LazyPiUsageCostScannerLive } from '../../adapters/pi/usage-cost/lazy-pi-usage-cost-scanner'
import { LazyProjectSyntaxCatalogReaderLive } from '../../adapters/lazy-project-syntax-catalog-reader'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { SettingsService } from '../../services/settings-service'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { grantProjectAuthorizationOperation } from '../project-authorization-grant-operation'
import { dispatchHostUiRequest } from '../host-ui-request-dispatcher'

type ConfigChannel = (typeof HOST_UI_REVISION_34_CONFIG_CHANNELS)[number]

const settingsLayer = Layer.succeed(
  SettingsService,
  SettingsService.of({
    get: () => Effect.succeed(DEFAULT_SETTINGS),
    update: () => Effect.void,
    initialize: () => Effect.void,
    flushForTests: () => Effect.void,
  }),
)

/** The Host authorizes only `authorizedRoot`, as its own Session roots would. */
function authorizationLayer(authorizedRoot: string) {
  return Layer.succeed(
    WorkspaceProjectAuthorization,
    WorkspaceProjectAuthorization.of({
      authorize: (projectPath) =>
        projectPath === authorizedRoot
          ? Effect.succeed(authorizedRoot)
          : Effect.fail(new Error('Project path is not authorized for workspace access.')),
    }),
  )
}

function hostLayer(authorizedRoot = '/nowhere') {
  return Layer.mergeAll(
    settingsLayer,
    SettingsWagglePresetsRepositoryLive,
    PiSessionTreePreferencesLive,
    LazyPiUsageCostScannerLive,
    LazyProjectSyntaxCatalogReaderLive,
    authorizationLayer(authorizedRoot),
  )
}

async function dispatch(
  channel: ConfigChannel,
  args: readonly unknown[],
  options: { readonly authorizedRoot?: string; readonly callerId?: string } = {},
) {
  const effect = dispatchHostUiRequest({
    caller: { callerId: options.callerId ?? 'gui:local-user' },
    negotiatedRevision: 34,
    request: {
      contractVersion: 1,
      requestId: `config-${channel}`,
      channel,
      args: args.map((argument) =>
        argument === undefined
          ? { kind: 'undefined' as const }
          : { kind: 'value' as const, value: argument },
      ),
    },
  }).pipe(Effect.provide(hostLayer(options.authorizedRoot)))
  // The dispatcher needs every Host service; these operations reach only the ones provided.
  const response = await Effect.runPromise(
    fromAny<Effect.Effect<Effect.Success<typeof effect>, unknown>, typeof effect>(effect),
  )
  if (response.contract !== 'host-ui-v1') throw new Error('Expected a Host UI response.')
  const result = response.response.result
  return result.kind === 'undefined' ? undefined : result.value
}

function preset(id: string, name: string) {
  return {
    id,
    name,
    description: 'Two reviewers',
    config: {
      mode: 'sequential',
      agents: [
        { label: 'Architect', model: 'anthropic/claude-test', roleDescription: 'A', color: 'blue' },
        { label: 'Reviewer', model: '$inherit', roleDescription: 'B', color: 'amber' },
      ],
      stop: { primary: 'consensus', maxTurnsSafety: 8 },
    },
    isBuiltIn: false,
    createdAt: 1000,
    updatedAt: 1000,
  }
}

async function realProject(prefix: string) {
  return fs.realpath(await temporaryTestDirectory(prefix))
}

function piAgentDirectory() {
  return path.join(os.homedir(), '.pi', 'agent')
}

describe('Waggle presets in the Session Host', () => {
  it('saves, lists and deletes a project preset in the project preset file', async () => {
    const projectPath = await realProject('host-config-presets-')

    const saved = await dispatch('waggle-presets:save', [preset('team', 'Team'), projectPath])
    expect(saved).toMatchObject({ id: 'team', name: 'Team', isBuiltIn: false })
    const file = JSON.parse(
      await fs.readFile(path.join(projectPath, '.pi', 'waggle-presets.json'), 'utf8'),
    )
    expect(file.wagglePresets).toEqual([expect.objectContaining({ id: 'team' })])

    const listed = await dispatch('waggle-presets:list', [projectPath])
    expect(listed).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'team' })]))

    await dispatch('waggle-presets:delete', ['team', projectPath])
    const afterDelete = await dispatch('waggle-presets:list', [projectPath])
    expect(afterDelete).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'team' })]),
    )
  })

  it('lists the presets of the Host user without a project', async () => {
    await dispatch('waggle-presets:save', [preset('mine', 'Mine')])

    await expect(dispatch('waggle-presets:list', [])).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'mine' })]),
    )
    const file = JSON.parse(
      await fs.readFile(path.join(os.homedir(), '.pi', 'agent', 'waggle-presets.json'), 'utf8'),
    )
    expect(file.wagglePresets).toEqual([expect.objectContaining({ id: 'mine' })])
  })

  it('refuses a preset it cannot read before writing anything', async () => {
    const projectPath = await realProject('host-config-bad-preset-')

    await expect(dispatch('waggle-presets:save', [{ id: 'broken' }, projectPath])).rejects.toThrow(
      'Invalid Waggle preset',
    )
    await expect(fs.readdir(projectPath)).resolves.toEqual([])
  })
})

describe("Pi Session-tree preferences in the Session Host's settings.json", () => {
  it('writes and reads the tree filter mode of a project', async () => {
    const projectPath = await realProject('host-config-tree-')

    await dispatch('pi-settings:set-tree-filter-mode', ['labeled-only', projectPath])

    await expect(dispatch('pi-settings:get-tree-filter-mode', [projectPath])).resolves.toBe(
      'labeled-only',
    )
  })

  it("reads the Host user's global Pi settings", async () => {
    await fs.mkdir(piAgentDirectory(), { recursive: true })
    await fs.writeFile(
      path.join(piAgentDirectory(), 'settings.json'),
      JSON.stringify({ treeFilterMode: 'no-tools', branchSummary: { skipPrompt: true } }),
    )

    await expect(dispatch('pi-settings:get-tree-filter-mode', [null])).resolves.toBe('no-tools')
    await expect(dispatch('pi-settings:get-branch-summary-skip-prompt', [])).resolves.toBe(true)
  })

  it('refuses an unknown mode and a relative project path', async () => {
    await expect(dispatch('pi-settings:set-tree-filter-mode', ['bad-mode'])).rejects.toThrow(
      'Invalid tree filter mode',
    )
    await expect(dispatch('pi-settings:get-tree-filter-mode', ['relative/path'])).rejects.toThrow(
      'Project path must be absolute.',
    )
  })
})

describe('AGENTS.md in the Session Host', () => {
  it('reads the root status and the chain that applies to a nested path', async () => {
    const projectPath = await realProject('host-config-agents-')
    await fs.writeFile(path.join(projectPath, 'AGENTS.md'), '# Root rules\n')
    await fs.mkdir(path.join(projectPath, 'packages', 'app'), { recursive: true })
    await fs.writeFile(path.join(projectPath, 'packages', 'AGENTS.md'), '# Package rules\n')

    await expect(dispatch('standards:get-status', [projectPath])).resolves.toMatchObject({
      agents: 'found',
      agentsPath: path.join(projectPath, 'AGENTS.md'),
    })
    const chain = await dispatch('standards:get-effective-agents', [
      projectPath,
      path.join(projectPath, 'packages', 'app'),
    ])
    expect(chain).toMatchObject({
      projectPath,
      root: { status: 'found' },
      scoped: [expect.objectContaining({ scopeRelativeDir: 'packages' })],
    })
    await expect(dispatch('standards:get-effective-agents', [projectPath])).resolves.toMatchObject({
      root: { status: 'found' },
      scoped: [],
    })
  })
})

describe('Authorization grants listed by the Session Host', () => {
  it('lists the grant the Host recorded in the project config', async () => {
    const projectPath = await realProject('host-config-grants-')
    const key = {
      requester: 'mcp',
      requesterId: 'server-a',
      capability: 'mcp.tool-call',
      resource: 'write',
    }
    await Effect.runPromise(grantProjectAuthorizationOperation(projectPath, key))

    await expect(dispatch('authorization-grants:list', [projectPath])).resolves.toEqual([
      expect.objectContaining({ requesterId: 'server-a', capability: 'mcp.tool-call' }),
    ])
  })

  it('lists nothing for a blank project path, as the window always did', async () => {
    await expect(dispatch('authorization-grants:list', [''])).resolves.toEqual([])
  })
})

describe('Usage & Cost from Pi session files on the Host', () => {
  it('scans the Host user Pi sessions for the view and the session list', async () => {
    const sessionsDirectory = path.join(piAgentDirectory(), 'sessions', '--tmp-project--')
    await fs.mkdir(sessionsDirectory, { recursive: true })
    const recordedAt = new Date().toISOString()
    await fs.writeFile(
      path.join(sessionsDirectory, 'session.jsonl'),
      [
        {
          type: 'session',
          id: 'session-1',
          cwd: '/tmp/project',
          timestamp: recordedAt,
          version: 3,
        },
        {
          type: 'message',
          id: 'a1',
          parentId: null,
          timestamp: recordedAt,
          message: {
            role: 'assistant',
            provider: 'anthropic',
            model: 'claude-test',
            usage: {
              input: 10,
              output: 20,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 30,
              cost: { total: 0.25 },
            },
          },
        },
      ]
        .map((line) => `${JSON.stringify(line)}\n`)
        .join(''),
    )

    const view = await dispatch('usage-cost:get-view', [{ preset: '7d', origin: 'all' }])
    expect(view).toMatchObject({ sessionCount: 1, scannedFiles: 1 })
    const sessions = await dispatch('usage-cost:get-sessions', [{ preset: '7d', origin: 'all' }])
    expect(sessions).toMatchObject({
      sessions: [expect.objectContaining({ sessionId: 'session-1' })],
    })
  })

  it('refuses a query it cannot read', async () => {
    await expect(dispatch('usage-cost:get-view', [{ preset: 'forever' }])).rejects.toThrow()
  })
})

describe('Host halves of the small splits', () => {
  it("reads a project's syntax resources only for a project the Host authorizes", async () => {
    const projectPath = await realProject('host-config-syntax-')

    await expect(
      dispatch('syntax-themes:list-project', [projectPath], { authorizedRoot: projectPath }),
    ).resolves.toEqual({ themes: [], languages: [], appearances: [] })
    await expect(dispatch('syntax-themes:list-project', [projectPath])).rejects.toThrow(
      'not authorized',
    )
  })

  it('resolves a picked folder through a symlink, and keeps a path it cannot resolve', async () => {
    const parent = await realProject('host-config-pick-')
    await fs.mkdir(path.join(parent, 'real'))
    await fs.symlink(path.join(parent, 'real'), path.join(parent, 'alias'))

    await expect(dispatch('project:canonicalize-path', [path.join(parent, 'alias')])).resolves.toBe(
      path.join(parent, 'real'),
    )
    await expect(
      dispatch('project:canonicalize-path', [path.join(parent, 'missing')]),
    ).resolves.toBe(path.join(parent, 'missing'))
    await expect(dispatch('project:canonicalize-path', ['alias'])).rejects.toThrow(
      'Picked path must be absolute.',
    )
  })
})

describe('Config channels and their callers', () => {
  it.each(['profile:worker', 'local-user:cli'])(
    'answers only the desktop app, not %s',
    async (callerId) => {
      await expect(dispatch('waggle-presets:list', [], { callerId })).rejects.toThrow(
        'only available to the local OpenWaggle GUI',
      )
    },
  )

  it('refuses a call with more arguments than its channel takes', async () => {
    await expect(dispatch('standards:get-status', ['/a', '/b'])).rejects.toThrow(
      'Expected 1 Host UI arguments.',
    )
  })
})
