import { platformPath } from '../../platform/platform-services'
import { match } from '@openwaggle/ts-match'
import type { SourceControlProviderId } from '@shared/types/change-request'
import { SOURCE_CONTROL_TOKEN_VARIABLES } from '@shared/types/source-control'
import { homeDirectory } from '../../adapters/platform/platform-info'
import { getSourceControlCliEnv, readEnvironmentVariables } from '../../env'

const CLI_CONFIG_VARIABLES = [
  'GH_CONFIG_DIR',
  'GLAB_CONFIG_DIR',
  'XDG_CONFIG_HOME',
  'APPDATA',
] as const

/**
 * Provider token variables that are set. OpenWaggle strips them from every gh, glab and src command
 * (ADR 0048); for GitHub's API it reads the ones that apply to the host (ADR 0098).
 */
export function ignoredSourceControlTokenVariables(provider: SourceControlProviderId) {
  const values = readEnvironmentVariables(SOURCE_CONTROL_TOKEN_VARIABLES[provider])
  return SOURCE_CONTROL_TOKEN_VARIABLES[provider].filter((name) => Boolean(values[name]))
}

/** gh reads `GH_TOKEN` for github.com and GitHub Enterprise Cloud (`*.ghe.com`) hosts. */
export function usesGithubDotComToken(host: string) {
  const key = host.toLowerCase()
  return key === 'github.com' || key.endsWith('.ghe.com')
}

/**
 * The source-control CLI environment authenticated as one exact Provider account, using a token
 * read from that CLI's own keyring for a host already validated against the Git remote.
 */
export function getSourceControlCliEnvForAccountToken(
  provider: SourceControlProviderId,
  host: string,
  token: string,
) {
  const env = getSourceControlCliEnv()
  const variable = match(provider)
    .with('gitlab', () => 'GITLAB_TOKEN')
    .with('github', () => (usesGithubDotComToken(host) ? 'GH_TOKEN' : 'GH_ENTERPRISE_TOKEN'))
    .with('tanstack-source', () => 'SRC_TOKEN')
    .exhaustive()
  env[variable] = token
  return env
}

/**
 * Directories the gh, glab and src CLIs read their host lists from, in precedence order. `src`
 * reads one folder only: `%APPDATA%\\src` on Windows, `$XDG_CONFIG_HOME/src` or `~/.config/src`
 * elsewhere.
 */
export function getSourceControlCliConfigDirectories(platform: NodeJS.Platform = process.platform) {
  const home = homeDirectory()
  const values = readEnvironmentVariables(CLI_CONFIG_VARIABLES)
  const xdg = values.XDG_CONFIG_HOME
  const appData = platform === 'win32' ? values.APPDATA : undefined
  const gh = values.GH_CONFIG_DIR
    ? [values.GH_CONFIG_DIR]
    : [
        ...(xdg ? [platformPath().join(xdg, 'gh')] : []),
        ...(appData ? [platformPath().join(appData, 'GitHub CLI')] : []),
        platformPath().join(home, '.config', 'gh'),
      ]
  const glab = values.GLAB_CONFIG_DIR
    ? [values.GLAB_CONFIG_DIR]
    : [
        ...(xdg ? [platformPath().join(xdg, 'glab-cli')] : []),
        ...(platform === 'darwin'
          ? [platformPath().join(home, 'Library', 'Application Support', 'glab-cli')]
          : []),
        ...(appData ? [platformPath().join(appData, 'glab-cli')] : []),
        platformPath().join(home, '.config', 'glab-cli'),
      ]
  const src = [
    platform === 'win32'
      ? platformPath().join(appData ?? platformPath().join(home, 'AppData', 'Roaming'), 'src')
      : platformPath().join(xdg ?? platformPath().join(home, '.config'), 'src'),
  ]
  return { gh, glab, src }
}
