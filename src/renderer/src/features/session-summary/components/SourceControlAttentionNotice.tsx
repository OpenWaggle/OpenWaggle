import { matchBy } from '@openwaggle/ts-match'
import {
  publicSourceControlProvider,
  type SourceControlAttention,
  type SourceControlProviderId,
} from '@shared/types/git'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { CircleAlert, ExternalLink } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { formatAlternatives, providerSiteLabel } from '../model/change-request-attention'
import {
  ChoiceButton,
  CliMissingBody,
  NoticeActions,
  type NoticeControls,
  NoticeTitle,
  SignInAction,
} from './SourceControlAttentionParts'
import {
  type SourceControlSessionTerminal,
  useRecheckOnWindowFocus,
  useSourceControlAttentionActions,
} from './use-source-control-attention-actions'

type Kind<K extends SourceControlAttention['kind']> = Extract<SourceControlAttention, { kind: K }>

const HOST_CHOICES = [
  ['github', 'GitHub'],
  ['gitlab', 'GitLab'],
  ['tanstack-source', 'TanStack Source'],
  ['unsupported', 'None of these'],
] as const

const DECLARATION_DECISIONS = [
  ['approved', 'Allow'],
  ['declined', 'Ignore'],
] as const

function providerName(provider: SourceControlProviderId) {
  return getChangeRequestTerminology(provider).providerName
}

function attentionProvider(attention: SourceControlAttention) {
  if (attention.kind === 'choose-provider') return null
  if (attention.kind === 'approve-declaration') return Object.values(attention.hosts)[0] ?? null
  return attention.provider
}

function declarationSummary(hosts: Kind<'approve-declaration'>['hosts']) {
  return Object.entries(hosts)
    .map(([host, provider]) => `${host} is ${providerName(provider)}`)
    .join(', ')
}

/** `A`, `A and B`, `A, B and C`. */
function listedNames(names: readonly string[]) {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
}

/** The token variables the Host holds that do not apply to this host, as a sentence. */
function unusedText(ignored: readonly string[], host: string) {
  if (ignored.length === 0) return ''
  return ` ${listedNames(ignored)} ${ignored.length === 1 ? 'does' : 'do'} not apply to ${host}.`
}

/**
 * Where the sign-in comes from. GitHub (ADR 0098): a saved token, then the Session Host's token
 * variables for the host, then gh, except checkout, which only gh does. TanStack Source (ADR
 * 0109): a saved token, then SRC_TOKEN on src's default host, then src; Git checks its branches
 * out. GitLab: only glab's stored sign-in.
 */
function TokenSourcesNote({ attention }: { readonly attention: Kind<'not-signed-in'> }) {
  const ignored = attention.ignoredTokenVariables
  if (attention.provider === 'github') {
    const unused = unusedText(ignored, attention.host)
    return (
      <p className="text-xs text-text-tertiary">
        To read, create and merge pull requests, OpenWaggle uses a token saved in Settings, then the
        Session Host's token variables, then {attention.cli}'s sign-in. Checking out a pull
        request's branch needs {attention.cli}'s sign-in.{unused}
      </p>
    )
  }
  if (attention.provider === 'tanstack-source') {
    return (
      <p className="text-xs text-text-tertiary">
        To read, create and merge pull requests, OpenWaggle uses a token saved in Settings, then
        SRC_TOKEN on {attention.cli}'s default host, then {attention.cli}'s sign-in.
        {unusedText(ignored, attention.host)}
      </p>
    )
  }
  if (ignored.length === 0) return null
  return (
    <p className="text-xs text-text-tertiary">
      OpenWaggle uses {attention.cli}'s stored sign-in, not {formatAlternatives(ignored)}.
    </p>
  )
}

