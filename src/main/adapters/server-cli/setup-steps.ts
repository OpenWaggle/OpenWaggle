import * as Effect from 'effect/Effect'
import { parseMcpCliArguments } from '../../mcp-cli-arguments'
import { type OpenedTerminal, openLinePrompt } from '../terminal-io/terminal-io'
import { hostStopped } from './host-stop'
import { loginProviderFlow, type ProvidersCliDependencies } from './providers-cli'
import {
  detectSystemdUserManager,
  enableLinger,
  installAndStartSystemdService,
  type LingerState,
  readLingerState,
  resolvePreferredHostTarget,
  type ServerSystem,
  type ServiceStartOutcome,
  SYSTEMD_SERVICE_NAME,
} from './systemd-service'

export interface SetupHostCheck {
  readonly state: 'running' | 'not-running' | 'upgrade-pending' | 'failed'
  readonly hostInstanceId?: string
  readonly detail?: string
}

export interface SetupReport {
  readonly hostTarget: 'desktop-app' | 'standalone' | 'none'
  readonly service: 'installed' | 'skipped' | 'unavailable' | 'unsupported-platform' | 'failed'
  readonly unitPath?: string
  /** Set when the unit changed but the running Host refused to stop, so it was not restarted. */
  readonly serviceRestart?: 'deferred'
  readonly linger: LingerState | 'skipped'
  readonly configuredProviders: readonly string[]
  readonly host: SetupHostCheck
}

export interface SetupCliDependencies {
  readonly system: Effect.Effect<ServerSystem>
  readonly providers: ProvidersCliDependencies
  /** Stops the Session Host as an update does and returns its state (`host stop --update`). */
  readonly stopHost: (options: { readonly ifIdle: boolean }) => Promise<string>
  readonly probeHost: () => Promise<SetupHostCheck>
  readonly startAndProbeHost: () => Promise<SetupHostCheck>
  readonly wait: (ms: number) => Promise<void>
  readonly openTerminal: () => OpenedTerminal | null
  readonly writeStdout: (text: string) => Promise<void>
  readonly writeStderr: (text: string) => void
}

export interface ServiceStepResult {
  readonly hostTarget: SetupReport['hostTarget']
  readonly service: SetupReport['service']
  readonly unitPath?: string
  readonly serviceRestart?: 'deferred'
  readonly linger: SetupReport['linger']
}

const RESTART_REFUSALS: Readonly<Record<string, string>> = {
  cancelled: 'agent runs are still working',
  'desktop-open': 'the OpenWaggle desktop app is open',
  'timed-out': 'it did not stop in time',
  replaced: 'another OpenWaggle process restarted it',
}

/**
 * Stops the running Host before a changed unit restarts it, as an update does: asking about
 * active agent runs when someone can answer, else only when it is idle (`--if-idle`).
 */
async function stopHostForServiceRestart(input: {
  readonly stopHost: SetupCliDependencies['stopHost']
  readonly interactive: boolean
  readonly log: (line: string) => void
}) {
  input.log(`${SYSTEMD_SERVICE_NAME} changed; stopping the Session Host to restart it…`)
  const state = await input
    .stopHost({ ifIdle: !input.interactive })
    .catch((error: unknown) => `error: ${error instanceof Error ? error.message : String(error)}`)
  if (hostStopped(state)) return true
  const reason = RESTART_REFUSALS[state] ?? `it could not be stopped (${state || 'unknown'})`
  input.log(
    `Did not restart the Session Host because ${reason}; it keeps running with its old service settings. Once no agent runs are active, run: systemctl --user restart ${SYSTEMD_SERVICE_NAME}`,
  )
  return false
}

async function askYesNo(terminal: OpenedTerminal | null, question: string, defaultYes: boolean) {
  if (!terminal) return defaultYes
  const prompt = openLinePrompt(terminal)
  try {
    const answer = await prompt.askLine(question)
    if (answer.kind !== 'line') return false
    const trimmed = answer.text.trim().toLowerCase()
    if (!trimmed) return defaultYes
    return trimmed === 'y' || trimmed === 'yes'
  } finally {
    prompt.close()
  }
}

async function configureLingerStep(input: {
  readonly system: ServerSystem
  readonly interactive: boolean
  readonly terminal: OpenedTerminal | null
  readonly log: (line: string) => void
}) {
  const { system, interactive, terminal, log } = input
  const lingerBefore = await Effect.runPromise(readLingerState(system))
  if (lingerBefore === 'enabled') {
    log(`Boot lingering is already enabled for ${system.username}.`)
    return 'enabled' as const
  }
  log(
    `Boot lingering is currently ${lingerBefore === 'disabled' ? 'off' : 'not confirmed'} for ${system.username}.`,
  )
  log(
    `Enabling lingering lets ${SYSTEMD_SERVICE_NAME} start at boot without a login. That is the one step that uses sudo (sudo loginctl enable-linger ${system.username}); starting, stopping, and updating never need root afterwards.`,
  )
  const shouldEnable = interactive
    ? await askYesNo(terminal, 'Enable boot lingering now with sudo? [Y/n] ', true)
    : true
  if (!shouldEnable) {
    log(`Left lingering off. Enable it later with: sudo loginctl enable-linger ${system.username}`)
    return lingerBefore
  }
  const outcome = await Effect.runPromise(enableLinger(system, { interactive }))
  if (outcome.status === 'enabled') {
    log(`Enabled boot lingering for ${system.username}.`)
    return 'enabled' as const
  }
  log(
    `Run this once to start at boot without logging in: sudo loginctl enable-linger ${system.username}`,
  )
  return lingerBefore
}

