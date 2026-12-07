/**
 * `access-profiles:manage` in the Session Host (ADR 0079): the Host generates and stages a CLI
 * profile's credential under its own state root, records the profile through `local-access-v1`,
 * then installs or discards the credential by the outcome. The Settings card relays the command;
 * `openwaggle access profiles … --credential-store` stages its own and sends `local-access-v1`.
 */
import { randomUUID } from 'node:crypto'
import {
  decodeLocalSessionProfileManagementResponse,
  decodeLocalSessionProfileUiCommand,
} from '@shared/schemas/local-session-profile-management'
import {
  LOCAL_SESSION_PROFILE_MANAGEMENT_CONTRACT_VERSION,
  type LocalSessionProfileManagementResponse,
  type LocalSessionProfileUiCommand,
} from '@shared/types/local-session-profile-management'
import * as Effect from 'effect/Effect'
import { appPaths } from '../desktop-shell/app-paths'
import { resolveLocalSessionHostPaths } from '../session-host/local-session-paths'
import {
  disconnectLocalSessionProfile,
  refreshLocalSessionProfileAdmissions,
} from '../session-host/local-session-profile-invalidation'
import { generateProfileCredential } from '../session-host/profile-credential'
import type * as CredentialDestination from '../session-host/profile-credential-destination'
import { AcceptedProfileCredentialRecoveryError } from './access-profile-credential-errors'
import { dispatchLocalAccessCommand } from './local-access-command'

class UnknownProfileCredentialOutcomeError extends Error {
  readonly code = 'profile_credential_outcome_unknown'

  readonly operation: LocalSessionProfileUiCommand['operation']
  readonly profileName: string
  readonly idempotencyKey: string
  readonly recoveryLocation: string

  constructor(
    operation: LocalSessionProfileUiCommand['operation'],
    profileName: string,
    idempotencyKey: string,
    recoveryLocation: string,
  ) {
    super(
      `The ${operation} outcome for profile "${profileName}" is unknown. ` +
        `Operation reference: ${idempotencyKey}. ` +
        'Confirm the Host outcome and recover the credential before removing it. ' +
        'A new GUI or CLI request is not a replay of this operation. ' +
        `Its credential remains protected at ${recoveryLocation}.`,
    )
    this.operation = operation
    this.profileName = profileName
    this.idempotencyKey = idempotencyKey
    this.recoveryLocation = recoveryLocation
    this.name = 'UnknownProfileCredentialOutcomeError'
  }
}

class RetainedProfileCredentialRecoveryError extends Error {
  readonly code = 'profile_credential_recovery_required'
  readonly outcome = 'rejected'

  readonly operation: LocalSessionProfileUiCommand['operation']
  readonly idempotencyKey: string
  readonly recoveryLocation: string

  constructor(
    operation: LocalSessionProfileUiCommand['operation'],
    idempotencyKey: string,
    recoveryLocation: string,
  ) {
    super(
      `The ${operation} request was rejected (operation reference: ${idempotencyKey}). ` +
        'A credential from an earlier request with an unknown outcome remains protected; ' +
        'confirm that outcome and recover the credential before removing it. ' +
        'This reference belongs to the rejected request, not the earlier operation. ' +
        `The credential is at ${recoveryLocation}.`,
    )
    this.operation = operation
    this.idempotencyKey = idempotencyKey
    this.recoveryLocation = recoveryLocation
    this.name = 'RetainedProfileCredentialRecoveryError'
  }
}

const INVALID_PROFILE_COMMAND = 'The CLI profile command is not valid.'

/** Staging and installing a credential loads on the first profile change, not with the Host. */
function credentialDestination() {
  return Effect.promise(() => import('../session-host/profile-credential-destination'))
}

type StagedProfileCredential = Awaited<
  ReturnType<typeof CredentialDestination.stageProfileCredential>
>

function asError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function managementCommand(command: LocalSessionProfileUiCommand, credential: string | undefined) {
  if (command.operation === 'create') {
    if (!credential) throw new Error('Profile creation credential was not generated.')
    return { ...command, credential }
  }
  if (command.operation === 'rotate') {
    if (!credential) throw new Error('Profile rotation credential was not generated.')
    return { ...command, credential }
  }
  return command
}

function generateCommandCredential(command: LocalSessionProfileUiCommand) {
  return command.operation === 'create' || command.operation === 'rotate'
    ? generateProfileCredential()
    : undefined
}

function commandProfileName(command: LocalSessionProfileUiCommand) {
  if (command.operation === 'create') return command.name
  return 'profileName' in command ? command.profileName : undefined
}

function stageCommandCredential(input: {
  readonly command: LocalSessionProfileUiCommand
  readonly credential: string | undefined
  readonly profileName: string | undefined
  readonly stateRoot: string
  readonly idempotencyKey: string
}) {
  if (!input.credential || !input.profileName) {
    return Effect.succeed<StagedProfileCredential | undefined>(undefined)
  }
  const { credential, profileName } = input
  return Effect.gen(function* () {
    const destination = yield* credentialDestination()
    return yield* Effect.tryPromise({
      try: () =>
        destination.stageProfileCredential({
          destination: { kind: 'credential-store', stateRoot: input.stateRoot },
          profileName,
          credential,
          replace: input.command.operation === 'rotate',
          stagingKey: input.idempotencyKey,
          recoverAnyPending: true,
        }),
      catch: asError,
    })
  })
}

