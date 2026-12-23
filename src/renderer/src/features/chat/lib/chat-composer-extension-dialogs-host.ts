import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { ComposerExtensionActions } from '@/features/composer/components'
import {
  agentLoopAuxiliarySurfacePayload,
  agentLoopInputKey,
  resolveExtensionAgentLoopContributionEntries,
  surfaceLabel,
  surfaceTarget,
} from '@/features/extensions'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import { responseFromExtensionAction } from '../lib/agent-loop-interaction-response-actions'
import { toExtensionInteractionView } from '../lib/agent-loop-interaction-view'

/**
 * The chat surface's side of composer extension dialogs, handed to its lazy chunk only when a
 * pending interaction and an extension registry are both present so none of these modules split
 * into extra chat-ready chunks (.agents/memory/performance.md).
 */
export const CHAT_COMPOSER_EXTENSION_DIALOGS_HOST = {
  agentLoopAuxiliarySurfacePayload,
  agentLoopInputKey,
  ComposerExtensionActions,
  OPENWAGGLE_EXTENSION,
  PanelErrorBoundary,
  resolveExtensionAgentLoopContributionEntries,
  responseFromExtensionAction,
  surfaceLabel,
  surfaceTarget,
  toExtensionInteractionView,
}

export type ChatComposerExtensionDialogsHost = typeof CHAT_COMPOSER_EXTENSION_DIALOGS_HOST
