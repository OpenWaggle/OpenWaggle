import {
  type SourceControlAttention,
  type SourceControlCli,
  type SourceControlConfigureRequest,
  type SourceControlProviderId,
  sourceControlSignInCommand,
} from '@shared/types/git'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { useNavigate } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { sessionTerminalShell } from '@/shared/lib/terminal-shell'
import { Button } from '@/shared/ui/Button'
import { CopyableCommand } from '@/shared/ui/CopyableCommand'
import {
  SOURCE_CONTROL_CLI_INSTALL_GUIDES,
  sourceControlCliInstallCommand,
} from '../model/change-request-attention'
import type { SourceControlAttentionActions } from './use-source-control-attention-actions'

type Kind<K extends SourceControlAttention['kind']> = Extract<SourceControlAttention, { kind: K }>

export interface NoticeControls extends SourceControlAttentionActions {
  /** Saves a configuration change and, once saved, keeps focus inside the notice. */
  readonly choose: (request: SourceControlConfigureRequest) => void
}

export function NoticeActions({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-1.5">{children}</div>
}

export function NoticeTitle({ children }: { readonly children: ReactNode }) {
  return <p className="text-sm text-text-primary">{children}</p>
}

export function SignInAction({
  label,
  attention,
  controls,
}: {
  readonly label: string
  readonly attention: { readonly provider: SourceControlProviderId; readonly host: string }
  readonly controls: NoticeControls
}) {
  if (!controls.canSignIn) {
    return (
      <CopyableCommand
        command={sourceControlSignInCommand(
          attention.provider,
          attention.host,
          sessionTerminalShell(),
        )}
      />
    )
  }
  return (
    <NoticeActions>
      <Button
        variant="secondary"
        size="xs"
        aria-disabled={controls.signingIn ? true : undefined}
        className="aria-disabled:cursor-progress aria-disabled:opacity-60"
        onClick={() => controls.startSignIn(attention.provider, attention.host)}
      >
        {label}
      </Button>
    </NoticeActions>
  )
}

function InstallGuideButton({
  cli,
  controls,
}: {
  readonly cli: SourceControlCli
  readonly controls: NoticeControls
}) {
  return (
    <Button
      variant="link"
      size="none"
      className="text-xs"
      onClick={() => controls.openWebsite(SOURCE_CONTROL_CLI_INSTALL_GUIDES[cli])}
    >
      Install guide
    </Button>
  )
}

function InstallGuideAction({
  cli,
  controls,
}: {
  readonly cli: SourceControlCli
  readonly controls: NoticeControls
}) {
  return (
    <NoticeActions>
      <InstallGuideButton cli={cli} controls={controls} />
    </NoticeActions>
  )
}

/**
 * The way past a missing CLI that needs no install: a token saved in Settings, which GitHub and
 * TanStack Source read first (ADR 0098, ADR 0109). GitLab's only credential is glab's sign-in.
 */
function SaveTokenAction() {
  const navigate = useNavigate()
  return (
    <Button
      variant="link"
      size="none"
      className="text-xs"
      onClick={() => void navigate({ to: '/settings/$tab', params: { tab: 'connections' } })}
    >
      Save a token in Settings
    </Button>
  )
}

function InstallCommand({ cli }: { readonly cli: SourceControlCli }) {
  const command = sourceControlCliInstallCommand(cli)
  if (command !== null) return <CopyableCommand command={command} />
  return (
    <p className="text-xs text-text-tertiary">
      Install {cli} with your distribution's package manager.
    </p>
  )
}

/**
 * No saved token, no token variable and no CLI. TanStack Source needs src for nothing (its API,
 * checkout and push all take the saved token), so its notice leads with the token. GitHub's leads
 * with gh, which checking out a pull request still needs. GitLab has glab only.
 */
export function CliMissingBody({
  attention,
  controls,
}: {
  readonly attention: Kind<'cli-missing'>
  readonly controls: NoticeControls
}) {
  const plural = getChangeRequestTerminology(attention.provider).plural
  if (attention.provider === 'tanstack-source') {
    return (
      <>
        <NoticeTitle>Sign in to TanStack Source to see {plural}</NoticeTitle>
        <NoticeActions>
          <SaveTokenAction />
        </NoticeActions>
        <p className="text-xs text-text-tertiary">Or install {attention.cli}:</p>
        <InstallCommand cli={attention.cli} />
        <InstallGuideAction cli={attention.cli} controls={controls} />
      </>
    )
  }
  return (
    <>
      <NoticeTitle>
        Install {attention.cli} to see {plural}
      </NoticeTitle>
      <InstallCommand cli={attention.cli} />
      <NoticeActions>
        <InstallGuideButton cli={attention.cli} controls={controls} />
        {attention.provider === 'github' ? <SaveTokenAction /> : null}
      </NoticeActions>
    </>
  )
}

const HOST_CHOICES = [
  ['github', 'GitHub'],
  ['gitlab', 'GitLab'],
  ['tanstack-source', 'TanStack Source'],
  ['unsupported', 'None of these'],
] as const

export function ChoiceButton({
  label,
  controls,
  request,
}: {
  readonly label: string
  readonly controls: NoticeControls
  readonly request: SourceControlConfigureRequest
}) {
  return (
    <Button
      variant="secondary"
      size="xs"
      aria-disabled={controls.saving ? true : undefined}
      onClick={() => {
        if (!controls.saving) controls.choose(request)
      }}
    >
      {label}
    </Button>
  )
}

export function ChooseProviderBody({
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
