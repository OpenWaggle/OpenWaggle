import type { CliShimStatus } from '@shared/types/cli-shim'
import { appLifecycle } from '../desktop-shell/app-lifecycle'
import { appPaths } from '../desktop-shell/app-paths'
import { env, getCurrentProcessPath } from '../env'
import { runManagedShimMutation } from './cli-shim-bound-mutation'
import { commandLinksToApp, readCommand } from './cli-shim-command-file'
import {
  LEGACY_MANAGED_CLI_SHIM_MARKER,
  MANAGED_CLI_SHIM_MARKER,
  managedCliShimContent,
} from './cli-shim-content'
import { platformPath } from '../platform/platform-services'
import { homeDirectory, pathListDelimiter } from '../adapters/platform/platform-info'

export interface CliShimServiceInput {
  readonly platform: NodeJS.Platform
  readonly homeDirectory: string
  readonly executablePath: string
  readonly appPath?: string
  readonly environmentPath?: string | (() => string | undefined)
  /** Running legacy quick-install AppImage that occupies the managed command path. */
  readonly legacyLinuxAppImagePath?: string
  /** Test-only interleaving point after update admission and before replacement. */
  readonly beforeManagedReplacement?: () => Promise<void>
  /** Test-only interleaving point after helper revalidation and before mutation. */
  readonly beforeManagedCommit?: () => Promise<void>
  /** Test-only interleaving point after target displacement and before installation. */
  readonly afterManagedDisplacement?: () => Promise<void>
  /** Test-only interleaving point before the helper pins the command directory. */
  readonly beforeManagedSpawn?: (input: {
    readonly directory: string
    readonly pendingName: string
  }) => Promise<void>
}

const LEGACY_LINUX_LAYOUT_ERROR =
  'Re-run the OpenWaggle installer and restart the app to migrate the legacy Linux AppImage layout safely.'

export function resolveCliShimExecutablePath(input: {
  readonly platform: NodeJS.Platform
  readonly executablePath: string
  readonly isPackaged: boolean
  readonly appImagePath?: string
}) {
  const path = platformPath()
  if (
    input.platform === 'linux' &&
    input.isPackaged &&
    input.appImagePath &&
    path.isAbsolute(input.appImagePath)
  ) {
    return input.appImagePath
  }
  return input.executablePath
}

function commandDirectoryIsOnPath(input: CliShimServiceInput, commandPath: string) {
  const path = platformPath()
  const commandDirectory = path.resolve(path.dirname(commandPath))
  const environmentPath =
    typeof input.environmentPath === 'function' ? input.environmentPath() : input.environmentPath
  return (environmentPath ?? '')
    .split(pathListDelimiter())
    .filter(Boolean)
    .some((entry) => path.resolve(entry) === commandDirectory)
}

function commandPath(input: CliShimServiceInput) {
  const path = platformPath()
  return path.join(input.homeDirectory, '.local', 'bin', 'openwaggle')
}

function usesLegacyLinuxRuntime(input: CliShimServiceInput, target: string) {
  return input.platform === 'linux' && input.legacyLinuxAppImagePath === target
}

function isManagedShim(content: string) {
  return (
    content.startsWith(`#!/bin/sh\n${MANAGED_CLI_SHIM_MARKER}\n`) ||
    content.startsWith(`#!/bin/sh\n${LEGACY_MANAGED_CLI_SHIM_MARKER}\n`)
  )
}

async function legacyMacCliLinkStatus(input: CliShimServiceInput, target: string, onPath: boolean) {
  if (input.platform !== 'darwin') return null
  if (!(await commandLinksToApp(target, input.executablePath))) return null
  return {
    management: 'installer',
    state: 'installed',
    commandPath: target,
    onPath,
    detail: 'Existing OpenWaggle app link. Re-run the app installer if the app moves.',
  } satisfies CliShimStatus
}

function unsupportedStatus(input: CliShimServiceInput) {
  if (input.platform === 'win32') {
    return {
      management: 'installer',
      state: 'installed',
      commandPath: null,
      onPath: true,
      detail: 'The Windows installer manages the openwaggle command.',
    } satisfies CliShimStatus
  }
  if (input.platform === 'darwin' || input.platform === 'linux') return null
  const status: CliShimStatus = {
    management: 'unsupported',
    state: 'unavailable',
    commandPath: null,
    onPath: false,
    detail: `CLI installation is not supported on ${input.platform}.`,
  }
  return status
}

function legacyLinuxRuntimeStatus(target: string, onPath: boolean) {
  return {
    management: 'user-shim',
    state: 'outdated',
    commandPath: target,
    onPath,
    detail: LEGACY_LINUX_LAYOUT_ERROR,
  } satisfies CliShimStatus
}

