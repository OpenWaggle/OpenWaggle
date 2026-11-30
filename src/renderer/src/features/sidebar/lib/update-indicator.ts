import { matchBy } from '@diegogbrisa/ts-match'
import { PRODUCT_NAME } from '@shared/build-identity-runtime'
import type { UpdateStatus } from '@shared/types/updater'

/** Which call an update action makes: Restart to update asks first, Restart now does not. */
type UpdateInstall = 'install' | 'install-now'

export interface UpdateAction {
  readonly label: string
  readonly install: UpdateInstall
  /** What the action costs, shown beside the button. */
  readonly note?: string
  /**
   * A harmless choice placed before the action. The popover focuses its first button, and every
   * action here quits the app or stops runs, so it must not be first: a held Enter would repeat
   * onto it.
   */
  readonly dismissLabel?: string
}

/**
 * What the sidebar's update button shows for one updater status.
 *
 * The button is an icon, so `label` carries the words: it is the button's accessible name and its
 * tooltip (which adds the download percentage). `title` and `body` fill the popover it opens.
 */
export type UpdateIndicator =
  | {
      readonly kind: 'downloading'
      readonly version: string
      readonly label: string
      readonly title: string
      readonly body: string
      /** Null until the download reports progress. */
      readonly percent: number | null
    }
  | {
      readonly kind: 'ready' | 'failed'
      readonly version: string
      readonly label: string
      readonly title: string
      readonly body: string
      readonly action: UpdateAction
    }
  | {
      readonly kind: 'waiting'
      readonly version: string
      readonly label: string
      readonly title: string
      readonly body: string
      readonly runs: number
      readonly action: UpdateAction
    }
  | {
      readonly kind: 'installing'
      readonly version: string
      readonly label: string
      readonly title: string
      readonly body: string
    }

export type UpdateIndicatorKind = UpdateIndicator['kind']

const PERCENT_MAX = 100

function agentRuns(count: number) {
  return count === 1 ? '1 agent run' : `${String(count)} agent runs`
}

function finishes(count: number) {
  return count === 1 ? 'finishes' : 'finish'
}

function downloading(version: string, percent: number | null) {
  const rounded = percent === null ? null : Math.max(0, Math.min(PERCENT_MAX, Math.round(percent)))
  const indicator: UpdateIndicator = {
    kind: 'downloading',
    version,
    // Stable while it downloads: a focused button whose name changed every broadcast was re-read.
    label: `Downloading v${version}`,
    title: `Downloading v${version}`,
    body:
      rounded === null
        ? 'You can keep working while it downloads.'
        : `${String(rounded)}% downloaded. You can keep working.`,
    percent: rounded,
  }
  return indicator
}

function downloaded(status: Extract<UpdateStatus, { readonly type: 'downloaded' }>) {
  const { version, waitingForRuns, installFailure } = status
  if (waitingForRuns !== undefined && waitingForRuns > 0) {
    const indicator: UpdateIndicator = {
      kind: 'waiting',
      version,
      label: `v${version} installs when ${agentRuns(waitingForRuns)} ${finishes(waitingForRuns)}`,
      title: 'Restarting when idle',
      body: `v${version} installs when ${agentRuns(waitingForRuns)} ${finishes(waitingForRuns)}.`,
      runs: waitingForRuns,
      action: {
        label: 'Restart now',
        install: 'install-now',
        note: `Stops ${agentRuns(waitingForRuns)}`,
        dismissLabel: 'Keep waiting',
      },
    }
    return indicator
  }
  if (installFailure) {
    const indicator: UpdateIndicator = {
      kind: 'failed',
      version,
      label: `v${version} did not install`,
      title: 'Update did not install',
      body: installFailure,
      action: { label: 'Restart to update', install: 'install', dismissLabel: 'Later' },
    }
    return indicator
  }
  const indicator: UpdateIndicator = {
    kind: 'ready',
    version,
    label: `Restart to update to v${version}`,
    title: `v${version} is ready`,
    body: `Restart ${PRODUCT_NAME} to install it. It reopens in a few seconds.`,
    action: { label: 'Restart to update', install: 'install', dismissLabel: 'Later' },
  }
  return indicator
}

/**
 * The sidebar update button for an updater status, or null when there is nothing to show.
 *
 * Checking, up to date and a failed check show nothing: they ask nothing of the person, and
 * Settings > General > About & Updates still reports them.
 */
export function updateIndicator(status: UpdateStatus) {
  return matchBy(status, 'type')
    .with('available', (s) => downloading(s.version, null))
    .with('downloading', (s) => downloading(s.version, s.percent))
    .with('downloaded', (s) => downloaded(s))
    .with('installing', (s) => {
      const indicator: UpdateIndicator = {
        kind: 'installing',
        version: s.version,
        label: `Installing v${s.version}…`,
        title: `Installing v${s.version}`,
        body: `${PRODUCT_NAME} quits and reopens when it is done.`,
      }
      return indicator
    })
    .with('idle', () => null)
    .with('checking', () => null)
    .with('not-available', () => null)
    .with('error', () => null)
    .exhaustive()
}

/** States the updater passes through on every re-check, even with an update already downloaded. */
function isTransient(status: UpdateStatus) {
  return status.type === 'checking' || status.type === 'available' || status.type === 'downloading'
}

/**
 * The indicator to show next, given the one shown now.
 *
 * Main re-checks every 4 hours and on Check now, also after an update has downloaded: it reports
 * checking, then the cached version as available, then downloaded again. Without this the ready,
 * waiting or failed button vanished and came back as an empty download ring on every re-check,
 * closing any popover open on it. A downloaded update therefore holds through checking, and
 * through available or downloading for the same version.
 */
export function nextUpdateIndicator(shown: UpdateIndicator | null, status: UpdateStatus) {
  if (shown !== null && shown.kind !== 'downloading' && shown.kind !== 'installing') {
    const sameVersion = 'version' in status && shown.version === status.version
    if (status.type === 'checking' || (isTransient(status) && sameVersion)) return shown
  }
  if (status.type === 'checking') return shown
  return updateIndicator(status)
}