function ChooseProviderBody({
  host,
  controls,
  onCancel,
}: {
  readonly host: string
  readonly controls: NoticeControls
  readonly onCancel?: () => void
}) {
  return (
    <>
      <NoticeTitle>Is {host} GitHub, GitLab or TanStack Source?</NoticeTitle>
      <NoticeActions>
        {HOST_CHOICES.map(([provider, label]) => (
          <ChoiceButton
            key={provider}
            label={label}
            controls={controls}
            request={{ kind: 'set-host-provider', host, provider }}
          />
        ))}
        {onCancel ? (
          <Button variant="ghost" size="xs" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </NoticeActions>
    </>
  )
}

function AttentionBody({
  attention,
  controls,
}: {
  readonly attention: SourceControlAttention
  readonly controls: NoticeControls
}) {
  return matchBy(attention, 'kind')
    .with('choose-provider', (current) => (
      <ChooseProviderBody host={current.host} controls={controls} />
    ))
    .with('approve-declaration', (current) => (
      <>
        <NoticeTitle>This project says {declarationSummary(current.hosts)}.</NoticeTitle>
        <NoticeActions>
          {DECLARATION_DECISIONS.map(([decision, label]) => (
            <ChoiceButton
              key={decision}
              label={label}
              controls={controls}
              request={{
                kind: 'decide-project-declaration',
                projectPath: current.projectPath,
                decision,
                hosts: current.hosts,
              }}
            />
          ))}
        </NoticeActions>
      </>
    ))
    .with('cli-missing', (current) => <CliMissingBody attention={current} controls={controls} />)
    .with('not-signed-in', (current) => (
      <>
        <NoticeTitle>Not signed in to {current.host}</NoticeTitle>
        <TokenSourcesNote attention={current} />
        <SignInAction
          label={`Sign in to ${current.host}`}
          attention={current}
          controls={controls}
        />
      </>
    ))
    .with('no-account-access', (current) => (
      <>
        <NoticeTitle>
          None of your {providerName(current.provider)} accounts can see {current.repository}
        </NoticeTitle>
        {current.accounts.length > 0 ? (
          <p className="text-xs text-text-secondary">
            Tried {formatAlternatives(current.accounts.map((login) => `@${login}`))}.
          </p>
        ) : null}
        <SignInAction
          label="Sign in with another account"
          attention={current}
          controls={controls}
        />
      </>
    ))
    .exhaustive()
}

function needsFocusRecheck(attention: SourceControlAttention) {
  return (
    attention.kind === 'cli-missing' ||
    attention.kind === 'not-signed-in' ||
    attention.kind === 'no-account-access'
  )
}

function statusText(controls: Pick<NoticeControls, 'checking' | 'signingIn'>) {
  if (controls.checking) return 'Checking…'
  if (controls.signingIn) return 'Finish signing in in the terminal.'
  return ''
}

function changeableProviderHost(attention: SourceControlAttention) {
  if (attention.kind !== 'not-signed-in' && attention.kind !== 'cli-missing') return null
  return publicSourceControlProvider(attention.host) === undefined ? attention.host : null
}

/**
 * Why change requests cannot load, the one fix, and the provider site as a way out. Shared by
 * the Session Summary's Change request row and the Change request inspector; `label` names the
 * landmark so each surface's notice is distinct.
 */
export function SourceControlAttentionNotice({
  label,
  attention,
  terminal,
  websiteUrl,
  onRecheck,
}: {
  readonly label: string
  readonly attention: SourceControlAttention
  readonly terminal: SourceControlSessionTerminal | null
  readonly websiteUrl: string | null
  readonly onRecheck: () => Promise<void> | void
}) {
  const regionRef = useRef<HTMLElement>(null)
  const [editingHost, setEditingHost] = useState<string | null>(null)
  const actions = useSourceControlAttentionActions({ terminal, onRecheck })
  const changeableHost = changeableProviderHost(attention)
  const choosingProvider = changeableHost !== null && editingHost === changeableHost
  const controls: NoticeControls = {
    ...actions,
    choose: (request) => {
      void actions.configure(request).then((saved) => {
        // The choice buttons go away once the answer lands; keep focus on the notice itself.
        if (saved) {
          setEditingHost(null)
          regionRef.current?.focus()
        }
      })
    },
  }
  useRecheckOnWindowFocus(needsFocusRecheck(attention), actions.recheck)
  const status = statusText(actions)
  const showWrongProvider = changeableHost !== null && !choosingProvider
  return (
    <section
      ref={regionRef}
      tabIndex={-1}
      aria-label={label}
      className="flex gap-2 rounded-md border border-border bg-bg-card px-2 py-2 focus:outline-none"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1.5">
        {choosingProvider ? (
          <ChooseProviderBody
            host={changeableHost}
            controls={controls}
            onCancel={() => {
              setEditingHost(null)
              regionRef.current?.focus()
            }}
          />
        ) : (
          <AttentionBody attention={attention} controls={controls} />
        )}
        {actions.error ? (
          <p role="alert" className="text-xs text-error-text">
            {actions.error}
          </p>
        ) : null}
        <output
          aria-live="polite"
          className={status ? 'block text-xs text-text-tertiary' : 'sr-only'}
        >
          {status}
        </output>
        {websiteUrl || showWrongProvider ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {websiteUrl ? (
              <Button
                variant="link"
                size="none"
                className="text-xs"
                rightIcon={<ExternalLink className="size-3" aria-hidden="true" />}
                onClick={() => actions.openWebsite(websiteUrl)}
              >
                {providerSiteLabel(attentionProvider(attention), websiteUrl, 'host')}
              </Button>
            ) : null}
            {showWrongProvider ? (
              <Button
                variant="link"
                size="none"
                className="text-xs"
                onClick={() => setEditingHost(changeableHost)}
              >
                Wrong provider?
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}
