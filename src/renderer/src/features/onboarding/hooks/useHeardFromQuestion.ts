import type { UsageStatisticsHeardFromAnswer } from '@shared/usage-statistics/heard-from'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { usePreferencesStore } from '@/features/settings'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { HeardFromConstants } from '../constants/heard-from'

const logger = createRendererLogger('onboarding/heard-from')

function heardFromQuestionQuery(usageStatisticsEnabled: boolean) {
  return queryOptions({
    queryKey: queryKeys.usageStatisticsHeardFromQuestion(usageStatisticsEnabled),
    queryFn: () => api.getUsageStatisticsHeardFromQuestion(),
    enabled: usageStatisticsEnabled,
    staleTime: Number.POSITIVE_INFINITY,
    refetchInterval: (query) =>
      query.state.data === 'pending' || query.state.data === 'ask'
        ? HeardFromConstants.RefetchMs
        : false,
  })
}

/**
 * The optional "How did you hear about OpenWaggle?" question: shown only while statistics are
 * on and the main process says this Install may still send its onboarding report. Answering or
 * skipping hides it at once; a failed save is logged and never asks again in this window.
 */
export function useHeardFromQuestion() {
  const usageStatisticsEnabled = usePreferencesStore(
    (state) => state.settings.usageStatisticsEnabled,
  )
  const queryClient = useQueryClient()
  const query = heardFromQuestionQuery(usageStatisticsEnabled)
  const { data } = useQuery(query)
  const { mutate } = useMutation({
    mutationFn: (answer: UsageStatisticsHeardFromAnswer) =>
      api.answerUsageStatisticsHeardFrom(answer),
    onMutate: () => {
      queryClient.setQueryData(query.queryKey, 'skip')
    },
    onError: (error) => {
      logger.warn('Failed to save the onboarding answer', { error: String(error) })
    },
  })
  return { visible: usageStatisticsEnabled && data === 'ask', answer: mutate }
}
