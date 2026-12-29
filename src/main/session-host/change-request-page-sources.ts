import type { SessionId } from '@shared/types/brand'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestsChangedEvent } from '@shared/types/change-request-page'
import {
  changeRequestWebUrl,
  linkedChangeRequestKey,
  parseChangeRequestUrl,
} from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import type { Settings } from '@shared/types/settings'
import { sessionHostStateRoot } from '../boot/session-host-layout'
import { appPaths } from '../host-shell/app-paths'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { SessionRepository, type SessionRepositoryShape } from '../ports/session-repository'
import { SettingsService, type SettingsServiceShape } from '../services/settings-service'
import { changeRequestService } from '../services/source-control/change-request-service-runtime'
import { publishSessionHostEvent } from './session-host-events'

/*
 * The sessionless `change-requests-changed` event (ADR 0108), from every change the change-request
 * service reports. Changes come in bursts (a write drops and re-reads several sections), so the
 * changes of one request within a short window go out as one event, `write` winning over `read`.
 */

/** How long the changes of one request gather before their one event. */
const CHANGE_REQUEST_EVENT_DELAY_MS = 250

interface ChangeRequestServiceChange {
  readonly repository: SourceControlRepositoryIdentity
  readonly number: number
  readonly reason: 'write' | 'invalidated' | 'host-event' | 'read-changed'
}

/** The request's canonical address and key, as a window keys its reads. */
function addressOf(change: ChangeRequestServiceChange) {
  const raw = changeRequestWebUrl(change.repository, change.number)
  const identity = parseChangeRequestUrl(raw, () => true)
  return identity === null ? null : { key: linkedChangeRequestKey(identity), url: identity.url }
}

export function createChangeRequestEventPublisher(
  publish: (event: ChangeRequestsChangedEvent) => void,
  delayMs: number = CHANGE_REQUEST_EVENT_DELAY_MS,
) {
  const pending = new Map<string, ChangeRequestsChangedEvent>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    timer = null
    const events = [...pending.values()]
    pending.clear()
    for (const event of events) publish(event)
  }
  return {
    onChange: (change: ChangeRequestServiceChange) => {
      const address = addressOf(change)
      if (address === null) return
      const kind = change.reason === 'write' ? 'write' : 'read'
      const previous = pending.get(address.key)
      pending.set(address.key, {
        kind: 'change-requests-changed',
        ...address,
        change: previous?.change === 'write' ? 'write' : kind,
      })
      timer ??= setTimeout(flush, delayMs)
    },
    stop: () => {
      if (timer !== null) clearTimeout(timer)
      timer = null
      pending.clear()
    },
  }
}

/** Persisted Pull requests list snapshot filename in the Session Host state directory. */
export const CHANGE_REQUEST_LIST_CACHE_FILE = 'change-request-list-cache.json'

type ProjectPaths = () => Promise<readonly string[]>
type SnapshotInvalidator = () => void

let projectPaths: ProjectPaths | null = null
let credentialEpoch = 0
let cacheDirectory: string | null = null
let snapshotInvalidator: SnapshotInvalidator | null = null

/** Tells open windows to refresh a Session after Work on this names its pending worktree. */
export function publishChangeRequestSessionUpdated(sessionId: SessionId) {
  publishSessionHostEvent({ kind: 'session-list-changed', sessionId, change: 'updated' })
}

/** The Session Host's projects' paths, for the page's live backend; null in any other process. */
export function changeRequestProjectPaths() {
  return projectPaths
}

/** Incremented whenever a source-control credential or host choice changes. */
export function changeRequestCredentialEpoch() {
  return credentialEpoch
}

/** Registers the loaded snapshot store's serialized invalidation hook without loading it early. */
export function registerChangeRequestSnapshotInvalidator(next: SnapshotInvalidator) {
  snapshotInvalidator = next
  return () => {
    if (snapshotInvalidator === next) snapshotInvalidator = null
  }
}

/**
 * Invalidates persisted/in-memory Pull requests list snapshots without loading the lazy module.
 * Delegates to the loaded store when instantiated so disk removal serializes onto its write queue;
 * otherwise removes the persisted file directly so a subsequent restart cannot reload it.
 */
export function bumpChangeRequestCredentialEpoch() {
  credentialEpoch += 1
  if (snapshotInvalidator !== null) {
    snapshotInvalidator()
    return
  }
  if (cacheDirectory === null) return
  const file = platformPath().join(cacheDirectory, CHANGE_REQUEST_LIST_CACHE_FILE)
  void runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.remove(file, { force: true }))).catch(
    () => undefined,
  )
}

/** The Session Host's state directory for the Pull requests list snapshot, or null outside Host. */
export function changeRequestListCacheDirectory() {
  return cacheDirectory
}

function installChangeRequestProjectPaths(next: ProjectPaths) {
  projectPaths = next
  return () => {
    if (projectPaths === next) projectPaths = null
  }
}

function resolvedStateDirectory() {
  try {
    return sessionHostStateRoot(appPaths.userData())
  } catch {
    return null
  }
}

/** Project paths one page of the catalog lists, and the most the Pull requests page reads. */
const PROJECT_PAGE_SIZE = 200
const MAX_PROJECT_PATHS = 1000

type UserProjects = Pick<Settings, 'projectPath' | 'recentProjects'>

/** The person's projects; Settings that cannot be read give none, and the Sessions' still count. */
function settingsProjects(settings: SettingsServiceShape) {
  const none: UserProjects = { projectPath: null, recentProjects: [] }
  return settings.get().pipe(
    Effect.map((read) => {
      const projects: UserProjects = read
      return projects
    }),
    Effect.orElseSucceed(() => none),
  )
}

/**
 * The projects the Sidebar lists, at most 1000: the open project and the recent ones from
 * Settings, which a project has before its first Session (or once all its Sessions are
 * archived), then the projects of unarchived Sessions, each once.
 */
export function listPageProjectPaths(
  sessions: Pick<SessionRepositoryShape, 'listProjectPage'>,
  settings: UserProjects,
) {
  return Effect.gen(function* () {
    const paths = new Set<string>()
    if (settings.projectPath) paths.add(settings.projectPath)
    for (const path of settings.recentProjects) paths.add(path)
    let cursor: string | undefined
    while (paths.size < MAX_PROJECT_PATHS) {
      const page = yield* sessions.listProjectPage(PROJECT_PAGE_SIZE, cursor)
      for (const path of page.paths) paths.add(path)
      if (page.nextCursor === undefined) break
      cursor = page.nextCursor
    }
    return [...paths].slice(0, MAX_PROJECT_PATHS)
  })
}

/**
 * What the Pull requests page needs from the Session Host (ADR 0108): its projects' paths, to find
 * each one's repository, and the sessionless `change-requests-changed` event for every change the
 * change-request service reports. Subscribing loads nothing: the service's module loads on the
 * first read or write.
 */
export const installChangeRequestPageSources = Effect.gen(function* () {
  const sessions = yield* SessionRepository
  const settings = yield* SettingsService
  const releasePaths = installChangeRequestProjectPaths(() =>
    Effect.runPromise(
      settingsProjects(settings).pipe(
        Effect.flatMap((projects) => listPageProjectPaths(sessions, projects)),
      ),
    ),
  )
  const previousDirectory = cacheDirectory
  cacheDirectory = resolvedStateDirectory()
  const publisher = createChangeRequestEventPublisher(publishSessionHostEvent)
  const releaseChanges = changeRequestService().onAnyChange(publisher.onChange)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      cacheDirectory = previousDirectory
      releasePaths()
      releaseChanges()
      publisher.stop()
    }),
  )
})
