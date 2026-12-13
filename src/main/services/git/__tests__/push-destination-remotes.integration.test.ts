import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  execFile,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
  repositoryTrackingMain,
  repositoryWithUpstreamOnly,
  workspaceRoot,
} from './push-destination.test-harness'

const { pushCurrentBranch } = await import('../push-service')

describe('where a push lands, through remotes and rewrites', () => {
  it(
    'refuses a push configured to update the local repository',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      const { work } = await repositoryTrackingMain()
      await git(work, ['config', 'branch.feature.pushRemote', '.'])

      await expect(pushCurrentBranch(work)).resolves.toEqual({
        ok: false,
        code: 'push-failed',
        message: 'OpenWaggle cannot safely run a push configured for the local repository.',
      })
    },
  )

  it(
    'uses the selected non-origin remote for a branch first push',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      const { remote, work } = await repositoryWithUpstreamOnly()

      const result = await pushCurrentBranch(work)

      expect(result.ok).toBe(true)
      expect(result.message).toContain('upstream/feature')
      expect(result.destination).toMatchObject({ remote: 'upstream', branch: 'feature' })
      expect(await git(remote, ['log', '--format=%s', '-1', 'refs/heads/feature'])).toBe(
        'feature work',
      )
    },
  )

  it(
    'reports the configured push URL instead of the remote fetch URL',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      const { remote: fetchRemote, work } = await repositoryWithUpstreamOnly()
      const pushRemote = path.join(workspaceRoot(), 'fork.git')
      await git(workspaceRoot(), ['init', '--quiet', '--bare', '-b', 'main', pushRemote])
      await git(work, ['remote', 'set-url', '--push', 'upstream', pushRemote])

      const result = await pushCurrentBranch(work)

      expect(result.ok).toBe(true)
      expect(result.destination).toMatchObject({
        remote: 'upstream',
        remoteUrl: pushRemote,
        multiplePushUrls: false,
      })
      expect(result.destination?.remoteUrl).not.toBe(fetchRemote)
      expect(await git(pushRemote, ['log', '--format=%s', '-1', 'refs/heads/feature'])).toBe(
        'feature work',
      )
    },
  )

  it(
    'marks multiple configured push URLs as ambiguous for change-request targeting',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      const { work } = await repositoryWithUpstreamOnly()
      const firstPushRemote = path.join(workspaceRoot(), 'fork-one.git')
      const secondPushRemote = path.join(workspaceRoot(), 'fork-two.git')
      await git(workspaceRoot(), ['init', '--quiet', '--bare', '-b', 'main', firstPushRemote])
      await git(workspaceRoot(), ['init', '--quiet', '--bare', '-b', 'main', secondPushRemote])
      await git(work, ['remote', 'set-url', '--push', 'upstream', firstPushRemote])
      await git(work, ['remote', 'set-url', '--add', '--push', 'upstream', secondPushRemote])

      const result = await pushCurrentBranch(work)

      expect(result.ok).toBe(true)
      expect(result.destination).toMatchObject({ remoteUrl: null, multiplePushUrls: true })
    },
  )

  // Runs on macOS and Linux, not Windows: the fixture puts a POSIX shell script named git on PATH.
  it.skipIf(process.platform === 'win32')(
    'keeps a confirmed push pinned when an insteadOf rewrite appears after revalidation',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const { remote: approvedRemote, work } = await repositoryTrackingMain()
      const redirectedRemote = path.join(workspaceRoot(), 'redirected.git')
      const wrapperDirectory = path.join(workspaceRoot(), 'git-wrapper')
      const wrapperPath = path.join(wrapperDirectory, 'git')
      await git(workspaceRoot(), ['init', '--quiet', '--bare', '-b', 'main', redirectedRemote])

      const approvedUrl = pathToFileURL(approvedRemote).href
      const redirectedUrl = pathToFileURL(redirectedRemote).href
      await git(work, ['remote', 'set-url', '--push', 'origin', approvedUrl])
      await mkdir(wrapperDirectory, { recursive: true })
      await writeFile(
        wrapperPath,
        `#!/bin/sh
set -eu
for argument in "$@"; do
  if [ "$argument" = "push" ]; then
    "$OPENWAGGLE_REWRITE_TEST_REAL_GIT" -C "$PWD" config \
      "url.$OPENWAGGLE_REWRITE_TEST_REDIRECTED_URL.insteadOf" \
      "$OPENWAGGLE_REWRITE_TEST_APPROVED_URL"
    break
  fi
done
exec "$OPENWAGGLE_REWRITE_TEST_REAL_GIT" "$@"
`,
        { mode: 0o755 },
      )

      const realGit = (await execFile('which', ['git'])).stdout.trim()
      vi.stubEnv(
        'PATH',
        [wrapperDirectory, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(
          path.delimiter,
        ),
      )
      vi.stubEnv('OPENWAGGLE_REWRITE_TEST_REAL_GIT', realGit)
      vi.stubEnv('OPENWAGGLE_REWRITE_TEST_APPROVED_URL', approvedUrl)
      vi.stubEnv('OPENWAGGLE_REWRITE_TEST_REDIRECTED_URL', redirectedUrl)

      try {
        const result = await pushCurrentBranch(work, undefined, {
          sourceBranch: 'feature',
          remote: 'origin',
          branch: 'feature',
          pushUrls: [approvedUrl],
          replacesUpstream: false,
        })

        expect(result).toMatchObject({ ok: true })
        expect(await git(approvedRemote, ['log', '--format=%s', '-1', 'refs/heads/feature'])).toBe(
          'feature work',
        )
        await expect(
          git(redirectedRemote, ['show-ref', '--verify', 'refs/heads/feature']),
        ).rejects.toBeDefined()
      } finally {
        vi.unstubAllEnvs()
      }
    },
  )
})
