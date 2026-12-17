import { USAGE_STATISTICS_DOCS_URL } from '@shared/constants/usage-statistics'
import type { UsageStatisticsHeardFromAnswer } from '@shared/usage-statistics/heard-from'
import { ExternalLink } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { HeardFromConstants } from '../constants/heard-from'

/**
 * The optional "How did you hear about OpenWaggle?" choices on the first-run dialog's last page.
 * The dialog holds the choice and saves it once, when it closes; "Prefer not to say", like no
 * choice, sends nothing.
 */
export function FirstRunHeardFrom({
  choice,
  onChoose,
}: {
  readonly choice: UsageStatisticsHeardFromAnswer | null
  readonly onChoose: (choice: UsageStatisticsHeardFromAnswer) => void
}) {
  const headingId = useId()

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 border-t border-border pt-3"
    >
      <div className="flex flex-col gap-0.5">
        <h3 id={headingId} className="text-xs font-medium text-text-secondary">
          {HeardFromConstants.Question}
        </h3>
        <p className="text-xs text-text-tertiary">
          Optional. Your choice is sent once, with your anonymous usage statistics.{' '}
          <a
            href={USAGE_STATISTICS_DOCS_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-accent transition-opacity hover:opacity-90"
          >
            What is sent
            <ExternalLink className="size-3" />
          </a>
        </p>
      </div>
      <div role="group" aria-labelledby={headingId} className="flex flex-wrap gap-1.5">
        {HeardFromConstants.Choices.map((option) => (
          <Button
            key={option.value}
            variant={option.value === choice ? 'accent' : 'secondary'}
            size="xs"
            radius="full"
            aria-pressed={option.value === choice}
            onClick={() => onChoose(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </section>
  )
}
