import { Schema, safeDecodeUnknown } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { realPathAsStored } from './adapters/filesystem/real-path-as-stored'
import { isDesktopInstanceProbe } from './desktop-instance-probe'
import { createLogger } from './logger'
import { runPlatformEffect } from './platform/platform-services'
import type { SystemIntegrationShape } from './ports/desktop-shell/system-integration'
import { requestOpenSessionLink } from './session-link-requests'
import { broadcastToWindows } from './utils/broadcast'

const logger = createLogger('open-project-requests')

/**
 * Sent with the single-instance lock so a running app can open the requested project or the
 * Session a link names. A launch carries at most one of them.
 */
const secondInstanceDataSchema = Schema.Struct({
  openProjectPath: Schema.optionalKey(Schema.String),
  openSessionLink: Schema.optionalKey(Schema.String),
})

/** Launches waiting for the renderer, oldest first; a few is plenty for quick repeats. */
const pendingProjectPaths: string[] = []
const PENDING_PROJECT_LIMIT = 8

/**
 * The same canonical form the folder picker stores: the real path in its on-disk letter case
 * (`~/desktop` becomes `~/Desktop`), so one project never appears twice in recent projects or
 * keys its preferences under two paths.
 */
function canonicalDirectory(projectPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (!path.isAbsolute(projectPath)) return null
    const resolved = yield* realPathAsStored(projectPath)
    const info = yield* fs.stat(resolved)
    return info.type === 'Directory' ? resolved : null
  }).pipe(Effect.orElseSucceed(() => null))
}

/** Requests in the order they came, each settled after the one before. */
let requestsSettled: Promise<void> = Promise.resolve()

/**
 * Remember a project the user asked to open from the command line and tell renderers to
 * take it. The renderer pulls the request, so one opened before its window has loaded is
 * not lost and a reload never opens it twice. Settles once the request is waiting or refused.
 */
export function requestOpenProject(projectPath: string) {
  const settled = requestsSettled
    .then(() => runPlatformEffect(canonicalDirectory(projectPath)))
    .then((directory) => {
      if (!directory) {
        logger.warn('Ignoring a request to open a project that is not an absolute directory', {
          projectPath,
        })
        return
      }
      if (pendingProjectPaths.at(-1) !== directory) pendingProjectPaths.push(directory)
      if (pendingProjectPaths.length > PENDING_PROJECT_LIMIT) pendingProjectPaths.shift()
      broadcastToWindows('app:open-project-requested', null)
    })
  requestsSettled = settled
  return settled
}

/** The oldest waiting request, or `null`; each request is handed out once. */
export function takeOpenProjectRequest() {
  return pendingProjectPaths.shift() ?? null
}

/**
 * Accept a project path or Session link forwarded by a second launch, and say whether that
 * launch should bring a window forward. A later launch reveals the app as the Dock icon does,
 * except for a link that is not a Session link, which is refused without raising a window
 * (ADR 0056).
 */
function acceptSecondInstanceData(additionalData: unknown) {
  if (additionalData === undefined || additionalData === null) return true
  const decoded = safeDecodeUnknown(secondInstanceDataSchema, additionalData)
  if (!decoded.success) {
    logger.warn('Ignoring unrecognized second-instance data')
    return true
  }
  if (decoded.data.openSessionLink !== undefined) {
    return requestOpenSessionLink(decoded.data.openSessionLink)
  }
  if (decoded.data.openProjectPath !== undefined) {
    void requestOpenProject(decoded.data.openProjectPath)
  }
  return true
}

function secondInstanceData(input: {
  readonly openProjectPath: string | undefined
  readonly openSessionLink: string | undefined
}) {
  if (input.openProjectPath) return { openProjectPath: input.openProjectPath }
  if (input.openSessionLink) return { openSessionLink: input.openSessionLink }
  return undefined
}

export type AppInstanceHost = Pick<
  SystemIntegrationShape,
  'requestSingleInstanceLock' | 'onSecondInstance'
>

/**
 * Become the running app, or hand this launch to the one already running. A second launch
 * passes its project or Session link through the lock's data, so `openwaggle <path>` and a
 * Session link opened on Windows or Linux reach the open app.
 */
export function claimAppInstance(input: {
  readonly host: AppInstanceHost
  readonly openProjectPath?: string
  readonly openSessionLink?: string
  readonly singleInstance: boolean
  /** Bring the main window to the front for a later launch, reopening it if it has closed. */
  readonly revealWindow: () => void
}) {
  if (input.singleInstance) {
    const data = secondInstanceData({
      openProjectPath: input.openProjectPath,
      openSessionLink: input.openSessionLink,
    })
    if (!input.host.requestSingleInstanceLock(data)) return 'secondary' as const
    input.host.onSecondInstance(({ additionalData }) => {
      // `openwaggle update` probes whether the app is running; it must not raise a window.
      if (isDesktopInstanceProbe(additionalData)) return
      if (acceptSecondInstanceData(additionalData)) input.revealWindow()
    })
  }
  if (input.openProjectPath) void requestOpenProject(input.openProjectPath)
  if (input.openSessionLink) requestOpenSessionLink(input.openSessionLink)
  return 'primary' as const
}
