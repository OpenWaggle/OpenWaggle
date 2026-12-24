import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { describe, expect, it, vi } from 'vitest'
import { proxyPasswords } from '../../../../host-proxy-environment'
import { withShellProxyPasswordRedaction } from '../shell-proxy-password'

type ExecOptions = Parameters<BashOperations['exec']>[2]

/** A shell that writes `chunks` one by one and records the options it was given. */
function shell(chunks: readonly string[]) {
  const given: ExecOptions[] = []
  const operations: BashOperations = {
    exec: async (_command, _cwd, options) => {
      given.push(options)
      for (const chunk of chunks) options.onData(Buffer.from(chunk))
      return { exitCode: 0 }
    },
  }
  return { operations, given }
}

async function run(env: NodeJS.ProcessEnv, chunks: readonly string[]) {
  const { operations, given } = shell(chunks)
  const output: Buffer[] = []
  const options: ExecOptions = { env, onData: (data) => output.push(data) }
  await withShellProxyPasswordRedaction(operations).exec('printenv', '/workspace', options)
  return { output: Buffer.concat(output).toString(), given: given[0], options }
}

const ADDRESS = 'http://ana:pa%20ss@proxy.example:3128'

describe("a Run's shell output with a proxy password in its environment", () => {
  it('shows the redaction marker for the password as written and decoded', async () => {
    const { output } = await run({ HTTPS_PROXY: ADDRESS }, [
      `HTTPS_PROXY=${ADDRESS}\n`,
      'decoded: pa ss\n',
    ])

    expect(output).toBe(
      'HTTPS_PROXY=http://ana:[redacted]@proxy.example:3128\ndecoded: [redacted]\n',
    )
  })

  it('catches a password split across two output chunks', async () => {
    const { output } = await run({ http_proxy: ADDRESS }, ['http://ana:pa%2', '0ss@proxy'])

    expect(output).toBe('http://ana:[redacted]@proxy')
  })

  it('gives the command the real credentials', async () => {
    const env = { HTTPS_PROXY: ADDRESS, NO_PROXY: 'localhost' }
    const { given } = await run(env, [])

    expect(given?.env).toBe(env)
  })

  it('builds no redactor when no proxy address has a password', async () => {
    for (const env of [
      {},
      { HTTPS_PROXY: 'http://proxy.example:3128', NO_PROXY: 'localhost,127.0.0.1,::1' },
      { HTTP_PROXY: 'http://ana@proxy.example:3128' },
      { HTTPS_PROXY: 'proxy.example:3128' },
    ]) {
      const { given, options, output } = await run(env, ['proxy.example:3128'])

      expect(given).toBe(options)
      expect(output).toBe('proxy.example:3128')
    }
  })
})

describe('the passwords of the proxy addresses', () => {
  it('reads each variable, with or without a scheme, and keeps both forms once', () => {
    expect(
      proxyPasswords({
        HTTPS_PROXY: ADDRESS,
        https_proxy: ADDRESS,
        HTTP_PROXY: 'bo:plain@proxy.example:8080',
        http_proxy: 'http://cy:bad%zz@proxy.example',
      }),
    ).toEqual(['pa%20ss', 'pa ss', 'plain', 'bad%zz'])
  })
})

it('passes a command without an environment straight through', async () => {
  const exec = vi.fn<BashOperations['exec']>(async () => ({ exitCode: 0 }))
  const options: ExecOptions = { onData: () => undefined }

  await withShellProxyPasswordRedaction({ exec }).exec('ls', '/workspace', options)

  expect(exec).toHaveBeenCalledWith('ls', '/workspace', options)
})
