/**
 * The Usage & Cost view, answered by the Session Host from the Pi session files on its own disk
 * (ADR 0079). The window relays both channels.
 */
import os from 'node:os'
import { usageCostQuerySchema, usageCostSessionQuerySchema } from '@shared/schemas/usage-cost'
import * as Effect from 'effect/Effect'
import type { UsageCostScanner } from '../ports/usage-cost'
import { SettingsService } from '../services/settings-service'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'
import type { UsageCostServiceContext } from './usage-cost-service'

/** One scanner for the process: its per-file `(size, mtime)` cache is instance state. */
let defaultScanner: Promise<UsageCostScanner> | null = null

/** The Pi scanner loads when the Usage view first opens, not with the Host (A-F5). */
function scanner() {
  defaultScanner ??= import('../adapters/pi/usage-cost/pi-usage-cost-scanner').then((module) =>
    module.createPiUsageCostScanner(),
  )
  return defaultScanner
}

/** The view's service over the process's scanner; its aggregation loads with the first view. */
async function usageCostService(context: UsageCostServiceContext) {
  const [{ createUsageCostService }, loadedScanner] = await Promise.all([
    import('./usage-cost-service'),
    scanner(),
  ])
  return createUsageCostService(loadedScanner, context)
}

/**
 * Display context for the view: home-abbreviation, temporary roots, project display names, and
 * the projects a cwd may sit inside. Falls back to safe defaults when settings cannot be read so
 * the view still works.
 */
function serviceContext() {
  const defaults: UsageCostServiceContext = {
    homePath: os.homedir(),
    temporaryRoots: ['/private/tmp', '/tmp', os.tmpdir()],
    displayNames: {},
    knownProjects: [],
  }
  return Effect.gen(function* () {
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
    const context = yield* serviceContext()
    return yield* Effect.tryPromise(async () => (await usageCostService(context)).getView(query))
  })
}

export function getUsageCostSessionsOperation(rawQuery: unknown) {
  return Effect.gen(function* () {
    const query = yield* decodeSessionOperationArgument(usageCostSessionQuerySchema, rawQuery)
    const context = yield* serviceContext()
    return yield* Effect.tryPromise(async () =>
      (await usageCostService(context)).getSessions(query),
    )
  })
}