export function createCliShimService(input: CliShimServiceInput) {
  const target = commandPath(input)
  const expectedContent = managedCliShimContent(input)

  async function status() {
    const unsupported = unsupportedStatus(input)
    if (unsupported) return unsupported
    const onPath = commandDirectoryIsOnPath(input, target)
    if (usesLegacyLinuxRuntime(input, target)) return legacyLinuxRuntimeStatus(target, onPath)
    const legacyMacLink = await legacyMacCliLinkStatus(input, target, onPath)
    if (legacyMacLink) return legacyMacLink
    const current = await readCommand(target)
    if (current.kind === 'missing') {
      return {
        management: 'user-shim',
        state: 'not-installed',
        commandPath: target,
        onPath,
      } satisfies CliShimStatus
    }
    if (current.kind === 'conflict' || !isManagedShim(current.content)) {
      return {
        management: 'user-shim',
        state: 'conflict',
        commandPath: target,
        onPath,
        detail: 'Another file already uses this path. OpenWaggle will not replace it.',
      } satisfies CliShimStatus
    }
    return {
      management: 'user-shim',
      state: current.content === expectedContent ? 'installed' : 'outdated',
      commandPath: target,
      onPath,
    } satisfies CliShimStatus
  }

  async function install() {
    const before = await status()
    if (before.management !== 'user-shim' || before.state === 'unavailable') {
      return {
        ok: false,
        error: before.detail ?? 'CLI installation is unavailable.',
        status: before,
      }
    }
    if (before.state === 'conflict') {
      return {
        ok: false,
        error: before.detail ?? 'The CLI path is already occupied.',
        status: before,
      }
    }
    if (before.state === 'installed') return { ok: true, status: before } as const
    if (usesLegacyLinuxRuntime(input, target)) {
      return { ok: false, error: LEGACY_LINUX_LAYOUT_ERROR, status: before }
    }
    try {
      if (before.state === 'not-installed') {
        await runManagedShimMutation({ service: input, target, expectedContent, mode: 'create' })
      } else {
        const current = await readCommand(target)
        if (current.kind !== 'file' || !isManagedShim(current.content)) {
          throw new Error('The CLI path changed before update; OpenWaggle did not replace it.')
        }
        await runManagedShimMutation({
          service: input,
          target,
          expectedContent,
          expectedTarget: current,
          mode: 'replace',
        })
      }
    } catch (error) {
      const current = await status()
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        status: current,
      }
    }
    return { ok: true, status: await status() } as const
  }

  async function remove() {
    const before = await status()
    if (before.management !== 'user-shim' || before.state === 'unavailable') {
      return { ok: false, error: before.detail ?? 'CLI removal is unavailable.', status: before }
    }
    if (before.state === 'not-installed') return { ok: true, status: before } as const
    if (before.state === 'conflict') {
      return {
        ok: false,
        error: before.detail ?? 'The CLI path is not managed by OpenWaggle.',
        status: before,
      }
    }
    const current = await readCommand(target)
    if (current.kind !== 'file' || !isManagedShim(current.content)) {
      return {
        ok: false,
        error: 'The CLI path changed before removal; OpenWaggle did not delete it.',
        status: await status(),
      }
    }
    try {
      await runManagedShimMutation({
        service: input,
        target,
        expectedTarget: current,
        mode: 'remove',
      })
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        status: await status(),
      }
    }
    return { ok: true, status: await status() } as const
  }

  return { status, install, remove }
}

export function createAppCliShimService() {
  const path = platformPath()
  const home = homeDirectory()
  const command = path.join(home, '.local', 'bin', 'openwaggle')
  const appImagePath = resolveCliShimExecutablePath({
    platform: process.platform,
    executablePath: process.execPath,
    isPackaged: appLifecycle.isPackaged(),
    ...(env.APPIMAGE ? { appImagePath: env.APPIMAGE } : {}),
  })
  const legacyLinuxAppImage =
    process.platform === 'linux' &&
    appLifecycle.isPackaged() &&
    path.resolve(appImagePath) === command
  return createCliShimService({
    platform: process.platform,
    homeDirectory: home,
    executablePath: appImagePath,
    ...(legacyLinuxAppImage ? { legacyLinuxAppImagePath: command } : {}),
    ...(appLifecycle.isPackaged() ? {} : { appPath: appPaths.appRoot() }),
    environmentPath: getCurrentProcessPath,
  })
}

/** Keep the bundled CLI current without replacing an unrelated command at the user path. */
export async function ensureCliShimInstalled(
  service: Pick<
    ReturnType<typeof createCliShimService>,
    'status' | 'install'
  > = createAppCliShimService(),
) {
  const current = await service.status()
  if (current.management === 'installer') return { ok: true, status: current } as const
  return service.install()
}
