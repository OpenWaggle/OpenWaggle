import { describe, expect, it } from 'vitest'
import { changelogAnchor } from '../../website/src/lib/changelog'
import {
  EMBED_DESCRIPTION_LIMIT,
  announcementDescription,
  buildAnnouncement,
  buildPing,
  discordNotes,
  type PublishedRelease,
} from '../discord-release-announcement'

const ROLE_ID = '1476187129712476202'

function appRelease(version: string, body = '### Fixes\n\n- **chat:** fix a thing ([#1](u))') {
  const release: PublishedRelease = {
    tagName: `v${version}`,
    body,
    url: `https://github.com/OpenWaggle/OpenWaggle/releases/tag/v${version}`,
    isDraft: false,
    publishedAt: '2026-12-06T17:27:37Z',
  }
  return release
}

const PACKAGE_RELEASE: PublishedRelease = {
  tagName: 'extension-sdk-v0.3.1',
  body: '## [0.3.1](https://compare) (2026-11-16)\n\n\n### Bug Fixes\n\n* **license:** open the project',
  url: 'https://github.com/OpenWaggle/OpenWaggle/releases/tag/extension-sdk-v0.3.1',
  isDraft: false,
}

describe('buildAnnouncement', () => {
  it.each([
    ['1.0.0-alpha.3', 'Alpha'],
    ['1.0.0-beta.53', 'Beta'],
    ['1.0.0-rc.1', 'RC'],
    ['1.0.0', 'Stable'],
  ])('labels app version %s as %s and links its changelog entry', (version, label) => {
    const [embed] = buildAnnouncement({ kind: 'app', release: appRelease(version) }).embeds
    expect(embed.title).toBe(`OpenWaggle ${version}`)
    expect(embed.url).toBe(appRelease(version).url)
    expect(embed.footer.text).toBe(`OpenWaggle desktop app · ${label}`)
    expect(embed.timestamp).toBe('2026-12-06T17:27:37Z')
    expect(embed.description).toContain(
      `[Changelog](https://openwaggle.ai/changelog/#${changelogAnchor(version)})`,
    )
  })

  it.each([
    ['a Stable app version with the role', 'app', '1.0.0', ROLE_ID, true],
    ['a Stable app version without a role', 'app', '1.0.0', undefined, false],
    ['a release candidate', 'app', '1.0.0-rc.1', ROLE_ID, false],
    ['a Beta', 'app', '1.0.0-beta.53', ROLE_ID, false],
  ] as const)('pings the Release pings role only for %s', (_name, kind, version, role, pings) => {
    const input = {
      kind,
      release: appRelease(version),
      ...(role === undefined ? {} : { pingRoleId: role }),
    }
    // The announcement goes to following servers, where this server's role does not exist, and
    // @everyone, @here and user mentions in PR titles never notify anyone.
    expect(buildAnnouncement(input).allowed_mentions).toEqual({ parse: [], roles: [] })
    expect(buildPing(input)).toEqual(
      pings
        ? {
            content: `<@&${ROLE_ID}> OpenWaggle ${version} is out.`,
            allowed_mentions: { parse: [], roles: [ROLE_ID] },
          }
        : undefined,
    )
  })

  it('announces a package version under its npm name, without the changelog heading or a ping', () => {
    const input = { kind: 'package', release: PACKAGE_RELEASE, pingRoleId: ROLE_ID } as const
    const [embed] = buildAnnouncement(input).embeds
    expect(embed.title).toBe('@openwaggle/extension-sdk 0.3.1')
    expect(embed.description).toBe(
      '**Bug Fixes**\n\n* **license:** open the project\n\n' +
        `[GitHub Release](${PACKAGE_RELEASE.url}) · [npm](https://www.npmjs.com/package/@openwaggle/extension-sdk/v/0.3.1)`,
    )
    expect(buildPing(input)).toBeUndefined()
    expect(embed.timestamp).toBeUndefined()
  })

  it.each([
    ['an app tag for a package', 'package', 'v1.0.0'],
    ['a package tag for the app', 'app', 'extension-sdk-v0.3.1'],
    ['an unknown prerelease stage', 'app', 'v1.0.0-nightly.1'],
  ] as const)('refuses %s', (_name, kind, tagName) => {
    expect(() => buildAnnouncement({ kind, release: { ...PACKAGE_RELEASE, tagName } })).toThrow()
  })
})

describe('discordNotes', () => {
  it('turns headings into bold lines but leaves code fences alone', () => {
    expect(discordNotes('### Highlights\n\nText\n\n```md\n## not a heading\n```')).toBe(
      '**Highlights**\n\nText\n\n```md\n## not a heading\n```',
    )
  })

  it('closes a fence only with its own marker, as the changelog parsers do', () => {
    expect(discordNotes('~~~md\n```\n## still code\n~~~\n## Heading')).toBe(
      '~~~md\n```\n## still code\n~~~\n**Heading**',
    )
  })
})

describe('announcementDescription', () => {
  const links = '[GitHub Release](https://example.test)'

  it('cuts long notes at a whole line that fits and points to the full notes', () => {
    const notes = Array.from({ length: 400 }, (_, index) => `- change number ${index}`).join('\n')
    const description = announcementDescription(notes, links)
    expect(description.length).toBeLessThanOrEqual(EMBED_DESCRIPTION_LIMIT)
    expect(description.endsWith(`…\n\nRead the full notes: ${links}`)).toBe(true)
    const kept = description.slice(0, description.indexOf('\n…'))
    expect(notes.startsWith(`${kept}\n`)).toBe(true)
  })

  it('closes a code fence the cut leaves open', () => {
    const notes = `Intro\n\`\`\`\n${'code line\n'.repeat(600)}\`\`\``
    const description = announcementDescription(notes, links)
    expect(description.length).toBeLessThanOrEqual(EMBED_DESCRIPTION_LIMIT)
    expect(description).toMatch(/code line\n```\n…\n\nRead the full notes/u)
  })

  it.each(['~~~', '`````'])(
    'closes a %s fence the cut leaves open with its own marker',
    (marker) => {
      const notes = `Intro\n${marker}\n\`\`\`\n${'code line\n'.repeat(600)}${marker}`
      const description = announcementDescription(notes, links)
      expect(description.length).toBeLessThanOrEqual(EMBED_DESCRIPTION_LIMIT)
      expect(description).toContain(`code line\n${marker}\n…\n\nRead the full notes`)
    },
  )

  it('cuts a single line longer than the limit', () => {
    const description = announcementDescription('x'.repeat(EMBED_DESCRIPTION_LIMIT * 2), links)
    expect(description.length).toBeLessThanOrEqual(EMBED_DESCRIPTION_LIMIT)
  })
})