function commitStagedCredential(
  staged: StagedProfileCredential,
  response: LocalSessionProfileManagementResponse,
) {
  const outcome = response.outcome
  return Effect.gen(function* () {
    const { ProfileCredentialCommitError } = yield* credentialDestination()
    yield* Effect.tryPromise({
      try: () => staged.commit(),
      catch: (cause) => {
        if (
          (outcome.effect !== 'profile-created' && outcome.effect !== 'profile-rotated') ||
          !(cause instanceof ProfileCredentialCommitError)
        ) {
          return asError(cause)
        }
        return new AcceptedProfileCredentialRecoveryError(
          outcome.operation,
          outcome.profile.id,
          outcome.profile.name,
          response.idempotencyKey,
          cause.recoveryLocation,
          { cause, additionalRecoveryLocations: cause.additionalRecoveryLocations },
        )
      },
    })
  })
}

function settleProfileCredential(input: {
  readonly response: LocalSessionProfileManagementResponse
  readonly staged: StagedProfileCredential | undefined
  readonly stateRoot: string
}) {
  const outcome = input.response.outcome
  // Connections authenticated with a revoked or replaced credential close, as they do when the
  // command arrives on its own connection.
  const disconnectInvalidatedProfile = Effect.sync(() => {
    if (outcome.effect === 'profile-revoked' || outcome.effect === 'profile-rotated') {
      disconnectLocalSessionProfile(outcome.profile.id)
    }
  })
  return Effect.gen(function* () {
    const staged = input.staged
    if (outcome.effect === 'rejected') {
      if (staged?.recoveredPending) {
        return yield* Effect.fail(
          new RetainedProfileCredentialRecoveryError(
            outcome.operation,
            input.response.idempotencyKey,
            staged.recoveryLocation,
          ),
        )
      }
      if (staged) yield* Effect.promise(() => staged.discard())
      return
    }
    if (staged) yield* commitStagedCredential(staged, input.response)
    if (outcome.effect === 'profile-updated') {
      yield* Effect.promise(() => refreshLocalSessionProfileAdmissions(outcome.profile.id))
    }
    if (outcome.effect === 'profile-revoked') {
      const destination = yield* credentialDestination()
      yield* Effect.tryPromise({
        try: () =>
          destination.removeStoredProfileCredential({
            stateRoot: input.stateRoot,
            profileName: outcome.profile.name,
          }),
        catch: asError,
      })
    }
  }).pipe(Effect.ensuring(disconnectInvalidatedProfile))
}

function dispatchProfileCommand(input: {
  readonly command: LocalSessionProfileUiCommand
  readonly credential: string | undefined
  readonly idempotencyKey: string
}) {
  return Effect.gen(function* () {
    const result = yield* dispatchLocalAccessCommand({
      caller: { callerId: 'gui:local-user', workingDirectory: process.cwd() },
      payload: {
        contract: 'local-access-v1',
        request: {
          contractVersion: LOCAL_SESSION_PROFILE_MANAGEMENT_CONTRACT_VERSION,
          requestId: randomUUID(),
          idempotencyKey: input.idempotencyKey,
          command: managementCommand(input.command, input.credential),
        },
      },
    })
    return yield* Effect.try({
      try: () => {
        const response = decodeLocalSessionProfileManagementResponse(result.response)
        if (response.outcome.operation !== input.command.operation) {
          throw new Error('Session Host returned an invalid profile response.')
        }
        return response
      },
      catch: () => new Error('Session Host returned an invalid profile response.'),
    })
  })
}

/**
 * Creates, lists, updates, rotates or revokes a CLI profile for the desktop app's Settings. It
 * runs to the end even when the window's connection closes: a revoke left half done would keep
 * the profile's connections open and its credential on disk, and a create or rotate would record
 * a verifier whose credential is never installed.
 */
export function manageAccessProfilesOperation(rawCommand: unknown) {
  return Effect.uninterruptible(manageAccessProfiles(rawCommand))
}

function manageAccessProfiles(rawCommand: unknown) {
  return Effect.gen(function* () {
    const command = yield* Effect.try({
      try: () => decodeLocalSessionProfileUiCommand(rawCommand),
      // The schema's own report lists every command shape; the window needs only the refusal.
      catch: () => new Error(INVALID_PROFILE_COMMAND),
    })
    const credential = generateCommandCredential(command)
    const idempotencyKey = randomUUID()
    const profileName = commandProfileName(command)
    const paths = resolveLocalSessionHostPaths({ userDataRoot: appPaths.userData() })
    const staged = yield* stageCommandCredential({
      command,
      credential,
      profileName,
      stateRoot: paths.stateRoot,
      idempotencyKey,
    })
    const response = yield* dispatchProfileCommand({
      command,
      credential: staged?.credential ?? credential,
      idempotencyKey,
    }).pipe(
      Effect.catchCause((cause) =>
        staged && profileName
          ? Effect.fail(
              new UnknownProfileCredentialOutcomeError(
                command.operation,
                profileName,
                idempotencyKey,
                staged.recoveryLocation,
              ),
            )
          : Effect.failCause(cause),
      ),
    )
    yield* settleProfileCredential({ response, staged, stateRoot: paths.stateRoot })
    return response
  })
}
