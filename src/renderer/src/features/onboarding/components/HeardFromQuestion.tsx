import { USAGE_STATISTICS_DOCS_URL } from '@shared/constants/usage-statistics'
import { ExternalLink } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { HeardFromConstants } from '../constants/heard-from'
import { useHeardFromQuestion } from '../hooks/useHeardFromQuestion'

/**
 * One optional question on the Welcome screen of a new Install. A choice is saved at once and
 * sent anonymously, once, with the onboarding report; "Prefer not to say" and Skip send nothing.
 */
export function HeardFromQuestion() {
  const headingId = useId()
  const { visible, answer } = useHeardFromQuestion()
  if (!visible) return null

  return (
    <section
      aria-labelledby={headingId}
      className="mt-8 w-full max-w-140 rounded-lg border border-border bg-bg-secondary px-4 py-3 text-left"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={headingId} className="text-sm font-medium text-text-primary">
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
        <Button variant="ghost" size="xs" radius="md" onClick={() => answer('declined')}>
          Skip
        </Button>
      </div>
      <div role="group" aria-labelledby={headingId} className="mt-3 flex flex-wrap gap-1.5">
        {HeardFromConstants.Choices.map((choice) => (
          <Button
            key={choice.value}
            variant="secondary"
            size="xs"
            radius="full"
            onClick={() => answer(choice.value)}
          >
            {choice.label}
          </Button>
        ))}
      </div>
    </section>
  )
}
