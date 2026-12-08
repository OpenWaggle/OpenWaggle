/**
 * `access-profiles:manage` driven through `dispatchHostUiRequest` with the real profile repository,
 * the real credential store under a temporary state root and the real profile invalidation, as
 * the Session Host runs it for Settings (ADR 0079). Only Electron's safeStorage and `userData` are
 * replaced.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { LocalSessionProfileUiCommand } from '@shared/types/local-session-profile-management'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({ userData: '' }))

vi.mock('electron', () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) =>
      Buffer.from(value, 'utf8').map((byte) => byte ^ 0xa5),
    decryptStringAsync: async (value: Buffer) => ({
      result: Buffer.from(value.map((byte) => byte ^ 0xa5)).toString('utf8'),
    }),
  },
}))
vi.mock('../../desktop-shell/app-paths', () => ({
  appPaths: { userData: () => host.userData },
}))

import { makeLocalSessionProfileTestLayer } from '../../adapters/__tests__/sqlite-local-session-profile-test-layer'
import { AgentRunInterruptionService } from '../../ports/agent-run-interruption-service'
import { LocalSessionProfileRepository } from '../../ports/local-session-profile-repository'
import { resolveLocalSessionHostPaths } from '../../session-host/local-session-paths'
import { installLocalSessionProfileInvalidator } from '../../session-host/local-session-profile-invalidation'
import { readStoredProfileCredential } from '../../session-host/profile-credential-storage'
import { dispatchHostUiRequest } from '../host-ui-request-dispatcher'

const NEW_PROFILE = {
  operation: 'create',
  name: 'reviewer',
  capabilities: ['sessions:read'],
  scope: { all: true },
  authorizationCeiling: 'ask-for-approval',
} as const satisfies LocalSessionProfileUiCommand

let temporaryRoot = ''
let runtime: ManagedRuntime.ManagedRuntime<
  LocalSessionProfileRepository | AgentRunInterruptionService,
  unknown
> | null = null
let removeInvalidator: () => void = () => undefined
const invalidated: string[] = []
/** Runs once when the profile repository is reached, before it records the command. */
let beforeRecord: () => void = () => undefined

function hostLayer() {
  const repository = makeLocalSessionProfileTestLayer(path.join(temporaryRoot, 'profiles.sqlite'))
  const pausingRepository = Layer.effect(
    LocalSessionProfileRepository,
    Effect.gen(function* () {
      const real = yield* LocalSessionProfileRepository
      return LocalSessionProfileRepository.of({
        ...real,
        executeManagement: (input) =>
          Effect.sync(() => beforeRecord()).pipe(Effect.andThen(real.executeManagement(input))),
      })
    }),
  ).pipe(Layer.provide(repository))
  return Layer.mergeAll(
    pausingRepository,
    Layer.succeed(AgentRunInterruptionService, {
      requestInterrupt: () => Effect.succeed({ accepted: true }),
      interrupt: () => Effect.succeed({ accepted: true }),
    }),
  )
}

async function manage(command: LocalSessionProfileUiCommand, signal?: AbortSignal) {
  const effect = dispatchHostUiRequest({
    caller: { callerId: 'gui:local-user' },
    negotiatedRevision: 34,
    ...(signal ? { signal } : {}),
    request: {
      contractVersion: 1,
      requestId: `profile-${command.operation}`,
      channel: 'access-profiles:manage',
      args: [{ kind: 'value', value: command }],
    },
  })
  if (!runtime) throw new Error('The Host runtime is not running.')
  // The dispatcher needs every Host service; a profile command reaches only the ones provided.
  const response = await runtime.runPromise(
    fromAny<
      Effect.Effect<
        Effect.Success<typeof effect>,
        unknown,
        LocalSessionProfileRepository | AgentRunInterruptionService
      >,
      typeof effect
    >(effect),
  )
  if (response.contract !== 'host-ui-v1') throw new Error('Expected a Host UI response.')
  return response.response.result
}

function storedCredential() {
  const { stateRoot } = resolveLocalSessionHostPaths({ userDataRoot: host.userData })
  return readStoredProfileCredential({ stateRoot, profileName: 'reviewer' })
}

function profileId(result: Awaited<ReturnType<typeof manage>>) {
  if (result.kind !== 'value') throw new Error('Expected a profile response.')
  const outcome: unknown = Reflect.get(Object(result.value), 'outcome')
  const id: unknown = Reflect.get(Object(Reflect.get(Object(outcome), 'profile')), 'id')
  if (typeof id !== 'string') throw new Error('Expected a profile in the response.')
  return id
}

beforeEach(async () => {
  temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-host-profiles-'))
  host.userData = path.join(temporaryRoot, 'user-data')
  invalidated.length = 0
  beforeRecord = () => undefined
  removeInvalidator = installLocalSessionProfileInvalidator((id) => invalidated.push(id))
  runtime = ManagedRuntime.make(hostLayer())
})

afterEach(async () => {
  removeInvalidator()
  await runtime?.dispose()
  runtime = null
  await fs.rm(temporaryRoot, { recursive: true, force: true })
})

describe('CLI profiles managed by the Session Host for Settings', () => {
  it('installs the credential and closes the connections of a rotated or revoked profile', async () => {
    const id = profileId(await manage(NEW_PROFILE))
    const created = await storedCredential()
    expect(invalidated).toEqual([])
    // The preload API's `LocalSessionProfileUiCommand` shapes; no renderer code calls it.
    await expect(manage({ operation: 'list' })).resolves.toMatchObject({
      kind: 'value',
      value: {
        outcome: {
          effect: 'profiles-listed',
          profiles: expect.arrayContaining([expect.objectContaining({ id })]),
        },
      },
    })

    await manage({ operation: 'rotate', profileName: 'reviewer' })
    expect(await storedCredential()).not.toBe(created)
    expect(invalidated).toEqual([id])

    await manage({ operation: 'revoke', profileName: 'reviewer' })
    expect(invalidated).toEqual([id, id])
    await expect(storedCredential()).rejects.toThrow()
  })

  it('finishes a rotate and a revoke whose window connection closes mid-way', async () => {
    const id = profileId(await manage(NEW_PROFILE))
    const created = await storedCredential()

    const rotation = new AbortController()
    beforeRecord = () => rotation.abort(new Error('Host UI connection closed.'))
    await expect(
      manage({ operation: 'rotate', profileName: 'reviewer' }, rotation.signal),
    ).rejects.toThrow('Host UI connection closed.')
    expect(await storedCredential()).not.toBe(created)
    expect(invalidated).toEqual([id])

    const revocation = new AbortController()
    beforeRecord = () => revocation.abort(new Error('Host UI connection closed.'))
    await expect(
      manage({ operation: 'revoke', profileName: 'reviewer' }, revocation.signal),
    ).rejects.toThrow('Host UI connection closed.')
    expect(invalidated).toEqual([id, id])
    await expect(storedCredential()).rejects.toThrow()
  })

  it('refuses a command it cannot read before staging any credential', async () => {
    await expect(manage(fromAny({ operation: 'create' }))).rejects.toThrow(
      'The CLI profile command is not valid.',
    )
    const { stateRoot } = resolveLocalSessionHostPaths({ userDataRoot: host.userData })
    await expect(fs.readdir(stateRoot)).rejects.toThrow(/ENOENT/)
  })
})
