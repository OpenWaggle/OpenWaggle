import { describe, expect, it } from 'vitest'
import { formatDisplayPath, formatDisplayPathsInText } from '../display-path'

/*
 * The unscoped Session worktree prefix was found with two regular expressions that repeat a
 * group per path segment over the whole text. On a long text with many slashes, such as
 * base64, each slash started a scan to the end of the run: 133 KB took 444 ms and 1.33 MB
 * about 55 s, and chat messages, tool output and pasted text all pass through here.
 */

/**
 * What the two expressions matched, with `~` at the start of a word taken like a drive (QA round
 * 20); the scan that replaced them must match exactly this.
 */
const OLD_WORKTREE_PREFIX =
  /(?:[a-z]:|(?<=^|[\s"'`<>|])~)?(?:[\\/][^\\/\s"'`<>|]+)*[\\/]\.openwaggle[\\/]worktrees[\\/][^\\/\r\n"'`<>|]+[\\/][^\\/\s"'`<>|]+[\\/]+/giu
const OLD_WORKTREE_ROOT =
  /(?:[a-z]:|(?<=^|[\s"'`<>|])~)?(?:[\\/][^\\/\s"'`<>|]+)*[\\/]\.openwaggle[\\/]worktrees[\\/][^\\/\r\n"'`<>|]+[\\/][^\\/\s"'`<>|]+(?=$|[\s"'`<>|)\]},:;!?])/giu

function oldFormatDisplayPathsInText(text: string) {
  return text.replace(OLD_WORKTREE_PREFIX, '').replace(OLD_WORKTREE_ROOT, '.')
}

/** [input, formatDisplayPathsInText(input, []), formatDisplayPath(input, [])] before the change. */
const PINNED: readonly (readonly [string, string, string])[] = [
  [
    'see /u/me/.openwaggle/worktrees/proj/sess/src/a.ts now',
    'see src/a.ts now',
    'see src/a.ts now',
  ],
  ['see /u/me/.openwaggle/worktrees/proj/sess now', 'see . now', '.'],
  ['"/u/me/.openwaggle/worktrees/proj/sess/src/a.ts"', '"src/a.ts"', '"src/a.ts"'],
  ['(/u/me/.openwaggle/worktrees/proj/sess), done', '(. done', '.'],
  ['/u/me/.openwaggle/worktrees/proj/sess: failed', '. failed', '.'],
  ['/u/me/.openwaggle/worktrees/proj/sess? yes', '. yes', '.'],
  ['/u/me/.openwaggle/worktrees/proj/sess/', '', '.'],
  ['/u/me/.openwaggle/worktrees/proj/sess//src//a.ts', 'src//a.ts', 'src/a.ts'],
  ['/u/me/.openwaggle/worktrees/My Project/sess/src/a.ts', 'src/a.ts', 'src/a.ts'],
  ['/u/me/.openwaggle/worktrees/My\tProject/sess/src/a.ts', 'src/a.ts', 'src/a.ts'],
  [
    '/u/me/.openwaggle/worktrees/proj\n/sess/src/a.ts',
    '/u/me/.openwaggle/worktrees/proj\n/sess/src/a.ts',
    '/u/me/.openwaggle/worktrees/proj\n/sess/src/a.ts',
  ],
  ['C:\\Users\\me\\.openwaggle\\worktrees\\proj\\sess\\src\\a.ts', 'src\\a.ts', 'src/a.ts'],
  ['c:/Users/me/.openwaggle/worktrees/proj/sess', '.', '.'],
  ['x c:/.openwaggle/worktrees/proj/sess/a', 'x a', 'x a'],
  ['D:/.openwaggle/worktrees/proj/sess/a', 'a', 'a'],
  ['/a//b/.openwaggle/worktrees/proj/sess/f', '/a/f', 'f'],
  ['/a/b c/.openwaggle/worktrees/proj/sess/f', '/a/b cf', '/a/b cf'],
  ['/.openwaggle/worktrees/proj/sess/f', 'f', 'f'],
  ['/u/.OpenWaggle/WorkTrees/proj/sess/f', 'f', 'f'],
  ['/u/.openwaggle/worktrees/p/s/.openwaggle/worktrees/q/t/file', 'file', 'file'],
  ['/u/.openwaggle/worktrees/p/s/x/.openwaggle/worktrees/q/t', 'x.', 'x/.openwaggle/worktrees/q/t'],
  [
    '/u/.openwaggle/worktrees/p/s and /v/.openwaggle/worktrees/q/t/file',
    '. and file',
    '/u/.openwaggle/worktrees/p/s and file',
  ],
  [
    '/u/.openwaggle/worktrees/p/s/.openwaggle/worktrees/',
    '.openwaggle/worktrees/',
    '.openwaggle/worktrees',
  ],
  ['/u/.openwaggle/worktrees/p/s//.openwaggle/worktrees/q/t/f', '.openwaggle/worktrees/q/t/f', 'f'],
  ['/u/.openwaggle/worktrees/p/sess)/f', 'f', 'f'],
  ['/u/.openwaggle/worktrees/p/s)x/f', 'f', 'f'],
  ['/u/.openwaggle/worktrees/p/s)x', '.', '.'],
  ['/u/.openwaggle/worktrees/p/a:b;c', '.', '.'],
  ['/u/.openwaggle/worktrees/p/a:b;c/d', 'd', 'd'],
  ['/u/.openwaggle/worktrees/p/a!b?c|d', '.|d', '.'],
  ['/u/.openwaggle/worktrees/p', '/u/.openwaggle/worktrees/p', '/u/.openwaggle/worktrees/p'],
  ['/u/.openwaggle/worktrees//p/s/f', '/u/.openwaggle/worktrees//p/s/f', 'f'],
  ['https://host/u/.openwaggle/worktrees/p/s/f', 'https:/f', 'httpf'],
  ['/u/c:/d/.openwaggle/worktrees/p/s/f', 'f', 'f'],
  ['/u\\v/w/.openwaggle/worktrees/p/s/f', 'f', 'f'],
  [
    '/u/.openwaggle/worktrees/p/s/f /v/.openwaggle/worktrees',
    'f /v/.openwaggle/worktrees',
    'f /v/.openwaggle/worktrees',
  ],
  ['a/b/.openwaggle/worktrees/p/s', 'a.', '.'],
  ['</.openwaggle/worktrees/p/s>', '<.>', '.'],
  ['/u/\u017f/.openwaggle/worktrees/p/s/f', 'f', 'f'],
  ['/u/.openwaggle/wor\u212atree\u017f/p/s/f', 'f', 'f'],
  ['/u\u00a0v/.openwaggle/worktrees/p/s/f', '/u\u00a0vf', '/u\u00a0vf'],
  ['\u017f:/.openwaggle/worktrees/p/s/f', 'f', 'f'],
  ['/u/\ud83d\ude00/.openwaggle/worktrees/p/\ud83d\ude00/f', 'f', 'f'],
]

/** A small deterministic generator, so a failing case can be replayed. */
function seededRandom(seed: number) {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

const PIECES = [
  '/',
  '\\',
  '//',
  '.openwaggle',
  '.OpenWaggle',
  'worktrees',
  'wor\u212Atree\u017F',
  '/.openwaggle/worktrees/',
  'p',
  'sess',
  'My Project',
  'c:',
  'Z:',
  '\u017F:',
  '~',
  'x~',
  ':',
  ' ',
  '\t',
  '\n',
  '"',
  "'",
  '<',
  '|',
  ')',
  ']',
  ',',
  ';',
  '?',
  '!',
  '\u00A0',
  '\u{1F600}',
]

function randomText(random: () => number) {
  const length = 1 + Math.floor(random() * 14)
  let text = ''
  for (let index = 0; index < length; index += 1) {
    text += PIECES[Math.floor(random() * PIECES.length)]
  }
  return text
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Random base64 of `length` characters: letters, digits, '+' and a '/' in every 64. */
function base64Text(length: number) {
  const random = seededRandom(7)
  const characters: string[] = []
  for (let index = 0; index < length; index += 1) {
    characters.push(BASE64_ALPHABET[Math.floor(random() * BASE64_ALPHABET.length)] ?? 'A')
  }
  return characters.join('')
}

const TWO_MEGABYTES = 2 * 1024 * 1024
/**
 * The scan takes 0.4 to 5 ms for these texts. The expressions it replaced took 0.67 s to 1.2 s
 * each on Bun, whose engine gives up on long backtracking, and grew with the square of the length
 * on Node and in Electron (1.33 MB took about 55 s there). The bound sits 60 times above the scan,
 * so a loaded CI worker does not miss it, and still less than half the old expressions' fastest.
 */
const GENEROUS_BOUND_MS = 300
const SLOW_TEST_TIMEOUT_MS = 60_000

describe('unscoped Session worktree paths', () => {
  it.each(PINNED)('shortens %j as before', (input, inText, asPath) => {
    expect(formatDisplayPathsInText(input, [])).toBe(inText)
    expect(formatDisplayPath(input, [])).toBe(asPath)
  })

  it('matches what the old expressions matched on random texts', () => {
    const random = seededRandom(20_260_514)
    for (let round = 0; round < 20_000; round += 1) {
      const text = randomText(random)
      expect(formatDisplayPathsInText(text, []), JSON.stringify(text)).toBe(
        oldFormatDisplayPathsInText(text),
      )
    }
  })

  it.each([
    ['a 2 MB base64 text', () => base64Text(TWO_MEGABYTES)],
    [
      'a 2 MB base64 text that ends in a worktree path',
      () => `${base64Text(TWO_MEGABYTES)}/.openwaggle/worktrees/p/s/f`,
    ],
    [
      'a 2 MB base64 text with a worktree path after a double slash',
      () => `${base64Text(TWO_MEGABYTES)}//x/.openwaggle/worktrees/p/s/f`,
    ],
    [
      'a 2 MB base64 text whose only "//" comes before a worktree path at its end',
      () => `${base64Text(TWO_MEGABYTES).replaceAll('//', '/x/')}//x/.openwaggle/worktrees/p/s/f`,
    ],
  ])(
    'shortens %s in linear time',
    (_name, build) => {
      const text = build()
      const startedAt = performance.now()

      const shortened = formatDisplayPathsInText(text, [])

      expect(performance.now() - startedAt).toBeLessThan(GENEROUS_BOUND_MS)
      expect(shortened.length).toBeLessThanOrEqual(text.length)
    },
    SLOW_TEST_TIMEOUT_MS,
  )
})

/*
 * QA round 20: the Host writes the home folder as `~` in a sentence it sends, and the prefix
 * started at the slash after it, so the failed-launch card showed Git's
 * '~/.openwaggle/worktrees/F1/workspace-…/.git' as '~.git'. `~` goes with the path, as a drive
 * letter does.
 */
describe('a Session worktree path under `~`', () => {
  it.each([
    ["of '~/.openwaggle/worktrees/F1/workspace-1/.git': gone", "of '.git': gone"],
    ['see ~/.openwaggle/worktrees/p/s now', 'see . now'],
    ['~\\.openwaggle\\worktrees\\p\\s\\src\\a.ts', 'src\\a.ts'],
    // There `~` ends a folder's name: the path starts at the slash, as before.
    ['x~/.openwaggle/worktrees/p/s/f', 'x~f'],
  ])('shortens %j to %j', (input, shown) => {
    expect(formatDisplayPathsInText(input, [])).toBe(shown)
  })

  it('takes `~` with the path when the text is a path', () => {
    expect(formatDisplayPath('~/.openwaggle/worktrees/p/s', [])).toBe('.')
    expect(formatDisplayPath('~/.openwaggle/worktrees/p/s/src/a.ts', [])).toBe('src/a.ts')
  })
})
