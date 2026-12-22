import * as Effect from 'effect/Effect'
import { parseMcpCliArguments } from '../../mcp-cli-arguments'
import { type OpenedTerminal, openLinePrompt } from '../terminal-io/terminal-io'
import { loginProviderFlow, type ProvidersCliDependencies } from './providers-cli'
import {
  detectSystemdUserManager,
  enableLinger,
  installAndStartSystemdService,
  type LingerState,
  readLingerState,
  resolvePreferredHostTarget,
  type ServerSystem,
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
  readonly linger: LingerState | 'skipped'
  readonly configuredProviders: readonly string[]
  readonly host: SetupHostCheck
}

export interface SetupCliDependencies {
  readonly system: Effect.Effect<ServerSystem>
  readonly providers: ProvidersCliDependencies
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
  readonly linger: SetupReport['linger']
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
  readonly log: (line: string) => void
}) {
  const { system, interactive, noService, terminal, log } = input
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
  let unitPath: string
  try {
    unitPath = await Effect.runPromise(installAndStartSystemdService(system, target))
    log(`Installed and started ${SYSTEMD_SERVICE_NAME} (${unitPath}).`)
  } catch (error) {
    log(
      `Could not start ${SYSTEMD_SERVICE_NAME}: ${error instanceof Error ? error.message : String(error)}`,
    )
    return { hostTarget, service: 'failed', linger: 'skipped' } satisfies ServiceStepResult
  }
  const linger = await configureLingerStep({ system, interactive, terminal, log })
  return { hostTarget, service: 'installed', unitPath, linger } satisfies ServiceStepResult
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
