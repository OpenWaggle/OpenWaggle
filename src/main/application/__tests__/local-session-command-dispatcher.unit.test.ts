import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { SessionAuthorizationTargetRepository } from '../../ports/session-authorization-target-repository'
import { SettingsService } from '../../services/settings-service'
import { authorizeLocalSessionCommand } from '../local-session-command-dispatcher'
import {
  authorizationLayer,
  controlPayload,
  localUser,
  queryPayload,
  restrictedCaller,
  settingsLayer,
  startPayload,
} from './local-session-command-dispatcher.test-support'

describe('Local Session command authorization', () => {
  it('allows the trusted local user to request YOLO mode', async () => {
    await expect(
      Effect.runPromise(
        authorizeLocalSessionCommand({
          caller: localUser,
          payload: startPayload('yolo'),
        }).pipe(Effect.provide(authorizationLayer)),
      ),
    ).resolves.toBeUndefined()
  })

  it.each([
    { defaultAuthorizationMode: 'ask-for-approval' as const, refused: true },
    { defaultAuthorizationMode: 'yolo' as const, refused: false },
  ])(
    'refuses the local user a YOLO launch unless the app default is YOLO ($defaultAuthorizationMode)',
    async ({ defaultAuthorizationMode, refused }) => {
      const layer = Layer.mergeAll(
        authorizationLayer,
        Layer.succeed(SettingsService, {
          get: () => Effect.succeed({ ...DEFAULT_SETTINGS, defaultAuthorizationMode }),
          update: () => Effect.void,
          initialize: () => Effect.void,
          flushForTests: () => Effect.void,
        }),
      )
      const error = await Effect.runPromise(
        authorizeLocalSessionCommand({
          caller: localUser,
          payload: {
            contract: 'session-lifecycle-v2',
            request: {
              contractVersion: 2,
              requestId: 'request-launch',
              idempotencyKey: 'launch-once',
              command: {
                operation: 'launch',
                projectPath: '/allowed-project',
                objective: 'Investigate.',
                attachmentIds: [],
                workspace: { mode: 'local' },
                runAuthorizationOverride: 'yolo',
              },
            },
          },
        }).pipe(
          Effect.match({ onFailure: (failure) => failure, onSuccess: () => undefined }),
          Effect.provide(layer),
        ),
      )
      expect(error).toEqual(
        refused
          ? expect.objectContaining({
              code: 'authorization_ceiling_exceeded',
              detail:
                'YOLO needs Default access mode set to YOLO (Full Access) in Settings > Permissions.',
            })
          : undefined,
      )
    },
  )

  it('rejects YOLO explicitly when the target Session ceiling is Ask for Approval', async () => {
    const askTargetLayer = Layer.mergeAll(
      settingsLayer,
      Layer.succeed(SessionAuthorizationTargetRepository, {
        resolve: (sessionId) =>
          Effect.succeed({
            sessionId,
            projectPath: '/allowed-project',
            hiveRootSessionId: 'session-queen',
            authorizationCeiling: 'ask-for-approval',
          }),
        resolveDelegation: (delegationId) =>
          Effect.succeed({
            sessionId: `worker-for-${delegationId}`,
            projectPath: '/allowed-project',
            hiveRootSessionId: 'session-queen',
            authorizationCeiling: 'ask-for-approval',
          }),
        runInputWidensReach: () => Effect.succeed(false),
        listLiveDerivedAuthorities: () => Effect.succeed([]),
      }),
    )
    const error = await Effect.runPromise(
      authorizeLocalSessionCommand({
        caller: localUser,
        payload: startPayload('yolo'),
      })
        .pipe(Effect.flip)
        .pipe(Effect.provide(askTargetLayer)),
    )

    expect(error).toMatchObject({ code: 'authorization_ceiling_exceeded' })
  })

  it('prevents a restricted profile from exceeding its authorization ceiling', async () => {
    const error = await Effect.runPromise(
      authorizeLocalSessionCommand({
        caller: restrictedCaller(),
        payload: startPayload('yolo'),
      })
        .pipe(Effect.flip)
        .pipe(Effect.provide(authorizationLayer)),
    )

    expect(error).toMatchObject({ code: 'authorization_ceiling_exceeded' })
  })

  it.each([
    {
      operation: 'steer' as const,
      capabilities: ['sessions:steer'] as const,
      command: {
        operation: 'steer' as const,
        sessionId: 'session-worker',
        expectedRunId: 'run-active',
        input: { text: 'Run this in the active context.', attachmentIds: [] },
      },
    },
    {
      operation: 'promote' as const,
      capabilities: ['sessions:queue', 'sessions:steer'] as const,
      command: {
        operation: 'promote' as const,
        sessionId: 'session-worker',
        expectedRunId: 'run-active',
        followUpId: 'follow-up-1',
      },
    },
  ])('blocks ask-capped active-run $operation injection', async ({ capabilities, command }) => {
    const error = await Effect.runPromise(
      authorizeLocalSessionCommand({
        caller: restrictedCaller({ capabilities }),
        payload: controlPayload(command),
      })
        .pipe(Effect.flip)
        .pipe(Effect.provide(authorizationLayer)),
    )
    expect(error).toMatchObject({ code: 'authorization_ceiling_exceeded' })
  })

  it.each(['yolo', null] as const)(
    'blocks ask-capped persistent authorization %s',
    async (authorizationMode) => {
      const error = await Effect.runPromise(
        authorizeLocalSessionCommand({
          caller: restrictedCaller({ capabilities: ['sessions:authorization'] }),
          payload: controlPayload({
            operation: 'authorization-set',
            sessionId: 'session-worker',
            authorizationMode,
          }),
        })
          .pipe(Effect.flip)
          .pipe(Effect.provide(authorizationLayer)),
      )
      expect(error).toMatchObject({ code: 'authorization_ceiling_exceeded' })
    },
  )

  it('requires both the operation capability and a matching target scope', async () => {
    const missingCapability = await Effect.runPromise(
      authorizeLocalSessionCommand({
        caller: restrictedCaller({ capabilities: [] }),
        payload: startPayload('ask-for-approval'),
      })
        .pipe(Effect.flip)
        .pipe(Effect.provide(authorizationLayer)),
    )
    const wrongScope = await Effect.runPromise(
      authorizeLocalSessionCommand({
        caller: restrictedCaller({ scope: { projectPaths: ['/different-project'] } }),
        payload: startPayload('ask-for-approval'),
      })
        .pipe(Effect.flip)
        .pipe(Effect.provide(authorizationLayer)),
    )

    expect(missingCapability).toMatchObject({
      code: 'capability_denied',
      missing: ['sessions:start'],
    })
    expect(wrongScope).toMatchObject({ code: 'target_scope_denied' })
  })

  it('requires Hive-wide scope before interrupting descendants', async () => {
    const payload = controlPayload({
      operation: 'interrupt-descendants',
      sessionId: 'session-queen',
    })
    const exactSessionError = await Effect.runPromise(
      authorizeLocalSessionCommand({
        caller: restrictedCaller({
          capabilities: ['sessions:interrupt'],
          scope: { sessionIds: ['session-queen'] },
        }),
        payload,
      })
        .pipe(Effect.flip)
        .pipe(Effect.provide(authorizationLayer)),
    )

    expect(exactSessionError).toMatchObject({ code: 'target_scope_denied' })
    await expect(
      Effect.runPromise(
        authorizeLocalSessionCommand({
          caller: restrictedCaller({
            capabilities: ['sessions:interrupt'],
            scope: { hiveRootSessionIds: ['session-queen'] },
          }),
          payload,
        }).pipe(Effect.provide(authorizationLayer)),
      ),
    ).resolves.toBeUndefined()
  })

  it('allows scoped discovery without resolving one target Session', async () => {
    await expect(
      Effect.runPromise(
        authorizeLocalSessionCommand({
          caller: restrictedCaller({ capabilities: ['sessions:discover'] }),
          payload: queryPayload({ operation: 'list', limit: 50 }),
        }).pipe(Effect.provide(authorizationLayer)),
      ),
    ).resolves.toBeUndefined()
  })

  it('denies full-transcript search to a discover-only profile', async () => {
    const error = await Effect.runPromise(
      authorizeLocalSessionCommand({
        caller: restrictedCaller({ capabilities: ['sessions:discover'] }),
        payload: queryPayload({
          operation: 'search',
          query: 'private tool marker',
          limit: 20,
          searchScope: 'full-transcript',
        }),
      })
        .pipe(Effect.flip)
        .pipe(Effect.provide(authorizationLayer)),
    )

    expect(error).toMatchObject({
      code: 'capability_denied',
      missing: ['sessions:read'],
    })
  })

  it('checks both read capability and resolved Session scope for direct reads', async () => {
    const missingCapability = await Effect.runPromise(
      authorizeLocalSessionCommand({
        caller: restrictedCaller({ capabilities: ['sessions:discover'] }),
        payload: queryPayload({ operation: 'read', sessionId: 'session-worker' }),
      })
        .pipe(Effect.flip)
        .pipe(Effect.provide(authorizationLayer)),
    )
    const wrongScope = await Effect.runPromise(
      authorizeLocalSessionCommand({
        caller: restrictedCaller({
          capabilities: ['sessions:read'],
          scope: { projectPaths: ['/different-project'] },
        }),
        payload: queryPayload({ operation: 'read', sessionId: 'session-worker' }),
      })
        .pipe(Effect.flip)
        .pipe(Effect.provide(authorizationLayer)),
    )

    expect(missingCapability).toMatchObject({
      code: 'capability_denied',
      missing: ['sessions:read'],
    })
    expect(wrongScope).toMatchObject({ code: 'target_scope_denied' })
  })
})
