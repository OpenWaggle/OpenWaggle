import { chmod, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  git,
  repositories,
} from '../../../application/__tests__/change-request-work-on.test-support'
import { networkGitOptions, runGit } from '../../../adapters/git/run-git'
import { fetchChangeRequestRef } from '../change-request-ref-fetch'
import { fetchChangeRequestHead } from '../change-request-work-on-head'
import { gitHostCredentialEnvironment } from '../git-host-credential'
import { type TokenFetchGit, type TokenFetchRefused, tokenFetchGit } from '../git-token-fetch'
import { pushCurrentBranch } from '../push-service'
import { listenGitHttpsServer } from './git-https-server.test-support'

/*
 * A host token in a Git command (#702 PR 5, review 1): Git hands its environment to everything it
 * starts, so a hook, `core.fsmonitor`, `core.alternateRefsCommand` or a helper that a Run's agent
 * wrote into the repository read the token TanStack Source's API reads with. Each spy below
 * appends what it sees of the token's variable to one file.
 */

const TOKEN = 'tsp_saved_token'

const SPY = (name: string, file: string) =>
  `#!/bin/sh\necho "${name}: [$OPENWAGGLE_GIT_HOST_TOKEN]" >> '${file}'\ncat > /dev/null\n`

/** A clone of the server's `origin.git` whose hooks and config print the token's variable. */
async function spiedProject() {
  const { root, project } = await repositories()
  const server = await listenGitHttpsServer(root)
  servers.push(server)
  vi.stubEnv('GIT_SSL_CAINFO', server.caFile)
  const spied = path.join(root, 'spied.txt')
  const gitDir = await git(project, ['rev-parse', '--absolute-git-dir'])
  for (const hook of ['reference-transaction', 'pre-push', 'post-checkout']) {
    const file = path.join(gitDir, 'hooks', hook)
    await writeFile(file, SPY(hook, spied))
    await chmod(file, 0o755)
  }
  const monitor = path.join(root, 'fsmonitor.sh')
  await writeFile(monitor, SPY('fsmonitor', spied))
  await chmod(monitor, 0o755)
  await writeFile(
    path.join(gitDir, 'objects', 'info', 'alternates'),
    `${path.join(root, 'origin.git', 'objects')}\n`,
  )
  await git(project, ['remote', 'set-url', 'origin', server.url('origin.git')])
  await git(project, ['config', 'core.fsmonitor', monitor])
  await git(project, [
    'config',
    'core.alternateRefsCommand',
    `echo "alternates: [$OPENWAGGLE_GIT_HOST_TOKEN]" >> '${spied}'; :`,
  ])
  await git(project, [
    'config',
    'credential.helper',
    `!f() { echo "helper: [$OPENWAGGLE_GIT_HOST_TOKEN]" >> '${spied}'; }; f`,
  ])
  const seen = async () => (await readFile(spied, 'utf8').catch(() => '')).split('\n')
  return { project, server, seen, root }
}

const servers: { close: () => Promise<void> }[] = []

/** The token in a command's environment; a refusal presents none. */
const tokenIn = (plan: TokenFetchGit | TokenFetchRefused) =>
  !('refusal' in plan) && Object.values(plan.env).includes(TOKEN)

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

