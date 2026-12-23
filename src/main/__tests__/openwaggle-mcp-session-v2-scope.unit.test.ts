import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenWaggleMcpServeOptions } from '../openwaggle-mcp-server-policy'
import {
  mcpSessionPathAllowed,
  prepareMcpSessionTargetScope,
} from '../openwaggle-mcp-session-scope-v2'
import {
  buildMcpSessionPayloadV2,
  filterMcpSessionQueryResult,
  mcpTransientAuthority,
  prepareMcpSessionFilesystemScope,
} from '../openwaggle-mcp-session-tool-v2'

let fixtureRoot = ''
let allowedRoot = ''
let privateRoot = ''

function allowedProject(name = 'project') {
  return path.join(allowedRoot, name)
}

function scopedOptions() {
  const options: OpenWaggleMcpServeOptions = {
    transport: 'stdio',
    grants: new Set(),
    workspaceRoots: [allowedRoot],
    sessionIds: new Set(['session-explicit']),
    identity: { kind: 'owner', label: 'test', authorizationCeiling: 'ask-for-approval' },
    userDataRoot: '/tmp/openwaggle-test',
    version: 'test',
  }
  return options
}

describe('OpenWaggle MCP Session Control v2 scope', () => {
  beforeEach(async () => {
    fixtureRoot = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-mcp-session-scope-')),
    )
    allowedRoot = path.join(fixtureRoot, 'allowed')
    privateRoot = path.join(fixtureRoot, 'private')
    await Promise.all([
      fs.mkdir(allowedProject(), { recursive: true }),
      fs.mkdir(allowedProject('a'), { recursive: true }),
      fs.mkdir(allowedProject('b'), { recursive: true }),
      fs.mkdir(privateRoot, { recursive: true }),
    ])
  })

  afterEach(async () => {
    await fs.rm(fixtureRoot, { recursive: true, force: true })
  })

  it('rejects an apparently in-root Session path whose symlink escapes the canonical grant', async () => {
    const escaped = path.join(allowedRoot, 'escaped')
    await fs.symlink(privateRoot, escaped)

    await expect(mcpSessionPathAllowed([allowedRoot], escaped)).resolves.toBe(false)
    await expect(mcpSessionPathAllowed([allowedRoot], allowedProject())).resolves.toBe(true)
  })

  it('builds a least-authority Host identity from canonical MCP grants', async () => {
    const options = {
      ...scopedOptions(),
      grants: new Set(['sessions:discover' as const, 'sessions:read' as const]),
    }
    const payload = await prepareMcpSessionFilesystemScope(
      options,
      buildMcpSessionPayloadV2({
        operation: 'search',
        message: 'private protocol',
        projectPath: allowedProject(),
        fullTranscript: true,
      }),
    )

    expect(mcpTransientAuthority(options, payload)).toEqual({
      profileId: 'mcp:test',
      profileName: 'test',
      capabilities: ['sessions:discover', 'sessions:read'],
      scope: {
        workspaceRoots: [allowedRoot],
        projectPaths: [await fs.realpath(allowedProject())],
        sessionIds: ['session-explicit'],
      },
      authorizationCeiling: 'ask-for-approval',
    })
    await expect(
      prepareMcpSessionFilesystemScope(
        options,
        buildMcpSessionPayloadV2({
          operation: 'search',
          message: 'private protocol',
          projectPath: privateRoot,
        }),
      ),
    ).rejects.toThrow('outside this server profile')
  })

  it('narrows a worktree removal to a granted project and refuses one outside it', async () => {
    const remove = (projectPath: string) =>
      buildMcpSessionPayloadV2({
        operation: 'worktree-remove',
        path: path.join(fixtureRoot, 'worktrees', 'stale'),
        projectPath,
      })
    const payload = await prepareMcpSessionFilesystemScope(
      scopedOptions(),
      remove(allowedProject()),
    )
    expect(payload).toMatchObject({
      request: { command: { operation: 'worktree-remove', projectPath: allowedProject() } },
    })
    await expect(
      prepareMcpSessionFilesystemScope(scopedOptions(), remove(privateRoot)),
    ).rejects.toThrow('outside this server profile')
    await expect(
      prepareMcpSessionFilesystemScope(
        { ...scopedOptions(), workspaceRoots: [] },
        remove(allowedProject()),
      ),
    ).rejects.toThrow('requires an explicit MCP workspace grant')
  })

  it('does not let an exact-Session grant mint authority for an unrelated project', async () => {
    const options = { ...scopedOptions(), workspaceRoots: [] }
    await expect(
      prepareMcpSessionFilesystemScope(
        options,
        buildMcpSessionPayloadV2({
          operation: 'launch',
          projectPath: privateRoot,
          objective: 'Work outside the granted Session.',
        }),
      ),
    ).rejects.toThrow('requires an explicit MCP workspace grant')
  })

  it('removes Session discovery results outside the MCP workspace and exact-Session scope', async () => {
    const result = await filterMcpSessionQueryResult(scopedOptions(), async () => ({}), {
      contract: 'session-query-v2',
      response: {
        outcome: {
          operation: 'list',
          sessions: [
            { sessionId: 'session-allowed', projectPath: allowedProject() },
            { sessionId: 'session-explicit', projectPath: privateRoot },
            { sessionId: 'session-private', projectPath: privateRoot },
          ],
          nextCursor: 'cursor',
        },
      },
    })

    expect(result).toMatchObject({
      response: {
        outcome: {
          sessions: [{ sessionId: 'session-allowed' }, { sessionId: 'session-explicit' }],
          nextCursor: 'cursor',
        },
      },
    })
  })

  it('discovers across every granted workspace when the MCP query omits a catalog filter', async () => {
    const options = {
      ...scopedOptions(),
      workspaceRoots: [allowedProject('a'), allowedProject('b')],
    }
    const payload = buildMcpSessionPayloadV2({ operation: 'list' })
    expect(payload.request).toHaveProperty('query')
    if ('query' in payload.request) {
      expect(payload.request.query).not.toHaveProperty('workingPath')
      expect(payload.request.query).not.toHaveProperty('projectPath')
    }

    const result = await filterMcpSessionQueryResult(options, async () => ({}), {
      contract: 'session-query-v2',
      response: {
        outcome: {
          operation: 'list',
          sessions: [
            { sessionId: 'session-a', projectPath: allowedProject('a') },
            { sessionId: 'session-b', projectPath: allowedProject('b') },
            { sessionId: 'session-private', projectPath: privateRoot },
          ],
        },
      },
    })

    expect(result).toMatchObject({
      response: {
        outcome: {
          sessions: [{ sessionId: 'session-a' }, { sessionId: 'session-b' }],
        },
      },
    })
  })

  it.each(['delegations-list', 'delegations-conflicts'] as const)(
    'trusts the authority-filtered %s page without opening per-result Host connections',
    async (operation) => {
      const execute = vi.fn(async () => ({}))
      const field = operation === 'delegations-list' ? 'delegations' : 'conflicts'
      const page = Array.from({ length: 200 }, (_, index) => ({ id: String(index) }))
      const value = { response: { outcome: { operation, [field]: page } } }

      await expect(filterMcpSessionQueryResult(scopedOptions(), execute, value)).resolves.toBe(
        value,
      )
      expect(execute).not.toHaveBeenCalled()
    },
  )

  it('leaves indexed Worker-reference resolution to the authority-scoped Host repository', async () => {
    const submittedPayloads: unknown[] = []
    const payload = buildMcpSessionPayloadV2({
      operation: 'report',
      sessionId: 'session-explicit',
      reportTarget: 'worker-reference',
      workerReference: 'reviewer',
      message: 'Please review this.',
    })

    const scopedPayload = await prepareMcpSessionTargetScope(
      scopedOptions(),
      async (candidatePayload) => {
        submittedPayloads.push(candidatePayload)
        return {
          response: {
            outcome: {
              operation: 'read',
              session: { projectPath: allowedProject() },
            },
          },
        }
      },
      payload,
    )

    expect(scopedPayload).toMatchObject({
      request: {
        command: {
          operation: 'report',
          target: { type: 'worker-reference', reference: 'reviewer' },
        },
      },
    })
    expect(submittedPayloads).toHaveLength(0)
  })
  it('refuses Scheduled tasks, which need a creator that outlives the MCP server', async () => {
    const payload = {
      contract: 'scheduled-tasks-v1',
      request: { contractVersion: 1, requestId: 'request-1', command: { operation: 'list' } },
    } as const
    const execute = vi.fn()
    await expect(prepareMcpSessionTargetScope(scopedOptions(), execute, payload)).rejects.toThrow(
      /Scheduled tasks are not available through the Hive MCP adapter/,
    )
    expect(execute).not.toHaveBeenCalled()
  })

  it('answers an unknown Session and one outside the server scope with the Host codes (#351)', async () => {
    const payload = buildMcpSessionPayloadV2({ operation: 'status', sessionId: 'session-target' })
    const answer = (outcome: object) => async () => ({ response: { outcome } })

    await expect(
      prepareMcpSessionTargetScope(
        scopedOptions(),
        answer({
          operation: 'read',
          error: { code: 'session_not_found', kind: 'not_found', message: 'Not found.' },
        }),
        payload,
      ),
    ).rejects.toThrow('session_not_found (not_found): Session "session-target" was not found.')
    await expect(
      prepareMcpSessionTargetScope(
        scopedOptions(),
        answer({ operation: 'read', session: { projectPath: path.join(privateRoot, 'p') } }),
        payload,
      ),
    ).rejects.toThrow(
      'target_scope_denied (authorization): Session "session-target" is outside this server\'s --workspace and --session scope.',
    )
    // Any other refusal of the scope read is the answer, never a missing Session (ADR 0063).
    await expect(
      prepareMcpSessionTargetScope(
        scopedOptions(),
        answer({
          operation: 'read',
          error: { code: 'host_stopped', kind: 'host_unavailable', message: 'Stopping.' },
        }),
        payload,
      ),
    ).rejects.toThrow('host_stopped (host_unavailable): Stopping.')
  })
})
