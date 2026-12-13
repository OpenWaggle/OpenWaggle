import { AUTH_TIMEOUT } from '@shared/constants/time'
import type { OAuthFlowStatus, OAuthProvider } from '@shared/types/auth'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import type { ProviderOAuthServiceShape } from '../ports/provider-oauth-service'

const logger = createLogger('auth')

/** How often the Session Host looks whether a desktop app is connected. */
export const DESKTOP_APP_PRESENCE_POLL_MS = 1_000
/** The checks stop this long after the last desktop app left, so a reconnect keeps them going. */
export const SIGN_IN_CHECKS_STOP_GRACE_MS = 2_000

interface SignInChecks {
  readonly oauth: ProviderOAuthServiceShape
  readonly emitStatus: (status: OAuthFlowStatus) => void
}

const lifecycleConnectivity = new Map<OAuthProvider, boolean>()
let authLifecycleTimer: ReturnType<typeof setInterval> | null = null
let authLifecycleFirstCheck: ReturnType<typeof setTimeout> | null = null
let authLifecycleTickInFlight = false

/** What a sign-in or sign-out just made known, so the next check does not report it again. */
export function recordSignInConnectivity(provider: OAuthProvider, connected: boolean) {
  lifecycleConnectivity.set(provider, connected)
}

function stopAuthLifecycleTimers() {
  if (authLifecycleTimer) {
    clearInterval(authLifecycleTimer)
    authLifecycleTimer = null
  }
  if (authLifecycleFirstCheck) {
    clearTimeout(authLifecycleFirstCheck)
    authLifecycleFirstCheck = null
  }
}

/**
 * Watches for OAuth sign-ins that expire. The first check waits a while: it loads Pi and builds a
 * model runtime (≈95 ms of the main thread on a cold start, W11), and the window lists the
 * accounts itself once Settings load.
 */
export function startAuthLifecycle(checks: SignInChecks) {
  stopAuthLifecycleTimers()

  authLifecycleFirstCheck = setTimeout(() => {
    authLifecycleFirstCheck = null
    void runAuthLifecycleTick(checks)
  }, AUTH_TIMEOUT.LIFECYCLE_FIRST_CHECK_DELAY_MS)
  authLifecycleFirstCheck.unref?.()
  authLifecycleTimer = setInterval(() => {
    void runAuthLifecycleTick(checks)
  }, AUTH_TIMEOUT.LIFECYCLE_INTERVAL_MS)
  authLifecycleTimer.unref?.()

  return () => {
    stopAuthLifecycleTimers()
    lifecycleConnectivity.clear()
  }
}

/**
 * Runs the sign-in checks only while a desktop app is connected (ADR 0079): they start when one
 * connects, with the first check after its delay, and stop 2 s after the last one left. A Host
 * with no app, such as one a Scheduled task started, never loads Pi for them.
 */
export function runSignInChecksWhileDesktopAppConnected(
  checks: SignInChecks & {
    readonly desktopAppConnected: () => boolean
    readonly now?: () => number
  },
) {
  const now = checks.now ?? Date.now
  let stopChecks: (() => void) | null = null
  let absentSince: number | null = null
  const timer = setInterval(() => {
    if (checks.desktopAppConnected()) {
      absentSince = null
      stopChecks ??= startAuthLifecycle(checks)
      return
    }
    if (!stopChecks) return
    absentSince ??= now()
    if (now() - absentSince < SIGN_IN_CHECKS_STOP_GRACE_MS) return
    stopChecks()
    stopChecks = null
    absentSince = null
  }, DESKTOP_APP_PRESENCE_POLL_MS)
  timer.unref?.()
  return () => {
    clearInterval(timer)
    stopChecks?.()
    stopChecks = null
  }
}

function readProviderStates(oauth: ProviderOAuthServiceShape) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const providers = yield* oauth.listProviders()
      const states: { readonly provider: OAuthProvider; readonly connected: boolean }[] = []

      for (const provider of providers) {
        const connected = yield* oauth.isConnected(provider)
        states.push({ provider, connected })
      }

      return states
    }),
  )
}

async function runAuthLifecycleTick(checks: SignInChecks) {
  if (authLifecycleTickInFlight) return
  authLifecycleTickInFlight = true

  try {
    for (const { provider, connected } of await readProviderStates(checks.oauth)) {
      const previous = lifecycleConnectivity.get(provider)

      if (!connected && previous === true) {
        checks.emitStatus({
          type: 'error',
          provider,
          message: 'Session expired. Please sign in again.',
        })
      }
      if (connected && previous === false) {
        checks.emitStatus({ type: 'success', provider })
      }

      lifecycleConnectivity.set(provider, connected)
    }
  } catch (error) {
    logger.warn('auth lifecycle refresh tick failed', {
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    authLifecycleTickInFlight = false
  }
}
