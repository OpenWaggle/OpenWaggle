import { appendFile, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { git } from '../../../application/__tests__/change-request-work-on.test-support'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { routingRefusal, routingSetting } from '../git-routing-config'

/*
 * The repository's own TLS and routing config, read with real Git (#702 PR 5, review 3). The
 * review probed each shape below by hand and found it parsed; these pin them, and the sentence a
 * config Git cannot read used to give ("sets its Git config, which Git could not read in its own
 * Git config").
 */

const HOST = 'source.example.test'

async function project() {
  const root = await temporaryTestDirectory('ow-routing-')
  const folder = path.join(root, 'project')
  await git(root, ['init', '-q', folder])
  const global = path.join(root, 'global.gitconfig')
  await writeFile(global, '')
  vi.stubEnv('GIT_CONFIG_GLOBAL', global)
  return { root, folder, config: path.join(folder, '.git', 'config'), global }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("the repository's routing config", () => {
  it.each([
    ['an entry with no value', '[http]\n\textraHeader\n', 'http.extraheader'],
    [
      'a mixed-case URL section',
      '[HTTP "https://Example.test/"]\n\tSSLVerify = false\n',
      'http.https://Example.test/.sslverify',
    ],
    [
      'a key after a multi-line value',
      '[user]\n\tnote = "one\\nhttp.proxy=two"\n[http]\n\tproxy = http://127.0.0.1:9\n',
      'http.proxy',
    ],
    [
      'the proxy of a remote whose name holds a dot',
      '[remote "o.p"]\n\tproxy = http://127.0.0.1:9\n',
      'remote.o.p.proxy',
    ],
  ])('finds %s', async (_case, text, key) => {
    const { folder, config } = await project()
    await appendFile(config, text)

    expect(await routingSetting(folder, 'o.p')).toEqual({ kind: 'set', key })
  })

  it.each([
    [
      'an upper-case section and subsection',
      '[HTTP "HTTPS://EXAMPLE.TEST/"]\n\tPROXY = http://127.0.0.1:9\n',
      'http.HTTPS://EXAMPLE.TEST/.proxy',
    ],
    [
      'a URL key with no value',
      '[http "https://example.test/"]\n\tsslNoVerify\n',
      'http.https://example.test/.sslnoverify',
    ],
    ['a key that only looks harmless', '[http]\n\tpostBufferProxy = x\n', 'http.postbufferproxy'],
    [
      'a routing key under an address that ends in a harmless word',
      '[http "https://example.test/x.version"]\n\tproxy = http://127.0.0.1:9\n',
      'http.https://example.test/x.version.proxy',
    ],
  ])('finds %s', async (_case, text, key) => {
    const { folder, config } = await project()
    await appendFile(config, text)

    expect(await routingSetting(folder, 'origin')).toEqual({ kind: 'set', key })
  })

  // git-routing-config.ts refused every repository-scope http.* key, so a local http.postBuffer
  // stopped a push that changes nothing about where it goes or what it trusts.
  it('lets through the http keys that route nothing and trust nothing more', async () => {
    const { folder, config } = await project()
    const harmless = ['postBuffer = 524288000', 'version = HTTP/1.1', 'lowSpeedLimit = 1000']
    const more = ['lowSpeedTime = 60', 'maxRequests = 4', 'minSessions = 1']
    await appendFile(
      config,
      `[http]\n${[...harmless, ...more].map((line) => `\t${line}\n`).join('')}` +
        '[http "https://example.test/"]\n\tpostBuffer = 1048576\n\tversion = HTTP/2\n',
    )

    expect(await routingSetting(folder, 'origin')).toEqual({ kind: 'none' })

    await appendFile(config, '\tsslVerify = false\n')
    expect(await routingSetting(folder, 'origin')).toEqual({
      kind: 'set',
      key: 'http.https://example.test/.sslverify',
    })
  })

  it("reads a multi-line value's later lines as its value, not as keys", async () => {
    const { folder, config } = await project()
    await appendFile(config, '[user]\n\tnote = "one\\nhttp.proxy=two"\n')

    expect(await routingSetting(folder, 'origin')).toEqual({ kind: 'none' })
  })

  it("does not take another remote's proxy for this one's", async () => {
    const { folder, config } = await project()
    await appendFile(config, '[remote "o.p"]\n\tproxy = http://127.0.0.1:9\n')

    expect(await routingSetting(folder, 'o')).toEqual({ kind: 'none' })
  })

  it('finds a key in a file an includeIf includes, and one in the worktree scope', async () => {
    const { root, folder, config } = await project()
    const included = path.join(root, 'routing.gitconfig')
    await writeFile(included, '[http]\n\tsslVerify = false\n')
    await appendFile(
      config,
      `[includeIf "gitdir:${await realpath(folder)}/"]\n\tpath = ${included}\n`,
    )
    expect(await routingSetting(folder, 'origin')).toEqual({
      kind: 'set',
      key: 'http.sslverify',
    })

    await writeFile(included, '')
    await git(folder, ['config', 'extensions.worktreeConfig', 'true'])
    await git(folder, ['config', '--worktree', 'http.sslCAInfo', '/tmp/agent-ca.pem'])
    expect(await routingSetting(folder, 'origin')).toEqual({
      kind: 'set',
      key: 'http.sslcainfo',
    })
  })

  it("leaves the person's global config alone", async () => {
    const { folder, global } = await project()
    await writeFile(global, '[http]\n\tsslVerify = false\n')

    expect(await routingSetting(folder, 'origin')).toEqual({ kind: 'none' })
  })

  // git-routing-config.ts gave a config Git could not read as a key in the setting's sentence.
  it('says in a sentence of its own that Git could not read the config', async () => {
    const { folder, config } = await project()
    await appendFile(config, '[broken\n')

    const found = await routingSetting(folder, 'origin')
    const said = routingRefusal(found, HOST, 'fetch from')

    expect(found).toEqual({ kind: 'unreadable' })
    expect(said).toContain("because Git could not read this repository's Git config")
    expect(said).not.toContain('in its own Git config')
  })

  it('shows a long key cut to 120 characters', () => {
    const key = `http.https://${'x'.repeat(200)}.example.test/.proxy`

    const said = routingRefusal({ kind: 'set', key }, HOST, 'push to') ?? ''

    expect(said).toContain(`sets ${key.slice(0, 120)}… in its own Git config`)
    expect(said).not.toContain(key)
  })
})
