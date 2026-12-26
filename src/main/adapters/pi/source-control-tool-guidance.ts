import { matchBy } from '@openwaggle/ts-match'
import type { SourceControlProviderId } from '@shared/types/change-request'
import {
  type SourceControlAttention,
  sourceControlSignInCommand,
} from '@shared/types/source-control'

/**
 * Where OpenWaggle finds a token for a provider that takes one (ADR 0098, ADR 0109): a token saved
 * in Settings, then the Host's token variables, then the CLI's sign-in. GitLab takes glab's alone.
 */
const TOKEN_ORDER: Partial<Record<SourceControlProviderId, (host: string) => string>> = {
  github: (host) =>
    `To read, create and merge pull requests, OpenWaggle uses a token saved in Settings > Connections > Source control, then the Session Host's token variables for ${host}, then the gh sign-in; the user may save a token there instead. Checking out a pull request's branch always needs the gh sign-in.`,
  'tanstack-source': () =>
    'To read, create and merge pull requests, OpenWaggle uses a token saved in Settings > Connections > Source control, then SRC_TOKEN for the default TanStack Source host, then the src sign-in; the user may save a token there instead.',
}

/** What the agent should do, or tell the user to do, about an attention item. */
export function attentionNextStep(attention: SourceControlAttention | null) {
  if (!attention) return null
  return matchBy(attention, 'kind')
    .with(
      'choose-provider',
      ({ host }) =>
        `Ask the user whether ${host} runs GitHub, GitLab or TanStack Source, then call configure with change "set-host-provider" (or "declare-project-host" to share it with the project). Use provider "unsupported" if it is neither.`,
    )
    .with(
      'approve-declaration',
      () =>
        'The project settings file declares source control hosts the user has not approved. Ask the user to approve them in the Session Summary.',
    )
    .with(
      'cli-missing',
      ({ cli, host }) =>
        `The ${cli} CLI is not installed; OpenWaggle needs it for ${host}. Ask the user to install it.`,
    )
    .with('not-signed-in', ({ provider, host, ignoredTokenVariables }) => {
      const steps = `The user must sign in to ${host}: use "Sign in" in the Session Summary, or run \`${sourceControlSignInCommand(provider, host)}\` in a terminal. Do not run the login yourself.`
      const order = TOKEN_ORDER[provider]?.(host)
      if (order !== undefined) {
        return ignoredTokenVariables.length > 0
          ? `${steps} ${order} ${ignoredTokenVariables.join(', ')} ${ignoredTokenVariables.length === 1 ? 'does' : 'do'} not apply to ${host}.`
          : `${steps} ${order}`
      }
      return ignoredTokenVariables.length > 0
        ? `${steps} OpenWaggle ignores the token environment variables ${ignoredTokenVariables.join(', ')}; the CLI must hold the sign-in.`
        : steps
    })
    .with(
      'no-account-access',
      ({ host, repository, accounts }) =>
        `None of the signed-in ${host} accounts (${accounts.join(', ') || 'none'}) can see ${repository}. The user can sign in with another account, or choose one with configure change "set-repository-account".`,
    )
    .exhaustive()
}
