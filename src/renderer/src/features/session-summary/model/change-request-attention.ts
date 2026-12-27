import type { SourceControlCli, SourceControlProviderId, VcsStatus } from '@shared/types/git'
import {
  changeRequestSite,
  type SiteProviderOrigin,
} from '@shared/utils/source-control-presentation'

/** Install guides linked next to the copyable install command. */
export const SOURCE_CONTROL_CLI_INSTALL_GUIDES: Readonly<Record<SourceControlCli, string>> = {
  gh: 'https://github.com/cli/cli#installation',
  glab: 'https://gitlab.com/gitlab-org/cli#installation',
  src: 'https://source.tanstack.com/docs',
}

const WINGET_PACKAGES: Readonly<Record<Exclude<SourceControlCli, 'src'>, string>> = {
  gh: 'GitHub.cli',
  glab: 'GLab.GLab',
}

/** "A", "A or B", "A, B or C". */
export function formatAlternatives(values: readonly string[]) {
  if (values.length <= 1) return values[0] ?? ''
  return `${values.slice(0, -1).join(', ')} or ${values.at(-1) ?? ''}`
}

/**
 * What the user must fix before change requests work. The remote half wins because it is the
 * newer answer; an offline provider question is moot once the remote probe decided a provider.
 */
export function effectiveChangeRequestAttention(status: VcsStatus | null) {
  if (status === null) return null
  if (status.changeRequestAttention) return status.changeRequestAttention
  const local = status.sourceControlAttention
  if (local?.kind === 'choose-provider' && status.sourceControlProvider) return null
  return local ?? null
}

/**
 * The one-line install command for this platform, or null on Linux, where the package depends on
 * the distribution and the install guide is the better answer. TanStack Source's `src` comes
 * from its own install script on every platform.
 */
export function sourceControlCliInstallCommand(
  cli: SourceControlCli,
  userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
) {
  const windows = /Windows|Win32|Win64/iu.test(userAgent)
  if (cli === 'src') {
    return windows
      ? 'irm https://source.tanstack.com/install.ps1 | iex'
      : 'curl -fsSL https://source.tanstack.com/install | sh'
  }
  if (/Mac/iu.test(userAgent)) return `brew install ${cli}`
  if (windows) return `winget install --id ${WINGET_PACKAGES[cli]}`
  return null
}

/**
 * Label for opening a provider page: "Open on GitHub", "Open on GitLab", "Open on TanStack
 * Source", or "Open on <host>", named by `changeRequestSite` for a provider of `origin`.
 */
export function providerSiteLabel(
  provider: SourceControlProviderId | null,
  url: string,
  origin: SiteProviderOrigin,
) {
  return `Open on ${changeRequestSite(provider, url, origin) ?? 'provider'}`
}

/**
 * Lowercase host of a URL with its port when not the scheme's default (`git.corp.com:8443`), as a
 * remote's host is written; null when it is not a URL.
 */
export function urlHost(url: string) {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return null
  }
}
