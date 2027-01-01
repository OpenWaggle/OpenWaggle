import type {
  ChangeRequestWritingConventionNote,
  ChangeRequestWritingConventions,
} from '@shared/types/change-request'
import { platformPath } from '../../platform/platform-services'
import {
  findContainedChild,
  listContainedDirectory,
  readContainedTextFile,
  resolveContainedSubdirectory,
} from './change-request-template-files'

const MAX_CONVENTION_FILE_BYTES = 64 * 1_024
const MAX_SUMMARY_CHARS = 600
const MIN_WORD_BOUNDARY_CHARS = 300
const MAX_GUIDANCE_NOTES = 3
const MAX_FALLBACK_LINES = 5
const MIN_HEADING_SCAN_CHARS = 24
const HEADING_TEXT_CAPTURE_GROUP = 2

const COMMITLINT_CONFIG_NAMES = [
  '.commitlintrc',
  '.commitlintrc.json',
  '.commitlintrc.yaml',
  '.commitlintrc.yml',
  '.commitlintrc.js',
  '.commitlintrc.cjs',
  '.commitlintrc.mjs',
  '.commitlintrc.ts',
  'commitlint.config.js',
  'commitlint.config.cjs',
  'commitlint.config.mjs',
  'commitlint.config.ts',
] as const

const CONVENTIONAL_COMMIT_MENTION = /\bconventional commits?\b/i
/** A negation earlier on the same line as the mention ("do not use Conventional Commits"). */
const NEGATED_CONVENTIONAL_COMMIT_MENTION =
  /\b(?:not|never|no|don't|doesn't|without|avoid)\b[^\n]*\bconventional commits?\b/i
const HUSKY_CONVENTIONAL_SIGNAL =
  /\b(?:conventional[- ]commits?|commitlint|check-conventional-commits)\b|\bfeat\|fix\b/i
const SCRIPT_CONVENTIONAL_NAME = /^check-conventional-commits(?:\.[a-z0-9]+)?$/i
const RELEVANT_HEADING =
  /\b(?:pull requests?|merge requests?|prs?|mrs?|commits?|conventional commits?|titles?|submitting|contributions?)\b/i
const RELEVANT_LINE =
  /\b(?:(?:pr|mr|pull request|merge request) (?:title|body|description|template|workflow)s?|commit subjects?|commit messages?|squash commits?)\b/i
const MARKDOWN_HEADING = /^(#{1,4})\s+(.+?)\s*$/
const TOP_LEVEL_HEADING = '#'
const HEADING_MARKS_CAPTURE_GROUP = 1
const MAX_FALLBACK_LINE_CHARS = 300
/**
 * A line is tested up to here, so the negation pattern cannot backtrack over a huge one. It can
 * change one verdict: a line that asks for Conventional Commits early and negates them only after
 * this many characters counts as a request, and a mention only past it is not read at all.
 */
const MAX_MENTION_LINE_CHARS = 500

interface SectionBlock {
  readonly heading: string
  readonly body: string
}

/** Splits Markdown text into heading-led sections (ignoring fenced code blocks). */
function splitMarkdownSections(text: string) {
  const sections: SectionBlock[] = []
  let currentHeading = ''
  let currentLines: string[] = []
  let inFence = false

  for (const rawLine of text.split(/\r?\n/u)) {
    const trimmed = rawLine.trim()
    if (trimmed.startsWith('```')) {
      inFence = !inFence
      currentLines.push(rawLine)
      continue
    }
    const headingMatch = !inFence ? MARKDOWN_HEADING.exec(trimmed) : null
    const headingText = headingMatch?.[HEADING_TEXT_CAPTURE_GROUP]
    if (headingText) {
      if (currentHeading.length > 0 && currentLines.length > 0) {
        sections.push({ heading: currentHeading, body: currentLines.join('\n') })
      }
      // A document title (`# Name`) only ends the previous section; it never names a guidance one.
      currentHeading =
        headingMatch?.[HEADING_MARKS_CAPTURE_GROUP] === TOP_LEVEL_HEADING ? '' : headingText
      currentLines = []
      continue
    }
    currentLines.push(rawLine)
  }
  if (currentHeading.length > 0 && currentLines.length > 0) {
    sections.push({ heading: currentHeading, body: currentLines.join('\n') })
  }
  return sections
}

/** Collapses HTML comments, code fences, and excessive whitespace into a clean bounded excerpt. */
function compactGuidanceText(raw: string) {
  const cleaned = raw
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/```[\s\S]*?```/gu, ' ')
    .replace(/\r?\n+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (cleaned.length <= MAX_SUMMARY_CHARS) return cleaned
  const sliced = cleaned.slice(0, MAX_SUMMARY_CHARS)
  const lastSpace = sliced.lastIndexOf(' ')
  const cutAt = lastSpace > MIN_WORD_BOUNDARY_CHARS ? lastSpace : MAX_SUMMARY_CHARS
  return `${sliced.slice(0, cutAt).trimEnd()}…`
}

/** Whether a document asks for Conventional Commits on some line that does not negate it. */
function requiresConventionalCommits(text: string) {
  return text.split(/\r?\n/u).some((line) => {
    const bounded = line.slice(0, MAX_MENTION_LINE_CHARS)
    return (
      CONVENTIONAL_COMMIT_MENTION.test(bounded) &&
      !NEGATED_CONVENTIONAL_COMMIT_MENTION.test(bounded)
    )
  })
}

/** Extracts concise PR/commit guidance from a Markdown document, or null when none applies. */
function extractGuidanceSummary(text: string) {
  const sections = splitMarkdownSections(text)
  const matching = sections.filter((section) => RELEVANT_HEADING.test(section.heading))
  if (matching.length > 0) {
    const combined = matching.map((section) => `${section.heading}: ${section.body}`).join(' ')
    const compacted = compactGuidanceText(combined)
    if (compacted.length >= MIN_HEADING_SCAN_CHARS) return compacted
  }
  const relevantLines = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && RELEVANT_LINE.test(line))
    .slice(0, MAX_FALLBACK_LINES)
    .map((line) => line.slice(0, MAX_FALLBACK_LINE_CHARS))
  if (relevantLines.length === 0) return null
  const compacted = compactGuidanceText(relevantLines.join(' '))
  return compacted.length > 0 ? compacted : null
}

