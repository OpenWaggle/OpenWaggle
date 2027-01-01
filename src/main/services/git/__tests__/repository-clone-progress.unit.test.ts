import {
  normalizeCloneRepositoryIdentity,
  repositoryCloneOperationSchema,
} from '@shared/schemas/repository-clone'
import { safeDecodeUnknown } from '@shared/schema'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { RepositoryCloneProgress, RepositoryCloneResult } from '@shared/types/repository-clone'
import { describe, expect, it, vi } from 'vitest'
import { parseRemoteLocation } from '../../source-control/remote-location'
import { buildCloneGitInvocation, classifyCloneFailure, httpsCloneUrl } from '../repository-clone'
import { finalizeCloneOutcome } from '../repository-clone-process'
import { isSameCloneRepository, validateCloneDestinationNames } from '../repository-clone-inspect'
import {
  createGitCloneProgressParser,
  parseGitCloneProgressLine,
  redactCloneSecret,
} from '../repository-clone-progress'

const GITHUB_REPO: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
}

const SOURCE_REPO: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.tanstack.com',
  owner: 'acme',
  repository: 'widgets',
}

const GITLAB_REPO: SourceControlRepositoryIdentity = {
  provider: 'gitlab',
  host: 'gitlab.example.test',
  owner: 'acme/platform',
  repository: 'widgets',
}

describe('repository clone progress & redaction', () => {
  it.each([
    ["Cloning into '/work/widgets'...", 'starting', null, 'Cloning repository…'],
    [
      'remote: Enumerating objects: 142, done.',
      'counting',
      null,
      'Enumerating objects: 142, done.',
    ],
    ['remote: Counting objects:  45% (64/142)', 'counting', 45, 'Counting objects:  45% (64/142)'],
    [
      'remote: Compressing objects:  80% (40/50)',
      'compressing',
      80,
      'Compressing objects:  80% (40/50)',
    ],
    [
      'Receiving objects:  62% (88/142), 1.24 MiB | 2.10 MiB/s',
      'receiving',
      62,
      'Receiving objects:  62% (88/142), 1.24 MiB | 2.10 MiB/s',
    ],
    [
      'Resolving deltas: 100% (32/32), done.',
      'resolving',
      100,
      'Resolving deltas: 100% (32/32), done.',
    ],
    ['Updating files:  50% (12/24)', 'checking-out', 50, 'Updating files:  50% (12/24)'],
    [
      'Checking out files: 100% (24/24), done.',
      'checking-out',
      100,
      'Checking out files: 100% (24/24), done.',
    ],
  ] as const)('parses %s into %s (%s)', (line, phase, percent, message) => {
    expect(parseGitCloneProgressLine(line, 'op-1')).toEqual({
      operationId: 'op-1',
      phase,
      percent,
      message,
    })
  })

  it('ignores non-progress lines and redacts raw and URL-encoded tokens', () => {
    expect(parseGitCloneProgressLine('fatal: repository not found', 'op-1')).toBeNull()
    const secret = 'ghp_secret+token/123'
    expect(
      redactCloneSecret(
        `fatal: https://x-access-token:${secret}@github.com and ${encodeURIComponent(secret)}`,
        secret,
      ),
    ).toBe('fatal: https://x-access-token:[redacted]@github.com and [redacted]')
  })

  it('splits CR/LF chunks incrementally, deduplicates identical updates, and redacts tail', () => {
    const events: RepositoryCloneProgress[] = []
    const secret = 'tok_live_secret_999'
    const parser = createGitCloneProgressParser('op-2', secret, (progress) => events.push(progress))
    const encoder = new TextEncoder()
    parser.push(encoder.encode('Receiving objects:  25% (1/4)\rReceiving objects:  25% (1/4)\r'))
    parser.push(encoder.encode('Receiving objects: 100% (4/4), done.\n'))
    parser.push(encoder.encode(`fatal: failed with ${secret}`))
    const tail = parser.finish()

    expect(events).toEqual([
      {
        operationId: 'op-2',
        phase: 'receiving',
        percent: 25,
        message: 'Receiving objects:  25% (1/4)',
      },
      {
        operationId: 'op-2',
        phase: 'receiving',
        percent: 100,
        message: 'Receiving objects: 100% (4/4), done.',
      },
    ])
    expect(tail).not.toContain(secret)
    expect(tail).toContain('[redacted]')
  })

  it('caps the pending line buffer when a remote streams long output without line breaks', () => {
    const parser = createGitCloneProgressParser('op-cap', null, () => undefined)
    const encoder = new TextEncoder()
    parser.push(encoder.encode('a'.repeat(12_000)))
    parser.push(encoder.encode('END_MARKER'))
    const tail = parser.finish()

    expect(tail.length).toBeLessThanOrEqual(8_192)
    expect(tail.endsWith('END_MARKER')).toBe(true)
  })
})

