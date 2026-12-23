/**
 * Pi and project configuration the Session Host answers from revision 35 (ADR 0079, package G),
 * driven through `dispatchHostUiRequest` against real files: a Waggle preset file, an AGENTS.md
 * chain, a Pi session file and a picked folder. The window used to read each of these itself,
 * which only worked while the window and the Host shared a disk.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
// The Session Host reads its own version from Electron's app for a feedback report.
vi.mock('electron', () => ({ app: { getVersion: () => '0.0.0-host' } }))

import { pullRequestScopeKey } from '@shared/types/pull-request-authorization'
import { grantForMachine } from '../agent-authorization-grants'
import {
  grantProjectAuthorizationOperation,
  revokeProjectAuthorizationOperation,
} from '../project-authorization-grant-operation'
import {
  dispatch,
  openwaggleHomeDirectory,
  piAgentDirectory,
  realProject,
} from './host-ui-config-dispatch.test-support'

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
      stop: { stopEarlyOnAgreement: true, maxTurns: 8 },
    },
    isBuiltIn: false,
    createdAt: 1000,
    updatedAt: 1000,
  }
}

describe('Waggle presets in the Session Host', () => {
  it('saves, lists and deletes a project preset in the project preset file', async () => {
    const projectPath = await realProject('host-config-presets-')

    const saved = await dispatch('waggle-presets:save', [preset('team', 'Team'), projectPath])
    expect(saved).toMatchObject({ id: 'team', name: 'Team', isBuiltIn: false })
    const file = JSON.parse(
      await fs.readFile(path.join(projectPath, '.openwaggle', 'waggle.json'), 'utf8'),
    )
    expect(file.sequential.presets).toEqual([expect.objectContaining({ id: 'team' })])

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
      await fs.readFile(path.join(openwaggleHomeDirectory(), 'waggle.json'), 'utf8'),
    )
    expect(file.sequential.presets).toEqual([expect.objectContaining({ id: 'mine' })])
  })

  it.each([
    ['an empty id', { id: '' }],
    ['no id', {}],
  ])('names a new preset that arrives with %s', async (_label, id) => {
    const projectPath = await realProject('host-config-new-preset-')
    const { id: _ignored, ...fields } = preset('ignored', 'New')

    const saved = await dispatch('waggle-presets:save', [
      { ...fields, ...id, createdAt: 0, updatedAt: 0 },
      projectPath,
    ])

    expect(saved).toMatchObject({ id: expect.stringMatching(/^[0-9a-f-]{36}$/u), name: 'New' })
    expect(saved).toMatchObject({ createdAt: expect.any(Number) })
    await expect(dispatch('waggle-presets:list', [projectPath])).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'New' })]),
    )
  })

  it('refuses a preset it cannot read before writing anything', async () => {
    const projectPath = await realProject('host-config-bad-preset-')

    await expect(dispatch('waggle-presets:save', [{ id: 'broken' }, projectPath])).rejects.toThrow(
      'Invalid Waggle preset',
    )
    await expect(fs.readdir(projectPath)).resolves.toEqual([])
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

const MCP_KEY = {
  requester: 'mcp',
  requesterId: 'server-a',
  capability: 'mcp.tool-call',
  resource: 'write',
}

describe('Authorization grants listed by the Session Host', () => {
  it('lists the grant the Host recorded in the project config', async () => {
    const projectPath = await realProject('host-config-grants-')
    await Effect.runPromise(grantProjectAuthorizationOperation(projectPath, MCP_KEY))

    await expect(dispatch('authorization-grants:list', [projectPath])).resolves.toEqual([
      expect.objectContaining({ requesterId: 'server-a', capability: 'mcp.tool-call' }),
    ])
  })

  it("lists and revokes this machine's approvals alone with no project open", async () => {
    const projectPath = await realProject('host-config-machine-grants-')
    await Effect.runPromise(grantProjectAuthorizationOperation(projectPath, MCP_KEY))
    const machineKey = pullRequestScopeKey('comment', 'github.com/acme/app')
    await grantForMachine(machineKey)
    const listed = expect.objectContaining({ resource: machineKey.resource, place: 'machine' })
    await expect(dispatch('authorization-grants:list', [''])).resolves.toEqual([listed])

    await Effect.runPromise(revokeProjectAuthorizationOperation('', machineKey))
    await expect(dispatch('authorization-grants:list', [''])).resolves.toEqual([])
    await expect(dispatch('authorization-grants:list', [projectPath])).resolves.toHaveLength(1)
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
    const projects = await dispatch('usage-cost:get-layout', [
      { preset: '7d', origin: 'all', layout: 'projects' },
    ])
    expect(projects).toMatchObject({
      layout: 'projects',
      projects: [expect.objectContaining({ sessionCount: 1, recordedCostUsd: 0.25 })],
    })
    const hives = await dispatch('usage-cost:get-layout', [
      { preset: '7d', origin: 'all', layout: 'hives' },
    ])
    expect(hives).toMatchObject({
      layout: 'hives',
      hives: [],
      sessions: [expect.objectContaining({ sessionId: 'session-1' })],
    })
  })

  it('refuses a query it cannot read', async () => {
    await expect(dispatch('usage-cost:get-view', [{ preset: 'forever' }])).rejects.toThrow()
    await expect(
      dispatch('usage-cost:get-layout', [{ preset: '7d', origin: 'all', layout: 'pie' }]),
    ).rejects.toThrow()
  })
})

describe('Host halves of the small splits', () => {
  // GUI main asks for 100 lines when a report includes logs and 0 when it leaves them out
  // (`feedback-handler-report.unit.test.ts`).
  it.each([100, 0])('answers a feedback report asking for %i Host log lines', async (lineCount) => {
    await expect(dispatch('feedback:get-host-diagnostics', [lineCount])).resolves.toMatchObject({
      appVersion: expect.any(String),
      recentLogs: expect.any(String),
    })
  })

  it("reads a project's syntax resources only for a project the Host authorizes", async () => {
    const projectPath = await realProject('host-config-syntax-')

    await expect(
      dispatch('syntax-themes:list-project', [projectPath], { authorizedRoot: projectPath }),
    ).resolves.toEqual({ themes: [], languages: [], appearances: [] })
    await expect(dispatch('syntax-themes:list-project', [projectPath])).rejects.toThrow(
      'not authorized',
    )
  })

  // QA round 21: opening a Session whose worktree was removed outside OpenWaggle logged two
  // refusals here (ENOENT from realpath). A folder that is gone keeps no syntax resources.
  it('answers a Session folder that is gone with no project resources', async () => {
    const gone = path.join(await realProject('host-config-syntax-gone-'), 'removed-worktree')

    // The Host still knows the removed worktree as the Session's root.
    await expect(
      dispatch('syntax-themes:list-project', [gone], { authorizedRoot: gone }),
    ).resolves.toEqual({ themes: [], languages: [], appearances: [] })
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
