import { McpOAuthCredentialStore } from '@earendil-works/pi-coding-agent'
import { mcpNamespace } from '@earendil-works/pi-mcp'
import type { McpOAuthServerStore, McpOAuthState } from '@earendil-works/pi-mcp/oauth'
import { isRecord } from '@shared/utils/validation'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as Stream from 'effect/Stream'
import { platformPath, runPlatformEffect } from '../../../platform/platform-services'
import { untilAborted } from '../until-aborted'
import type { McpOAuthStorageBackend, States } from '../../mcp/credentials/mcp-oauth-state-backend'

/**
 * Pi's MCP sign-in store over OpenWaggle's asynchronous backend.
 *
 * Pi's `McpOAuthCredentialStore` reads and writes through a synchronous backend, which would reach
 * the keychain through Electron's deprecated synchronous `safeStorage` calls on the main thread.
 * pi-mcp awaits `load()` and `save()`, so `forServer` here returns asynchronous ones and every read
 * and write goes through the backend's queue, off the main thread.
 *
 * Pi calls two methods synchronously: `tokens()`, to notice a sign-in another process saved, and
 * `remove()`, in its `/mcp` sign-out. They answer from the states this store last read. Every read
 * and write refreshes them, and so does a change to either file on disk. `remove()` queues the
 * removal ahead of any later read, so nothing reads the removed sign-in afterwards.
 */

/** Pi's indentation of the states it writes. */
const JSON_INDENT = 2

/** How long a burst of file events waits before the states are read again. */
const REFRESH_DEBOUNCE_MS = 50

/** Pi's `storeKeys` (extensions/mcp/oauth.js): by name and URL, and the older key by URL alone. */
function storeKeys(name: string, serverUrl: string) {
  const legacyKey = String(new URL(serverUrl))
  return { key: `${mcpNamespace(name)}|${legacyKey}`, legacyKey }
}

/** Pi's `parseStates`. */
function parseStates(content: string | undefined) {
  if (!content?.trim()) return {}
  const parsed: unknown = JSON.parse(content)
  const states: States = isRecord(parsed) ? { ...parsed } : {}
  return states
}

/** Pi's `serializeStates`. */
function serializeStates(states: States) {
  return `${JSON.stringify(states, null, JSON_INDENT)}\n`
}

/** pi-mcp keeps only a state for its own server URL; anything else reads as no sign-in. */
function isOAuthState(value: unknown): value is McpOAuthState {
  return isRecord(value) && typeof value.serverUrl === 'string'
}

function storedTokens(states: States, key: string, legacyKey: string) {
  const state = states[key] ?? states[legacyKey]
  return isOAuthState(state) ? state.tokens : undefined
}

interface StoreChange<T> {
  readonly result: T
  readonly next?: States
}

export interface OpenWaggleMcpCredentialStoreOptions {
  /** Directory for Pi's per-server refresh lock files. */
  readonly lockDir: string
  /** Files whose change on disk means another process changed a sign-in. */
  readonly watchedFiles: readonly string[]
  readonly onError: (message: string, error: unknown) => void
}

export class OpenWaggleMcpCredentialStore extends McpOAuthCredentialStore {
  private readonly states: McpOAuthStorageBackend
  private readonly options: OpenWaggleMcpCredentialStoreOptions
  /** The merged states as last read or written. */
  private known: States = {}
  /** The directories being watched; each watch runs until `close()` aborts this. */
  private readonly watchers = new Set<string>()
  private readonly stopWatching = new AbortController()
  private closed = false
  private refreshTimer: ReturnType<typeof setTimeout> | undefined

  constructor(states: McpOAuthStorageBackend, options: OpenWaggleMcpCredentialStoreOptions) {
    super(
      {
        withLock: () => {
          throw new Error('OpenWaggle reads and writes MCP sign-ins only asynchronously.')
        },
        withLockAsync: (fn) => states.withLockAsync(fn),
      },
      options.lockDir,
    )
    this.states = states
    this.options = options
  }