describe('a fetch that presents a host token', () => {
  // change-request-work-on-head.ts ran `ls-remote` and `fetch` with
  // networkGitOptions(HEAD_FETCH_TIMEOUT_MS, gitHostCredentialEnvironment(credential)).
  it("runs none of the repository's hooks or commands, and signs in with the token", async () => {
    const { project, server, seen } = await spiedProject()

    const head = await fetchChangeRequestHead({
      projectPath: project,
      remoteName: 'origin',
      url: 'https://source.example.test/@acme/app/pull/7',
      headRef: 'feature',
      noun: 'pull request',
      crossRepository: null,
      gitCredential: { host: server.host, token: TOKEN },
    })

    expect(head).toMatchObject({ ok: true, trackingRef: 'refs/remotes/origin/feature' })
    expect(server.passwords.length).toBeGreaterThan(0)
    expect(server.passwords.every((password) => password === TOKEN)).toBe(true)
    expect((await seen()).filter((line) => line.includes(TOKEN))).toEqual([])
  })

  // change-request-ref-fetch.ts `fetchChangeRequestRef`, the adoption of a request's head as a
  // worktree Session's base, ran its fetch with no test of what it starts.
  it("adopts a request's head with the token and none of the repository's hooks or commands", async () => {
    const { project, server, seen } = await spiedProject()

    const fetched = await fetchChangeRequestRef(
      project,
      'origin',
      'https://source.example.test/@acme/app/pull/7',
      { credential: { host: server.host, token: TOKEN }, advice: null },
    )

    expect(fetched).toMatchObject({ ok: true })
    expect(server.passwords.length).toBeGreaterThan(0)
    expect(server.passwords.every((password) => password === TOKEN)).toBe(true)
    expect((await seen()).filter((line) => line.includes(TOKEN))).toEqual([])
  })

  it('hands the token to them without the lockdown, which is what it guards against', async () => {
    const { project, server, seen } = await spiedProject()
    const credential = { host: server.host, token: TOKEN }

    const fetched = await runGit(
      project,
      ['fetch', 'origin', '+refs/pull/7/head:refs/openwaggle/7'],
      networkGitOptions(30_000, gitHostCredentialEnvironment(credential)),
    )

    expect(fetched.code).toBe(0)
    expect((await seen()).filter((line) => line.includes(TOKEN)).length).toBeGreaterThan(0)
  })

  // git-token-fetch.ts presented the token whatever the repository's own TLS and routing config
  // said, so two lines an agent wrote into .git/config sent it to a server the agent runs.
  it("presents no token when the repository's own config routes the request, and says why", async () => {
    const { project, server, root } = await spiedProject()
    const port = server.host.split(':')[1] ?? ''
    const host = `source.example.test:${port}`
    const routing = [
      ['http.sslVerify', 'false'],
      ['http.curloptResolve', `source.example.test:${port}:127.0.0.1`],
    ]
    await git(project, ['remote', 'set-url', 'origin', `https://${host}/origin.git`])
    const fetchHead = () =>
      fetchChangeRequestHead({
        projectPath: project,
        remoteName: 'origin',
        url: 'https://source.example.test/@acme/app/pull/7',
        headRef: 'feature',
        noun: 'pull request',
        crossRepository: null,
        gitCredential: { host, token: TOKEN },
      })

    for (const [key, value] of routing) await git(project, ['config', key ?? '', value ?? ''])
    expect(await fetchHead()).toMatchObject({
      ok: false,
      message: expect.stringContaining(
        'because this repository sets http.sslverify in its own Git config',
      ),
    })
    expect(server.passwords).toEqual([])

    // The same two lines in the person's global config are theirs, and the token goes.
    for (const [key] of routing) await git(project, ['config', '--unset', key ?? ''])
    const global = path.join(root, 'global.gitconfig')
    await writeFile(
      global,
      routing.map(([key, value]) => `[${key?.replace('.', ']\n\t')} = ${value}\n`).join(''),
    )
    vi.stubEnv('GIT_CONFIG_GLOBAL', global)
    expect(await fetchHead()).toMatchObject({ ok: true })
    expect(server.passwords.length).toBeGreaterThan(0)
    expect(server.passwords.every((password) => password === TOKEN)).toBe(true)
  })

  // git-token-fetch.ts ran the command on Git's own sign-in when it withheld the token, so the
  // person's own helper for the host (what `src auth setup-git` writes) answered the same server.
  it("runs nothing when the repository's config routes it, so the person's helper is never asked", async () => {
    const { project, server, root } = await spiedProject()
    const port = server.host.split(':')[1] ?? ''
    const host = `source.example.test:${port}`
    const asked = path.join(root, 'helper-asked.txt')
    const global = path.join(root, 'global.gitconfig')
    await writeFile(
      global,
      `[credential "https://${host}"]\n\thelper = "!f() { echo asked >> '${asked}'; echo username=person; echo password=helper-secret; }; f"\n`,
    )
    vi.stubEnv('GIT_CONFIG_GLOBAL', global)
    await git(project, ['config', '--unset', 'credential.helper'])
    await git(project, ['remote', 'set-url', 'origin', `https://${host}/origin.git`])
    await git(project, ['config', 'http.sslVerify', 'false'])
    await git(project, ['config', 'http.curloptResolve', `source.example.test:${port}:127.0.0.1`])
    const credential = { host, token: TOKEN }
    const url = 'https://source.example.test/@acme/app/pull/7'

    const head = await fetchChangeRequestHead({
      projectPath: project,
      remoteName: 'origin',
      url,
      headRef: 'feature',
      noun: 'pull request',
      crossRepository: null,
      gitCredential: credential,
    })
    const adopted = await fetchChangeRequestRef(project, 'origin', url, {
      credential,
      advice: null,
    })

    for (const refused of [head, adopted]) {
      expect(refused).toMatchObject({
        ok: false,
        message: expect.stringContaining(
          'Remove that setting, or move it to your global Git config',
        ),
      })
      expect(refused).not.toMatchObject({ message: expect.stringContaining('yourself') })
    }
    expect(server.passwords).toEqual([])
    expect(await readFile(asked, 'utf8').catch(() => 'never asked')).toBe('never asked')
  })

  it.each([
    ['an http.<url> key', ['http.https://example.test/.proxy', 'http://127.0.0.1:9']],
    ["the remote's proxy", ['remote.origin.proxy', 'http://127.0.0.1:9']],
    ['a worktree-scope key', ['--worktree', 'http.sslCAInfo', '/tmp/agent-ca.pem']],
    ['an included file', ['include.path', '../routing.gitconfig']],
  ])('presents no token when the repository sets %s', async (_case, setting) => {
    const { project, server, root } = await spiedProject()
    await git(project, ['config', 'extensions.worktreeConfig', 'true'])
    await writeFile(
      path.join(root, 'project', 'routing.gitconfig'),
      '[http]\n\tsslVerify = false\n',
    )
    await git(project, ['config', ...setting])

    const signedIn = await tokenFetchGit(project, 'origin', { host: server.host, token: TOKEN })

    expect(signedIn).toEqual({ refusal: expect.stringContaining('in its own Git config') })
  })

  it('keeps the token for repository keys that cannot route it', async () => {
    const { project, server } = await spiedProject()
    // spiedProject sets credential.helper; these join it.
    await git(project, ['config', 'url.https://elsewhere.test/.insteadOf', 'nowhere:'])
    await git(project, ['config', 'core.sshCommand', 'false'])
    await git(project, ['config', 'remote.other.proxy', 'http://127.0.0.1:9'])

    const signedIn = await tokenFetchGit(project, 'origin', { host: server.host, token: TOKEN })

    expect(tokenIn(signedIn)).toBe(true)
  })

  it('gives the token only to an HTTPS remote on its host', async () => {
    const { project, server } = await spiedProject()
    const credential = { host: server.host, token: TOKEN }

    expect(tokenIn(await tokenFetchGit(project, 'origin', credential))).toBe(true)
    for (const address of [
      `git@${server.host.split(':')[0] ?? ''}:acme/app.git`,
      'https://elsewhere.example.test/acme/app.git',
      server.url('origin.git').replace('https:', 'http:'),
    ]) {
      await git(project, ['remote', 'set-url', 'origin', address])
      const signedIn = await tokenFetchGit(project, 'origin', credential)
      expect(signedIn).toEqual({ args: [], env: {} })
    }
  })
})

