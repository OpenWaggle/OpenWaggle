import type {
  ExtensionInstallResult,
  ExtensionInstallScope,
  ExtensionUninstallResult,
  ExtensionUpdateEntry,
  ExtensionUpdateResult,
  InstalledExtensionView,
} from '@shared/types/extension-install'
import type { HostUiExtensionInstallChannel } from '@shared/types/host-ui-revision-39'
import type { IpcInvokeArgs, IpcInvokeReturn } from '@shared/types/ipc'
import { match } from '@diegogbrisa/ts-match'
import { CLI_EXIT, CliError, cliExitCodeForKind } from './cli-error'
import { sessionsCliResponseText, writeSessionsCliError } from './sessions-cli-output'

/**
 * `openwaggle extensions install|list|update|remove`, like `pi install|list|update|remove`
 * (issue #671, ADR 0095). Every command runs in the Session Host through the extension install
 * Host UI channels, so the command line and the desktop app change the same folders the same way.
 * Installing turns the extension on with no question: the person installing it trusts it.
 */

export interface ExtensionsCliHost {
  readonly invoke: <C extends HostUiExtensionInstallChannel>(
    channel: C,
    ...args: IpcInvokeArgs<C>
  ) => Promise<IpcInvokeReturn<C>>
}

export interface ExtensionsCliContext {
  readonly host: ExtensionsCliHost
  readonly log: (text: string) => void
  readonly error: (text: string) => void
  readonly workingDirectory: string
}

const COMMANDS = ['install', 'list', 'update', 'remove'] as const
type ExtensionsCliCommand = (typeof COMMANDS)[number]

interface ExtensionsCliArguments {
  readonly command: ExtensionsCliCommand
  readonly positionals: readonly string[]
  readonly project: boolean
  readonly json: boolean
}

export function extensionsCliUsage() {
  return `OpenWaggle extensions

Usage:
  openwaggle extensions install <source> [--project] [--json]
  openwaggle extensions list [--project] [--json]
  openwaggle extensions update [<id>] [--project] [--json]
  openwaggle extensions remove <id> [--project] [--json]

Sources:
  npm:<name>[@version]           An npm package, such as npm:@scope/name@1.2.0
  git:<host>/<owner>/<repo>[@tag]
                                 A git repository, such as git:github.com/owner/repo@v1.0.0
  https://… or ssh://… [#ref]    A git URL, with an optional tag, branch or commit after #
  <path>.zip                     A zip file holding the extension
  <path>                         A folder, which runs from where it is (for development)

Options:
  --project, -l                  Install into, or act on, the open project that holds the
                                 current folder (.openwaggle/extensions/ at its root);
                                 without it, for every project
  --json                         Print the result as JSON

Installing an extension turns it on: it runs code on your computer with your permissions, at
your own risk. An exact npm version or a git tag stays pinned on update; any other source
moves to its latest. update with no <id> updates every extension installed from a source.
Removing a folder install only unlinks it; the folder stays.
`
}

function usageError(message: string) {
  return new CliError('usage', `${message}\nRun "openwaggle extensions --help" for usage.`)
}

function isCommand(value: string | undefined): value is ExtensionsCliCommand {
  return COMMANDS.some((command) => command === value)
}

const POSITIONAL_COUNTS: Readonly<
  Record<
    ExtensionsCliCommand,
    { readonly min: number; readonly max: number; readonly shape: string }
  >
> = {
  install: { min: 1, max: 1, shape: 'install <source>' },
  list: { min: 0, max: 0, shape: 'list' },
  update: { min: 0, max: 1, shape: 'update [<id>]' },
  remove: { min: 1, max: 1, shape: 'remove <id>' },
}

const KNOWN_OPTIONS = new Set(['--project', '-l', '--json'])

