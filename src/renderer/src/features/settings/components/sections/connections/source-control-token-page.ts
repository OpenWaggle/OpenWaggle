import type { SourceControlProviderId } from '@shared/types/git'

/**
 * Where a person creates a token for a host, or null when OpenWaggle cannot be sure of the page.
 * github.com opens the new fine-grained token form. Another GitHub host opens its token list,
 * which every GitHub Enterprise Server version has, and a TanStack Source host its token page.
 * An SSH alias (no dot) or a host with a port (likely the SSH port) is not a web address, so it
 * gets no link. GitLab tokens are not saved in Settings.
 */
export function sourceControlTokenPage(provider: SourceControlProviderId, host: string) {
  if (provider === 'gitlab') return null
  if (host === 'github.com') return 'https://github.com/settings/personal-access-tokens/new'
  if (!host.includes('.') || host.includes(':')) return null
  return `https://${host}/settings/tokens`
}
