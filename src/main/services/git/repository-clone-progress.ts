import type {
  RepositoryCloneProgress,
  RepositoryCloneProgressPhase,
} from '@shared/types/repository-clone'

/*
 * Parses `git clone --progress` stderr chunks into structured progress updates and keeps a
 * bounded redacted tail of stderr lines for error classification.
 */

const MAX_TAIL_LINES = 64
const MAX_PENDING_LINE_CHARS = 8_192
const MAX_PERCENT = 100
const MIN_PERCENT = 0
const DECIMAL_RADIX = 10

interface ProgressPattern {
  readonly phase: RepositoryCloneProgressPhase
  readonly pattern: RegExp
  readonly label: string
}

const PROGRESS_PATTERNS: readonly ProgressPattern[] = [
  {
    phase: 'counting',
    pattern: /^(?:remote:\s*)?Enumerating objects:/iu,
    label: 'Counting objects',
  },
  { phase: 'counting', pattern: /^(?:remote:\s*)?Counting objects:/iu, label: 'Counting objects' },
  {
    phase: 'compressing',
    pattern: /^(?:remote:\s*)?Compressing objects:/iu,
    label: 'Compressing objects',
  },
  {
    phase: 'receiving',
    pattern: /^(?:remote:\s*)?Receiving objects:/iu,
    label: 'Receiving objects',
  },
  { phase: 'resolving', pattern: /^(?:remote:\s*)?Resolving deltas:/iu, label: 'Resolving deltas' },
  {
    phase: 'checking-out',
    pattern: /^(?:Updating files|Checking out files):/iu,
    label: 'Checking out files',
  },
  { phase: 'starting', pattern: /^Cloning into\b/iu, label: 'Cloning repository' },
]

const PERCENT_PATTERN = /(\d{1,3})%/u
const LINE_SPLIT_PATTERN = /\r\n|\r|\n/u

/** Replaces any raw or URL-encoded copy of `secret` with `[redacted]`. */
export function redactCloneSecret(text: string, secret: string | null) {
  if (secret === null || secret.length === 0) return text
  let redacted = text.replaceAll(secret, '[redacted]')
  const encoded = encodeURIComponent(secret)
  if (encoded !== secret) redacted = redacted.replaceAll(encoded, '[redacted]')
  return redacted
}

function clampPercent(raw: string | undefined) {
  if (raw === undefined) return null
  const value = Number.parseInt(raw, DECIMAL_RADIX)
  if (!Number.isFinite(value)) return null
  return Math.max(MIN_PERCENT, Math.min(MAX_PERCENT, value))
}

function cleanProgressMessage(line: string, pattern: ProgressPattern, percent: number | null) {
  if (pattern.phase === 'starting') return 'Cloning repository…'
  const stripped = line.replace(/^remote:\s*/iu, '').trim()
  if (stripped.length > 0) return stripped
  return percent === null ? `${pattern.label}…` : `${pattern.label}: ${String(percent)}%`
}

/** Parses one `git clone --progress` stderr line into a progress update, or null if unrelated. */
export function parseGitCloneProgressLine(
  rawLine: string,
  operationId: string,
  secret: string | null = null,
) {
  const line = redactCloneSecret(rawLine, secret).trim()
  if (line.length === 0) return null
  const matched = PROGRESS_PATTERNS.find((entry) => entry.pattern.test(line))
  if (matched === undefined) return null
  const percent = clampPercent(PERCENT_PATTERN.exec(line)?.[1])
  const progress: RepositoryCloneProgress = {
    operationId,
    phase: matched.phase,
    percent,
    message: cleanProgressMessage(line, matched, percent),
  }
  return progress
}

/**
 * Incrementally decodes stderr chunks from `git clone --progress`, publishing deduplicated
 * progress updates and retaining a bounded redacted tail for failure classification.
 */
export function createGitCloneProgressParser(
  operationId: string,
  secret: string | null,
  onProgress: (progress: RepositoryCloneProgress) => void,
) {
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  let pending = ''
  const tailLines: string[] = []
  let lastKey = ''

  function recordLine(rawLine: string) {
    const redacted = redactCloneSecret(rawLine, secret).trim()
    if (redacted.length === 0) return
    tailLines.push(redacted)
    if (tailLines.length > MAX_TAIL_LINES) tailLines.shift()
    const parsed = parseGitCloneProgressLine(redacted, operationId, null)
    if (parsed === null) return
    const key = `${parsed.phase}:${String(parsed.percent)}:${parsed.message}`
    if (key === lastKey) return
    lastKey = key
    onProgress(parsed)
  }

  return {
    push(chunk: Uint8Array | string) {
      const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
      const parts = (pending + text).split(LINE_SPLIT_PATTERN)
      const nextPending = parts.pop() ?? ''
      pending =
        nextPending.length > MAX_PENDING_LINE_CHARS
          ? nextPending.slice(-MAX_PENDING_LINE_CHARS)
          : nextPending
      for (const line of parts) recordLine(line)
    },
    finish() {
      const remainder = pending + decoder.decode()
      pending = ''
      if (remainder.length > 0) recordLine(remainder)
      return tailLines.join('\n')
    },
  }
}
