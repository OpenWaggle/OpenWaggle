import { describe, expect, it } from 'vitest'
import { buildPlainGitCloneInvocation } from '../repository-clone-plain'
import { isSameCloneUrlRemote, parseCloneUrl } from '../repository-clone-url'

describe('parseCloneUrl', () => {
  it.each([
    [
      'https://github.com/acme/widgets.git',
      {
        transport: 'https',
        host: 'github.com',
        webAuthority: 'github.com',
        owner: 'acme',
        repositoryName: 'widgets',
        displayName: 'acme/widgets',
      },
    ],
    [
      'git@github.com:acme/widgets.git',
      {
        transport: 'ssh',
        host: 'github.com',
        webAuthority: 'github.com',
        owner: 'acme',
        repositoryName: 'widgets',
        displayName: 'acme/widgets',
      },
    ],
    [
      'ssh://git@github.com:22/acme/widgets',
      {
        transport: 'ssh',
        host: 'github.com',
        webAuthority: 'github.com',
        owner: 'acme',
        repositoryName: 'widgets',
        displayName: 'acme/widgets',
      },
    ],
    [
      'https://gitlab.example.test/acme/platform/widgets.git',
      {
        transport: 'https',
        host: 'gitlab.example.test',
        webAuthority: 'gitlab.example.test',
        owner: 'acme/platform',
        repositoryName: 'widgets',
        displayName: 'acme/platform/widgets',
      },
    ],
    [
      'https://source.tanstack.com/@mona/widgets.git',
      {
        transport: 'https',
        host: 'source.tanstack.com',
        webAuthority: 'source.tanstack.com',
        owner: 'mona',
        repositoryName: 'widgets',
        displayName: 'mona/widgets',
        hasAtOwnerPrefix: true,
      },
    ],
    [
      'https://git.unknown.example.test/solo-repo.git',
      {
        transport: 'https',
        host: 'git.unknown.example.test',
        webAuthority: 'git.unknown.example.test',
        owner: null,
        repositoryName: 'solo-repo',
        displayName: 'git.unknown.example.test/solo-repo',
      },
    ],
  ])('parses valid clone URL %s', (rawUrl, expected) => {
    const parsed = parseCloneUrl(rawUrl)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed).toMatchObject(expected)
    }
  })

  it.each([
    ['', 'empty URL'],
    ['file:///tmp/local-repo', 'file:// protocol'],
    ['ext::sh -c touch% /tmp/pwn', 'ext:: helper'],
    ['fd::17/foo', 'remote helper syntax'],
    ['http://github.com/acme/widgets.git', 'insecure http://'],
    ['git://github.com/acme/widgets.git', 'unauthenticated git://'],
    ['-u./evil', 'leading dash flag'],
    ['--upload-pack=evil', 'leading double-dash flag'],
    ['https://github.com/acme/widgets\n--config=evil', 'control character'],
    ['https://github.com/acme/my widgets.git', 'embedded space'],
    ['https://mona:secret@github.com/acme/widgets.git', 'embedded HTTPS password'],
    ['https://token@github.com/acme/widgets.git', 'embedded HTTPS username/token'],
    ['ssh://git:secret@github.com/acme/widgets.git', 'embedded SSH password'],
    ['git:secret@github.com:acme/widgets.git', 'embedded SCP password'],
    ['https://github.com/acme/../widgets.git', 'path traversal'],
    ['ssh://git@github.com/acme/./widgets.git', 'current-directory segment'],
    ['ssh://-oProxyCommand=evil/acme/widgets.git', 'option-like SSH host'],
    ['ssh://git@github.com/-oProxyCommand=evil', 'option-like path segment'],
    ['git@github.com:--upload-pack=evil', 'option-like SCP path'],
    ['https://github.com/acme/widgets?token=123', 'query parameter'],
    ['https://github.com/acme/widgets#readme', 'fragment'],
    ['/Users/mona/repos/widgets', 'local POSIX path'],
    ['./widgets', 'relative local path'],
    ['C:\\Users\\mona\\widgets', 'Windows drive path'],
  ])('refuses unsafe or unsupported URL %s (%s)', (rawUrl) => {
    const parsed = parseCloneUrl(rawUrl)
    expect(parsed.ok).toBe(false)
  })

  it('matches HTTPS and SSH remotes pointing to the same repository', () => {
    const target = parseCloneUrl('https://github.com/acme/widgets.git')
    expect(target.ok).toBe(true)
    if (!target.ok) return
    expect(isSameCloneUrlRemote('git@github.com:Acme/Widgets.git', target)).toBe(true)
    expect(isSameCloneUrlRemote('https://github.com/acme/other.git', target)).toBe(false)
    expect(isSameCloneUrlRemote('https://gitlab.example.test/acme/widgets.git', target)).toBe(false)
  })
})

describe('buildPlainGitCloneInvocation', () => {
  it('hardens plain-git clones without leaking provider tokens and defaults BatchMode SSH', () => {
    const invocation = buildPlainGitCloneInvocation({
      cloneUrl: 'https://git.unknown.example.test/acme/widgets.git',
      fullPath: '/work/projects/widgets',
      sshEnvironment: () => ({ GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }),
    })

    expect(invocation.args).toContain('core.fsmonitor=false')
    expect(invocation.args.some((arg) => arg.startsWith('core.hooksPath='))).toBe(true)
    expect(invocation.args.slice(-3)).toEqual([
      '--',
      'https://git.unknown.example.test/acme/widgets.git',
      '/work/projects/widgets',
    ])
    expect(invocation.env.GIT_ALLOW_PROTOCOL).toBe('https:ssh')
    expect(invocation.env.GIT_SSH_COMMAND).toBe('ssh -o BatchMode=yes')
    expect(invocation.env).not.toHaveProperty('OPENWAGGLE_GIT_HOST_TOKEN')
    expect(invocation.env).not.toHaveProperty('GIT_CONFIG_COUNT')
  })

  it('preserves user-configured GIT_SSH_COMMAND when present', () => {
    const invocation = buildPlainGitCloneInvocation({
      cloneUrl: 'git@git.unknown.example.test:acme/widgets.git',
      fullPath: '/work/projects/widgets',
      sshEnvironment: () => ({}),
    })

    expect(invocation.env).not.toHaveProperty('GIT_SSH_COMMAND')
    expect(invocation.env.GIT_ALLOW_PROTOCOL).toBe('https:ssh')
  })
})