export function parseExtensionsCliArguments(args: readonly string[]) {
  const [command, ...rest] = args
  if (!isCommand(command)) {
    throw usageError(
      command === undefined
        ? 'Name a command: install, list, update or remove.'
        : `Unknown extensions command "${command}". Use install, list, update or remove.`,
    )
  }
  const options = rest.filter((argument) => argument.startsWith('-'))
  const unknown = options.find((option) => !KNOWN_OPTIONS.has(option))
  if (unknown !== undefined) throw usageError(`Unknown option ${unknown}.`)
  const positionals = rest.filter((argument) => !argument.startsWith('-'))
  const project = options.includes('--project') || options.includes('-l')
  const json = options.includes('--json')
  const counts = POSITIONAL_COUNTS[command]
  if (positionals.length < counts.min || positionals.length > counts.max) {
    throw usageError(`Usage: openwaggle extensions ${counts.shape} [--project] [--json]`)
  }
  const parsed: ExtensionsCliArguments = { command, positionals, project, json }
  return parsed
}

function scopeOf(input: ExtensionsCliArguments, context: ExtensionsCliContext) {
  const scope: ExtensionInstallScope = input.project
    ? { kind: 'project', projectPath: context.workingDirectory }
    : { kind: 'global' }
  return scope
}

function scopeLabel(scope: ExtensionInstallScope) {
  return scope.kind === 'global' ? 'global' : 'project'
}

function sourceLabel(extension: InstalledExtensionView) {
  const { source } = extension
  if (source === null) return 'placed by hand'
  const shown =
    source.kind === 'npm' || source.kind === 'git'
      ? source.source
      : `${source.kind} ${source.source}`
  return source.pinned ? `${shown} (pinned)` : shown
}

function installedText(result: ExtensionInstallResult) {
  const { extension } = result
  const version = extension.version ?? 'unknown version'
  const from = extension.source === null ? '' : ` from ${sourceLabel(extension)}`
  const action =
    result.replaced &&
    result.replacedVersion !== null &&
    result.replacedVersion !== extension.version
      ? `Replaced ${extension.id} ${result.replacedVersion} with ${version}`
      : `${result.replaced ? 'Reinstalled' : 'Installed'} ${extension.id} ${version}`
  const where = extension.source?.kind === 'folder' ? ', running from that folder' : ''
  return `${action} (${scopeLabel(extension.scope)})${from}${where}. It is on.`
}

function pad(values: readonly string[]) {
  const width = Math.max(...values.map((value) => value.length))
  return values.map((value) => value.padEnd(width))
}

function listText(scope: ExtensionInstallScope, extensions: readonly InstalledExtensionView[]) {
  if (extensions.length === 0) {
    return scope.kind === 'global'
      ? 'No extensions are installed for every project. Project extensions: openwaggle extensions list --project'
      : `No extensions are installed in ${scope.projectPath}.`
  }
  const ids = pad(extensions.map((extension) => extension.id))
  const versions = pad(extensions.map((extension) => extension.version ?? '-'))
  const states = pad(extensions.map((extension) => (extension.enabled ? 'on' : 'off')))
  const sources = pad(extensions.map(sourceLabel))
  return extensions
    .map((extension, index) =>
      [
        ids[index],
        versions[index],
        scopeLabel(extension.scope),
        states[index],
        sources[index],
        extension.repository ?? '-',
      ].join('  '),
    )
    .join('\n')
}

function updateLine(entry: ExtensionUpdateEntry) {
  return match(entry.status)
    .with(
      'updated',
      () => `${entry.id}: updated ${entry.fromVersion ?? '-'} -> ${entry.toVersion ?? '-'}`,
    )
    .with(
      'unchanged',
      () =>
        `${entry.id}: ${entry.toVersion ?? '-'}, already the latest from ${entry.source.source}`,
    )
    .with(
      'pinned',
      () => `${entry.id}: pinned to ${entry.source.source}; install another version to change it`,
    )
    .with('linked', () => `${entry.id}: runs from its folder ${entry.source.source}`)
    .with('failed', () => `${entry.id}: failed: ${entry.message ?? 'unknown error'}`)
    .exhaustive()
}

function updateText(result: ExtensionUpdateResult) {
  if (result.extensions.length === 0) {
    return 'No extension here was installed from a source, so there is nothing to update.'
  }
  return result.extensions.map(updateLine).join('\n')
}

