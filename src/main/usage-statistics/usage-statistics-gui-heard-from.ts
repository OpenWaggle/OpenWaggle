/**
 * The GUI side of the optional onboarding question "How did you hear about OpenWaggle?": whether
 * to ask it, and the answer, which this process keeps in its own `gui-heard-from.json` for the
 * Session Host to send with `install.onboarding` (usage-statistics-recorder.ts).
 */
import type { UsageStatisticsHeardFromAnswer } from '@shared/usage-statistics/heard-from'
import { usageStatisticsHeardFromQuestion } from '../domain/usage-statistics/usage-statistics-heard-from'
import { INITIAL_USAGE_STATISTICS_HOST_STATE } from '../domain/usage-statistics/usage-statistics-host-state'
import { isUsageStatisticsEnabled } from './usage-statistics-enablement'
import { readUsageStatisticsJsonFile } from './usage-statistics-json-file'
import {
  USAGE_STATISTICS_HOST_STATE_FILE_NAME,
  usageStatisticsGuiRecorder,
} from './usage-statistics-recorder'
import { decodeUsageStatisticsHostState } from './usage-statistics-state-schema'

/**
 * Whether the window asks "How did you hear about OpenWaggle?" now. The Install markers belong to
 * the Session Host's file, which this process only reads; a missing or unreadable file counts as
 * an Install the Host has not settled yet.
 */
export async function guiUsageStatisticsHeardFromQuestion() {
  const gui = usageStatisticsGuiRecorder()
  if (!gui) return 'skip' as const
  // The window's own answer is read ahead when its file opens; asking waits until it has been.
  await gui.heardFromFile.ready
  const hostState = await readUsageStatisticsJsonFile({
    filePath: gui.hostStatePath,
    label: USAGE_STATISTICS_HOST_STATE_FILE_NAME,
    decode: decodeUsageStatisticsHostState,
    fallback: INITIAL_USAGE_STATISTICS_HOST_STATE,
  })
  return usageStatisticsHeardFromQuestion({
    enabled: isUsageStatisticsEnabled(),
    install: hostState.install,
    answer: gui.heardFromFile.read().heardFrom,
  })
}

/**
 * Saves the answer, only while statistics are on, and writes it now so the Session Host's next
 * report finds it. Turning statistics off empties its file.
 */
export async function saveGuiUsageStatisticsHeardFrom(answer: UsageStatisticsHeardFromAnswer) {
  const gui = usageStatisticsGuiRecorder()
  if (!gui || !isUsageStatisticsEnabled()) return
  gui.heardFromFile.update((saved) =>
    saved.heardFrom === answer ? saved : { ...saved, heardFrom: answer },
  )
  await gui.heardFromFile.flush().catch(() => undefined)
}
