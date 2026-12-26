import type { ChangeRequestReviewThread } from '@shared/types/change-request-conversation'
import { lazy, Suspense } from 'react'
import { useChangeRequestPatch } from '@/queries/change-request-page-sections'
import { useSyntaxTheme } from '@/shared/hooks/useSyntaxTheme'
import { patchContext } from '../model/patch-context'

/* The transcript's embedded diff, which loads its highlighter on first use. */
const LazyDiffBlock = lazy(() =>
  import('@/shared/ui/DiffBlock').then((module) => ({ default: module.DiffBlock })),
)

/**
 * The lines a review thread was written on, from the file's patch, as the host shows them above
 * a line comment. Reads the patch when the thread opens; shows nothing while it reads, for a
 * thread on the whole request, or once the lines have left the diff (an outdated thread).
 */
export function ThreadCodeContext({
  url,
  thread,
}: {
  readonly url: string
  readonly thread: ChangeRequestReviewThread
}) {
  const { shikiTheme } = useSyntaxTheme()
  const { outcome } = useChangeRequestPatch(url, thread.line === null ? null : thread.path)
  if (thread.line === null || thread.path === null || outcome?.ok !== true) return null
  const hunk = patchContext(outcome.value.patch, thread.line, thread.side)
  if (hunk === null) return null
  // The file's name picks the highlighter's language; the embedded view does not show it.
  const patch = `--- a/${thread.path}\n+++ b/${thread.path}\n${hunk}`
  return (
    <section
      aria-label={`Code at ${thread.path} line ${String(thread.line)}`}
      className="overflow-hidden border-t border-border"
    >
      <Suspense fallback={null}>
        <LazyDiffBlock patch={patch} view="unified" wrap theme={shikiTheme} embedded />
      </Suspense>
    </section>
  )
}
