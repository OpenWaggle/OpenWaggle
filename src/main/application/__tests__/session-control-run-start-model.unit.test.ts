import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import type { SessionControlMutationResponse } from '@shared/types/session-control'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentRunInterruptionService } from '../../ports/agent-run-interruption-service'
import { AgentSteeringService } from '../../ports/agent-steering-service'
import { ProviderService } from '../../ports/provider-service'
import { SessionAuthorizationTargetRepository } from '../../ports/session-authorization-target-repository'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import { SessionControlIdentityService } from '../../ports/session-control-identity-service'
import { SessionControlOperationJournal } from '../../ports/session-control-operation-journal'
import { installSessionHostEventPublisher } from '../../session-host/session-host-events'
import { SettingsService } from '../../services/settings-service'
import {
  authorizeLocalSessionCommand,
  dispatchAdmittedSessionControlCommand,
} from '../local-session-command-dispatcher'
import { publishRunStartModelChange } from '../session-control-run-start-model'
import { unusedDispatcherCommandDependencies } from './local-session-command-dispatcher-dependencies.test-support'
import {
  authorizationLayer,
  controlPayload,
  localUser,
  restrictedCaller,
} from './local-session-command-dispatcher.test-support'

let projectPath = ''

beforeEach(async () => {
  projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-run-start-model-'))
})

afterEach(async () => {
  await fs.rm(projectPath, { recursive: true, force: true })
})

/** The models the project's catalog lists. */
const CATALOG = ['anthropic/claude-opus-4.6', 'openrouter/z-ai/glm-5.3']

function start(modelId: string, operation: 'message' | 'start' = 'start') {
  return controlPayload({
    operation,
    sessionId: 'session-worker',
    input: { text: 'Try again on another model.', attachmentIds: [], modelId },
  })
}

/**
 * The real dispatcher over a Session in `projectPath`. Every Session Control repository is a
 * stub that throws when touched, so a refusal that reached the Session would fail differently.
 */
function dispatch(payload: ReturnType<typeof start>, settings: Partial<Settings> = {}) {
  const layer = Layer.mergeAll(
    unusedDispatcherCommandDependencies(),
    Layer.succeed(AgentRunInterruptionService, fromPartial({})),
    Layer.succeed(AgentSteeringService, fromPartial({})),
    Layer.succeed(SessionControlIdentityService, fromPartial({})),
    Layer.succeed(SessionControlOperationJournal, fromPartial({})),
    Layer.succeed(
      ProviderService,
      fromPartial({
        isKnownModel: (modelId: string) => Effect.succeed(CATALOG.includes(modelId)),
      }),
    ),
    Layer.succeed(
      SessionAuthorizationTargetRepository,
      fromPartial({
        resolve: (sessionId: string) =>
          Effect.succeed({
            sessionId,
            projectPath,
            hiveRootSessionId: 'session-queen',
            authorizationCeiling: 'yolo',
          }),
      }),
    ),
    // Only the cleanup after the refused command runs; binding an attachment would fail here.
    Layer.succeed(
      SessionControlAttachmentService,
      fromPartial({ cleanupUnreferenced: () => Effect.void }),
    ),
    Layer.succeed(
      SettingsService,
      fromPartial({ get: () => Effect.succeed({ ...DEFAULT_SETTINGS, ...settings }) }),
    ),
  )
  return Effect.runPromiseExit(
    dispatchAdmittedSessionControlCommand({ caller: localUser, payload }).pipe(
      Effect.provide(layer),
    ),
  )
}

function failureOf(exit: Exit.Exit<unknown, unknown>) {
  if (Exit.isSuccess(exit)) throw new Error('The command was not refused.')
  const [failure] = exit.cause.reasons.flatMap((reason) =>
    reason._tag === 'Fail' ? [reason.error] : [],
  )
  return failure
}

describe('Switching a Session model from a message or start', () => {
  it.each(['message', 'start'] as const)(
    "refuses a %s naming a model whose provider the project's settings refuse, before the Session changes",
    async (operation) => {
      await fs.mkdir(path.join(projectPath, '.openwaggle'))
      await fs.writeFile(
        path.join(projectPath, '.openwaggle', 'settings.json'),
        JSON.stringify({ providers: { openrouter: false } }),
      )

      const failure = failureOf(await dispatch(start('openrouter/z-ai/glm-5.3', operation)))

      expect(failure).toMatchObject({
        _tag: 'SessionModelChangeRefusedError',
        code: 'model_provider_restricted',
      })
      expect(String(failure)).toContain('uses provider "openrouter"')
    },
  )

  it('refuses a model an app-wide restriction refuses the same way', async () => {
    const failure = failureOf(
      await dispatch(start('openrouter/z-ai/glm-5.3'), {
        providerRestrictions: { only: ['anthropic'] },
      }),
    )
    expect(failure).toMatchObject({ code: 'model_provider_restricted' })
  })

  it("refuses a model the project's catalog does not list, so no Run quietly keeps the old one", async () => {
    const failure = failureOf(await dispatch(start('anthropic/claude-opus-9')))
    expect(failure).toMatchObject({
      _tag: 'SessionModelChangeRefusedError',
      code: 'model_not_found',
    })
    expect(String(failure)).toContain(
      '"anthropic/claude-opus-9" is not in this project\'s model list',
    )
  })

  it('refuses a caller without the capability to start a Run before any model check', async () => {
    const caller = restrictedCaller({ capabilities: ['sessions:read'] })
    const exit = await Effect.runPromiseExit(
      authorizeLocalSessionCommand({ caller, payload: start('anthropic/claude-opus-4.6') }).pipe(
        Effect.provide(authorizationLayer),
      ),
    )
    expect(failureOf(exit)).toMatchObject({
      _tag: 'LocalSessionCommandAuthorizationError',
      code: 'capability_denied',
      missing: ['sessions:start'],
    })
  })

  it('tells every window the Session settings changed once the Run starts', () => {
    const events: SessionHostEventPayload[] = []
    const release = installSessionHostEventPublisher((event) => events.push(event))
    const started = (replayed: boolean) =>
      fromPartial<SessionControlMutationResponse>({
        replayed,
        outcome: { operation: 'start', effect: 'started-run', sessionId: 'session-worker' },
      })
    try {
      publishRunStartModelChange(start('anthropic/claude-opus-4.6'), started(false))
      publishRunStartModelChange(start('anthropic/claude-opus-4.6'), started(true))
      publishRunStartModelChange(
        controlPayload({
          operation: 'start',
          sessionId: 'session-worker',
          input: { text: 'Same settings.', attachmentIds: [] },
        }),
        started(false),
      )
    } finally {
      release()
    }
    expect(events).toEqual([
      { kind: 'session-list-changed', sessionId: 'session-worker', change: 'updated' },
    ])
  })
})
