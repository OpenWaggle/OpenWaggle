import { safeDecodeUnknown } from '@shared/schema'
import { authorizationScopeKeySchema } from '@shared/schemas/validation'
import * as Effect from 'effect/Effect'
import { validateProjectPath, validateRequiredProjectPath } from '../utils/project-path-validation'
import type {
  ListedAuthorizationGrant,
  ScopedAuthorizationGrant,
} from '@shared/types/agent-authorization-grants'
import {
  grantForProject,
  listGrantsForMachine,
  listGrantsForProject,
  revokeForMachine,
  revokeForProject,
} from './agent-authorization-grants'

function validateAuthorizationScopeKey(key: unknown) {
  const result = safeDecodeUnknown(authorizationScopeKeySchema, key)
  if (!result.success) {
    return Effect.fail(new Error(`Invalid authorization scope key: ${result.issues.join('; ')}`))
  }

  const requester = result.data.requester.trim()
  if (!requester) {
    return Effect.fail(new Error('Authorization scope key requires a requester.'))
  }

  // Identity, so an empty one would make every grant for that capability look alike.
  const requesterId = result.data.requesterId.trim()
  if (!requesterId) {
    return Effect.fail(new Error('Authorization scope key requires a requester id.'))
  }

  const resource = result.data.resource?.trim()
  return Effect.succeed({
    requester,
    requesterId,
    capability: result.data.capability,
    ...(resource ? { resource } : {}),
  })
}

function editProjectAuthorizationOperation(
  rawProjectPath: unknown,
  rawKey: unknown,
  edit: typeof grantForProject,
) {
  return Effect.gen(function* () {
    const projectPath = yield* validateRequiredProjectPath(
      typeof rawProjectPath === 'string' ? rawProjectPath : null,
    )
    const key = yield* validateAuthorizationScopeKey(rawKey)
    yield* Effect.promise(() => edit(projectPath, key))
  })
}

export function grantProjectAuthorizationOperation(rawProjectPath: unknown, rawKey: unknown) {
  return editProjectAuthorizationOperation(rawProjectPath, rawKey, grantForProject)
}

/**
 * Revokes from the project's file or this machine's, or, with no project (Settings with none
 * open lists only this machine's approvals), from this machine's alone.
 */
export function revokeProjectAuthorizationOperation(rawProjectPath: unknown, rawKey: unknown) {
  if (typeof rawProjectPath === 'string' && rawProjectPath.trim() === '') {
    return Effect.gen(function* () {
      const key = yield* validateAuthorizationScopeKey(rawKey)
      // One already gone is not in effect either, so it counts as revoked.
      yield* Effect.promise(() => revokeForMachine(key))
    })
  }
  return editProjectAuthorizationOperation(rawProjectPath, rawKey, revokeForProject)
}

function listedAt(grant: ScopedAuthorizationGrant, place: ListedAuthorizationGrant['place']) {
  const listed: ListedAuthorizationGrant = { ...grant, place }
  return listed
}

/**
 * Every persistent grant a project records, then those this machine keeps, for the Settings list.
 * A missing or blank project path lists only this machine's, which belong to no project.
 */
export function listProjectAuthorizationGrantsOperation(rawProjectPath: unknown) {
  return Effect.gen(function* () {
    const projectPath = yield* validateProjectPath(
      typeof rawProjectPath === 'string' ? rawProjectPath : null,
    )
    const [project, machine] = yield* Effect.tryPromise({
      try: () =>
        Promise.all([projectPath ? listGrantsForProject(projectPath) : [], listGrantsForMachine()]),
      catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
    })
    return [
      ...project.map((grant) => listedAt(grant, 'project')),
      ...machine.map((grant) => listedAt(grant, 'machine')),
    ]
  })
}
