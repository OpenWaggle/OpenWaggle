import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/cn'

/** A mode of the Waggle Mode page: its heading with an icon, a sentence, and its content. */
export function WaggleModeSection({
  icon,
  title,
  description,
  children,
}: {
  readonly icon: ReactNode
  readonly title: string
  readonly description: string
  readonly children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold text-text-primary">
          {icon}
          {title}
        </h2>
        <p className="mt-1 text-xs text-text-tertiary">{description}</p>
      </div>
      {children}
    </section>
  )
}

/** The page's card surface: a whisper lighter than the page, with a light border. */
export function WagglePanel({
  className,
  children,
}: {
  readonly className?: string
  readonly children: ReactNode
}) {
  return (
    // Its ghost buttons' hover takes the card's step in light (ADR 0105).
    <div
      data-surface="card"
      className={cn('rounded-xl border border-border-light bg-bg-secondary', className)}
    >
      {children}
    </div>
  )
}

/** One setting of a panel: its name and a sentence on the left, its control on the right. */
export function WaggleSettingRow({
  title,
  description,
  children,
}: {
  readonly title: string
  readonly description: string
  readonly children: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-6 border-t border-border px-5 py-4 first:border-t-0">
      <div className="min-w-0">
        <div className="text-sm font-medium text-text-primary">{title}</div>
        <p className="mt-0.5 max-w-md text-xs text-text-tertiary">{description}</p>
      </div>
      {children}
    </div>
  )
}

export function WaggleSubheading({ children }: { readonly children: ReactNode }) {
  return <h3 className="mb-2.5 text-sm font-semibold text-text-primary">{children}</h3>
}

export function WaggleFieldLabel({
  htmlFor,
  children,
}: {
  readonly htmlFor?: string
  readonly children: ReactNode
}) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-text-secondary">
      {children}
    </label>
  )
}