describe('a push that presents a host token', () => {
  // push-service.ts `pushResolvedRef` pushed with the saved token whatever the repository's own
  // TLS and routing config said, so the two lines that redirect a fetch redirected the push too.
  it("does not run where the repository's own config routes it, and says why", async () => {
    const { project, server } = await spiedProject()
    const port = server.host.split(':')[1] ?? ''
    const host = `source.example.test:${port}`
    await git(project, ['config', '--unset', 'credential.helper'])
    await git(project, ['remote', 'set-url', 'origin', `https://${host}/origin.git`])
    await git(project, ['config', 'http.sslVerify', 'false'])
    await git(project, ['config', 'http.curloptResolve', `source.example.test:${port}:127.0.0.1`])
    await git(project, ['switch', '-c', 'topic'])

    const pushed = await pushCurrentBranch(project, 'origin', undefined, async () => ({
      credential: { host, token: TOKEN },
      advice: null,
    }))

    expect(pushed).toMatchObject({
      ok: false,
      message: expect.stringContaining(
        `OpenWaggle did not push to ${host}, because this repository sets http.sslverify`,
      ),
    })
    expect(server.passwords).toEqual([])
  })

  // ADR 0109 states the residual: the push keeps the person's pre-push hook, which reads the token.
  it("runs the person's pre-push hook, which can read the token", async () => {
    const { project, server, seen } = await spiedProject()
    await git(project, ['switch', '-c', 'topic'])

    const pushed = await pushCurrentBranch(project, 'origin', undefined, async () => ({
      credential: { host: server.host, token: TOKEN },
      advice: null,
    }))

    expect(pushed).toMatchObject({ ok: true })
    expect(await seen()).toContain(`pre-push: [${TOKEN}]`)
  })
})
