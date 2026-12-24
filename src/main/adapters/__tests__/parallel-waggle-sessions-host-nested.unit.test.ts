/**
 * What the Host's Parallel Waggle Sessions hand the dispatcher as the caller of a nested launch, fork
 * or message (ADR 0106): the person, or the person held to the ceiling, capabilities and scope of the
 * caller the group runs for. And how
 * a message the Host refuses for its model comes back: as a refusal, not a defect.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type HostEffectRunner, setHostEffectRunner } from '../../application/host-effect-runner'
import { SessionModelChangeRefusedError } from '../../errors'
import { makesChatForThePerson } from '../../domain/session-control/chat-creation'
import { authorizeLocalSessionCommand } from '../../application/local-session-command-dispatcher'
import { refreshNamedProfileCaller } from '../../application/local-session-derived-authority'
import {
  LocalSessionProfileRepository,
  type LocalSessionProfileRepositoryShape,
} from '../../ports/local-session-profile-repository'
import { SessionAuthorizationTargetRepository } from '../../ports/session-authorization-target-repository'
import {
  authorizationLayer,
  settingsLayer,
} from '../../application/__tests__/local-session-command-dispatcher.test-support'
import { makeHostParallelWaggleSessions } from '../parallel-waggle-sessions-host'

interface Nested {
  readonly caller: LocalSessionCallerIdentity
  readonly payload: LocalSessionCommandPayload
}

const nested = vi.hoisted(() => {
  const calls: unknown[] = []
  const failure: { error: Error | null } = { error: null }
  return { calls, failure }
})

vi.mock('../../application/local-session-nested-command', () => ({
  dispatchNestedLocalSessionCommand: (input: unknown) => {
    nested.calls.push(input)
    return Effect.fail(nested.failure.error ?? new Error('stop after recording'))
  },
}))

vi.mock('../parallel-waggle-setup-host', () => ({
  sessionSetupState: () => Effect.succeed('clear'),
  settleSessionSetup: () => Effect.void,
}))

// A person's caller reads no stored profile: the repository is only a requirement of the type.
const profiles = Layer.succeed(
  LocalSessionProfileRepository,
  fromAny<LocalSessionProfileRepositoryShape, object>({}),
)

const callsMade = () => nested.calls.map((call) => fromAny<Nested, unknown>(call))

beforeEach(() => {
  nested.calls.length = 0
  nested.failure.error = null
})
afterEach(() => {
  nested.calls.length = 0
  nested.failure.error = null
})

const sessions = makeHostParallelWaggleSessions(fromAny<never, object>({}))
const MODEL = SupportedModelId('anthropic/claude-sonnet-5-5')
const launchInput = {
  idempotencyKey: 'launch-1',
  projectPath: '/projects/app',
  workspace: { kind: 'shared-folder' },
  model: MODEL,
  thinkingLevel: 'low',
  prompt: 'Go',
  attachmentIds: [],
} as const

/** The Host's runner stand-in: the effect the sessions built runs here, as the Host would run it. */
function installHostRunner() {
  const answer = (effect: unknown) =>
    Effect.isEffect(effect)
      ? Effect.runPromiseExit(fromAny<Effect.Effect<unknown, unknown>, typeof effect>(effect))
      : Promise.reject(new Error('The runner was not given an effect.'))
  setHostEffectRunner(fromAny<HostEffectRunner, typeof answer>(answer))
}

async function recordCaller(act: () => Effect.Effect<unknown, unknown>) {
  installHostRunner()
  await Effect.runPromiseExit(act())
  const [call] = callsMade()
  if (call === undefined) throw new Error('No nested command was sent.')
  return call
}

