import { CliError } from '../../cli-error'
import { CommandCliUsageError } from '../../command-cli-option-contract'
import { hasFlag, option, type ParsedArguments } from '../../mcp-cli-arguments'
import {
  askSecretLine,
  type LineAnswer,
  type OpenedTerminal,
  openLinePrompt,
} from '../terminal-io/terminal-io'
import type { ProviderCliInfo, ProviderCliRuntime } from '../pi/pi-provider-cli'

export interface ProvidersCliDependencies {
  readonly runtime: ProviderCliRuntime
  readonly writeStdout: (text: string) => Promise<void>
  readonly writeStderr: (text: string) => void
  readonly openTerminal: () => OpenedTerminal | null
  readonly readStdin: () => Promise<string>
}

export class LoginCancelledError extends Error {
  constructor() {
    super('Sign-in cancelled.')
    this.name = 'LoginCancelledError'
  }
}

export function formatAuthSource(provider: ProviderCliInfo) {
  if (!provider.configured) return 'not configured'
  if (provider.source === 'oauth') return 'connected (OAuth)'
  if (provider.source === 'api-key') return 'configured (API key)'
  return 'configured (environment)'
}

export function formatMethods(provider: ProviderCliInfo) {
  const methods: string[] = []
  if (provider.supportsOAuth) methods.push('OAuth')
  if (provider.supportsApiKey) methods.push('API key')
  return methods.join(', ') || 'none'
}

function answerTextOrThrow(answer: LineAnswer) {
  if (answer.kind !== 'line') throw new LoginCancelledError()
  return answer.text
}

async function askOneLine(terminal: OpenedTerminal, question: string, signal?: AbortSignal) {
  const prompt = openLinePrompt(terminal)
  try {
    return answerTextOrThrow(await prompt.askLine(question, signal))
  } finally {
    prompt.close()
  }
}

async function pickProviderInteractively(
  providers: readonly ProviderCliInfo[],
  terminal: OpenedTerminal,
  write: (text: string) => void,
) {
  const signable = providers.filter((provider) => provider.supportsOAuth || provider.supportsApiKey)
  if (signable.length === 0) {
    throw new CliError('not_found', 'No providers support CLI sign-in.')
  }
  write('Choose a provider to sign in to:\n')
  for (const [index, provider] of signable.entries()) {
    const marker = provider.configured ? ` (${formatAuthSource(provider)})` : ''
    write(
      `  ${String(index + 1)}. ${provider.id} - ${provider.name} [${formatMethods(provider)}]${marker}\n`,
    )
  }
  const signableById = new Map(signable.map((provider) => [provider.id.toLowerCase(), provider]))
  while (true) {
    const raw = (await askOneLine(terminal, 'Provider number or ID (blank to cancel): ')).trim()
    if (!raw) throw new LoginCancelledError()
    const index = Number(raw)
    const byIndex = Number.isInteger(index) ? signable[index - 1] : undefined
    if (byIndex) return byIndex
    const byId = signableById.get(raw.toLowerCase())
    if (byId) return byId
    write(
      `Unknown choice '${raw}'. Enter a number from 1 to ${String(signable.length)} or a provider ID.\n`,
    )
  }
}

function parseExplicitMethod(parsed: ParsedArguments) {
  const apiKeyFlag = hasFlag(parsed, 'api-key') || hasFlag(parsed, 'api-key-stdin')
  const rawMethod = option(parsed, 'method')?.trim().toLowerCase()
  if (rawMethod !== undefined && rawMethod !== 'oauth' && rawMethod !== 'api-key') {
    throw new CommandCliUsageError(
      `Unsupported --method '${rawMethod}'. Expected 'oauth' or 'api-key'.`,
    )
  }
  if (apiKeyFlag && rawMethod === 'oauth') {
    throw new CommandCliUsageError(
      'Choose either --api-key/--api-key-stdin or --method oauth, not both.',
    )
  }
  return apiKeyFlag ? ('api-key' as const) : rawMethod
}

function assertMethodSupported(provider: ProviderCliInfo, method: 'oauth' | 'api-key') {
  if (method === 'api-key' && !provider.supportsApiKey) {
    throw new CommandCliUsageError(`Provider '${provider.id}' does not accept an API key.`)
  }
  if (method === 'oauth' && !provider.supportsOAuth) {
    throw new CommandCliUsageError(`Provider '${provider.id}' does not support OAuth sign-in.`)
  }
  return method
}

async function resolveLoginMethod(
  provider: ProviderCliInfo,
  parsed: ParsedArguments,
  terminal: OpenedTerminal | null,
  write: (text: string) => void,
) {
  const explicit = parseExplicitMethod(parsed)
  if (explicit !== undefined) return assertMethodSupported(provider, explicit)
  if (provider.supportsOAuth && !provider.supportsApiKey) return 'oauth' as const
  if (provider.supportsApiKey && !provider.supportsOAuth) return 'api-key' as const
  if (!provider.supportsOAuth && !provider.supportsApiKey) {
    throw new CommandCliUsageError(`Provider '${provider.id}' does not support CLI sign-in.`)
  }
  if (!terminal) {
    throw new CommandCliUsageError(
      `Provider '${provider.id}' supports both OAuth and API key sign-in. Pass --method oauth or --api-key-stdin when running without a terminal.`,
    )
  }
  write(`Sign in to ${provider.name} with:\n  1. Browser / OAuth\n  2. API key\n`)
  while (true) {
    const choice = (await askOneLine(terminal, 'Choose [1/2]: ')).trim().toLowerCase()
    if (choice === '1' || choice === 'oauth') return 'oauth' as const
    if (choice === '2' || choice === 'api-key' || choice === 'key') return 'api-key' as const
    write("Enter '1' for OAuth or '2' for API key.\n")
  }
}

