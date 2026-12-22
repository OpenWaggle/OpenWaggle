import type {
  LinkedChangeRequestIdentity,
  LinkedChangeRequestProviderId,
} from '@shared/types/linked-change-request'
import {
  answeredByGitHub,
  linkedChangeRequestKey,
  parseChangeRequestUrl,
} from '@shared/utils/change-request-url'

/**
 * Where a shell starts a command: the start of the script or a segment, after an opening `(`,
 * `$(` or backtick, or after `do`, `then` or `else`, past `NAME=value` assignments and wrappers
 * such as `env` or `timeout 60`.
 */
const COMMAND_START =
  '(?:^|[;&|({`\\n]|\\b(?:do|then|else)\\s)\\s*(?:(?:\\w+=\\S*|env|time|nohup|command|exec|timeout\\s+\\S+)\\s+)*'

/** A create command must end its shell word: `gh pr create-x` is another command. */
const COMMAND_END = '(?=$|[\\s;&|)`])'

const CREATE_COMMANDS: readonly {
  readonly provider: LinkedChangeRequestProviderId
  readonly pattern: RegExp
}[] = [
  {
    provider: 'github',
    pattern: new RegExp(`${COMMAND_START}gh\\s+pr\\s+(?:create|new)${COMMAND_END}`, 'gu'),
  },
  {
    provider: 'gitlab',
    pattern: new RegExp(`${COMMAND_START}glab\\s+mr\\s+(?:create|new)${COMMAND_END}`, 'gu'),
  },
  {
    provider: 'tanstack-source',
    pattern: new RegExp(`${COMMAND_START}src\\s+pr\\s+(?:create|new)${COMMAND_END}`, 'gu'),
  },
]

/** Commands that print other requests' URLs: output beside them proves nothing was created. */
const LISTS_CHANGE_REQUESTS =
  /\b(?:gh\s+(?:pr\s+(?:list|status|view)|search\s+prs|api)|glab\s+(?:mr\s+(?:list|view)|api)|src\s+(?:pr\s+(?:list|view|status)|api))\b/u

const COMMAND_SEPARATORS = /&&|\|\||[;|&\n]/gu

/**
 * A create command that found the request already there prints that request's URL. gh says
 * `a pull request for branch "x" into branch "main" already exists:`, glab `Another open merge
 * request already exists for this source branch`, and src follows gh; any line that calls a pull,
 * merge or change request already existing counts.
 */
const ALREADY_EXISTS = /\b(?:pull|merge|change)[ -]requests?\b[^\n]*\balready exists\b/iu

/** A URL alone on its line, as `gh pr create`, `glab mr create` and `src pr create` print it. */
const URL_LINE = /^[ \t]*(https?:\/\/\S+)[ \t]*$/gmu

