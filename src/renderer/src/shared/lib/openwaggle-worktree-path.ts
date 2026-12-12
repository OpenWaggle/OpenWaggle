/**
 * Finds the storage path of an OpenWaggle Session worktree in any text
 * (`<drive:>/<dirs>/.openwaggle/worktrees/<project>/<session>`) without knowing the root, in one
 * pass. It matches exactly what these two expressions matched, as JavaScript runs them:
 *
 *   prefix: (?:[a-z]:|(?<=^|B)~)?(?:[\\/]N+)*[\\/]\.openwaggle[\\/]worktrees[\\/]P+[\\/]N+[\\/]+
 *   root:   (?:[a-z]:|(?<=^|B)~)?(?:[\\/]N+)*[\\/]\.openwaggle[\\/]worktrees[\\/]P+[\\/]N+(?=$|[\s"'`<>|)\]},:;!?])
 *
 * with the flags `giu`, N = [^\\/\s"'`<>|], P = [^\\/\r\n"'`<>|] and B = [\s"'`<>|]. A `~` at the
 * start of a word is the home folder, which the Host writes in place of it (QA round 20). The
 * repeated directory group made them quadratic: every slash of a long text without spaces, such
 * as base64, began a scan to the end of that text. Here each `/.openwaggle/worktrees/` is found
 * once and the path around it is walked from there. `display-path-worktree.unit.test.ts`
 * compares the two.
 */