function removedText(result: ExtensionUninstallResult) {
  return result.removal === 'unlinked'
    ? `Unlinked ${result.id} (${scopeLabel(result.scope)}); its folder ${result.packagePath} stays.`
    : `Removed ${result.id} (${scopeLabel(result.scope)}).`
}

async function requireInstalled(
  context: ExtensionsCliContext,
  scope: ExtensionInstallScope,
  extensionId: string,
) {
  const listed = await context.host.invoke('extensions:list-installed', { scope })
  const extension = listed.extensions.find((candidate) => candidate.id === extensionId)
  if (extension === undefined) {
    const where = scope.kind === 'global' ? 'for every project' : `in ${scope.projectPath}`
    const hint = scope.kind === 'global' ? ' Project extensions take --project.' : ''
    throw new CliError('not_found', `No extension ${extensionId} is installed ${where}.${hint}`)
  }
  return extension
}

interface CommandInput {
  readonly parsed: ExtensionsCliArguments
  readonly context: ExtensionsCliContext
  readonly scope: ExtensionInstallScope
  readonly target: string | undefined
}

function respond(input: CommandInput, value: unknown, text: string) {
  input.context.log(
    input.parsed.json
      ? sessionsCliResponseText(`extensions ${input.parsed.command}`, value, true).trimEnd()
      : text,
  )
}

async function installCommand(input: CommandInput) {
  const result = await input.context.host.invoke('extensions:install', {
    source: input.target ?? '',
    scope: input.scope,
    workingDirectory: input.context.workingDirectory,
  })
  respond(input, result, installedText(result))
  return CLI_EXIT.SUCCESS
}

async function listCommand(input: CommandInput) {
  const result = await input.context.host.invoke('extensions:list-installed', {
    scope: input.scope,
  })
  respond(input, result, listText(input.scope, result.extensions))
  return CLI_EXIT.SUCCESS
}

async function updateCommand(input: CommandInput) {
  const { target, scope, context } = input
  if (target !== undefined) {
    const extension = await requireInstalled(context, scope, target)
    if (extension.source === null) {
      throw new CliError(
        'conflict',
        `${target} was placed in the extension folder by hand, so there is no source to update it from.`,
      )
    }
  }
  const result = await context.host.invoke('extensions:update', {
    scope,
    ...(target === undefined ? {} : { extensionId: target }),
  })
  respond(input, result, updateText(result))
  return result.extensions.some((entry) => entry.status === 'failed')
    ? CLI_EXIT.FAILURE
    : CLI_EXIT.SUCCESS
}

async function removeCommand(input: CommandInput) {
  const extensionId = input.target ?? ''
  await requireInstalled(input.context, input.scope, extensionId)
  const result = await input.context.host.invoke('extensions:uninstall', {
    scope: input.scope,
    extensionId,
  })
  respond(input, result, removedText(result))
  return CLI_EXIT.SUCCESS
}

function runCommand(parsed: ExtensionsCliArguments, context: ExtensionsCliContext) {
  const input: CommandInput = {
    parsed,
    context,
    scope: scopeOf(parsed, context),
    target: parsed.positionals[0],
  }
  return match(parsed.command)
    .with('install', () => installCommand(input))
    .with('list', () => listCommand(input))
    .with('update', () => updateCommand(input))
    .with('remove', () => removeCommand(input))
    .exhaustive()
}

function isHelp(args: readonly string[]) {
  const [first] = args
  return first === undefined || first === 'help' || args.includes('--help') || args.includes('-h')
}

export async function runExtensionsCli(args: readonly string[], context: ExtensionsCliContext) {
  if (isHelp(args)) {
    context.log(extensionsCliUsage().trimEnd())
    return CLI_EXIT.SUCCESS
  }
  try {
    return await runCommand(parseExtensionsCliArguments(args), context)
  } catch (error) {
    const kind = writeSessionsCliError(error, args.includes('--json'), (text) =>
      context.error(text.trimEnd()),
    )
    return cliExitCodeForKind(kind)
  }
}