/** Checks commitlint configs, scripts, and husky hooks for Conventional Commits enforcement. */
async function detectToolingConventionalCommits(rootReal: string) {
  const path = platformPath()
  const commitlint = await findContainedChild(rootReal, rootReal, COMMITLINT_CONFIG_NAMES)
  if (commitlint !== null) {
    const verified = await readContainedTextFile(
      rootReal,
      path.join(rootReal, commitlint),
      MAX_CONVENTION_FILE_BYTES,
    )
    if (verified !== null) return verified.path
  }

  const scriptsDir = await resolveContainedSubdirectory(rootReal, ['scripts'])
  if (scriptsDir !== null) {
    const entries = await listContainedDirectory(rootReal, scriptsDir)
    const scriptName = entries.toSorted().find((entry) => SCRIPT_CONVENTIONAL_NAME.test(entry))
    if (scriptName !== undefined) {
      const verified = await readContainedTextFile(
        rootReal,
        path.join(scriptsDir, scriptName),
        MAX_CONVENTION_FILE_BYTES,
      )
      if (verified !== null) return verified.path
    }
  }

  const huskyDir = await resolveContainedSubdirectory(rootReal, ['.husky'])
  if (huskyDir !== null) {
    const hookName = await findContainedChild(rootReal, huskyDir, ['commit-msg'])
    if (hookName !== null) {
      const hook = await readContainedTextFile(
        rootReal,
        path.join(huskyDir, hookName),
        MAX_CONVENTION_FILE_BYTES,
      )
      if (hook !== null && HUSKY_CONVENTIONAL_SIGNAL.test(hook.text)) {
        return hook.path
      }
    }
  }

  return null
}

/** Reads the first existing CONTRIBUTING.md across root, `.github/`, and `docs/`. */
async function readContributingFile(rootReal: string) {
  const path = platformPath()
  const locations: readonly (readonly string[])[] = [[], ['.github'], ['docs']]
  for (const segments of locations) {
    const dir =
      segments.length === 0 ? rootReal : await resolveContainedSubdirectory(rootReal, segments)
    if (dir === null) continue
    const fileName = await findContainedChild(rootReal, dir, ['CONTRIBUTING.md', 'contributing.md'])
    if (fileName === null) continue
    const file = await readContainedTextFile(
      rootReal,
      path.join(dir, fileName),
      MAX_CONVENTION_FILE_BYTES,
    )
    if (file !== null) return file
  }
  return null
}

/** Reads root `AGENTS.md` when present and contained in the repository. */
async function readAgentsFile(rootReal: string) {
  const path = platformPath()
  const fileName = await findContainedChild(rootReal, rootReal, ['AGENTS.md', 'agents.md'])
  if (fileName === null) return null
  return readContainedTextFile(rootReal, path.join(rootReal, fileName), MAX_CONVENTION_FILE_BYTES)
}

/**
 * Discovers repository-local PR/MR writing conventions (Conventional Commits title rules and
 * bounded PR/title/body guidance from `CONTRIBUTING.md` and `AGENTS.md`).
 */
export async function discoverWritingConventions(rootReal: string) {
  const [toolingSource, contributing, agents] = await Promise.all([
    detectToolingConventionalCommits(rootReal),
    readContributingFile(rootReal),
    readAgentsFile(rootReal),
  ])

  let titleStyleSource = toolingSource
  const guidance: ChangeRequestWritingConventionNote[] = []
  const docs = [contributing, agents].filter((file) => file !== null)

  for (const doc of docs) {
    if (titleStyleSource === null && requiresConventionalCommits(doc.text)) {
      titleStyleSource = doc.path
    }
    if (guidance.length >= MAX_GUIDANCE_NOTES) continue
    const summary = extractGuidanceSummary(doc.text)
    if (summary !== null) {
      guidance.push({ source: doc.path, summary })
    }
  }

  if (titleStyleSource === null && guidance.length === 0) return undefined

  const conventions: ChangeRequestWritingConventions = {
    ...(titleStyleSource === null
      ? {}
      : { titleStyle: 'conventional-commits' as const, titleStyleSource }),
    guidance,
  }
  return conventions
}
