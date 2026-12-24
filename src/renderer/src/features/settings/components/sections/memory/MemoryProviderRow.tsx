import type { MemoryProviderView } from '@shared/types/memory-providers'
import { Blocks, Hexagon, Settings2 } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { MemoryBadge } from './MemoryBadge'
import { MemoryProviderSettings } from './MemoryProviderSettings'
import {
  COMB_PROVIDER_KEY,
  type MemoryBadgeTone,
  providerStatusBadge,
  scopesLabel,
  storageLabel,
} from './memory-providers-format'

const DESTINATION_LOCK =
  'New notes are saved here. Choose another place to save before turning it off.'

const MESSAGE_CLASS: Readonly<Record<MemoryBadgeTone, string>> = {
  neutral: 'text-xs text-text-tertiary',
  good: 'text-xs text-text-tertiary',
  warning: 'text-xs text-warning',
  error: 'text-xs text-error-text',
}

/** Where the provider comes from: OpenWaggle, or the extension that registers it, by name. */
function originLabel(provider: MemoryProviderView) {
  if (provider.key === COMB_PROVIDER_KEY) return 'Built in'
  return provider.extensionName === undefined
    ? 'Extension'
    : `Extension by ${provider.extensionName}`
}

/** The switch's name, with the extension's, so two providers of one name are told apart. */
function switchLabel(provider: MemoryProviderView) {
  return provider.extensionName === undefined
    ? provider.name
    : `${provider.name}, extension by ${provider.extensionName}`
}

function ProviderBadges({ provider }: { readonly provider: MemoryProviderView }) {
  const status = providerStatusBadge(provider.status)
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-sm font-medium text-text-primary">{provider.name}</span>
      <MemoryBadge>{originLabel(provider)}</MemoryBadge>
      {provider.enabled && provider.isDestination ? (
        <MemoryBadge tone="accent">Saves new notes</MemoryBadge>
      ) : null}
      <MemoryBadge>{storageLabel(provider)}</MemoryBadge>
      <MemoryBadge>{scopesLabel(provider)}</MemoryBadge>
      {provider.readOnly ? <MemoryBadge>Read-only</MemoryBadge> : null}
      <MemoryBadge tone={status.tone}>{status.label}</MemoryBadge>
    </div>
  )
}

/** The setup shown while the provider is on: Comb's folder, or the extension's own section. */
function ProviderSetup(props: {
  readonly provider: MemoryProviderView
  readonly combSetup: ReactNode
}) {
  const { provider } = props
  if (!provider.enabled) return null
  if (provider.key === COMB_PROVIDER_KEY) return props.combSetup
  const { settingsSectionId } = provider
  if (settingsSectionId === undefined) return null
  return <MemoryProviderSettings provider={{ ...provider, settingsSectionId }} />
}

/**
 * One Memory provider (#622, ADR 0097; maintainer's pick: switches, several on): its name and
 * badges, what it is, why it is not ready, its setup while on, and its on/off switch. The switch of
 * the provider new notes go to is locked until another is chosen.
 */
export function MemoryProviderRow(props: {
  readonly provider: MemoryProviderView
  readonly busy: boolean
  readonly combSetup: ReactNode
  readonly onSetEnabled: (enabled: boolean) => void
  readonly onManage: (extensionId: string) => void
}) {
  const { provider } = props
  const { extensionId } = provider
  const status = providerStatusBadge(provider.status)
  const locked = provider.enabled && provider.isDestination
  const lockReasonId = useId()
  const Icon = provider.key === COMB_PROVIDER_KEY ? Hexagon : Blocks
  return (
    <li
      className={
        provider.enabled
          ? 'flex items-start gap-3 rounded-lg border border-accent/40 bg-bg-card px-4 py-3'
          : 'flex items-start gap-3 rounded-lg border border-border bg-bg-card px-4 py-3'
      }
    >
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-bg-tertiary text-text-tertiary">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <ProviderBadges provider={provider} />
        {provider.description ? (
          <p className="text-xs text-text-tertiary">{provider.description}</p>
        ) : null}
        {'message' in status ? (
          <p className={MESSAGE_CLASS[status.tone]}>{status.message}</p>
        ) : null}
        <ProviderSetup provider={provider} combSetup={props.combSetup} />
        {extensionId === undefined ? null : (
          <div>
            <Button
              variant="link"
              size="none"
              className="text-xs"
              leftIcon={<Settings2 className="size-3.5" aria-hidden="true" />}
              onClick={() => props.onManage(extensionId)}
            >
              Manage in Extensions
            </Button>
          </div>
        )}
      </div>
      <span title={locked ? DESTINATION_LOCK : undefined} className="mt-1">
        {locked ? (
          <span id={lockReasonId} className="sr-only">
            {DESTINATION_LOCK}
          </span>
        ) : null}
        <ToggleSwitch
          label={switchLabel(provider)}
          {...(locked ? { describedBy: lockReasonId } : {})}
          checked={provider.enabled}
          disabled={locked || props.busy}
          // Keep the lock tooltip hoverable and keyboard focus intact while a toggle saves.
          focusableWhenDisabled={locked || props.busy}
          onCheckedChange={props.onSetEnabled}
        />
      </span>
    </li>
  )
}
