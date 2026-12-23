import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import type { SessionCapability } from '@shared/types/session-capability'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { SessionAuthorizationTargetRepository } from '../../ports/session-authorization-target-repository'
import { SettingsService } from '../../services/settings-service'
import { authorizeLocalSessionCommand } from '../local-session-command-authorization'
import { restrictedCaller } from './local-session-command-dispatcher.test-support'

const ALLOWED = '/allowed-project'
const OTHER = '/other-project'

const authorizationLayer = Layer.mergeAll(
  Layer.succeed(SessionAuthorizationTargetRepository, {
    resolve: (sessionId) =>
      Effect.succeed({
        sessionId,
        projectPath: sessionId === 'session-other' ? OTHER : ALLOWED,
        hiveRootSessionId: sessionId,
        authorizationCeiling: 'yolo',
      }),
    resolveDelegation: (delegationId) =>
      Effect.succeed({
        sessionId: delegationId,
        projectPath: ALLOWED,
        hiveRootSessionId: delegationId,
        authorizationCeiling: 'yolo',
      }),
    // A managed worktree of the allowed project stands for that project.
    resolveWorkingPathProject: (workingPath) =>
      Effect.succeed(workingPath.startsWith('/worktrees/allowed') ? ALLOWED : workingPath),
    runInputWidensReach: () => Effect.succeed(false),
    listLiveDerivedAuthorities: () => Effect.succeed([]),
  }),
  Layer.succeed(SettingsService, {
    get: () => Effect.succeed(DEFAULT_SETTINGS),
    update: () => Effect.void,
    initialize: () => Effect.void,
    flushForTests: () => Effect.void,
  }),
)

function listQuery(filter: { readonly projectPath?: string; readonly workingPath?: string }) {
  return {
    contract: 'session-query-v2',
    request: {
      contractVersion: 2,
      requestId: 'worktrees-list',
      query: { operation: 'worktrees-list', ...filter },
    },
  } as const satisfies LocalSessionCommandPayload
}

function control(
  command: Extract<
    LocalSessionCommandPayload,
    { contract: 'session-control-v2' }
  >['request']['command'],
) {
  return {
    contract: 'session-control-v2',
    request: {
      contractVersion: 2,
      requestId: `request-${command.operation}`,
      idempotencyKey: `idempotency-${command.operation}`,
      command,
    },
  } as const satisfies LocalSessionCommandPayload
}

function authorize(
  capabilities: readonly SessionCapability[],
  payload: LocalSessionCommandPayload,
) {
  return Effect.runPromise(
    authorizeLocalSessionCommand({ caller: restrictedCaller({ capabilities }), payload }).pipe(
      Effect.provide(authorizationLayer),
      Effect.match({
        onFailure: (error) => ('code' in error ? error.code : error._tag),
        onSuccess: () => 'authorized',
      }),
    ),
  )
}

describe('Hive worktree action authorization', () => {
  it('authorizes worktrees-list by discover against the named or current project', async () => {
    await expect(
      authorize(['sessions:discover'], listQuery({ projectPath: ALLOWED })),
    ).resolves.toBe('authorized')
    await expect(
      authorize(['sessions:discover'], listQuery({ workingPath: '/worktrees/allowed/abc' })),
    ).resolves.toBe('authorized')
    await expect(authorize(['sessions:discover'], listQuery({ projectPath: OTHER }))).resolves.toBe(
      'target_scope_denied',
    )
    await expect(authorize(['sessions:read'], listQuery({ projectPath: ALLOWED }))).resolves.toBe(
      'capability_denied',
    )
  })

  it("authorizes worktree-remove by organize against the worktree's project", async () => {
    const remove = (filter: { readonly projectPath?: string; readonly workingPath?: string }) =>
      control({ operation: 'worktree-remove', path: '/worktrees/allowed/stale', ...filter })
    await expect(authorize(['sessions:organize'], remove({ projectPath: ALLOWED }))).resolves.toBe(
      'authorized',
    )
    await expect(
      authorize(['sessions:organize'], remove({ workingPath: '/worktrees/allowed/abc' })),
    ).resolves.toBe('authorized')
    await expect(authorize(['sessions:organize'], remove({ projectPath: OTHER }))).resolves.toBe(
      'target_scope_denied',
    )
    await expect(authorize(['sessions:discover'], remove({ projectPath: ALLOWED }))).resolves.toBe(
      'capability_denied',
    )
  })

  it('authorizes worktree-recreate by organize on its Session', async () => {
    const recreate = (sessionId: string) => control({ operation: 'worktree-recreate', sessionId })
    await expect(authorize(['sessions:organize'], recreate('session-own'))).resolves.toBe(
      'authorized',
    )
    await expect(authorize(['sessions:organize'], recreate('session-other'))).resolves.toBe(
      'target_scope_denied',
    )
    await expect(authorize(['sessions:message'], recreate('session-own'))).resolves.toBe(
      'capability_denied',
    )
  })
})
