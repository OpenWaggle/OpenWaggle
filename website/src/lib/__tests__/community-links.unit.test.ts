import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DISCORD_INVITE_URL, DISCORD_URL } from '../community'

const REPOSITORY_ROOT = new URL('../../../../', import.meta.url)

const SHORTCUT_PATH = new URL(DISCORD_URL).pathname

function read(file: string) {
  return readFileSync(new URL(file, REPOSITORY_ROOT), 'utf8')
}

function redirectRules() {
  return read('website/public/_redirects')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.split(/\s+/u))
}

describe('the openwaggle.ai/discord shortcut', () => {
  it('redirects /discord and /discord/ to the community server invite', () => {
    expect(DISCORD_INVITE_URL).toMatch(/^https:\/\/discord\.gg\/[A-Za-z0-9-]+$/u)
    expect(redirectRules().filter(([source]) => source?.startsWith(SHORTCUT_PATH))).toEqual(
      [SHORTCUT_PATH, `${SHORTCUT_PATH}/`].map((source) => [source, DISCORD_INVITE_URL, '302']),
    )
  })

  // They cannot read community.ts, so they must not drift from it.
  it.each([
    'README.md',
    'CONTRIBUTING.md',
    '.github/ISSUE_TEMPLATE/config.yml',
    'website/src/content/docs/developer-guide/contributing.md',
  ])('is the address %s links to', (file) => {
    const text = read(file)
    expect(text).toContain(DISCORD_URL)
    expect(text).not.toContain('discord.gg/')
  })

  // Pages Functions run before _redirects, and a page or asset at the path would answer first.
  it('has no page or asset that would answer before the redirect', () => {
    for (const asset of ['discord', 'discord.html']) {
      expect(existsSync(new URL(`website/public/${asset}`, REPOSITORY_ROOT))).toBe(false)
    }
    const pages = readdirSync(new URL('website/src/pages/', REPOSITORY_ROOT), {
      recursive: true,
      encoding: 'utf8',
    })
    expect(pages.filter((page) => page.startsWith('discord'))).toEqual([])
    const functions = readdirSync(new URL('functions/', REPOSITORY_ROOT), {
      encoding: 'utf8',
    })
    // `_lib` holds helpers, download.ts serves only /download and the install files only /install
    // and /install.sh; a root `_middleware` would run for /discord too.
    expect(functions.filter((entry) => entry !== '_lib').sort()).toEqual(
      ['api', 'download.ts', 'install.sh.ts', 'install.ts'].sort(),
    )
    expect(read('website/astro.config.ts')).not.toMatch(/['"]\/discord\/?['"]/u)
  })
})
