/**
 * The authority a Parallel Waggle group's Attempts are made with (ADR 0106): for a caller with a
 * profile, the same capabilities, scope and Authorization ceiling `hive launch` hands the Session
 * it makes, stored by the same lifecycle path; for the person's own group, nothing.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { SessionCapability } from '@shared/types/session-capability'
import type { ResolvedSessionExecutionProfile } from '@shared/types/session-lifecycle'
import { fromAny } from '@total-typescript/shoehorn'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commandCaller } from '../../application/parallel-waggle/parallel-waggle-operation-authorization'
import { lifecycleCallerAuthority } from '../../application/local-session-lifecycle-caller-authority'
import { SessionLifecycleRepository } from '../../ports/session-lifecycle-repository'
import { resolveLifecycleSessionCapabilities } from '../session-lifecycle-execution-profile'
import { decodeSessionAuthoritySnapshot } from '../../session-host/session-authority-snapshot'
import { DESKTOP_CALLER, nestedCaller } from '../parallel-waggle-nested-caller'
import {
  makeSessionLifecycleTestLayer,
  rootLifecycleInput,
} from './sqlite-session-lifecycle-test-support'

const LAUNCH_CAPABILITIES = [
  'sessions:create',
  'sessions:start',
] as const satisfies readonly SessionCapability[]

describe('the authority of the Sessions a Parallel Waggle group makes', () => {
  let root = ''
  let project = ''
  let agentWorkingPath = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-waggle-authority-'))
    project = path.join(root, 'project')
    agentWorkingPath = path.join(root, 'agent-worktree')
    await Promise.all([fs.mkdir(project), fs.mkdir(agentWorkingPath)])
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  /** The callers, built once the test's folders exist. */
  function callers() {
    const profile = (
      capabilities: readonly SessionCapability[],
      authorizationCeiling: 'yolo' | 'ask-for-approval',
    ) =>
      ({
        callerId: 'mcp-owner:ci',
        profileAuthority: {
          profileId: 'ci',
          profileName: 'ci',
          capabilities,
          scope: { projectPaths: [project] },
          authorizationCeiling,
        },
      }) satisfies LocalSessionCallerIdentity
    // A Session agent reaches its own project, as `agentBaseScope` gives it.
    const agentScope = {
      projectPaths: [project],
      exportRoots: [agentWorkingPath],
      attachmentRoots: [agentWorkingPath],
    }
    const agent: LocalSessionCallerIdentity = {
      callerId: 'session-agent:session-parent:run-parent',
      workingDirectory: agentWorkingPath,
      baseProfileScope: agentScope,
      profileAuthority: {
        profileId: 'session-agent:session-parent',
        profileName: 'session-agent:session-parent',
        capabilities: [...LAUNCH_CAPABILITIES, 'sessions:read'],
        scope: agentScope,
        authorizationCeiling: 'yolo',
      },
    }
    return {
      'a project-scoped ask-for-approval profile': profile(LAUNCH_CAPABILITIES, 'ask-for-approval'),
      'a scoped yolo profile': profile([...LAUNCH_CAPABILITIES, 'sessions:read'], 'yolo'),
      'a Session agent scoped to its project': agent,
    } as const
  }

  /** What the group stores of the caller, and the caller the Host then sends nested commands as. */
  function nestedFor(caller: LocalSessionCallerIdentity) {
    const held = commandCaller(caller)
    return nestedCaller(project, held)
  }

  /** A launch of a root in `project` by `caller`, as the lifecycle stores it. */
  async function stored(caller: LocalSessionCallerIdentity, file: string) {
    const layer = makeSessionLifecycleTestLayer(path.join(root, file))
    return Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          UPDATE workspace_resources
          SET project_path = ${project}, working_path = ${project}
          WHERE id = ${'workspace-parent'}
        `
        const repository = yield* SessionLifecycleRepository
        const base = rootLifecycleInput('launch')
        const capabilities = caller.profileAuthority?.capabilities
        const authority = lifecycleCallerAuthority(caller, capabilities)
        yield* repository.execute({
          ...base,
          callerId: caller.callerId,
          ...authority,
          ...(caller.workingDirectory
            ? { initiatingWorkingDirectory: caller.workingDirectory }
            : {}),
          request: { ...base.request, command: { ...base.request.command, projectPath: project } },
        })
        const rows = yield* sql<{ readonly authority_scope_snapshot_json: string | null }>`
          SELECT authority_scope_snapshot_json FROM session_execution_profiles
          WHERE session_id = ${'session-launch'}
        `
        return {
          authority,
          scope: decodeSessionAuthoritySnapshot(rows[0]?.authority_scope_snapshot_json)?.scope,
          restriction: resolveLifecycleSessionCapabilities({
            command: base.request.command,
            profile: fromAny<ResolvedSessionExecutionProfile, object>({}),
            ...(capabilities ? { callerCapabilities: capabilities } : {}),
          }),
        }
      }).pipe(Effect.provide(layer)),
    )
  }

  it.each([
    'a project-scoped ask-for-approval profile',
    'a scoped yolo profile',
    'a Session agent scoped to its project',
  ] as const)(
    'gives an Attempt of %s the scope, capabilities and ceiling `hive launch` would',
    async (name) => {
      const caller = callers()[name]
      const nested = nestedFor(caller)
      expect(nested.callerId).toBe(DESKTOP_CALLER)
      const direct = await stored(caller, 'direct.sqlite')
      const viaGroup = await stored(nested, 'group.sqlite')
      expect(viaGroup.authority).toEqual(direct.authority)
      expect(viaGroup.scope).toEqual(direct.scope)
      expect(viaGroup.restriction).toEqual(direct.restriction)
      // Not the whole catalog the old nested caller was given.
      expect(viaGroup.scope).not.toMatchObject({ all: true })
      expect(viaGroup.scope).toMatchObject({ projectPaths: [project] })
    },
  )

  it('keeps the first message of an Attempt within what the caller may do, plus sessions:message', () => {
    const caller = callers()['a project-scoped ask-for-approval profile']
    const message = nestedCaller(project, commandCaller(caller), 'message')
    expect(message.profileAuthority?.capabilities).toEqual([
      ...LAUNCH_CAPABILITIES,
      'sessions:message',
    ])
    expect(message.profileAuthority?.scope).toEqual({ projectPaths: [project] })
    expect(message.profileAuthority?.authorizationCeiling).toBe('ask-for-approval')
  })

  it('leaves a group the person started held to nothing', async () => {
    const person: LocalSessionCallerIdentity = { callerId: 'gui:local-user' }
    expect(commandCaller(person)).toEqual({})
    const nested = nestedCaller(project, commandCaller(person))
    expect(nested).toEqual({ callerId: DESKTOP_CALLER, workingDirectory: project })
    const direct = await stored(person, 'person-direct.sqlite')
    const viaGroup = await stored(nested, 'person-group.sqlite')
    expect(viaGroup).toEqual(direct)
    expect(viaGroup.authority).toEqual({})
  })
})
