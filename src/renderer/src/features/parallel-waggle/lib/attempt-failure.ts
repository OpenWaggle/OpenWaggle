import { workspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { launchStoppedAtSetup } from '@/features/chat/lib'
import type { WorkspaceSetupState } from '@/features/project-actions'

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
 *
 * `setup`: where the Session's Workspace setup stands now (`workspaceSetupState`), as
 * `WorktreeLaunchRow` reads it. A launch that stopped at its setup is a reason only while the setup
 * still waits for the check: once it was checked, ran or was skipped, the launch's sentence is out
 * of date and the card says only that it failed. Null (not known, or a setup that failed) keeps
 * what the launch reported.
 */
export function failureReasonOf(
  launch: WorktreeLaunchSnapshot | null | undefined,
  setup: WorkspaceSetupState | null,
) {
  if (launch?.status !== 'failed') return null
  const atSetup = launchStoppedAtSetup(launch)
  if (atSetup && setup !== null && setup !== 'waiting') return null
  const sentence = firstSentence(launch.errorMessage ?? '')
  if (atSetup && sentence === SETUP_WAITING_SENTENCE) {
    return SETUP_WAITING_REASON
  }
  if (sentence === '') return null
  return sentence.length <= REASON_MAX_LENGTH
    ? sentence
    : `${sentence.slice(0, REASON_MAX_LENGTH - 1)}…`
}
