import { Schema, SchemaCheck } from '@shared/schema'
import type { SourceControlConfigureRequest } from '@shared/types/source-control'
import * as Effect from 'effect/Effect'
import { invalidateVcsStatus } from '../git/vcs-status-cache'
import { forgetRemoteRefProbes } from './live-resolution-deps'
import {
  configureSourceControl,
  resolveChangeRequestOpenDestination,
} from './source-control-configuration'
import { listSourceControlHosts } from './source-control-hosts-list'
import { sourceControlSettingsAccess } from './source-control-runtime'

/* Settings, the Session Summary and the inspector read and change source control here (ADR 0048). */

const MAX_PATH_LENGTH = 4096

export const sourceControlPathSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_PATH_LENGTH)),
)

export const sourceControlProjectPathSchema = Schema.NullOr(sourceControlPathSchema)

export function readSourceControlHosts() {
  return Effect.promise(() => listSourceControlHosts(sourceControlSettingsAccess()))
}

export function readChangeRequestOpenDestination(projectPath: string | null) {
  return Effect.promise(() =>
    resolveChangeRequestOpenDestination(projectPath, sourceControlSettingsAccess()),
  )
}

/** After a CLI sign-in the next status must ask the CLI and the remote again. */
export function refreshSourceControlStatus(workingPath: string) {
  return Effect.sync(() => {
    forgetRemoteRefProbes()
    invalidateVcsStatus(workingPath)
    return undefined
  })
}

/**
 * Saves a provider choice, then drops every VCS status, so it finishes even when the desktop app
 * that asked goes away: a saved choice under an old status would show the old provider.
 */
export function configureSourceControlOperation(request: SourceControlConfigureRequest) {
  return Effect.gen(function* () {
    const result = yield* Effect.promise(() =>
      configureSourceControl(request, sourceControlSettingsAccess()),
    )
    // Provider choices and declarations change what every status shows.
    if (result.ok) invalidateVcsStatus()
    return result
  }).pipe(Effect.uninterruptible)
}