const HEREDOC_OPENER = /<<-?[ \t]*(['"]?)(\w+)\1/uy
const WORD_BOUNDARY = /[\s;&|(]/u
const MASK = '_'
/** An escape is a backslash and the character it escapes. */
const ESCAPE_LENGTH = 2
/** `$'` opens an ANSI-C quoted string. */
const ANSI_QUOTE_OPENER_LENGTH = 2
/** `<<<` opens a here-string, which has no body. */
const HERE_STRING_OPENER_LENGTH = 3

function endOfLine(script: string, from: number) {
  const end = script.indexOf('\n', from)
  return end === -1 ? script.length : end
}

function singleQuoteEnd(script: string, at: number) {
  const close = script.indexOf("'", at + 1)
  return close === -1 ? script.length : close + 1
}

function ansiQuoteEnd(script: string, at: number) {
  let index = at + ANSI_QUOTE_OPENER_LENGTH
  while (index < script.length && script[index] !== "'") {
    index += script[index] === '\\' ? ESCAPE_LENGTH : 1
  }
  return Math.min(index + 1, script.length)
}

function doubleQuoteEnd(script: string, at: number) {
  let index = at + 1
  while (index < script.length && script[index] !== '"') {
    index += script[index] === '\\' ? ESCAPE_LENGTH : 1
  }
  return Math.min(index + 1, script.length)
}

/** Where the body of a heredoc that starts after the newline at `newline` ends. */
function heredocBodyEnd(script: string, newline: number, tag: string) {
  let lineStart = newline + 1
  while (lineStart <= script.length) {
    const lineEnd = endOfLine(script, lineStart)
    if (script.slice(lineStart, lineEnd).trim() === tag) return lineEnd
    if (lineEnd >= script.length) return script.length
    lineStart = lineEnd + 1
  }
  return script.length
}

/** Where a piece of carried text starting at `index` ends, or null when code starts there. */
function carriedTextEnd(script: string, index: number, wordStart: boolean) {
  const char = script[index]
  if (char === '\\') return Math.min(index + ESCAPE_LENGTH, script.length)
  if (script.startsWith("$'", index)) return ansiQuoteEnd(script, index)
  if (char === "'") return singleQuoteEnd(script, index)
  if (char === '"') return doubleQuoteEnd(script, index)
  if (char === '#' && wordStart) return endOfLine(script, index)
  return null
}

/**
 * The script with the text it carries rather than runs (quoted strings, escapes, comments and
 * heredoc bodies) masked, keeping every position, so a command named inside a string or a
 * comment does not count as one that ran.
 */
export function maskCarriedShellText(script: string) {
  // UTF-16 units, so every position matches the script's own string indices.
  const masked = script.split('')
  const pendingHeredocs: string[] = []
  let wordStart = true
  let index = 0
  const mask = (end: number) => {
    // A newline inside a string or an escape does not separate commands, so it is masked too.
    for (let position = index; position < end; position += 1) masked[position] = MASK
    index = end
    wordStart = false
  }
  while (index < script.length) {
    const char = script[index] ?? ''
    if (char === '\n' && pendingHeredocs.length > 0) {
      for (const tag of pendingHeredocs.splice(0)) {
        const end = heredocBodyEnd(script, index, tag)
        index += 1
        // Newlines of the body are masked too: they do not separate commands.
        for (let position = index; position < end; position += 1) masked[position] = MASK
        index = end
      }
      continue
    }
    const carriedEnd = carriedTextEnd(script, index, wordStart)
    if (carriedEnd !== null) {
      mask(carriedEnd)
      continue
    }
    if (script.startsWith('<<<', index)) {
      index += HERE_STRING_OPENER_LENGTH
      wordStart = false
      continue
    }
    HEREDOC_OPENER.lastIndex = index
    const heredoc = char === '<' ? HEREDOC_OPENER.exec(script) : null
    const [, , tag] = heredoc ?? []
    if (tag !== undefined) {
      pendingHeredocs.push(tag)
      index = HEREDOC_OPENER.lastIndex
      wordStart = false
      continue
    }
    wordStart = WORD_BOUNDARY.test(char)
    index += 1
  }
  return masked.join('')
}

function createCount(code: string) {
  return CREATE_COMMANDS.reduce(
    (total, { pattern }) => total + [...code.matchAll(pattern)].length,
    0,
  )
}

interface ScriptSegment {
  readonly code: string
  readonly text: string
}

/** The script split at the separators in its code; each segment keeps its own carried text. */
function scriptSegments(script: string, code: string) {
  const segments: ScriptSegment[] = []
  let start = 0
  for (const separator of code.matchAll(COMMAND_SEPARATORS)) {
    segments.push({
      code: code.slice(start, separator.index),
      text: script.slice(start, separator.index),
    })
    start = separator.index + separator[0].length
  }
  segments.push({ code: code.slice(start), text: script.slice(start) })
  return segments
}

function namesNumber(text: string, number: number) {
  return new RegExp(`(?:^|[\\s#!/=("'])${number}(?=$|[\\s);&|/"'])`, 'u').test(text)
}

/**
 * The change requests a shell command created, read from its output: URLs alone on a line in the
 * output of a script that runs `gh pr create`, `glab mr create` or `src pr create`, for the
 * provider whose command ran. A URL the script itself names, or whose number another of its
 * commands names (`gh pr view 12`), existed before it ran. When the script also lists requests, or
 * prints more request URLs than it has create commands, none is taken: something else printed them.
 * Nor is any when the output says a request already existed: the URL beside it was not created.
 */
export function changeRequestsCreatedByCommand(script: string, output: string) {
  const code = maskCarriedShellText(script)
  const creates = createCount(code)
  if (creates === 0 || ALREADY_EXISTS.test(output)) return []
  const otherSegments = scriptSegments(script, code).filter(
    (segment) => createCount(segment.code) === 0,
  )
  if (otherSegments.some((segment) => LISTS_CHANGE_REQUESTS.test(segment.code))) return []
  const otherText = otherSegments.map((segment) => segment.text).join('\n')
  const creators = new Set(
    CREATE_COMMANDS.filter(({ pattern }) => [...code.matchAll(pattern)].length > 0).map(
      ({ provider }) => provider,
    ),
  )
  const created = new Map<string, LinkedChangeRequestIdentity>()
  for (const [, url = ''] of output.matchAll(URL_LINE)) {
    const identity = createdRequest(url, { script, otherText, creators })
    if (identity) created.set(linkedChangeRequestKey(identity), identity)
  }
  return created.size > creates ? [] : [...created.values()]
}

/** The request a printed URL names, when a create command of its provider made it. */
function createdRequest(
  url: string,
  ran: {
    readonly script: string
    readonly otherText: string
    readonly creators: ReadonlySet<LinkedChangeRequestProviderId>
  },
) {
  // gh answered with it, so a GitHub-shaped URL is on a GitHub host, Enterprise Server too.
  const identity = parseChangeRequestUrl(
    url,
    ran.creators.has('github') ? answeredByGitHub : undefined,
  )
  const fromCreator = identity?.provider ? ran.creators.has(identity.provider) : false
  if (!identity || identity.number === null || !fromCreator) return null
  if (ran.script.includes(url) || ran.script.includes(identity.url)) return null
  return namesNumber(ran.otherText, identity.number) ? null : identity
}
