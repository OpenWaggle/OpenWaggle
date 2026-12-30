import { aiNotice, CODE_REVIEW_COMMENT_MARKER } from './managed-content'

const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/
const REVIEWED_SHA_LINE_PATTERN = /^reviewed-sha:\s*([0-9a-f]{40})\s*$/gm
const VISIBLE_RENDERER_UI_PATTERN =
  /^src\/renderer\/src\/(?:features\/(?:.+\/)?components|shared\/ui)\/.+/u
const TEST_DIRECTORY_PATTERN = /(?:^|\/)__tests__\//u
const TEST_FILE_PATTERN = /\.(?:test|spec)\.[^/]+$/u
const ELECTRON_QA_HEADING_PATTERN = /^##\s+Electron QA\s*$/im
const NEXT_H2_HEADING_PATTERN = /^##\s+/m
const NA_LINE_PATTERN = /^(?:[-*]\s+)?N\/A(?:\s*:\s*(.*))?$/im
const ELECTRON_QA_SOURCE_PATTERN = /(?:dev:debug|electron\s+qa|cdp|hidden\s+electron)/iu
const SCREENSHOT_MENTION_PATTERN = /screenshot/iu
const ALPHANUMERIC_PATTERN = /[a-z0-9]/iu

/** Required visual polish checklist items (`docs/agents/design.md#visual-polish-checklist`). */
export const VISUAL_POLISH_CHECKLIST = [
  {
    label: 'Tokens & spacing',
    pattern:
      /^\s*(?:[-*]\s+|\|\s*)?(?:\*\*|`)?(?:tokens?\s*(?:&|and)\s*spacing|padding\s*(?:&|and)\s*spacing)(?:\*\*|`)?\s*(?::|\|)/iu,
  },
  {
    label: 'Edge clearance',
    pattern:
      /^\s*(?:[-*]\s+|\|\s*)?(?:\*\*|`)?(?:edge\s+clearance|container\s+edge)(?:\*\*|`)?\s*(?::|\|)/iu,
  },
  {
    label: 'Aligned baselines',
    pattern: /^\s*(?:[-*]\s+|\|\s*)?(?:\*\*|`)?aligned\s+baselines?(?:\*\*|`)?\s*(?::|\|)/iu,
  },
  {
    label: 'Light & dark',
    pattern: /^\s*(?:[-*]\s+|\|\s*)?(?:\*\*|`)?light\s*(?:&|and)\s*dark(?:\*\*|`)?\s*(?::|\|)/iu,
  },
  {
    label: 'Narrow & wide',
    pattern: /^\s*(?:[-*]\s+|\|\s*)?(?:\*\*|`)?narrow\s*(?:&|and)\s*wide(?:\*\*|`)?\s*(?::|\|)/iu,
  },
  {
    label: 'No clipped text',
    pattern:
      /^\s*(?:[-*]\s+|\|\s*)?(?:\*\*|`)?(?:no\s+clipped\s+text|clipped\s+text)(?:\*\*|`)?\s*(?::|\|)/iu,
  },
  {
    label: 'States',
    pattern:
      /^\s*(?:[-*]\s+|\|\s*)?(?:\*\*|`)?(?:states|empty,\s*loading\s*(?:&|and)\s*error)(?:\*\*|`)?\s*(?::|\|)/iu,
  },
] as const

