import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const REPOSITORY_ROOT = new URL('../../../../', import.meta.url)

// All of website/src and website/public except the bundled docs (website/src/content/docs), which
// ship inside the app and change only with their own review. astro.config.ts is left out: its
// redirect comment names the retired Sessions CLI on purpose.
const WEBSITE_ROOT = fileURLToPath(new URL('website/', REPOSITORY_ROOT))
const SCANNED_DIRECTORIES = ['src', 'public']
const BUNDLED_DOCS = join('src', 'content', 'docs')
const TEXT_FILE = /\.(?:astro|ts|mdx?|css|txt|json|webmanifest|svg|html)$/u
const STALE_WORDING = [/\bunsigned\b/iu, /\bsessions cli\b/iu, /\bopenwaggle sessions\b/iu]
// macOS builds are signed, but Windows builds ship unsigned until a signer is funded (ADR 0069).
// The Download buttons (lib/app-download.ts, the landing hero) say so in these words only.
const WINDOWS_UNSIGNED_WORDING = [
  "caveat: 'experimental (unsigned)'",
  'Windows support is experimental and the installer is unsigned',
]
// A hard-coded release stage goes stale at the next promotion; the hero derives it instead.
const HARD_CODED_STAGE = /\b(?:alpha|beta|release candidate)\b/iu

function websiteFiles() {
  return SCANNED_DIRECTORIES.flatMap((directory) =>
    readdirSync(join(WEBSITE_ROOT, directory), { recursive: true, encoding: 'utf8' })
      .filter((file) => TEXT_FILE.test(file) && !file.includes('__tests__'))
      .map((file) => join(directory, file))
      .filter((file) => !file.startsWith(`${BUNDLED_DOCS}${sep}`)),
  )
}

describe('website wording outside the bundled docs', () => {
  it('does not call the app unsigned, except Windows on the Download buttons, or refer to the retired Sessions CLI', () => {
    const offenders = websiteFiles().flatMap((file) => {
      const text = WINDOWS_UNSIGNED_WORDING.reduce(
        (remaining, wording) => remaining.replaceAll(wording, ''),
        readFileSync(join(WEBSITE_ROOT, file), 'utf8'),
      )
      return STALE_WORDING.filter((pattern) => pattern.test(text)).map(
        (pattern) => `${file}: ${pattern}`,
      )
    })
    expect(offenders).toEqual([])
  })

  it('does not hard-code a release stage in a page or component', () => {
    const offenders = websiteFiles()
      .filter((file) => file.endsWith('.astro'))
      .filter((file) => HARD_CODED_STAGE.test(readFileSync(join(WEBSITE_ROOT, file), 'utf8')))
    expect(offenders).toEqual([])
  })
})
