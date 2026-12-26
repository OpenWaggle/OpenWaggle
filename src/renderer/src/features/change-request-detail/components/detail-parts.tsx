import { CopyButton } from '@/features/change-request-inspector/components'
import { relativeInspectorTime } from '@/features/change-request-inspector/model'
import { cn } from '@/shared/lib/cn'

/* Small pieces the detail's header and tabs share. */

/** An age ("3h ago") with the full date and time as its title; "Unknown time" for a bad date. */
export function RelativeTime({
  iso,
  now,
  className,
}: {
  readonly iso: string | null
  readonly now: number
  readonly className?: string
}) {
  const time = relativeInspectorTime(iso === null ? Number.NaN : Date.parse(iso), now)
  return (
    <time className={cn('tabular-nums', className)} dateTime={time.iso} title={time.title}>
      {time.label}
    </time>
  )
}

/** A branch name in code type, cut with its full name as the title, and a copy button. */
export function BranchName({ name }: { readonly name: string }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-0.5 rounded bg-bg-hover pl-1.5 align-middle">
      <code className="min-w-0 truncate font-mono text-xs text-text-secondary" title={name}>
        {name}
      </code>
      <CopyButton text={name} label={`Copy the branch name ${name}`} />
    </span>
  )
}

/** The first letter of a login in a round badge, as the conversation draws its authors. */
export function Initial({ login }: { readonly login: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-5 shrink-0 items-center justify-center rounded-full bg-bg-hover text-xs text-text-secondary uppercase"
    >
      {login.slice(0, 1)}
    </span>
  )
}