async function runApiKeyLogin(
  provider: ProviderCliInfo,
  fromStdin: boolean,
  terminal: OpenedTerminal | null,
  dependencies: ProvidersCliDependencies,
) {
  let key: string
  if (fromStdin) {
    key = (await dependencies.readStdin()).trim()
  } else {
    if (!terminal) {
      throw new CommandCliUsageError(
        'No interactive terminal is available. Pass --api-key-stdin to read the key from stdin.',
      )
    }
    const answer = await askSecretLine(terminal, `Enter API key for ${provider.name}: `)
    key = answerTextOrThrow(answer).trim()
  }
  if (!key) throw new CommandCliUsageError('API key must not be empty.')
  await dependencies.runtime.loginApiKey(provider.id, key)
}

async function runOAuthLogin(
  provider: ProviderCliInfo,
  terminal: OpenedTerminal | null,
  write: (text: string) => void,
  runtime: ProviderCliRuntime,
) {
  const controller = new AbortController()
  await runtime.loginOAuth(
    provider.id,
    {
      onAuthUrl: (url, instructions) => {
        write(`\nOpen this URL in a browser on any device:\n  ${url}\n`)
        if (instructions) write(`${instructions}\n`)
      },
      onDeviceCode: ({ verificationUri, userCode }) => {
        write(`\nOpen this URL in a browser on any device:\n  ${verificationUri}\n`)
        write(`Enter code: ${userCode}\n`)
      },
      onInfo: (message) => {
        write(`${message}\n`)
      },
      onSelect: async ({ message, options }) => {
        if (!terminal) {
          throw new CliError('usage', 'This sign-in flow requires an interactive terminal.')
        }
        write(`\n${message}\n`)
        for (const [index, entry] of options.entries()) {
          write(`  ${String(index + 1)}. ${entry.label}\n`)
        }
        const optionById = new Map(options.map((entry) => [entry.id, entry]))
        while (true) {
          const raw = (await askOneLine(terminal, 'Choice: ', controller.signal)).trim()
          const index = Number(raw)
          const byIndex = Number.isInteger(index) ? options[index - 1] : undefined
          if (byIndex) return byIndex.id
          const byId = optionById.get(raw)
          if (byId) return byId.id
          write(`Enter a number from 1 to ${String(options.length)}.\n`)
        }
      },
      onPrompt: async (prompt, signal) => {
        if (!terminal) {
          throw new CliError('usage', 'This sign-in flow requires an interactive terminal.')
        }
        const combinedSignal = signal
          ? AbortSignal.any([controller.signal, signal])
          : controller.signal
        const label = prompt.placeholder
          ? `${prompt.message} (${prompt.placeholder}): `
          : `${prompt.message}: `
        while (true) {
          const text = prompt.secret
            ? answerTextOrThrow(await askSecretLine(terminal, label, combinedSignal))
            : await askOneLine(terminal, label, combinedSignal)
          const trimmed = text.trim()
          if (trimmed || prompt.allowEmpty) return trimmed
          write('A value is required.\n')
        }
      },
    },
    controller.signal,
  )
}

/**
 * Interactive provider sign-in shared by `openwaggle providers login` and `openwaggle setup`.
 * Returns the provider id signed in to, or `null` if cancelled.
 */
export async function loginProviderFlow(
  parsed: ParsedArguments,
  dependencies: ProvidersCliDependencies,
) {
  const providers = await dependencies.runtime.listProviders()
  const requestedId = parsed.positionals[0]?.trim()
  const fromStdin = hasFlag(parsed, 'api-key-stdin')
  const terminal = fromStdin ? null : dependencies.openTerminal()
  const write = (text: string) => {
    if (terminal) terminal.output.write(text)
    else dependencies.writeStderr(text)
  }
  try {
    let provider: ProviderCliInfo | undefined
    if (requestedId) {
      provider = providers.find((entry) => entry.id.toLowerCase() === requestedId.toLowerCase())
      if (!provider) {
        throw new CliError(
          'not_found',
          `Unknown provider '${requestedId}'. Run 'openwaggle providers list' to see available providers.`,
        )
      }
    } else {
      if (!terminal) {
        throw new CommandCliUsageError(
          'Specify a provider ID (for example: openwaggle providers login anthropic) when running without a terminal.',
        )
      }
      provider = await pickProviderInteractively(providers, terminal, write)
    }
    const method = await resolveLoginMethod(provider, parsed, terminal, write)
    if (method === 'api-key') {
      await runApiKeyLogin(provider, fromStdin, terminal, dependencies)
      return { provider: provider.id, method } as const
    }
    await runOAuthLogin(provider, terminal, write, dependencies.runtime)
    return { provider: provider.id, method } as const
  } catch (error) {
    if (error instanceof LoginCancelledError) return null
    throw error
  } finally {
    terminal?.close()
  }
}