  override forServer(name: string, serverUrl: string) {
    this.watchFiles()
    const { key, legacyKey } = storeKeys(name, serverUrl)
    // Pi's refresh lock, a lock file per server; it never touches the states.
    const piStore = super.forServer(name, serverUrl)
    const store: McpOAuthServerStore = {
      // The first server to load legacy state takes it over, as Pi's store does.
      load: () =>
        this.change((states) => {
          const own = states[key]
          if (own || !states[legacyKey]) {
            return { result: isOAuthState(own) ? own : undefined }
          }
          const next = { ...states, [key]: states[legacyKey] }
          delete next[legacyKey]
          const taken = next[key]
          return { result: isOAuthState(taken) ? taken : undefined, next }
        }),
      save: (state) =>
        this.change((states) => ({ result: undefined, next: { ...states, [key]: state } })),
      withRefreshLock: (fn) => piStore.withRefreshLock(fn),
    }
    return store
  }

  /** Synchronous for Pi: the stored tokens as this store last read them. Reads them again behind. */
  override tokens(name: string, serverUrl: string) {
    this.watchFiles()
    this.scheduleRefresh()
    const { key, legacyKey } = storeKeys(name, serverUrl)
    return storedTokens(this.known, key, legacyKey)
  }

  /** The stored tokens, read now. */
  async readTokens(name: string, serverUrl: string) {
    const { key, legacyKey } = storeKeys(name, serverUrl)
    return this.change((states) => ({ result: storedTokens(states, key, legacyKey) }))
  }

  /**
   * Synchronous for Pi's `/mcp` sign-out: whether a sign-in was known. The removal itself is queued
   * before any read that follows, so a reconnect never finds the removed tokens.
   */
  override remove(name: string, serverUrl: string) {
    const { key, legacyKey } = storeKeys(name, serverUrl)
    const known = key in this.known || legacyKey in this.known
    const rest = { ...this.known }
    delete rest[key in rest ? key : legacyKey]
    this.known = rest
    this.removeSignIn(name, serverUrl).catch((error: unknown) =>
      this.options.onError('Could not remove the MCP sign-in', error),
    )
    return known
  }

  /** Removes a server's sign-in: true when one was stored. */
  removeSignIn(name: string, serverUrl: string) {
    const { key, legacyKey } = storeKeys(name, serverUrl)
    return this.change((states) => {
      const stored = key in states ? key : legacyKey in states ? legacyKey : undefined
      if (!stored) return { result: false }
      const next = { ...states }
      delete next[stored]
      return { result: true, next }
    })
  }

  /** Stops watching the store files. */
  close() {
    this.closed = true
    clearTimeout(this.refreshTimer)
    this.stopWatching.abort()
    this.watchers.clear()
  }

  private async change<T>(update: (states: States) => StoreChange<T>) {
    let read: States | undefined
    let changed: States | undefined
    try {
      const result = await this.states.withLockAsync(async (current) => {
        read = parseStates(current)
        const change = update(read)
        changed = change.next
        return change.next === undefined
          ? { result: change.result }
          : { result: change.result, next: serializeStates(change.next) }
      })
      this.known = changed ?? read ?? this.known
      return result
    } catch (error) {
      // A save that failed changed nothing: the store still holds what was read before it.
      if (read) this.known = read
      throw error
    }
  }

  private scheduleRefresh() {
    if (this.refreshTimer !== undefined) return
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined
      this.change((states) => ({ result: states })).catch((error: unknown) =>
        this.options.onError('Could not read MCP sign-ins', error),
      )
    }, REFRESH_DEBOUNCE_MS)
  }

  /**
   * Watches the directories, not the files: a write replaces a file by renaming over it, and a
   * file may not exist yet. A directory that does not exist yet, or whose watch fails, is tried
   * again on the next call; until then `tokens()` still reads again after each call.
   */
  private watchFiles() {
    if (this.closed) return
    const path = platformPath()
    for (const file of this.options.watchedFiles) {
      const directory = path.dirname(file)
      if (this.watchers.has(directory)) continue
      const names = new Set(
        this.options.watchedFiles
          .filter((watched) => path.dirname(watched) === directory)
          .map((watched) => path.basename(watched)),
      )
      this.watchers.add(directory)
      runPlatformEffect(this.watchDirectory(directory, names)).then(
        () => this.watchers.delete(directory),
        () => this.watchers.delete(directory),
      )
    }
  }

  /** Refreshes on each change to one of `names` in `directory`, until the store closes. */
  private watchDirectory(directory: string, names: ReadonlySet<string>) {
    const stop = this.stopWatching.signal
    const refresh = () => this.scheduleRefresh()
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.watch(directory).pipe(
        Stream.interruptWhen(untilAborted(stop)),
        Stream.runForEach((event) =>
          Effect.sync(() => {
            if (names.has(path.basename(event.path))) refresh()
          }),
        ),
      )
    })
  }
}