const WORKTREE_ANCHOR = /[\\/]\.openwaggle[\\/]worktrees[\\/]/giu
const DRIVE_LETTER = /^[a-z]$/iu
/** A drive is a letter and a colon (`c:`). */
const DRIVE_LENGTH = 2
/** The home folder is `~`. */
const HOME_LENGTH = 1
/** Characters a directory or Session name cannot hold, besides the separators. */
const NAME_BREAK = /[\s"'`<>|]/u
/** Characters a project name cannot hold, besides the separators: it may hold spaces. */
const PROJECT_NAME_BREAK = /[\r\n"'`<>|]/u
/** Punctuation that may end a worktree root inside a sentence, as in "(…/session)". */
const ROOT_END_PUNCTUATION = new Set([')', ']', '}', ',', ':', ';', '!', '?'])

type TailEnd = (text: string, nameStart: number) => number | null

interface WorktreeAnchor {
  /** The separator before `.openwaggle`. */
  readonly start: number
  /** Where the project name begins. */
  readonly end: number
}

function isSeparator(character: string | undefined) {
  return character === '/' || character === '\\'
}

function isNameCharacter(character: string | undefined) {
  return character !== undefined && !isSeparator(character) && !NAME_BREAK.test(character)
}

function isProjectNameCharacter(character: string | undefined) {
  return character !== undefined && !isSeparator(character) && !PROJECT_NAME_BREAK.test(character)
}

function runEnd(text: string, from: number, accepts: (character: string | undefined) => boolean) {
  let index = from
  while (accepts(text[index])) index += 1
  return index
}

/** The Session name after `worktrees/<project>/`, or null when there is none. */
function sessionName(text: string, projectStart: number) {
  const projectEnd = runEnd(text, projectStart, isProjectNameCharacter)
  if (projectEnd === projectStart || !isSeparator(text[projectEnd])) return null
  const start = projectEnd + 1
  const end = runEnd(text, start, isNameCharacter)
  return end === start ? null : { start, end }
}

/** The prefix ends after the separators that follow the Session name. */
const prefixTailEnd: TailEnd = (text, projectStart) => {
  const session = sessionName(text, projectStart)
  if (!session || !isSeparator(text[session.end])) return null
  return runEnd(text, session.end, isSeparator)
}

/**
 * The root ends where the Session name does, at the end of the text or before a character no
 * name holds; failing that, before the last punctuation inside the name, as the old expression
 * gave back characters until its lookahead held.
 */
const rootTailEnd: TailEnd = (text, projectStart) => {
  const session = sessionName(text, projectStart)
  if (!session) return null
  const after = text[session.end]
  if (after === undefined || NAME_BREAK.test(after)) return session.end
  for (let index = session.end - 1; index > session.start; index -= 1) {
    if (ROOT_END_PUNCTUATION.has(text[index] ?? '')) return index
  }
  return null
}

/**
 * Whether the directory group cannot run through `index`: a character no name holds, or a
 * separator right after another one (the group has no empty names).
 */
function breaksPath(text: string, index: number) {
  const character = text[index]
  if (character === undefined || NAME_BREAK.test(character)) return true
  return isSeparator(character) && isSeparator(text[index - 1])
}

function worktreeAnchors(text: string) {
  const anchors: WorktreeAnchor[] = []
  const pattern = new RegExp(WORKTREE_ANCHOR)
  for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
    anchors.push({ start: found.index, end: found.index + found[0].length })
    // Anchors may share a separator ("/.openwaggle/worktrees/.openwaggle/worktrees/").
    pattern.lastIndex = found.index + 1
  }
  return anchors
}

/**
 * Where the leftmost path ending at `anchorStart` begins: the first separator after the last
 * break, at or after `from`, with a drive letter in front of it when there is one.
 */
function pathStart(text: string, anchorStart: number, from: number) {
  let bound = from
  for (let index = anchorStart; index > from; index -= 1) {
    if (breaksPath(text, index)) {
      bound = index
      break
    }
  }
  let start = bound
  while (!isSeparator(text[start])) start += 1
  const hasDrive =
    start - DRIVE_LENGTH >= from &&
    text[start - 1] === ':' &&
    DRIVE_LETTER.test(text[start - DRIVE_LENGTH] ?? '')
  if (hasDrive) return start - DRIVE_LENGTH
  const before = text[start - HOME_LENGTH - 1]
  const hasHome =
    start - HOME_LENGTH >= from &&
    text[start - 1] === '~' &&
    (before === undefined || NAME_BREAK.test(before))
  return hasHome ? start - HOME_LENGTH : start
}

/** The [start, end) ranges the old expression replaced, left to right. */
function worktreeMatches(text: string, tailEnd: TailEnd) {
  const anchors = worktreeAnchors(text)
  const matches: (readonly [number, number])[] = []
  let from = 0
  for (let first = 0; first < anchors.length; first += 1) {
    const anchor = anchors[first]
    if (!anchor || anchor.start < from) continue
    let end = tailEnd(text, anchor.end)
    if (end === null) continue
    const start = pathStart(text, anchor.start, from)
    // The directory group is greedy: the path runs to the last worktree it can reach unbroken.
    let checkedUntil = anchor.start
    for (let next = first + 1; next < anchors.length; next += 1) {
      const candidate = anchors[next]
      if (!candidate) break
      let broken = false
      for (let index = checkedUntil + 1; index <= candidate.start && !broken; index += 1) {
        broken = breaksPath(text, index)
      }
      if (broken) break
      checkedUntil = candidate.start
      end = tailEnd(text, candidate.end) ?? end
    }
    matches.push([start, end])
    from = end
  }
  return matches
}

function replaceMatches(text: string, tailEnd: TailEnd, replacement: string) {
  const matches = worktreeMatches(text, tailEnd)
  if (matches.length === 0) return text
  let result = ''
  let cursor = 0
  for (const [start, end] of matches) {
    result += text.slice(cursor, start) + replacement
    cursor = end
  }
  return result + text.slice(cursor)
}

/** Removes every `<…>/.openwaggle/worktrees/<project>/<session>/` prefix. */
export function removeWorktreePrefixes(text: string) {
  return replaceMatches(text, prefixTailEnd, '')
}

/** Replaces every bare `<…>/.openwaggle/worktrees/<project>/<session>` with `.`. */
export function replaceWorktreeRoots(text: string) {
  return replaceMatches(text, rootTailEnd, '.')
}

export function containsWorktreeRoot(text: string) {
  return worktreeMatches(text, rootTailEnd).length > 0
}
