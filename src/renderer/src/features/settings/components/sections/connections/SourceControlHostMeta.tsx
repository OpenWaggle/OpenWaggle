import { match } from '@openwaggle/ts-match'
import {
  type ProviderCredentialInUse,
  publicSourceControlProvider,
  type SourceControlHostEntry,
} from '@shared/types/git'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { Fragment, type ReactNode, useState } from 'react'
import { cn } from '@/shared/lib/cn'

/** How the provider was decided, in the user's words. */
function sourceParts(entry: SourceControlHostEntry) {
  if (entry.unsupported) {
    const publicProvider = publicSourceControlProvider(entry.host)
    if (publicProvider !== undefined) {
      const name = getChangeRequestTerminology(publicProvider).providerName
      const ignoredParts: readonly MetaPart[] = [
        { key: 'source', node: 'Ignored' },
        { key: 'public-host', node: `${name} public host` },
      ]
      return ignoredParts
    }
    const unsupportedParts: readonly MetaPart[] = [
      { key: 'source', node: 'Not GitHub, GitLab or TanStack Source' },
    ]
    return unsupportedParts
  }
  if (entry.source === null) {
    const unknownParts: readonly MetaPart[] = [{ key: 'source', node: 'Provider unknown' }]
    return unknownParts
  }
  const label = match(entry.source)
    .with('user-choice', () => 'Chosen by you')
    .with('project-declaration', () => 'Declared by the project')
    .with('public-host', () => 'Public host')
    .with('cli-sign-in', () => `From your ${entry.cli ?? 'CLI'} sign-in`)
    .with('git-credential-helper', () => 'From a git credential helper')
    .with('repository-path', () => 'From the repository path')
    .with('host-name', () => 'From the host name')
    .with('remote-refs', () => 'Detected from the remote')
    .exhaustive()
  const decidedParts: readonly MetaPart[] = [{ key: 'source', node: label }]
  return decidedParts
}

/** Characters of a login shown before it is cut; GitHub allows 39. */
const LOGIN_SHOWN_LENGTH = 24

/**
 * A login as the row writes it: `@login`, cut by length with the whole login in its title. A
 * width-truncated box would leave a gap after the ellipsis before the next separator.
 */
function Login({ login }: { readonly login: string }) {
  const long = login.length > LOGIN_SHOWN_LENGTH
  return (
    <span title={long ? `@${login}` : undefined}>
      @{long ? `${login.slice(0, LOGIN_SHOWN_LENGTH - 1)}…` : login}
    </span>
  )
}

function allLogins(entry: SourceControlHostEntry) {
  return entry.accounts.map((account) => `@${account.login}`).join(', ')
}

/**
 * The CLI's sign-in. `named` prefixes the CLI's name, for a row whose requests use a token
 * and whose CLI matters only for checking a request out and for signing in.
 */
function cliSignIn(entry: SourceControlHostEntry, named: boolean) {
  const cli = entry.cli
  if (cli === null) return null
  if (!entry.cliInstalled) return `${cli} not installed`
  const [first] = entry.accounts
  if (first === undefined) return named ? `${cli} not signed in` : 'Not signed in'
  if (entry.accounts.length > 1) {
    return (
      <span title={allLogins(entry)}>
        {String(entry.accounts.length)} {named ? `${cli} accounts` : 'accounts'}
      </span>
    )
  }
  return (
    <>
      {named ? `${cli} signed in as ` : 'Signed in as '}
      <Login login={first.login} />
    </>
  )
}

function savedOn(savedAt: number, thisYear: number) {
  const date = new Date(savedAt)
  const sameYear = date.getFullYear() === thisYear
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
}

interface MetaPart {
  readonly key: string
  readonly node: ReactNode
  /** A part that can be wider than a phone's row; the others stay on one line. */
  readonly wraps?: boolean
}

function tokenParts(inUse: ProviderCredentialInUse | null, savedAt: number, thisYear: number) {
  const title = `Saved ${new Date(savedAt).toLocaleString()}`
  const on = savedOn(savedAt, thisYear)
  const account = inUse?.source === 'settings' ? inUse.account : null
  if (account === null) {
    return [{ key: 'saved', node: <span title={title}>{`Token saved ${on}`}</span> }]
  }
  return [
    {
      key: 'token',
      node: (
        <>
          Token for <Login login={account} />
        </>
      ),
    },
    { key: 'saved', node: <span title={title}>{`saved ${on}`}</span> },
  ]
}

function environmentPart(variable: string, account: string | null) {
  const part: MetaPart = {
    key: 'environment',
    wraps: true,
    node: (
      <>
        <code className="text-text-secondary">{variable}</code>
        {account === null ? ' from the environment' : ' for '}
        {account === null ? null : <Login login={account} />}
      </>
    ),
  }
  return part
}

/**
 * What a GitHub or TanStack Source host's requests sign in with, once: the saved token, the token
 * variable, or the CLI. A row whose requests use a token also names the CLI's sign-in, which
 * checking out uses.
 */
function credentialParts(entry: SourceControlHostEntry, thisYear: number) {
  // A Host from before saved tokens leaves `credential` out altogether.
  const credential = entry.credential ?? null
  const cliPart = (named: boolean) => ({ key: 'cli', node: cliSignIn(entry, named) })
  if (credential === null) return [cliPart(false)]
  const { inUse, savedTokenAt } = credential
  if (savedTokenAt !== null) return [...tokenParts(inUse, savedTokenAt, thisYear), cliPart(true)]
  if (inUse?.source === 'environment') {
    return [environmentPart(inUse.variable, inUse.account), cliPart(true)]
  }
  return [cliPart(false)]
}

/**
 * The row's second line: how the provider was decided and what its requests sign in with, as
 * one run of parts. A non-breaking space keeps each separator on the line of the part before it,
 * and screen readers hear a comma instead of the dot.
 */
export function SourceControlHostMeta({
  entry,
  className,
}: {
  readonly entry: SourceControlHostEntry
  readonly className?: string
}) {
  // A date this year leaves the year out; the year is read once, not on every render.
  const [thisYear] = useState(() => new Date().getFullYear())
  const parts: MetaPart[] = [...sourceParts(entry), ...credentialParts(entry, thisYear)]
  const shown = parts.filter((part) => part.node !== null)
  return (
    <p className={cn('mt-0.5 text-xs leading-5 text-text-tertiary', className)}>
      {shown.map((part, index) => (
        <Fragment key={part.key}>
          {index > 0 ? (
            <>
              {'\u00a0'}
              <span aria-hidden="true">·</span>
              <span className="sr-only">,</span>{' '}
            </>
          ) : null}
          <span className={part.wraps === true ? undefined : 'whitespace-nowrap'}>{part.node}</span>
        </Fragment>
      ))}
    </p>
  )
}
