import { ProviderModelIcon } from '@/features/providers/components'
import { cn } from '@/shared/lib/cn'
import { groupStatusAppearance, memberStateAppearance } from '../lib/group-status'

type StatusAppearance = ReturnType<typeof groupStatusAppearance>

/**
 * A status as its glyph in the role colour of the matching Session status. It names itself
 * (`role="img"`), so the colour and glyph are never the only carrier of the state.
 */
function StatusGlyph({
  appearance,
  subject,
  className,
}: {
  readonly appearance: StatusAppearance
  readonly subject: string
  readonly className?: string
}) {
  const { Icon } = appearance
  if (Icon === null) return null
  return (
    <span
      role="img"
      aria-label={`${subject}: ${appearance.label}`}
      title={appearance.label}
      data-qa="parallel-waggle-status-glyph"
      style={{ color: appearance.colorVar }}
      className={cn('inline-grid size-3.5 flex-none place-items-center', className)}
    >
      <span className={cn('grid size-3.5 place-items-center', appearance.animateClass)}>
        <Icon className="size-3.5" />
      </span>
    </span>
  )
}

export function GroupStatusGlyph({
  status,
  className,
}: {
  readonly status: Parameters<typeof groupStatusAppearance>[0]
  readonly className?: string
}) {
  return (
    <StatusGlyph
      appearance={groupStatusAppearance(status)}
      subject="Parallel Waggle"
      {...(className === undefined ? {} : { className })}
    />
  )
}

export function MemberStateGlyph({
  state,
  subject,
  className,
}: {
  readonly state: Parameters<typeof memberStateAppearance>[0]
  readonly subject: string
  readonly className?: string
}) {
  return (
    <StatusGlyph
      appearance={memberStateAppearance(state)}
      subject={subject}
      {...(className === undefined ? {} : { className })}
    />
  )
}

/** The words of a group's rolled-up status, for a title or a description. */
export function groupStatusLabel(status: Parameters<typeof groupStatusAppearance>[0]) {
  return groupStatusAppearance(status).label
}

/** The providers of a group side by side, so the row says which models are in it. */
export function ProviderIconStack({
  providers,
  className,
}: {
  readonly providers: readonly string[]
  readonly className?: string
}) {
  return (
    <span
      aria-hidden="true"
      data-qa="parallel-waggle-provider-icons"
      className={cn('flex flex-none items-center gap-1 text-text-secondary', className)}
    >
      {providers.map((provider) => (
        <ProviderModelIcon key={provider} provider={provider} className="size-3.5" />
      ))}
    </span>
  )
}