function hasChecklistVerdict(lines: readonly string[], pattern: RegExp) {
  return lines.some((line) => {
    const match = pattern.exec(line)
    if (match === null) return false
    const afterLabel = line.slice(match.index + match[0].length).replace(/^[\s*`|:–-]+/u, '')
    return ALPHANUMERIC_PATTERN.test(afterLabel)
  })
}

/** True when `filePath` is a non-test visible renderer UI source file. */
export function isVisibleRendererUiFile(filePath: string) {
  const normalized = filePath.replaceAll('\\', '/').replace(/^\.\//u, '')
  if (TEST_DIRECTORY_PATTERN.test(normalized) || TEST_FILE_PATTERN.test(normalized)) {
    return false
  }
  return VISIBLE_RENDERER_UI_PATTERN.test(normalized)
}

/** Visible renderer UI files in `changedFiles` that require `## Electron QA` evidence. */
export function visibleRendererUiFiles(changedFiles: readonly string[]) {
  return changedFiles.filter(isVisibleRendererUiFile)
}

function extractElectronQaSection(evidence: string) {
  const headingMatch = ELECTRON_QA_HEADING_PATTERN.exec(evidence)
  if (headingMatch === null) {
    return undefined
  }
  const afterHeading = evidence.slice(headingMatch.index + headingMatch[0].length)
  const nextHeading = NEXT_H2_HEADING_PATTERN.exec(afterHeading)
  const rawSection = nextHeading === null ? afterHeading : afterHeading.slice(0, nextHeading.index)
  return rawSection.replace(REVIEWED_SHA_LINE_PATTERN, '').trim()
}

/**
 * Why `pr:ready` must refuse on Electron QA evidence, or an empty list when no visible renderer UI
 * changed or `## Electron QA` documents either hidden Electron QA + screenshots or `N/A: <reason>`.
 */
export function electronQaViolations(evidence: string, changedFiles: readonly string[]) {
  const uiFiles = visibleRendererUiFiles(changedFiles)
  if (uiFiles.length === 0) {
    return []
  }

  const section = extractElectronQaSection(evidence)
  if (section === undefined) {
    const noun = uiFiles.length === 1 ? 'file' : 'files'
    return [
      `PR touches visible renderer UI (${String(uiFiles.length)} ${noun}, e.g. ${uiFiles[0]}). Add an \`## Electron QA\` section to --review-file documenting hidden Electron QA (\`bun run dev:debug\` + inspected screenshots) or \`N/A: <reason>\`.`,
    ]
  }

  if (section.length === 0) {
    return [
      'The `## Electron QA` section is empty. Document hidden Electron QA (`bun run dev:debug` + inspected screenshots) or state `N/A: <reason>`.',
    ]
  }

  const naMatch = NA_LINE_PATTERN.exec(section)
  if (naMatch !== null) {
    const reason = (naMatch[1] ?? '').trim()
    if (reason.length === 0 || !ALPHANUMERIC_PATTERN.test(reason)) {
      return [
        '`## Electron QA` states N/A without a reason. Use `N/A: <non-empty reason>` for non-visual refactors.',
      ]
    }
    return []
  }

  if (!ELECTRON_QA_SOURCE_PATTERN.test(section) || !SCREENSHOT_MENTION_PATTERN.test(section)) {
    return [
      'The `## Electron QA` section must document hidden Electron QA (`bun run dev:debug` and inspected screenshots) or state `N/A: <reason>` for non-visual refactors.',
    ]
  }

  const lines = section.split(/\r?\n/u)
  const missingChecklist = VISUAL_POLISH_CHECKLIST.filter(
    (item) => !hasChecklistVerdict(lines, item.pattern),
  ).map((item) => item.label)
  if (missingChecklist.length > 0) {
    return [
      `The \`## Electron QA\` section is missing visual polish checklist lines: ${missingChecklist.join(', ')}. State each item against the screenshots (docs/agents/design.md#visual-polish-checklist) or use \`N/A: <reason>\` for non-visual refactors.`,
    ]
  }

  return []
}

/** Why `pr:ready` must refuse, or an empty list when the reviewed SHA is the current HEAD. */
export function reviewedShaViolations(input: {
  readonly headSha: string
  readonly prHeadSha: string
  readonly reviewedSha: string | undefined
}) {
  if (input.reviewedSha === undefined) {
    return ['Missing --reviewed-sha from a fresh-context independent review.']
  }
  if (!FULL_SHA_PATTERN.test(input.reviewedSha)) {
    return ['--reviewed-sha must be a full 40-character lowercase Git SHA.']
  }
  if (input.reviewedSha !== input.headSha) {
    return [
      `The review is stale: it covered ${input.reviewedSha}, HEAD is ${input.headSha}. Review again.`,
    ]
  }
  if (input.prHeadSha !== input.headSha) {
    return [
      `The PR head is ${input.prHeadSha}, local HEAD is ${input.headSha}. Push, then review again.`,
    ]
  }
  return []
}

function reviewedShaEvidenceViolations(evidence: string, reviewedSha: string) {
  const named = [...evidence.matchAll(REVIEWED_SHA_LINE_PATTERN)].map((match) => match[1])
  if (named.length === 0) {
    return ['The review evidence must contain a `reviewed-sha: <full sha>` line.']
  }
  if (named.some((sha) => sha !== reviewedSha)) {
    return [`The review evidence names a different SHA than --reviewed-sha ${reviewedSha}.`]
  }
  return []
}

/**
 * Problems with the review evidence file; it must name the same SHA the flag does, and include
 * `## Electron QA` when `changedFiles` touches visible renderer UI.
 */
export function reviewEvidenceViolations(
  evidence: string,
  reviewedSha: string,
  options?: { readonly changedFiles?: readonly string[] },
) {
  if (evidence.trim().length === 0) {
    return ['The review evidence file is empty.']
  }
  const violations = reviewedShaEvidenceViolations(evidence, reviewedSha)
  if (options?.changedFiles !== undefined) {
    violations.push(...electronQaViolations(evidence, options.changedFiles))
  }
  return violations
}

export function renderReviewEvidenceComment(evidence: string) {
  return [aiNotice('ready'), '', evidence.trim(), '', CODE_REVIEW_COMMENT_MARKER, ''].join('\n')
}