describe('the caller of a Parallel Waggle Host launch, fork and message', () => {
  it('is the person, held to nothing, without a ceiling', async () => {
    const call = await recordCaller(() => sessions.launch(launchInput))
    expect(call.caller).toEqual({ callerId: 'gui:local-user', workingDirectory: '/projects/app' })
  })

  it('is the person held to ask-for-approval for a launch, a fork and a message', async () => {
    const ceiling = { authorizationCeiling: 'ask-for-approval' } as const
    const inputs = [
      () => sessions.launch({ ...launchInput, ...ceiling }),
      () =>
        sessions.forkBefore({
          idempotencyKey: 'fork-1',
          sourceSessionId: SessionId('source-1'),
          nodeId: 'node-1',
          baseCommit: null,
          projectPath: '/projects/app',
          ...ceiling,
        }),
      () =>
        sessions.restart({
          sessionId: SessionId('session-1'),
          prompt: 'Again',
          attachmentIds: [],
          ...ceiling,
        }),
    ]
    for (const act of inputs) {
      nested.calls.length = 0
      const { caller } = await recordCaller(act)
      expect(caller.callerId).toBe('gui:local-user')
      expect(caller.profileAuthority?.authorizationCeiling).toBe('ask-for-approval')
      expect(caller.authorityLimits?.authorizationCeiling).toBe('ask-for-approval')
      // It still makes a Chat for the person, and the Host's own call is authorized.
      expect(makesChatForThePerson(caller)).toBe(true)
    }
  })

  it('authorizes the nested launch and message of the held caller, still held after a refresh', async () => {
    const ceiling = { authorizationCeiling: 'ask-for-approval' } as const
    const launch = await recordCaller(() => sessions.launch({ ...launchInput, ...ceiling }))
    nested.calls.length = 0
    const message = await recordCaller(() =>
      sessions.restart({
        sessionId: SessionId('session-1'),
        prompt: 'Again',
        attachmentIds: [],
        ...ceiling,
      }),
    )
    const layer = Layer.mergeAll(authorizationLayer, profiles)
    for (const { caller, payload } of [launch, message]) {
      const refreshed = await Effect.runPromise(
        refreshNamedProfileCaller(caller).pipe(Effect.provide(layer)),
      )
      expect(refreshed.profileAuthority?.authorizationCeiling).toBe('ask-for-approval')
      await expect(
        Effect.runPromise(
          authorizeLocalSessionCommand({ caller: refreshed, payload }).pipe(Effect.provide(layer)),
        ),
      ).resolves.toBeUndefined()
    }
  })

  it('is the person held to the scope and capabilities of the caller the group runs for', async () => {
    // The refresh checks a scope's project is a real folder.
    const project = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-nested-')))
    const authority = {
      capabilities: ['sessions:create', 'sessions:start', 'sessions:read'],
      scope: { projectPaths: [project] },
      workingDirectory: project,
    } as const
    const hold = { authorizationCeiling: 'yolo', authority } as const
    const launch = await recordCaller(() =>
      sessions.launch({ ...launchInput, projectPath: project, ...hold }),
    )
    nested.calls.length = 0
    const fork = await recordCaller(() =>
      sessions.forkBefore({
        idempotencyKey: 'fork-1',
        sourceSessionId: SessionId('source-1'),
        nodeId: 'node-1',
        baseCommit: null,
        projectPath: project,
        ...hold,
      }),
    )
    nested.calls.length = 0
    const message = await recordCaller(() =>
      sessions.restart({
        sessionId: SessionId('session-1'),
        prompt: 'Again',
        attachmentIds: [],
        ...hold,
      }),
    )
    for (const { caller } of [launch, fork]) {
      expect(caller.callerId).toBe('gui:local-user')
      expect(caller.workingDirectory).toBe(project)
      expect(caller.profileAuthority).toMatchObject({
        capabilities: ['sessions:create', 'sessions:start', 'sessions:read'],
        scope: { projectPaths: [project] },
        authorizationCeiling: 'yolo',
      })
      // A scope that names projects never makes a Chat, as for the same caller on `hive launch`.
      expect(makesChatForThePerson(caller)).toBe(false)
    }
    // The Host sends the first message of a Session its own group made: a launch's caller may.
    expect(message.caller.profileAuthority?.capabilities).toEqual([
      'sessions:create',
      'sessions:start',
      'sessions:read',
      'sessions:message',
    ])
    // Every Session of the group works in the caller's project.
    const targets = Layer.succeed(SessionAuthorizationTargetRepository, {
      resolve: (sessionId) =>
        Effect.succeed({
          sessionId,
          projectPath: project,
          hiveRootSessionId: sessionId,
          authorizationCeiling: 'yolo',
        }),
      resolveDelegation: () => Effect.die(new Error('unused')),
      runInputWidensReach: () => Effect.succeed(false),
      listLiveDerivedAuthorities: () => Effect.succeed([]),
    })
    const layer = Layer.mergeAll(targets, settingsLayer, profiles)
    for (const { caller, payload } of [launch, fork, message]) {
      const refreshed = await Effect.runPromise(
        refreshNamedProfileCaller(caller).pipe(Effect.provide(layer)),
      )
      expect(refreshed.profileAuthority?.scope).toEqual({ projectPaths: [project] })
      await expect(
        Effect.runPromise(
          authorizeLocalSessionCommand({ caller: refreshed, payload }).pipe(Effect.provide(layer)),
        ),
      ).resolves.toBeUndefined()
    }
    await fs.rm(project, { recursive: true, force: true })
  })

  it('answers a model the Host will not run as a refusal, and fails on any other error', async () => {
    installHostRunner()
    const restart = () =>
      Effect.runPromiseExit(
        sessions.restart({ sessionId: SessionId('session-1'), prompt: 'Again', attachmentIds: [] }),
      )
    nested.failure.error = new SessionModelChangeRefusedError({
      code: 'model_provider_restricted',
      message: 'That provider is restricted here.',
    })
    const refused = await restart()
    expect(refused._tag === 'Success' && refused.value).toEqual({
      status: 'refused',
      message: 'That provider is restricted here.',
    })
    nested.failure.error = new Error('The Host is busy.')
    expect((await restart())._tag).toBe('Failure')
  })
})
