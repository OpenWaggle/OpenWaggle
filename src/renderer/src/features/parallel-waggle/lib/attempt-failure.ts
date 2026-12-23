import { workspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { launchStoppedAtSetup } from '@/features/chat/lib'

/** A card keeps to one calm line; the Session has the whole sentence. */
const REASON_MAX_LENGTH = 140
const SENTENCE_END = /(?<=[.!?])\s/u
/** The start of the sentence a launch stops with while its setup waits for the person's check. */
const SETUP_WAITING_SENTENCE = firstSentence(workspaceSetupBlockedMessage('review-required'))

/** Nothing failed: the Workspace setup waits for the person's check, in the Session. */
export const SETUP_WAITING_REASON =
  'Workspace setup is waiting to be checked. Open this attempt to review it.'

function firstSentence(message: string) {
  return message.split('\n', 1)[0]?.split(SENTENCE_END, 1)[0]?.trim() ?? ''
}

/**
 * Why a member's first Run did not start, from the launch the Session itself shows
 * (`WorktreeLaunchRow`): the setup waiting to be checked, else the first sentence of the Host's
 * own words (a setup that failed, say), cut to a line. Null when the window holds no failed
 * launch, and the card says only that it failed.
 */
export function failureReasonOf(launch: WorktreeLaunchSnapshot | null | undefined) {
  if (launch?.status !== 'failed') return null
  const sentence = firstSentence(launch.errorMessage ?? '')
  if (launchStoppedAtSetup(launch) && sentence === SETUP_WAITING_SENTENCE) {
    return SETUP_WAITING_REASON
  }
  if (sentence === '') return null
  return sentence.length <= REASON_MAX_LENGTH
    ? sentence
    : `${sentence.slice(0, REASON_MAX_LENGTH - 1)}…`
}
