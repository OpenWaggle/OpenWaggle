import { THINKING_LEVEL_LABELS } from '@shared/constants/thinking-level-labels'
import { clampThinkingLevel } from '@shared/utils/thinking-levels'
import { useNavigate } from '@tanstack/react-router'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { DOCKED_CARD_TITLE_ATTRIBUTE, useDockedCardFold } from '@/shared/hooks/useDockedCardFold'
import { useDockedCardTopInView } from '@/shared/hooks/useDockedCardTopInView'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  DockedCardActions,
  DockedCardHeader,
  useDockedCardLayout,
} from '@/shared/ui/DockedCardActions'
import { useChatDisplayText } from '../components/ChatDisplayPathContext'
import {
  FoldedRequestLine,
  REQUEST_FOLD_LABELS,
  useFoldedRequestInView,
} from '../components/FoldedRequestLine'
import { useResponseSubmission } from '../hooks/useResponseSubmission'
import { useAgentLoopEventStore } from '../state/agent-loop-event-store'
import { restoreFocusBeforeRequest } from './pending-request-focus'

/**
 * The chat surface's side of the usage-limit pause card (ADR 0092), handed to its lazy chunk: a
 * pause is rare, so the card loads only when one happens, and importing any of these from the chunk
 * would split them out of the chat surface's chunks (.agents/memory/performance.md).
 */
export const USAGE_LIMIT_PAUSE_HOST = {
  Button,
  clampThinkingLevel,
  cn,
  DockedCardActions,
  DockedCardHeader,
  dockedCardTitleAttribute: DOCKED_CARD_TITLE_ATTRIBUTE,
  FoldedRequestLine,
  questionFoldLabel: REQUEST_FOLD_LABELS.question,
  restoreFocusBeforeRequest,
  THINKING_LEVEL_LABELS,
  useAgentLoopEventStore,
  useChatDisplayText,
  useDockedCardFold,
  useDockedCardLayout,
  useDockedCardTopInView,
  useFoldedRequestInView,
  useNavigate,
  usePreferencesStore,
  useProviderStore,
  useResponseSubmission,
  useSessionStore,
}

export type UsageLimitPauseHost = typeof USAGE_LIMIT_PAUSE_HOST