describe('repository clone URLs, hardening, destination names and error classification', () => {
  it('builds canonical HTTPS clone URLs for GitHub, TanStack Source and GitLab', () => {
    expect(httpsCloneUrl(GITHUB_REPO)).toBe('https://github.com/acme/widgets.git')
    expect(httpsCloneUrl({ ...GITHUB_REPO, host: 'GitHub.COM' })).toBe(
      'https://github.com/acme/widgets.git',
    )
    expect(httpsCloneUrl(SOURCE_REPO)).toBe('https://source.tanstack.com/@acme/widgets.git')
    expect(httpsCloneUrl(GITLAB_REPO)).toBe('https://gitlab.example.test/acme/platform/widgets.git')
  })

  it.each([
    { ...GITHUB_REPO, host: 'evil.test@github.com' },
    { ...GITHUB_REPO, host: 'github.com/extra' },
    { ...GITHUB_REPO, owner: 'acme/nested' },
    { ...GITHUB_REPO, owner: '..' },
    { ...GITHUB_REPO, owner: 'acme?foo=1' },
    { ...GITHUB_REPO, owner: 'acme#frag' },
    { ...GITHUB_REPO, repository: 'widgets@evil' },
    { ...GITHUB_REPO, repository: 'bad name' },
    { ...GITHUB_REPO, repository: 'bad\u0000name' },
    { ...GITLAB_REPO, owner: 'acme//widgets' },
    { ...GITLAB_REPO, owner: 'acme/../escape' },
  ] as const)('rejects unsafe repository identity %j in schema and httpsCloneUrl', (badRepo) => {
    expect(normalizeCloneRepositoryIdentity(badRepo)).toBeNull()
    expect(() => httpsCloneUrl(badRepo)).toThrow(/Invalid repository/u)
    expect(
      safeDecodeUnknown(repositoryCloneOperationSchema, {
        action: 'inspect',
        parentDirectory: '/work',
        folderName: 'widgets',
        repository: badRepo,
      }),
    ).toMatchObject({ success: false })
  })

  it('hardens clone arguments, forces English Git locale, and passes token only via OPENWAGGLE_GIT_HOST_TOKEN', () => {
    vi.stubEnv('LC_ALL', 'es_ES.UTF-8')
    const token = 'ghp_never_in_argv_or_url'
    const invocation = buildCloneGitInvocation({
      cloneUrl: httpsCloneUrl(GITHUB_REPO),
      fullPath: '/work/widgets',
      credential: { host: 'github.com', token },
    })

    expect(invocation.args.join(' ')).not.toContain(token)
    expect(invocation.args).toContain('core.fsmonitor=false')
    expect(invocation.args).toContain('fetch.recurseSubmodules=false')
    expect(invocation.args).toContain('submodule.recurse=false')
    expect(invocation.args).toContain('gc.auto=0')
    expect(invocation.args).toContain('maintenance.auto=false')
    expect(invocation.args.some((arg) => arg.startsWith('core.hooksPath='))).toBe(true)
    expect(invocation.env.GIT_ALLOW_PROTOCOL).toBe('https')
    expect(invocation.env.LC_ALL).toBe('')
    expect(invocation.env.LC_MESSAGES).toBe('C')
    expect(invocation.env.LC_CTYPE).toBe('es_ES.UTF-8')
    expect(invocation.env.OPENWAGGLE_GIT_HOST_TOKEN).toBe(token)
    expect(invocation.env.GIT_CONFIG_COUNT).toBe('2')
    vi.unstubAllEnvs()
  })

  it.each([
    ['', 'widgets', 'Choose a parent folder.'],
    ['relative/path', 'widgets', 'Parent folder must be an absolute path.'],
    ['/work', '', 'Enter a folder name.'],
    ['/work', '.', 'Folder name must be a single folder name'],
    ['/work', '..', 'Folder name must be a single folder name'],
    ['/work', '../escape', 'Folder name must be a single folder name'],
    ['/work', 'nested/dir', 'Folder name must be a single folder name'],
    ['/work', 'nested\\dir', 'Folder name must be a single folder name'],
    ['/work', 'bad\u0000name', 'Folder name must be a single folder name'],
  ])('rejects invalid destination (%s, %s)', (parent, folder, expected) => {
    const validated = validateCloneDestinationNames(parent, folder)
    expect(validated.ok).toBe(false)
    if (!validated.ok) expect(validated.reason).toContain(expected)
  })

  it('matches same repository across HTTPS/SSH and provider case rules', () => {
    const ghHttps = parseRemoteLocation('https://github.com/Acme/Widgets.git')
    const ghSsh = parseRemoteLocation('git@github.com:acme/widgets.git')
    const srcHttps = parseRemoteLocation('https://source.tanstack.com/@ACME/WIDGETS.git')
    const glExact = parseRemoteLocation('https://gitlab.example.test/acme/platform/widgets.git')
    const glWrongCase = parseRemoteLocation('https://gitlab.example.test/Acme/platform/widgets.git')
    const otherRepo = parseRemoteLocation('https://github.com/acme/other.git')

    expect(ghHttps && isSameCloneRepository(ghHttps, GITHUB_REPO)).toBe(true)
    expect(ghSsh && isSameCloneRepository(ghSsh, GITHUB_REPO)).toBe(true)
    expect(srcHttps && isSameCloneRepository(srcHttps, SOURCE_REPO)).toBe(true)
    expect(glExact && isSameCloneRepository(glExact, GITLAB_REPO)).toBe(true)
    expect(glWrongCase && isSameCloneRepository(glWrongCase, GITLAB_REPO)).toBe(false)
    expect(otherRepo && isSameCloneRepository(otherRepo, GITHUB_REPO)).toBe(false)
  })

  it('classifies clone failures into plain categories and redacts tokens', () => {
    const secret = 'tok_classify_secret'
    const signIn = {
      credential: { host: 'github.com', token: secret },
      credentialLabel: 'gh account mona',
      missingHint: null,
    }
    const baseResult = { stdout: '', stderr: '', code: 1 }
    const classify = (
      stderrTail: string,
      extra: {
        readonly timedOut?: boolean
        readonly aborted?: boolean
        readonly cancelled?: boolean
      } = {},
    ) => {
      const { cancelled = false, ...resultFlags } = extra
      return classifyCloneFailure({
        repository: GITHUB_REPO,
        signIn,
        result: { ...baseResult, ...resultFlags },
        stderrTail,
        cancelled,
      })
    }

    const signedOut = classify(
      `fatal: Authentication failed for 'https://x-access-token:${secret}@github.com/acme/widgets.git'`,
    )
    expect(signedOut).toMatchObject({
      ok: false,
      code: 'signed-out',
      message: expect.stringContaining('gh account mona'),
    })
    if (!signedOut.ok) expect(signedOut.message).not.toContain(secret)

    expect(classify('remote: Repository not found.')).toMatchObject({
      ok: false,
      code: 'no-access',
    })
    expect(
      classify(
        "fatal: destination path '/work/widgets' already exists and is not an empty directory.",
      ),
    ).toMatchObject({ ok: false, code: 'folder-exists' })
    expect(classify('', { timedOut: true })).toMatchObject({ ok: false, code: 'network' })
    expect(classify('', { aborted: true, cancelled: true })).toMatchObject({
      ok: false,
      code: 'cancelled',
      message: 'Clone cancelled.',
    })
  })

  const hostStopResult: RepositoryCloneResult = {
    ok: false,
    code: 'unknown',
    message:
      'OpenWaggle stopped the clone because the Session Host was restarting or shutting down. Try again.',
  }
  const netFailure: RepositoryCloneResult = { ok: false, code: 'network', message: 'net' }
  const cancelledFailure: RepositoryCloneResult = {
    ok: false,
    code: 'cancelled',
    message: 'Clone cancelled.',
  }
  const accessFailure: RepositoryCloneResult = { ok: false, code: 'no-access', message: 'denied' }
  const okResult: RepositoryCloneResult = { ok: true, projectPath: '/work/widgets', cloned: true }

  it.each([
    [
      'host-stopping while not cancelled',
      netFailure,
      'host-stopping' as const,
      false,
      hostStopResult,
    ],
    [
      'host-stopping after user cancel',
      cancelledFailure,
      'host-stopping' as const,
      true,
      cancelledFailure,
    ],
    ['limit timeout keeps network wording', netFailure, 'limit' as const, false, netFailure],
    ['normal failure passes through', accessFailure, null, false, accessFailure],
    ['ok: true passes through', okResult, 'host-stopping' as const, false, okResult],
  ])('finalizeCloneOutcome: %s', (_label, classified, stopped, cancelled, expected) => {
    expect(finalizeCloneOutcome(classified, stopped, cancelled)).toEqual(expected)
  })
})
