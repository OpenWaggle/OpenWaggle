import * as Effect from 'effect/Effect'
import { CLI_EXIT, cliExitCodeForKind } from '../../cli-error'
import { validateCommandCliOptions } from '../../command-cli-option-contract'
import { writeCliStdout } from '../../cli-stdout'
import { openPromptTerminal } from '../../host-update-prompt'
import { createLocalSessionCliClientInput } from '../../local-session-cli-client'
import { hasFlag, parseMcpCliArguments } from '../../mcp-cli-arguments'
import { PlatformServicesLive } from '../../platform/platform-services'
import { sessionsCliResponseText, writeSessionsCliError } from '../../sessions-cli-output'
import { defaultStatusCliDependencies, probeRunningHost } from '../../status-cli'
import { applyCommandNetworkProxy } from '../network-proxy/command-network-proxy'
import { stopHostForUpdateState } from './host-stop'
import { defaultProvidersCliDependencies } from './providers-cli'
import { makeServerSystem } from './server-system'
import {
  runProvidersStep,
  runServiceStep,
  type SetupCliDependencies,
  type SetupHostCheck,
  type ServiceStepResult,
  type SetupReport,
} from './setup-steps'

export type { SetupCliDependencies } from './setup-steps'

const ZERO_POSITIONALS = 0
/** A boot service Host may migrate its database or wait out a stopping Host: up to 60 s. */
const HOST_PROBE_ATTEMPTS = 120
const HOST_PROBE_INTERVAL_MS = 500
const SETUP_OPTIONS = ['yes', 'y', 'no-service', 'skip-providers', 'json', 'help', 'h'] as const
const SETUP_BOOLEAN_OPTIONS = new Set([
  'yes',
  'y',
  'no-service',
  'skip-providers',
  'json',
  'help',
  'h',
])

/** Asks whether a Session Host answers, without starting one. */
export async function probeHostOnce() {
  const client = await defaultStatusCliDependencies.prepareClientInput(parseMcpCliArguments([]))
  const probe = await probeRunningHost(client, defaultStatusCliDependencies.probe)
  const check: SetupHostCheck =
    probe.state === 'running'
      ? { state: 'running', hostInstanceId: probe.hostInstanceId }
      : { state: probe.state }
  return check
}

async function startHostAndProbe() {
  try {
    const client = await createLocalSessionCliClientInput(parseMcpCliArguments([]))
    const probe = await probeRunningHost(client, defaultStatusCliDependencies.probe)
    const check: SetupHostCheck =
      probe.state === 'running'
        ? { state: 'running', hostInstanceId: probe.hostInstanceId }
        : { state: probe.state }
    return check
  } catch (error) {
    const check: SetupHostCheck = {
      state: 'failed',
      detail: error instanceof Error ? error.message : String(error),
    }
    return check
  }
}

export function defaultSetupCliDependencies() {
  const dependencies: SetupCliDependencies = {
    system: makeServerSystem().pipe(Effect.provide(PlatformServicesLive)),
    providers: defaultProvidersCliDependencies(),
    stopHost: stopHostForUpdateState,
    probeHost: probeHostOnce,
    startAndProbeHost: startHostAndProbe,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    openTerminal: openPromptTerminal,
    writeStdout: writeCliStdout,
    writeStderr: (text) => {
      process.stderr.write(text)
    },
  }
  return dependencies
}

export function setupCliUsage() {
  return `OpenWaggle setup

Configure the Session Host to start at boot (systemd user service on Linux),
sign in to an AI provider, and verify that the Session Host answers. Can be
run again at any time.

Usage:
  openwaggle setup [--yes] [--no-service] [--skip-providers] [--json]

Options:
  -y, --yes             Accept defaults without asking interactive questions
  --no-service          Skip installing and starting the systemd user service
  --skip-providers      Skip the provider sign-in step
  --json                Print the setup summary as JSON (implies --yes)
  -h, --help            Show this help`
}

