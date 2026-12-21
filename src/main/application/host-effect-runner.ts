/**
 * How an adapter that is built before the Host's runtime exists runs an effect on it later. The
 * runtime installs one runner when it is made (as `store-runtime.ts` does for the Store), so an
 * adapter never imports the runtime. The runner answers with the effect's Exit, so a failure, a
 * defect and an interruption reach the caller as they were.
 */
import type * as Effect from 'effect/Effect'
import type * as Exit from 'effect/Exit'
import type { ActionCatalogService } from '../ports/action-catalog-service'
import type { SessionControlAttachmentService } from '../ports/session-control-attachment-service'
import type { SessionDescendantRunRepository } from '../ports/session-descendant-run-repository'
import type { SessionProjectionRepository } from '../ports/session-projection-repository'
import type { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import type { UsageCostScannerService } from '../ports/usage-cost'
import type { WorkspacePreparationService } from '../ports/workspace-preparation-service'
import type { removeHostUiWorktree } from './host-ui-worktree-operation'
import type { dispatchNestedLocalSessionCommand } from './local-session-nested-command'

/** The services the Host's own adapters ask the runner's effects for. */
export type HostRunnerServices =
  | Effect.Services<ReturnType<typeof dispatchNestedLocalSessionCommand>>
  | Effect.Services<ReturnType<typeof removeHostUiWorktree>>
  | ActionCatalogService
  | SessionControlAttachmentService
  | SessionDescendantRunRepository
  | SessionProjectionRepository
  | SessionWorkspaceResourceRepository
  | UsageCostScannerService
  | WorkspacePreparationService

export interface HostEffectRunOptions {
  readonly signal?: AbortSignal
}

export type HostEffectRunner = <A, E>(
  effect: Effect.Effect<A, E, HostRunnerServices>,
  options?: HostEffectRunOptions,
) => Promise<Exit.Exit<A, unknown>>

let hostEffectRunner: HostEffectRunner | null = null

export function setHostEffectRunner(runner: HostEffectRunner) {
  hostEffectRunner = runner
}

/** Runs the effect on the Host's runtime; a runner that is not installed is a defect. */
export function runHostEffect<A, E>(
  effect: Effect.Effect<A, E, HostRunnerServices>,
  options?: HostEffectRunOptions,
) {
  if (hostEffectRunner === null) {
    return Promise.reject(new Error('The Host effect runner has not been installed.'))
  }
  return hostEffectRunner(effect, options)
}
