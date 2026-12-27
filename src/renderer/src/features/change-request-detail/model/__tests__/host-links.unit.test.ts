import { describe, expect, it } from 'vitest'
import { hostFilesUrl, hostFileUrl } from '../../code/change-request-code-files'
import { commitUrl } from '../commit-url'

/* Links to a request's commits and files on its host, for each provider (ADR 0109). */

const SOURCE_REQUEST = 'https://source.tanstack.com/@acme/tools/pull/7'
const OID = '0123456789abcdef0123456789abcdef01234567'

describe('links on the host', () => {
  // Checked against the `tanstack-source` case of `commitUrl` in commit-url.ts: TanStack Source's
  // commits had no link. The shape is the one `src` writes (`commitUrl` in its CLI).
  it('opens a TanStack Source commit on its repository’s commit page', () => {
    expect(commitUrl(SOURCE_REQUEST, 'tanstack-source', OID)).toBe(
      `https://source.tanstack.com/@acme/tools/commit/${OID}`,
    )
    expect(commitUrl(`${SOURCE_REQUEST}/`, 'tanstack-source', OID)).toBe(
      `https://source.tanstack.com/@acme/tools/commit/${OID}`,
    )
  })

  // Failed against commit-url.ts, which put the host's commit id into each address as it came.
  it('escapes a commit id that would reshape the address, on every host', () => {
    const odd = 'abc?x=1#y/../z'
    const escaped = 'abc%3Fx%3D1%23y%2F..%2Fz'
    expect(commitUrl('https://github.com/acme/app/pull/7', 'github', odd)).toBe(
      `https://github.com/acme/app/pull/7/commits/${escaped}`,
    )
    expect(commitUrl('https://gitlab.com/acme/app/-/merge_requests/2', 'gitlab', odd)).toBe(
      `https://gitlab.com/acme/app/-/merge_requests/2/diffs?commit_id=${escaped}`,
    )
    expect(commitUrl(SOURCE_REQUEST, 'tanstack-source', odd)).toMatch(
      new RegExp(`/commit/${escaped}$`, 'u'),
    )
  })

  // Checked against `repository === null ? null` in commit-url.ts: an address of another shape
  // gets no link rather than a made-up one.
  it('draws no commit link for a TanStack Source address of another shape', () => {
    expect(commitUrl('https://source.tanstack.com/acme/tools', 'tanstack-source', OID)).toBeNull()
  })

  // Checked against the `tanstack-source` case of `hostFilesUrl` in change-request-code-files.ts:
  // the changed files opened the request's conversation. `?tab=files` is what `src pr diff --web`
  // opens.
  it('opens TanStack Source’s changed files for the list and for one file', async () => {
    expect(hostFilesUrl('tanstack-source', SOURCE_REQUEST)).toBe(`${SOURCE_REQUEST}?tab=files`)
    expect(await hostFileUrl('tanstack-source', SOURCE_REQUEST, 'src/app.ts')).toBe(
      `${SOURCE_REQUEST}?tab=files`,
    )
  })
})