export async function runServiceStep(input: {
  readonly system: ServerSystem
  readonly interactive: boolean
  readonly noService: boolean
  readonly terminal: OpenedTerminal | null
  readonly stopHost: SetupCliDependencies['stopHost']
  readonly log: (line: string) => void
}) {
  const { system, interactive, noService, terminal, stopHost, log } = input
  if (system.platform !== 'linux') {
    log(
      'Start-at-boot service setup is for Linux servers. On macOS and Windows, use Background start in Settings.',
    )
    return {
      hostTarget: 'none',
      service: 'unsupported-platform',
      linger: 'skipped',
    } satisfies ServiceStepResult
  }
  const target = await Effect.runPromise(resolvePreferredHostTarget(system))
  const hostTarget: SetupReport['hostTarget'] = target ? target.kind : 'none'
  if (target?.kind === 'desktop-app') {
    log(
      `OpenWaggle desktop app is installed at ${target.appImagePath}; the boot service will run its Session Host (one Host per account).`,
    )
  }
  if (noService) {
    log('Skipped systemd user service setup (--no-service).')
    return { hostTarget, service: 'skipped', linger: 'skipped' } satisfies ServiceStepResult
  }
  if (!target) {
    log('No installed OpenWaggle executable found for the boot service.')
    return { hostTarget: 'none', service: 'failed', linger: 'skipped' } satisfies ServiceStepResult
  }
  if (!(await Effect.runPromise(detectSystemdUserManager(system)))) {
    log('systemd user services are not available on this machine.')
    log('To run the Session Host in the foreground yourself, run:')
    log('  openwaggle host run')
    return { hostTarget, service: 'unavailable', linger: 'skipped' } satisfies ServiceStepResult
  }
  const shouldInstall = interactive
    ? await askYesNo(
        terminal,
        `Install and start ${SYSTEMD_SERVICE_NAME} so OpenWaggle runs at boot? [Y/n] `,
        true,
      )
    : true
  if (!shouldInstall) {
    log('Skipped systemd user service setup.')
    return { hostTarget, service: 'skipped', linger: 'skipped' } satisfies ServiceStepResult
  }
  let started: { readonly unitPath: string; readonly outcome: ServiceStartOutcome }
  try {
    started = await Effect.runPromise(
      installAndStartSystemdService(system, target, {
        stopRunningHost: () => stopHostForServiceRestart({ stopHost, interactive, log }),
      }),
    )
    log(
      started.outcome === 'restart-deferred'
        ? `Updated ${SYSTEMD_SERVICE_NAME} (${started.unitPath}).`
        : `Installed and started ${SYSTEMD_SERVICE_NAME} (${started.unitPath}).`,
    )
  } catch (error) {
    log(
      `Could not start ${SYSTEMD_SERVICE_NAME}: ${error instanceof Error ? error.message : String(error)}`,
    )
    return { hostTarget, service: 'failed', linger: 'skipped' } satisfies ServiceStepResult
  }
  const linger = await configureLingerStep({ system, interactive, terminal, log })
  return {
    hostTarget,
    service: 'installed',
    unitPath: started.unitPath,
    ...(started.outcome === 'restart-deferred' ? { serviceRestart: 'deferred' as const } : {}),
    linger,
  } satisfies ServiceStepResult
}

async function listConfiguredProviderIds(dependencies: SetupCliDependencies) {
  const list = await dependencies.providers.runtime.listProviders().catch(() => [])
  return list.filter((entry) => entry.configured).map((entry) => entry.id)
}

async function runSafeProviderLogin(
  dependencies: SetupCliDependencies,
  log: (line: string) => void,
) {
  try {
    return await loginProviderFlow(parseMcpCliArguments([]), dependencies.providers)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    log(`Provider sign-in failed (${detail}). Run 'openwaggle providers login' to try again.`)
    return null
  }
}

export async function runProvidersStep(input: {
  readonly interactive: boolean
  readonly skipProviders: boolean
  readonly terminal: OpenedTerminal | null
  readonly dependencies: SetupCliDependencies
  readonly log: (line: string) => void
}) {
  const { interactive, skipProviders, terminal, dependencies, log } = input
  const configured = await listConfiguredProviderIds(dependencies)
  if (skipProviders) return configured
  if (configured.length > 0) {
    log(`Configured providers: ${configured.join(', ')}.`)
    if (!interactive || !terminal) return configured
    const addMore = await askYesNo(terminal, 'Sign in to another provider now? [y/N] ', false)
    if (!addMore) return configured
    const result = await runSafeProviderLogin(dependencies, log)
    return result ? listConfiguredProviderIds(dependencies) : configured
  }
  if (!interactive || !terminal) {
    log("No AI provider is configured yet. Run 'openwaggle providers login' to sign in.")
    return configured
  }
  const signInNow = await askYesNo(
    terminal,
    'No AI provider is configured yet. Sign in to a provider now? [Y/n] ',
    true,
  )
  if (!signInNow) {
    log("Skipped provider sign-in. Run 'openwaggle providers login' when you are ready.")
    return configured
  }
  const result = await runSafeProviderLogin(dependencies, log)
  if (!result) return configured
  log(
    result.method === 'api-key'
      ? `Saved API key for ${result.provider}.`
      : `Signed in to ${result.provider}.`,
  )
  return listConfiguredProviderIds(dependencies)
}
