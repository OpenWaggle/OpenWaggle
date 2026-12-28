/**
 * The desktop app's side of a stale Session Host (ADR 0110): the check that shows the card, and
 * the one Restart Session Host that the card, the macOS app menu and Settings share. It never
 * restarts a Host on its own. The restart itself is `session-host-restart.ts`, as the CLI's is;
 * the window brings a native question about active Runs and reconnects through its own recovery.
 */
import {
  judgeStaleSessionHost,
  type StaleSessionHostVerdict,
  type UserLookupResult,
} from '@shared/domain/stale-session-host'
import { LOCAL_SESSION_CURRENT_REVISION } from '@shared/types/local-session-protocol'
import type { Logger } from '@shared/types/logger'
import type { SessionHostRestartProgress } from '@shared/types/session-host-restart'
import { showMessageBox } from '../desktop-ui'
import { createLogger } from '../logger'
import type { DesktopWindow } from '../ports/desktop-shell/desktop-windows'
import {
  type GuiSessionHostClient,
  guiSessionHostClient,
  updateStaleSessionHostState,
} from './gui-stale-session-host-state'
import { restartSessionHost } from './session-host-restart'
import type { SessionHostRestartOutcome } from './session-host-restart-types'
import {
  readSessionHostStatus,
  serviceHostRestart,
  sessionHostRestartDependencies,
} from './session-host-restart-client'
import {
  restartRunsPhrase,
  sessionHostRestartOutcomeText,
  type SessionHostRestartWords,
} from './session-host-restart-text'
import type { SessionHostReleaseClient } from './session-host-update-release'
import { lookUpOwnUser } from './session-host-user-lookup'

const NOT_ATTACHED_MESSAGE =
  "OpenWaggle hasn't reached its Session Host yet, so it can't restart it. Wait a moment, then choose Restart Session Host again."
const WINDOW_WORDS: SessionHostRestartWords = {
  retry: 'choose Restart Session Host again',
  findIt: 'In a terminal, find it',
  // Electron usually aborts in such a login before this can show.
  ownLoginEnded:
    'OpenWaggle is running in a macOS login that has ended, so a Session Host it started would not work either. Quit OpenWaggle and open it again.',
  // The app goes on trying in the background; the CLI does not.
  afterStartFailed:
    ' OpenWaggle keeps trying to start one. If it has not after a minute, quit OpenWaggle and open it again.',
  afterStillRunning: ' in a terminal, and once it is gone, choose Restart Session Host again.',
  afterNotReplaced: ' Wait a moment, then choose Restart Session Host again.',
}
const RESTART_NOW_CHOICE = 0
const CANCEL_CHOICE = 1

export interface GuiSessionHostRestartDependencies<Asker> {
  readonly client: () => GuiSessionHostClient | null
  readonly lookUpOwnUser: () => Promise<UserLookupResult>
  /** The Host's own lookup, from its `local-host-v1` status; throws when it does not answer. */
  readonly readHostUserLookup: (client: SessionHostReleaseClient) => Promise<UserLookupResult>
  /** Asks about the Runs the restart stops, on the window that asked; true restarts now. */
  readonly confirmRuns: (activeRuns: number | null, askedBy: Asker) => Promise<boolean>
  readonly restart: (input: {
    readonly client: SessionHostReleaseClient
    readonly own: UserLookupResult
    readonly confirmRuns: (activeRuns: number | null) => Promise<boolean>
  }) => Promise<SessionHostRestartOutcome>
  readonly publish: typeof updateStaleSessionHostState
  readonly logger: Pick<Logger, 'info' | 'warn'>
}

/** The window's client as the Host sees it: the desktop app, `gui:local-user`. */
function releaseClient(client: GuiSessionHostClient) {
  const release: SessionHostReleaseClient = {
    ...client,
    clientKind: 'gui',
    supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
  }
  return release
}

function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** What the restart's outcome leaves the window showing. */
function progressAfter(outcome: SessionHostRestartOutcome) {
  if (outcome.state === 'cancelled') return { state: 'idle' } satisfies SessionHostRestartProgress
  const message = sessionHostRestartOutcomeText(outcome, WINDOW_WORDS)
  const progress: SessionHostRestartProgress =
    outcome.state === 'restarted' || outcome.state === 'started'
      ? { state: 'restarted', message }
      : { state: 'failed', message }
  return progress
}

