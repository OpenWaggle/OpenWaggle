import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  expectedChecksum,
  RELEASE_CHECKS,
  type ReleaseCheck,
  type ReleaseCheckContext,
  verifyStandaloneRelease,
} from '../standalone-release-checks'
import { standaloneReleaseSource } from '../standalone-release-fetch'
import type { StandaloneRelease } from '../standalone-release-source'
import { checksumsFor, fakeReleaseServer } from './standalone-update.test-support'

const TARBALL = 'openwaggle-host-1.2.0-linux-x64.tar.gz'
const DIGEST = 'a'.repeat(64)
const INSTALL_SCRIPT = path.resolve(import.meta.dirname, '../../../../../scripts/install.sh')

function contextFor(input: {
  readonly checksums?: string
  readonly sha256?: string
  readonly version?: string
}) {
  const files = input.checksums === undefined ? {} : { 'SHA256SUMS.txt': input.checksums }
  const tag = `v${input.version ?? '1.2.0'}`
  const server = fakeReleaseServer([{ tag, files }])
  const release: StandaloneRelease = {
    tag,
    version: input.version ?? '1.2.0',
    assets: Object.keys(files).map((name) => ({
      name,
      url: `https://releases.test/download/${tag}/${name}`,
    })),
  }
  return {
    release,
    artifact: { name: TARBALL, path: '/tmp/unused', sha256: input.sha256 ?? DIGEST },
    source: standaloneReleaseSource({ fetch: server.fetch }),
  } satisfies ReleaseCheckContext
}

describe('standalone Host release checks (ADR 0095)', () => {
  // The installer and the updater must verify a release the same way: one list, same entries.
  it('lists the same ordered, versioned checks as install.sh --server', async () => {
    const script = await fs.readFile(INSTALL_SCRIPT, 'utf8')
    const list = /^RELEASE_CHECKS=\(\n([\s\S]*?)\n\)/mu.exec(script)?.[1] ?? ''
    const entries = [...list.matchAll(/"([^:"]+):([^:"]+):[^"]+"/gu)].map(
      ([, since, name]) => `${since}:${name}`,
    )

    expect(entries).toEqual(RELEASE_CHECKS.map((check) => `${check.since}:${check.name}`))
    expect(entries).toEqual(['0.0.0:sha256-checksum'])
  })

  it('passes a tarball whose SHA-256 matches its SHA256SUMS.txt entry', async () => {
    const checksums = checksumsFor({ 'other.tar.gz': 'b'.repeat(64), [TARBALL]: DIGEST })

    await expect(verifyStandaloneRelease(contextFor({ checksums }))).resolves.toEqual([
      'sha256-checksum',
    ])
  })

  it.each([
    [
      'a checksum mismatch',
      { checksums: checksumsFor({ [TARBALL]: 'c'.repeat(64) }) },
      'Checksum mismatch',
    ],
    ['no SHA256SUMS.txt in the release', {}, 'does not include SHA256SUMS.txt'],
    [
      'no entry for the tarball',
      { checksums: checksumsFor({ 'other.tar.gz': DIGEST }) },
      'does not list a valid SHA-256',
    ],
    [
      'an entry that is not a SHA-256',
      { checksums: checksumsFor({ [TARBALL]: 'abc' }) },
      'does not list a valid SHA-256',
    ],
  ])('refuses %s, with no override', async (_case, input, message) => {
    await expect(verifyStandaloneRelease(contextFor(input))).rejects.toThrow(message)
  })

  it('reads a checksum entry written in binary mode', () => {
    expect(expectedChecksum(`${DIGEST.toUpperCase()} *${TARBALL}\n`, TARBALL)).toBe(DIGEST)
  })

  it('runs the checks in order and only those that apply to the release version', async () => {
    const ran: string[] = []
    const check = (since: string, name: string) => {
      const entry: ReleaseCheck = {
        since,
        name,
        run: async () => {
          ran.push(name)
        },
      }
      return entry
    }
    const context = contextFor({ version: '1.2.0' })

    await expect(
      verifyStandaloneRelease(context, [
        check('0.0.0', 'first'),
        check('1.3.0', 'later'),
        check('1.2.0', 'second'),
      ]),
    ).resolves.toEqual(['first', 'second'])
    expect(ran).toEqual(['first', 'second'])
  })

  it('refuses a release when no check applies, or the list is empty', async () => {
    const later: ReleaseCheck = { since: '2.0.0', name: 'later', run: async () => undefined }

    await expect(verifyStandaloneRelease(contextFor({}), [later])).rejects.toThrow(
      'No release check applied',
    )
    await expect(verifyStandaloneRelease(contextFor({}), [])).rejects.toThrow(
      'No release check applied',
    )
  })
})
