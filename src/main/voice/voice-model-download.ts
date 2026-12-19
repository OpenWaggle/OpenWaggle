import type { VoiceModelStatus } from '@shared/types/voice'

const PERCENT = 100

/** Bytes received so far across every file of the model. */
export interface VoiceModelDownloadProgress {
  readonly loadedBytes: number
  readonly totalBytes: number
}

/** Where the model comes from and where it is kept; the transformers.js glue implements it. */
export interface VoiceModelDownloadSource {
  /** Whether the model is already downloaded. Never downloads. */
  readonly isCached: () => Promise<boolean>
  /**
   * Downloads every file the model needs into the cache, resuming with the files a past attempt
   * finished. `onActivity` is called on each sign of progress, with the bytes when they are known.
   * `onFilesReceived` is called when no file is downloading, so what follows until the next
   * activity is local work, such as building the inference session, and not a wait on the network.
   * Rejects when `signal` aborts.
   */
  readonly download: (input: {
    readonly signal: AbortSignal
    readonly onActivity: (progress: VoiceModelDownloadProgress | null) => void
    readonly onFilesReceived: () => void
  }) => Promise<void>
}

export interface VoiceModelDownloadOptions {
  readonly source: VoiceModelDownloadSource
  /** Called when the status changes, and while downloading at most once per whole percent. */
  readonly publish: (status: VoiceModelStatus) => void
  /** A download that shows no activity this long while a file is downloading is aborted and fails. */
  readonly stallTimeoutMs: number
  /** Loading the received files, which reports no activity, is aborted and fails after this long. */
  readonly loadTimeoutMs: number
  /** The words a person reads for a failed attempt. */
  readonly describeFailure: (error: unknown) => string
}

/** A download that received nothing for `stallTimeoutMs`. */
export class VoiceModelDownloadStalledError extends Error {
  readonly stallTimeoutMs: number

  constructor(stallTimeoutMs: number) {
    super(`The download received nothing for ${String(stallTimeoutMs)} ms.`)
    this.name = 'VoiceModelDownloadStalledError'
    this.stallTimeoutMs = stallTimeoutMs
  }
}

/** Received files that did not finish loading within `loadTimeoutMs`. */
export class VoiceModelLoadTimeoutError extends Error {
  readonly loadTimeoutMs: number

  constructor(loadTimeoutMs: number) {
    super(`Loading the downloaded files took longer than ${String(loadTimeoutMs)} ms.`)
    this.name = 'VoiceModelLoadTimeoutError'
    this.loadTimeoutMs = loadTimeoutMs
  }
}

export interface VoiceModelDownload {
  readonly status: () => VoiceModelStatus
  /**
   * Checks for the model and downloads it unless that is under way or done. After a failure it
   * starts again; nothing retries on its own.
   */
  readonly prepare: () => VoiceModelStatus
  /** Settles when no attempt is under way. */
  readonly settled: () => Promise<void>
  /** The model loaded some other way, so it is there. */
  readonly markReady: () => void
}

/** What a published status shows: a download moves on only at a whole percent. */
function publishedShape(status: VoiceModelStatus) {
  if (status.state !== 'downloading') return status.state
  const percent =
    status.totalBytes > 0 ? Math.floor((status.loadedBytes / status.totalBytes) * PERCENT) : -1
  return `downloading:${String(percent)}`
}

/**
 * The voice model's download (#464): one attempt at a time, none while the model is cached, a
 * bounded wait for a stalled download, and no automatic retry. A new process starts again from
 * `idle`, so a download a quit interrupted starts again on the next launch.
 */
export function createVoiceModelDownload(options: VoiceModelDownloadOptions) {
  let current: VoiceModelStatus = { state: 'idle' }
  let publishedAs = publishedShape(current)
  let attempt: { readonly controller: AbortController; readonly done: Promise<void> } | null = null

  function set(next: VoiceModelStatus) {
    current = next
    const shape = publishedShape(next)
    if (shape === publishedAs) return
    publishedAs = shape
    options.publish(next)
  }

  async function run(controller: AbortController) {
    const { signal } = controller
    let stallTimer: ReturnType<typeof setTimeout> | undefined
    const owns = () => attempt?.controller === controller
    function armTimer(timeoutMs: number, reason: () => Error) {
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => controller.abort(reason()), timeoutMs)
    }
    function armStallTimer() {
      armTimer(
        options.stallTimeoutMs,
        () => new VoiceModelDownloadStalledError(options.stallTimeoutMs),
      )
    }
    function fail(error: unknown) {
      if (owns()) set({ state: 'failed', message: options.describeFailure(error) })
    }
    // A stall fails the attempt at once, even if the aborted download never settles.
    signal.addEventListener('abort', () => fail(signal.reason), { once: true })
    try {
      armStallTimer()
      if (await options.source.isCached()) {
        if (owns() && !signal.aborted) set({ state: 'ready' })
        return
      }
      signal.throwIfAborted()
      set({ state: 'downloading', loadedBytes: 0, totalBytes: 0 })
      armStallTimer()
      await options.source.download({
        signal,
        onActivity: (progress) => {
          if (signal.aborted || !owns()) return
          armStallTimer()
          if (progress) set({ state: 'downloading', ...progress })
        },
        // Loading the received files can outlast the stall timeout on a slow machine, so it gets
        // a longer bound of its own; one that never ends must not leave voice input waiting.
        onFilesReceived: () => {
          if (signal.aborted || !owns()) return
          armTimer(
            options.loadTimeoutMs,
            () => new VoiceModelLoadTimeoutError(options.loadTimeoutMs),
          )
        },
      })
      signal.throwIfAborted()
      if (owns()) set({ state: 'ready' })
    } catch (error) {
      if (!signal.aborted) fail(error)
    } finally {
      clearTimeout(stallTimer)
      if (owns()) attempt = null
    }
  }

  /** Ends the attempt under way, if any, without it reporting anything. */
  function dropAttempt() {
    const previous = attempt
    attempt = null
    previous?.controller.abort()
  }

  function prepare() {
    if (current.state === 'idle' || current.state === 'failed') {
      dropAttempt()
      const controller = new AbortController()
      // Settles when the attempt ends or is aborted, even if an aborted download never settles.
      const aborted = new Promise<void>((resolve) => {
        controller.signal.addEventListener('abort', () => resolve(), { once: true })
      })
      set({ state: 'checking' })
      const finished = Promise.resolve().then(() => run(controller))
      attempt = { controller, done: Promise.race([finished, aborted]) }
    }
    return current
  }

  const download: VoiceModelDownload = {
    status: () => current,
    prepare,
    settled: async () => {
      await attempt?.done
    },
    markReady: () => {
      dropAttempt()
      set({ state: 'ready' })
    },
  }
  return download
}
