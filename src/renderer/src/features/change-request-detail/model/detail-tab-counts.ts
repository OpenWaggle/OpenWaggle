import type { ChangeRequestActivity } from '@shared/types/change-request-conversation'
import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { conversationItems, failedCheckCount } from '@/features/change-request-inspector/model'
import type { DetailTab, DetailTabCount } from './detail-tab'

/* The figures beside the tabs' names; a tab whose read has not answered shows none. */

function plural(count: number, noun: string) {
  return `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`
}

function checksCount(checks: readonly ChangeRequestCheck[]) {
  const failed = failedCheckCount(checks)
  const passed = checks.filter((check) => check.status === 'passed').length
  if (failed > 0) {
    const count: DetailTabCount = {
      text: `${String(failed)} failed`,
      tone: 'text-error-text',
      spoken: `${String(failed)} of ${plural(checks.length, 'check')} failed`,
    }
    return count
  }
  const count: DetailTabCount = {
    text: `${String(passed)}/${String(checks.length)}`,
    spoken: `${String(passed)} of ${plural(checks.length, 'check')} passed`,
  }
  return count
}

function simpleCount(count: number, noun: string) {
  const shown: DetailTabCount = { text: count.toLocaleString(), spoken: plural(count, noun) }
  return shown
}

export function detailTabCounts(input: {
  readonly activity: ChangeRequestActivity | null
  readonly checks: readonly ChangeRequestCheck[] | null
  readonly changedFiles: number | null
  readonly commits: number | null
}) {
  const counts: Partial<Record<DetailTab, DetailTabCount>> = {}
  if (input.activity !== null) {
    counts.conversation = simpleCount(conversationItems(input.activity).length, 'comment')
  }
  if (input.changedFiles !== null) counts.code = simpleCount(input.changedFiles, 'changed file')
  if (input.checks !== null && input.checks.length > 0) counts.checks = checksCount(input.checks)
  if (input.commits !== null) counts.commits = simpleCount(input.commits, 'commit')
  return counts
}
