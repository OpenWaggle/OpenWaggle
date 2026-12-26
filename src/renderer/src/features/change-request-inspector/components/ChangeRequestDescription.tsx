import { use, useId } from 'react'
import { useChangeRequestDetail } from '@/queries/change-request-page-sections'
import { subjectImages } from './ChangeRequestMarkdownImage'
import { type InspectorContext, providerName } from './inspector-links'
import { InspectorMarkdownContext } from './inspector-markdown'

function DescriptionBody({
  url,
  context,
}: {
  readonly url: string
  readonly context: InspectorContext
}) {
  const markdown = use(InspectorMarkdownContext)
  const { outcome } = useChangeRequestDetail(url)
  if (outcome === null) {
    // Not a live region: the Overview's one status line is the merge's.
    return <p className="text-sm text-text-tertiary">Reading the description…</p>
  }
  if (!outcome.ok) return <p className="text-sm text-text-tertiary">{outcome.message}</p>
  const body = outcome.value.detail.body?.trim() ?? ''
  if (body.length === 0) return <p className="text-sm text-text-tertiary">No description.</p>
  return markdown(
    body,
    subjectImages(
      { url, page: url, site: providerName(context.provider, url) },
      outcome.value.capabilities.images,
    ),
  )
}

/**
 * The request's description on the inspector's Overview, after what it already showed, with its
 * Markdown and images. A host that cannot read it here (`unsupported`) shows nothing.
 */
export function ChangeRequestDescription({
  url,
  context,
}: {
  readonly url: string
  readonly context: InspectorContext
}) {
  const headingId = useId()
  const { outcome } = useChangeRequestDetail(url)
  if (outcome?.ok === false && outcome.code === 'unsupported') return null
  return (
    <section aria-labelledby={headingId} className="border-t border-border px-4 py-3">
      <h3 id={headingId} className="mb-2 text-xs font-semibold text-text-secondary">
        Description
      </h3>
      <DescriptionBody url={url} context={context} />
    </section>
  )
}