export function createGuiSessionHostRestart<Asker>(
  dependencies: GuiSessionHostRestartDependencies<Asker>,
) {
  let restarting: Promise<void> | null = null
  /** Counts checks and restarts: only the newest says what the Host is now. */
  let newest = 0
  /** Checks that have not answered yet. */
  let checking = 0
  /**
   * The check to run once a restart ends without a fresh Host: the window attached to another Host
   * while it ran, or it began before an earlier check had answered. Only an attach is newer than
   * what the restart says about its own failure, and clears it.
   */
  let checkAfterRestart: 'attached' | 'unfinished' | null = null
  /** The last restart failed and its message still shows. */
  let failureShown = false

  /** Only a Host whose lookup fails while the window's works is stale; anything unread is not. */
  const verdictOf = async (client: GuiSessionHostClient) => {
    const own = await dependencies.lookUpOwnUser()
    // Off macOS, or in a login that ended, the Host is never asked.
    if (own !== 'ok') return judgeStaleSessionHost({ host: 'unknown', own })
    const host = await dependencies
      .readHostUserLookup(releaseClient(client))
      .catch((error: unknown) => {
        dependencies.logger.info('Could not read whether the Session Host is stale', {
          error: describeError(error),
        })
        const unread: UserLookupResult = 'unknown'
        return unread
      })
    return judgeStaleSessionHost({ host, own })
  }

  const publishVerdict = (verdict: StaleSessionHostVerdict, clearFailure: boolean) => {
    if (verdict === 'stale') dependencies.logger.warn('The Session Host is stale (ADR 0110)')
    dependencies.publish({
      stale: verdict === 'stale',
      ...(clearFailure ? { restart: { state: 'idle' } } : {}),
    })
    if (clearFailure) failureShown = false
  }

  const judge = async (clearFailure: boolean) => {
    const client = dependencies.client()
    if (!client) return
    newest += 1
    const turn = newest
    checking += 1
    const verdict: StaleSessionHostVerdict = await verdictOf(client).finally(() => {
      checking -= 1
    })
    if (turn === newest) publishVerdict(verdict, clearFailure)
  }

  /**
   * Checks the Host the window attached to; the window calls it on its first attach and on every
   * recovery to a new Host instance. It never delays the window: nothing waits for it. During a
   * restart it waits for the end, since the restart says itself what a fresh Host is.
   */
  const check = async () => {
    if (restarting) {
      checkAfterRestart = 'attached'
      return
    }
    // A check follows an attach to a new Host, so what a restart that failed before said is over.
    await judge(failureShown)
  }

  const run = async (askedBy: Asker) => {
    // A check that began before this restart says nothing over it.
    newest += 1
    if (checking > 0) checkAfterRestart = 'unfinished'
    const client = dependencies.client()
    if (!client) {
      failureShown = true
      dependencies.publish({ restart: { state: 'failed', message: NOT_ATTACHED_MESSAGE } })
      return
    }
    failureShown = false
    dependencies.publish({ restart: { state: 'restarting' } })
    try {
      const own = await dependencies.lookUpOwnUser()
      const outcome = await dependencies.restart({
        client: releaseClient(client),
        own,
        confirmRuns: (activeRuns) => dependencies.confirmRuns(activeRuns, askedBy),
      })
      dependencies.logger.info('Session Host restart ended', { outcome: outcome.state })
      const progress = progressAfter(outcome)
      failureShown = progress.state === 'failed'
      const freshHost = outcome.state === 'restarted' || outcome.state === 'started'
      if (freshHost) checkAfterRestart = null
      dependencies.publish({
        // A fresh Host answered: the card goes unless that one is stale too.
        ...(freshHost
          ? { stale: judgeStaleSessionHost({ host: outcome.hostUserLookup, own }) === 'stale' }
          : {}),
        restart: progress,
      })
    } catch (error) {
      failureShown = true
      const message = `The Session Host could not be restarted: ${describeError(error)}`
      dependencies.logger.warn('Session Host restart failed', { error: describeError(error) })
      dependencies.publish({ restart: { state: 'failed', message } })
    }
  }

  /** Restart Session Host; a request while one runs, its question included, joins it. */
  const restart = (askedBy: Asker) => {
    restarting ??= run(askedBy).finally(() => {
      restarting = null
      const due = checkAfterRestart
      checkAfterRestart = null
      if (due !== null) void judge(due === 'attached' && failureShown)
    })
    return restarting
  }

  return { check, restart }
}

/**
 * Asks on the window that asked, or app-modal from the menu with no window, as Restart to update
 * does (`updater-handler.ts`). Under non-disruptive automation the box rejects instead of showing,
 * and the restart fails with that error.
 */
async function confirmRunsInMessageBox(activeRuns: number | null, askedBy: DesktopWindow | null) {
  const { response } = await showMessageBox(askedBy, {
    type: 'warning',
    buttons: ['Restart now', 'Cancel'],
    defaultId: CANCEL_CHOICE,
    cancelId: CANCEL_CHOICE,
    message: `${restartRunsPhrase(activeRuns)} will stop.`,
    detail:
      'Restart the Session Host now, or cancel. Nothing resumes on its own afterwards: the sessions keep their conversations, and you can send a message to go on.',
  })
  return response === RESTART_NOW_CHOICE
}

/** The desktop app's one restart service. */
export const guiSessionHostRestart = createGuiSessionHostRestart<DesktopWindow | null>({
  client: guiSessionHostClient,
  lookUpOwnUser: () => lookUpOwnUser(),
  readHostUserLookup: async (client) => (await readSessionHostStatus(client)).userLookup,
  confirmRuns: confirmRunsInMessageBox,
  restart: async ({ client, own, confirmRuns }) => {
    const restartService = await serviceHostRestart()
    return restartSessionHost({
      ...sessionHostRestartDependencies(client, {
        confirmRuns,
        ...(restartService ? { restartService } : {}),
      }),
      lookUpOwnUser: () => Promise.resolve(own),
    })
  },
  publish: updateStaleSessionHostState,
  logger: createLogger('session-host/restart'),
})
