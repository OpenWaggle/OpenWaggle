import { CLI_EXIT, cliExitCodeForKind } from '../../cli-error'
import { CommandCliUsageError, validateCommandCliOptions } from '../../command-cli-option-contract'
import { writeCliStdout } from '../../cli-stdout'
import { openPromptTerminal } from '../../host-update-prompt'
import { hasFlag, parseMcpCliArguments } from '../../mcp-cli-arguments'
import { sessionsCliResponseText, writeSessionsCliError } from '../../sessions-cli-output'
import { applyCommandNetworkProxy } from '../network-proxy/command-network-proxy'
import { createPiProviderCliRuntime, type ProviderCliInfo } from '../pi/pi-provider-cli'
import {
  formatAuthSource,
  formatMethods,
  loginProviderFlow,
  type ProvidersCliDependencies,
} from './providers-login-flow'

export { loginProviderFlow, type ProvidersCliDependencies } from './providers-login-flow'

const INTERRUPTED_EXIT_CODE = 130
const SINGLE_POSITIONAL = 1
const ZERO_POSITIONALS = 0
const LOGIN_OPTIONS = ['api-key', 'api-key-stdin', 'method', 'json'] as const
const LOGIN_BOOLEAN_OPTIONS = new Set(['api-key', 'api-key-stdin', 'json'])
const LIST_OPTIONS = ['json'] as const
const LIST_BOOLEAN_OPTIONS = new Set(['json'])

function readProcessStdin() {
  return new Promise<string>((resolve, reject) => {
    const chunks: string[] = []
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk: string) => chunks.push(chunk))
    process.stdin.once('end', () => resolve(chunks.join('')))
    process.stdin.once('error', reject)
  })
}

export function defaultProvidersCliDependencies() {
  const dependencies: ProvidersCliDependencies = {
    runtime: createPiProviderCliRuntime(),
    writeStdout: writeCliStdout,
    writeStderr: (text) => {
      process.stderr.write(text)
    },
    openTerminal: openPromptTerminal,
    readStdin: readProcessStdin,
  }
  return dependencies
}

export function providersCliUsage() {
  return `OpenWaggle providers

Sign in to or list AI providers without a desktop window, using Pi's credential
store (~/.pi/agent/auth.json). On a server with no browser, OAuth prints the
sign-in URL and code so you can open it on another device.

Usage:
  openwaggle providers list [--json]
  openwaggle providers login [<provider>] [--api-key | --api-key-stdin] [--method oauth|api-key]
  openwaggle providers logout <provider>

Options:
  --api-key             Prompt for an API key without echoing it
  --api-key-stdin       Read the API key from stdin
  --method <kind>       Choose 'oauth' or 'api-key'
  --json                Print machine-readable JSON output
  -h, --help            Show this help`
}

function formatProviderList(providers: readonly ProviderCliInfo[]) {
  if (providers.length === 0) return 'No providers available.\n'
  const idWidth = Math.max(...providers.map((provider) => provider.id.length))
  const lines = providers.map((provider) => {
    const padded = provider.id.padEnd(idWidth)
    return `  ${padded}  ${formatAuthSource(provider)}  [${formatMethods(provider)}]`
  })
  return `Providers:\n${lines.join('\n')}\n`
}

async function runProvidersList(args: readonly string[], dependencies: ProvidersCliDependencies) {
  const parsed = parseMcpCliArguments(args)
  const json = hasFlag(parsed, 'json')
  try {
    validateCommandCliOptions({
      surface: 'OpenWaggle providers',
      route: 'list',
      arguments: parsed,
      optionsByRoute: { list: LIST_OPTIONS },
      booleanOptions: LIST_BOOLEAN_OPTIONS,
      argumentsByRoute: { list: { minimum: ZERO_POSITIONALS, maximum: ZERO_POSITIONALS } },
    })
    const providers = await dependencies.runtime.listProviders()
    await dependencies.writeStdout(
      json
        ? sessionsCliResponseText('providers list', { providers }, true)
        : formatProviderList(providers),
    )
    return CLI_EXIT.SUCCESS
  } catch (error) {
    return cliExitCodeForKind(writeSessionsCliError(error, json, dependencies.writeStderr))
  }
}

async function runProvidersLogin(args: readonly string[], dependencies: ProvidersCliDependencies) {
  const parsed = parseMcpCliArguments(args)
  const json = hasFlag(parsed, 'json')
  try {
    validateCommandCliOptions({
      surface: 'OpenWaggle providers',
      route: 'login',
      arguments: parsed,
      optionsByRoute: { login: LOGIN_OPTIONS },
      booleanOptions: LOGIN_BOOLEAN_OPTIONS,
      argumentsByRoute: { login: { minimum: ZERO_POSITIONALS, maximum: SINGLE_POSITIONAL } },
    })
    const outcome = await loginProviderFlow(parsed, dependencies)
    if (!outcome) {
      if (!json) dependencies.writeStderr('Sign-in cancelled.\n')
      return INTERRUPTED_EXIT_CODE
    }
    await dependencies.writeStdout(
      json
        ? sessionsCliResponseText('providers login', outcome, true)
        : outcome.method === 'api-key'
          ? `Saved API key for ${outcome.provider}.\n`
          : `Signed in to ${outcome.provider}.\n`,
    )
    return CLI_EXIT.SUCCESS
  } catch (error) {
    return cliExitCodeForKind(writeSessionsCliError(error, json, dependencies.writeStderr))
  }
}

async function runProvidersLogout(args: readonly string[], dependencies: ProvidersCliDependencies) {
  const parsed = parseMcpCliArguments(args)
  const json = hasFlag(parsed, 'json')
  try {
    validateCommandCliOptions({
      surface: 'OpenWaggle providers',
      route: 'logout',
      arguments: parsed,
      optionsByRoute: { logout: LIST_OPTIONS },
      booleanOptions: LIST_BOOLEAN_OPTIONS,
      argumentsByRoute: {
        logout: { minimum: SINGLE_POSITIONAL, maximum: SINGLE_POSITIONAL },
      },
    })
    const providerId = parsed.positionals[0] ?? ''
    await dependencies.runtime.logout(providerId)
    await dependencies.writeStdout(
      json
        ? sessionsCliResponseText('providers logout', { provider: providerId }, true)
        : `Removed stored credentials for ${providerId}.\n`,
    )
    return CLI_EXIT.SUCCESS
  } catch (error) {
    return cliExitCodeForKind(writeSessionsCliError(error, json, dependencies.writeStderr))
  }
}

export async function runProvidersCli(
  args: readonly string[],
  dependencies: ProvidersCliDependencies = defaultProvidersCliDependencies(),
) {
  const [command, ...rest] = args
  if (command === undefined || command === 'help' || command === '-h' || command === '--help') {
    await dependencies.writeStdout(`${providersCliUsage()}\n`)
    return CLI_EXIT.SUCCESS
  }
  // A provider's sign-in goes through it (ADR 0107).
  await applyCommandNetworkProxy({ writeStderr: dependencies.writeStderr })
  if (command === 'list') return runProvidersList(rest, dependencies)
  if (command === 'login') return runProvidersLogin(rest, dependencies)
  if (command === 'logout') return runProvidersLogout(rest, dependencies)
  return cliExitCodeForKind(
    writeSessionsCliError(
      new CommandCliUsageError(
        `Unsupported OpenWaggle providers command: ${command}. Expected list, login, or logout.`,
      ),
      args.includes('--json'),
      dependencies.writeStderr,
    ),
  )
}
