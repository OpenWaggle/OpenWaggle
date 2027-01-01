import { describe, expect, it } from 'vitest'
import { classifyUrlCloneFailure } from '../repository-clone-failure'

function classify(
  transport: 'https' | 'ssh',
  stderr: string,
  overrides: { readonly cancelled?: boolean; readonly timedOut?: boolean } = {},
) {
  return classifyUrlCloneFailure({
    host: 'git.unknown.example.test',
    displayName: 'acme/widgets',
    transport,
    result: { stdout: '', stderr, code: 128, ...(overrides.timedOut ? { timedOut: true } : {}) },
    stderrTail: stderr,
    cancelled: overrides.cancelled ?? false,
  })
}

describe('classifyUrlCloneFailure', () => {
  it('points an SSH authentication failure at the key, agent and known_hosts', () => {
    expect(classify('ssh', 'git@git.unknown.example.test: Permission denied (publickey).')).toEqual(
      {
        ok: false,
        code: 'signed-out',
        message:
          'Could not authenticate with git.unknown.example.test. Check your SSH key, ssh-agent, and known_hosts for git.unknown.example.test, then try again.',
      },
    )
  })

  it('points an HTTPS authentication failure at the person’s own Git credentials', () => {
    expect(
      classify('https', "fatal: Authentication failed for 'https://x/acme/widgets.git/'"),
    ).toMatchObject({
      code: 'signed-out',
      message: expect.stringContaining('Check your Git credentials for git.unknown.example.test'),
    })
  })

  it('does not read an SSH-only message as an authentication failure over HTTPS', () => {
    expect(classify('https', 'Permission denied (publickey).')).not.toMatchObject({
      code: 'signed-out',
    })
  })

  it.each([
    ['fatal: repository not found', 'no-access'],
    ['fatal: unable to access: Could not resolve host: git.unknown.example.test', 'network'],
    ["fatal: destination path 'x' already exists and is not an empty directory.", 'folder-exists'],
    ['fatal: the remote hung up unexpectedly', 'unknown'],
  ])('classifies %s as %s', (stderr, code) => {
    expect(classify('https', stderr)).toMatchObject({ ok: false, code })
  })

  it('names the last line of an unknown failure', () => {
    expect(classify('ssh', 'remote: something\nfatal: the remote hung up unexpectedly')).toEqual({
      ok: false,
      code: 'unknown',
      message: 'Could not clone acme/widgets: fatal: the remote hung up unexpectedly',
    })
  })

  it('reports a timeout as a network failure and a cancel as cancelled', () => {
    expect(classify('https', '', { timedOut: true })).toMatchObject({ code: 'network' })
    expect(classify('https', 'fatal: anything', { cancelled: true })).toEqual({
      ok: false,
      code: 'cancelled',
      message: 'Clone cancelled.',
    })
  })
})
