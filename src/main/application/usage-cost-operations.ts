/**
 * The Usage & Cost view, answered by the Session Host from the Pi session files on its own disk
 * (ADR 0079). The window relays both channels.
 */
import { homeDirectory, temporaryDirectory } from '../adapters/platform/platform-info'
import {
  usageCostLayoutQuerySchema,
  usageCostQuerySchema,
  usageCostSessionQuerySchema,
} from '@shared/schemas/usage-cost'
import * as Effect from 'effect/Effect'
import {
  UsageCostKnownSessionsService,
  UsageCostManagedWorktreesService,
  UsageCostScannerService,
} from '../ports/usage-cost'
import { SettingsService } from '../services/settings-service'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'
import type { UsageCostServiceContext } from './usage-cost-service'

/** The view's service over the Host's scanner; its aggregation loads with the first view. */
function usageCostService(context: UsageCostServiceContext) {
  return Effect.gen(function* () {
    const scanner = yield* UsageCostScannerService
    const { createUsageCostService } = yield* Effect.promise(() => import('./usage-cost-service'))
    return createUsageCostService(scanner, context)
  })
}

/**
 * Display context for the view: home-abbreviation, temporary roots, project display names, the
 * projects a cwd may sit inside, and the managed worktrees a removed worktree's cwd matches. Falls
 * back to safe defaults when settings or Workspace records cannot be read so the view still works.
 */
function serviceContext() {
  return Effect.gen(function* () {
    const managedWorktrees = yield* (yield* UsageCostManagedWorktreesService)
      .list()
      .pipe(Effect.orElseSucceed(() => []))
    const defaults: UsageCostServiceContext = {
      homePath: homeDirectory(),
      temporaryRoots: ['/private/tmp', '/tmp', temporaryDirectory()],
      displayNames: {},
      knownProjects: [],
      managedWorktrees,
    }
    const settingsService = yield* SettingsService
    const settings = yield* settingsService.get().pipe(Effect.orElseSucceed(() => null))
    if (settings === null) return defaults
    const knownProjects = [settings.projectPath, ...settings.recentProjects].filter(
      (projectPath): projectPath is string => typeof projectPath === 'string' && projectPath !== '',
    )
    return { ...defaults, displayNames: settings.projectDisplayNames, knownProjects }
  })
}

export function getUsageCostViewOperation(rawQuery: unknown) {
  return Effect.gen(function* () {
    const query = yield* decodeSessionOperationArgument(usageCostQuerySchema, rawQuery)
    const service = yield* usageCostService(yield* serviceContext())
    return yield* Effect.tryPromise(() => service.getView(query))
  })
}

export function getUsageCostSessionsOperation(rawQuery: unknown) {
  return Effect.gen(function* () {
    const query = yield* decodeSessionOperationArgument(usageCostSessionQuerySchema, rawQuery)
    const service = yield* usageCostService(yield* serviceContext())
    return yield* Effect.tryPromise(() => service.getSessions(query))
  })
}

export function getUsageCostLayoutOperation(rawQuery: unknown) {
  return Effect.gen(function* () {
    const query = yield* decodeSessionOperationArgument(usageCostLayoutQuerySchema, rawQuery)
    const service = yield* usageCostService(yield* serviceContext())
    // Only Hives & sessions names Sessions and Hives; the other layouts skip the read.
    const knownSessions =
      query.layout === 'hives'
        ? yield* (yield* UsageCostKnownSessionsService)
            .list()
            .pipe(Effect.orElseSucceed(() => undefined))
        : undefined
    return yield* Effect.tryPromise(() => service.getLayout(query, knownSessions))
  })
}
