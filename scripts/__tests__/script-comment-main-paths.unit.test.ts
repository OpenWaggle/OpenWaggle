import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

/**
 * A script's comment that names a main-process file sends the reader there, so the file must
 * exist: ADR 0089 moved several (the Pi package directory went to `src/main/boot/`).
 */
const ROOT = path.resolve(import.meta.dirname, '..', '..')
const SCRIPTS = path.join(ROOT, 'scripts')
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/u
const MAIN_DIRECTORY = 'src/main'
const MAIN_PATH = new RegExp(String.raw`\b${MAIN_DIRECTORY}/[\w./-]+\.(?:ts|tsx|mts)\b`, 'gu')
/** Tests and their fixtures name made-up files on purpose. */
const NAMES_MADE_UP_FILES = /(?:__tests__|fixtures)\/|\.test(?:-harness)?\.m?ts$/u

function scriptSources(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) return scriptSources(file)
    return /\.m?ts$/u.test(entry.name) ? [file] : []
  })
}

it('names only main-process files that exist in its comments', () => {
  const missing = scriptSources(SCRIPTS)
    .filter((file) => !NAMES_MADE_UP_FILES.test(path.relative(ROOT, file)))
    .flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => COMMENT_LINE.test(line))
        .flatMap((line) => [...line.matchAll(MAIN_PATH)].map((match) => match[0]))
        .filter((named) => !fs.existsSync(path.join(ROOT, named)))
        .map((named) => `${path.relative(ROOT, file)}: ${named}`),
    )
  expect(missing).toEqual([])
})
