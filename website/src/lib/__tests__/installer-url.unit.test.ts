import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { INSTALL_SCRIPT_PATH } from '../../../../functions/_lib/request-log'
import {
  INSTALL_COMMAND,
  INSTALL_SCRIPT_URL,
  RAW_INSTALL_SCRIPT_URL,
  substituteInstallPlaceholders,
} from '../install-command'
import { docsPageFiles } from './docs-page-files'

const DOCS_PAGES = {
  published: 'website/src/content/docs',
  pending: 'website/src/content/package-docs-next',
}

const REPOSITORY_ROOT = new URL('../../../../', import.meta.url)

const SHORTCUT_PATH = new URL(INSTALL_SCRIPT_URL).pathname
/**
 * The Pages Functions that serve the shortcut. Pages routes `functions/install.ts` at `/install`
 * and `/install/`, and `functions/install.sh.ts` at `/install.sh`.
 */
const SHORTCUT_FUNCTIONS = ['install.sh.ts', 'install.ts']

function redirectRules() {
  return readFileSync(new URL('website/public/_redirects', REPOSITORY_ROOT), 'utf8')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.split(/\s+/u))
}

function read(file: string) {
  return readFileSync(new URL(file, REPOSITORY_ROOT), 'utf8')
}

describe('the openwaggle.ai/install shortcut', () => {
  // `curl -fsSL https://openwaggle.ai/install | bash` must reach the script, never a page.
  // functions/_lib/__tests__/install-script.unit.test.ts checks the redirect itself.
  it('is served by the install Functions, under the path their log line names', () => {
    expect(INSTALL_SCRIPT_PATH).toBe(SHORTCUT_PATH)
    for (const file of SHORTCUT_FUNCTIONS) {
      expect(existsSync(new URL(`functions/${file}`, REPOSITORY_ROOT)), file).toBe(true)
    }
    // Pages ignores a _redirects rule for a path a Function serves; these answer only when
    // Functions fail open, and must then send the same redirect.
    expect(redirectRules().filter(([source]) => source?.startsWith(SHORTCUT_PATH))).toEqual(
      ['/install', '/install/', '/install.sh'].map((source) => [
        source,
        RAW_INSTALL_SCRIPT_URL,
        '302',
      ]),
    )
  })

  // They cannot read install-command.ts, so they must not drift from it.
  it('is the command README.md and scripts/install.sh document', () => {
    // README.md tags its command with the campaign GitHub visitors come from; zsh needs the
    // quotes around a URL with `?`.
    expect(read('README.md')).toContain(`\ncurl -fsSL "${INSTALL_SCRIPT_URL}?ref=github" | bash\n`)
    const script = read('scripts/install.sh')
    expect(script).toContain(`\n# Usage: ${INSTALL_COMMAND}\n`)
    expect(script).toContain(`\n# ${RAW_INSTALL_SCRIPT_URL}\n`)
  })

  it('is written only through the placeholders on docs pages', () => {
    for (const page of docsPageFiles(DOCS_PAGES)) {
      expect(page.text, page.path).not.toContain(INSTALL_SCRIPT_URL)
      expect(page.text, page.path).not.toContain(RAW_INSTALL_SCRIPT_URL)
    }
  })

  it('starts every install command in the installation guide', () => {
    const guide = substituteInstallPlaceholders(
      read('website/src/content/docs/getting-started/installation.md'),
    )
    const commands = guide.match(/^curl .*$/gmu) ?? []
    expect(commands[0]).toBe(INSTALL_COMMAND)
    expect(commands.length).toBeGreaterThan(1)
    expect(
      commands.filter((command) => !command.startsWith(`curl -fsSL ${INSTALL_SCRIPT_URL} |`)),
    ).toEqual([])
    // The raw address appears once, as the link for reading the script first.
    expect(guide.split(`[${RAW_INSTALL_SCRIPT_URL}](${RAW_INSTALL_SCRIPT_URL})`)).toHaveLength(2)
  })

  it('has no page, asset, function or Astro redirect that would answer with HTML first', () => {
    for (const asset of ['install', 'install.sh', 'install.html']) {
      expect(existsSync(new URL(`website/public/${asset}`, REPOSITORY_ROOT))).toBe(false)
    }
    const pages = readdirSync(new URL('website/src/pages/', REPOSITORY_ROOT), {
      recursive: true,
      encoding: 'utf8',
    })
    expect(pages.filter((page) => page.startsWith('install'))).toEqual([])
    // Only the API, the Download buttons' redirect and the shortcut's own Functions; a root
    // `_middleware` would run first.
    const functions = readdirSync(new URL('functions/', REPOSITORY_ROOT), {
      encoding: 'utf8',
    })
    expect(functions.filter((entry) => entry !== '_lib').sort()).toEqual(
      ['api', 'download.ts', ...SHORTCUT_FUNCTIONS].sort(),
    )
    expect(read('website/astro.config.ts')).not.toMatch(/['"]\/install(?:\.sh)?\/?['"]/u)
  })
})
