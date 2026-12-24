import { useQuery } from '@tanstack/react-query'
import {
  changeRequestChecksQueryOptions,
  changeRequestConversationQueryOptions,
} from '@/queries/change-request-reads'
import { useNow } from '@/shared/hooks/useNow'
import type { InspectorTab } from '../model/inspector-tab'

/**
 * When the host lets the shown tab's read run again, while a rate-limited answer with a time still
 * ahead is cached for it; null otherwise. The Overview reads the checks, so it shares theirs.
 * Starts no read.
 */
export function useReadRateLimit(url: string | null, tab: InspectorTab) {
  const now = useNow()
  const checks = useQuery({ ...changeRequestChecksQueryOptions(url), enabled: false }).data
  const conversation = useQuery({
    ...changeRequestConversationQueryOptions(url),
    enabled: false,
  }).data
  const outcome = tab === 'conversation' ? conversation : checks
  if (outcome === undefined || outcome.ok || outcome.code !== 'rate-limited') return null
  return outcome.retryAt !== undefined && outcome.retryAt > now ? outcome.retryAt : null
}
