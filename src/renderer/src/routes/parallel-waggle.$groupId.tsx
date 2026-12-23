import { createFileRoute } from '@tanstack/react-router'
import { parseParallelWaggleRouteSearch } from './-parallel-waggle-route-search'
import { ParallelWaggleRouteSurface } from './-parallel-waggle-route-surface'

/**
 * The Overview of a Parallel Waggle group (ADR 0100). It opens in the main area beside the
 * sidebar, as a Sidebar page does; its Attempts and Fusions are ordinary `/sessions/$sessionId`
 * routes. The composer navigates here after it creates a group:
 * `{ to: '/parallel-waggle/$groupId', params: { groupId } }`.
 */
export const Route = createFileRoute('/parallel-waggle/$groupId')({
  validateSearch: parseParallelWaggleRouteSearch,
  component: ParallelWaggleRouteView,
})

function ParallelWaggleRouteView() {
  const { groupId } = Route.useParams()
  const { keep } = Route.useSearch()
  return <ParallelWaggleRouteSurface groupId={groupId} keepMemberId={keep} />
}
