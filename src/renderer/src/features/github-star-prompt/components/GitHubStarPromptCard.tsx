import { CircleCheck, Star, X } from 'lucide-react'
import { type KeyboardEvent, useRef } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'
import {
  dismissGitHubStarPrompt,
  starOpenWaggleFromPrompt,
} from '../lib/github-star-prompt-controller'

const HALF = 0.5
const CLOSE_ICON_STROKE_WIDTH = 2.25

function cardOrigin(element: HTMLDivElement | null) {
  if (!element || window.innerWidth <= 0 || window.innerHeight <= 0) return undefined
  const rect = element.getBoundingClientRect()
  return {
    x: (rect.left + rect.width * HALF) / window.innerWidth,
    y: (rect.top + rect.height * HALF) / window.innerHeight,
  }
}

function triggerCelebration(element: HTMLDivElement | null) {
  const origin = cardOrigin(element)
  void import('../lib/celebrate-confetti')
    .then(({ celebrateStar }) => {
      celebrateStar(origin)
    })
    .catch(() => undefined)
}

/**
 * Floating top-right card (`FloatingNotices` places it) inviting the user to star OpenWaggle on GitHub.
 * Transitions in place to a thank-you state with confetti when starring succeeds.
 */
export function GitHubStarPromptCard() {
  const phase = useUIStore((state) => state.githubStarPromptPhase)
  const cardRef = useRef<HTMLDivElement>(null)

  if (phase === 'hidden') return null

  const isThanked = phase === 'thanked'
  const isStarring = phase === 'starring'

  const handleStarClick = () => {
    void starOpenWaggleFromPrompt().then((outcome) => {
      if (outcome === 'starred') {
        triggerCelebration(cardRef.current)
      }
    })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    dismissGitHubStarPrompt()
  }

  return (
    <div
      ref={cardRef}
      role="region"
      aria-label={isThanked ? 'Thanks for starring OpenWaggle' : 'Star OpenWaggle on GitHub'}
      data-github-star-prompt=""
      onKeyDown={handleKeyDown}
      className={cn(
        'pointer-events-auto relative mr-9 w-full select-none rounded-lg border text-text-primary shadow-xl animate-in fade-in slide-in-from-right-4 duration-300 motion-reduce:animate-none',
        isThanked
          ? 'border-success/40 bg-[color-mix(in_oklab,var(--color-bg-tertiary)_90%,var(--color-success)_10%)]'
          : 'border-border-light bg-bg-tertiary',
      )}
    >
      <div className="absolute -right-2 -top-2 z-10">
        <Button
          variant="unstyled"
          type="button"
          aria-label="Dismiss notification"
          onClick={dismissGitHubStarPrompt}
          className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-border-light bg-bg-tertiary text-text-tertiary shadow-sm transition-colors hover:bg-bg-hover hover:text-text-primary"
        >
          <X aria-hidden="true" className="size-3" strokeWidth={CLOSE_ICON_STROKE_WIDTH} />
        </Button>
      </div>

      <div className="flex flex-col gap-2 px-3.5 py-3">
        <div className="flex flex-col gap-1 pr-4">
          <div className="flex min-w-0 items-center gap-2">
            {isThanked ? (
              <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
            ) : (
              <Star aria-hidden="true" className="size-4 shrink-0 text-accent" />
            )}
            <span className="min-w-0 break-words text-sm font-medium text-text-primary">
              {isThanked ? 'Thanks for the star!' : 'Enjoying OpenWaggle?'}
            </span>
          </div>
          <p className="min-w-0 break-words text-sm text-text-tertiary">
            {isThanked
              ? 'It really helps OpenWaggle grow.'
              : 'Give us a star on GitHub to let us know!'}
          </p>
        </div>

        {!isThanked && (
          <div className="mt-0.5 flex items-center justify-end gap-1.5">
            <Button variant="ghost" size="sm" onClick={dismissGitHubStarPrompt}>
              Dismiss
            </Button>
            <Button variant="primary" size="sm" disabled={isStarring} onClick={handleStarClick}>
              {isStarring ? 'Starring…' : 'Star on GitHub'}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
