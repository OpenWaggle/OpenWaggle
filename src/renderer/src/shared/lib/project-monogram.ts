/**
 * The project monogram (CONTEXT.md): the two capital letters a project shows when no image is
 * found, and the hue of its tile.
 */

/** How many hues a monogram tile can take: `--color-series-1` to `-6`, set in `globals.css`. */
export const PROJECT_HUE_COUNT = 6

const WORD_SEPARATORS = /[-_./@\s]+/u
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]/gu
const CAPITAL = /\p{Lu}/u
const MONOGRAM_LENGTH = 2
const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

function firstLetters(text: string, count: number) {
  return Array.from(text).slice(0, count).join('')
}

/**
 * Up to two capital letters for a project's displayed name:
 * 1. Two or more capitals: the first two (`TC-mapping` → TC, `OpenWaggle` → OW).
 * 2. Else two or more words: each of the first two words' first letter (`project-knowledge` → PK).
 * 3. Else the word's first two letters (`gosafe` → GO). A one-letter name gives one letter.
 * Words split on `-`, `_`, `.`, `/`, `@` and whitespace; symbols other than letters and digits are
 * dropped, and digits count as letters.
 */
export function projectMonogram(name: string) {
  const words = name
    .split(WORD_SEPARATORS)
    .map((word) => word.replace(NOT_LETTER_OR_DIGIT, ''))
    .filter((word) => word !== '')
  const capitals = Array.from(words.join('')).filter((letter) => CAPITAL.test(letter))
  const letters =
    capitals.length >= MONOGRAM_LENGTH
      ? capitals.slice(0, MONOGRAM_LENGTH).join('')
      : words.length >= MONOGRAM_LENGTH
        ? words
            .slice(0, MONOGRAM_LENGTH)
            .map((word) => firstLetters(word, 1))
            .join('')
        : firstLetters(words[0] ?? '', MONOGRAM_LENGTH)
  return letters.toUpperCase()
}

/** Capitals about as wide as their font size; a pair with one sets smaller to fit its tile. */
const WIDE_LETTERS = new Set(['M', 'W'])

/**
 * Whether a monogram's letters need the smaller size: two letters with an `M` or `W` among them
 * (`MC`, `WW`) nearly fill or overflow the tile at the usual size (PR #825 QA).
 */
export function isWideMonogram(letters: string) {
  const characters = Array.from(letters)
  return (
    characters.length >= MONOGRAM_LENGTH && characters.some((letter) => WIDE_LETTERS.has(letter))
  )
}

/** A hue index from the project's path, so one project always looks the same (FNV-1a hash). */
export function projectHueIndex(projectPath: string) {
  let hash = FNV_OFFSET
  for (const unit of projectPath) {
    hash = Math.imul(hash ^ (unit.codePointAt(0) ?? 0), FNV_PRIME) >>> 0
  }
  return hash % PROJECT_HUE_COUNT
}
