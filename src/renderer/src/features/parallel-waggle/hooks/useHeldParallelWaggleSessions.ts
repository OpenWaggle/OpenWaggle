import type { SessionId } from '@shared/types/brand'
import { useQuery } from '@tanstack/react-query'
import { parallelWaggleHeldSessionsQueryOptions } from '@/queries/parallel-waggle-groups'

const NONE: readonly SessionId[] = []

/** The Sessions a Parallel Waggle member row holds, active or kept as history. */
export function useHeldParallelWaggleSessions() {
  return useQuery(parallelWaggleHeldSessionsQueryOptions).data ?? NONE
}