async function waitForHostRunning(dependencies: SetupCliDependencies) {
  for (let attempt = 0; attempt < HOST_PROBE_ATTEMPTS; attempt += 1) {
    const check = await dependencies.probeHost().catch((error: unknown) => {
      const failed: SetupHostCheck = {
        state: 'failed',
        detail: error instanceof Error ? error.message : String(error),
      }
      return failed
    })
    if (check.state === 'running') return check
    await dependencies.wait(HOST_PROBE_INTERVAL_MS)
  }
  return { state: 'not-running' } satisfies SetupHostCheck
}

async function executeSetup(input: {
  readonly yes: boolean
  readonly noService: boolean
  readonly skipProviders: boolean
  readonly json: boolean
  readonly dependencies: SetupCliDependencies
}) {
  const { yes, noService, skipProviders, json, dependencies } = input
  const terminal = yes ? null : dependencies.openTerminal()
  const interactive = !yes && terminal !== null
  const log = (line: string) => {
    if (!json) void dependencies.writeStdout(`${line}\n`)
  }
  try {
    const system = await Effect.runPromise(dependencies.system)
    const serviceOutcome: ServiceStepResult = await runServiceStep({
      system,
      interactive,
      noService,
      terminal,
      stopHost: dependencies.stopHost,
      log,
    })
    const configuredProviders = await runProvidersStep({
      interactive,
      skipProviders,
      terminal,
      dependencies,
      log,
    })
    const host =
      serviceOutcome.service === 'installed'
        ? await waitForHostRunning(dependencies)
        : await dependencies.startAndProbeHost()
    log(
      host.state === 'running'
        ? 'Session Host is running and answering.'
        : `Session Host check did not reach a running Host (${host.detail ?? host.state}). Check 'openwaggle status'.`,
    )
    const report: SetupReport = {
      hostTarget: serviceOutcome.hostTarget,
      service: serviceOutcome.service,
      ...(serviceOutcome.unitPath ? { unitPath: serviceOutcome.unitPath } : {}),
      ...(serviceOutcome.serviceRestart ? { serviceRestart: serviceOutcome.serviceRestart } : {}),
      linger: serviceOutcome.linger,
      configuredProviders,
      host,
    }
    if (json) await dependencies.writeStdout(sessionsCliResponseText('setup', report, true))
    // A Host started on demand may answer although the boot service could not be installed
    if (serviceOutcome.service === 'failed') return CLI_EXIT.FAILURE
    return host.state === 'running' ? CLI_EXIT.SUCCESS : CLI_EXIT.HOST_UNAVAILABLE
  } finally {
    terminal?.close()
  }
}

export async function runSetupCli(
  args: readonly string[],
  dependencies: SetupCliDependencies = defaultSetupCliDependencies(),
) {
  const parsed = parseMcpCliArguments(args)
  const json = hasFlag(parsed, 'json')
  if (hasFlag(parsed, 'help') || hasFlag(parsed, 'h')) {
    await dependencies.writeStdout(`${setupCliUsage()}\n`)
    return CLI_EXIT.SUCCESS
  }
  try {
    validateCommandCliOptions({
      surface: 'OpenWaggle setup',
      route: 'setup',
      arguments: parsed,
      optionsByRoute: { setup: SETUP_OPTIONS },
      booleanOptions: SETUP_BOOLEAN_OPTIONS,
      argumentsByRoute: { setup: { minimum: ZERO_POSITIONALS, maximum: ZERO_POSITIONALS } },
    })
    // A provider's sign-in goes through it (ADR 0107).
    await applyCommandNetworkProxy({ writeStderr: dependencies.writeStderr })
    return await executeSetup({
      yes: json || hasFlag(parsed, 'yes') || hasFlag(parsed, 'y'),
      noService: hasFlag(parsed, 'no-service'),
      skipProviders: hasFlag(parsed, 'skip-providers'),
      json,
      dependencies,
    })
  } catch (error) {
    return cliExitCodeForKind(writeSessionsCliError(error, json, dependencies.writeStderr))
  }
}
