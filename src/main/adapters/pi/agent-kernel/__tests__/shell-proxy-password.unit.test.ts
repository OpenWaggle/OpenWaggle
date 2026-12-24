import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { describe, expect, it, vi } from 'vitest'
import { proxySecrets } from '../../../network-proxy/proxy-secrets'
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

/** What curl -v prints of the credentials it sends the proxy. */
function basic(credentials: string) {
  return `Proxy-Authorization: Basic ${Buffer.from(credentials).toString('base64')}`
}

describe("what a Run's shell may print of a proxy's credentials", () => {
  it('hides the Proxy-Authorization header curl -v prints, decoded and as written', async () => {
    const { output } = await run({ HTTPS_PROXY: ADDRESS }, [
      `> ${basic('ana:pa ss')}\n`,
      `> ${basic('ana:pa%20ss')}\n`,
    ])

    expect(output).toBe(
      '> Proxy-Authorization: Basic [redacted]\n> Proxy-Authorization: Basic [redacted]\n',
    )
  })

  it('reads the password from the address alone, not from an @ in its path', async () => {
    const { output } = await run({ HTTP_PROXY: 'http://ana:pw12@proxy.example:8080/x@y' }, [
      'pw12 pw12@proxy.example:8080/x',
    ])

    expect(output).toBe('[redacted] [redacted]@proxy.example:8080/x')
  })

  it('reads a variable in any case, as Windows does', async () => {
    const { output } = await run({ Https_Proxy: ADDRESS }, ['pa%20ss'])

    expect(output).toBe('[redacted]')
  })

  // It would turn ordinary words into the marker; the header still hides it.
  it('leaves a password shorter than 4 characters in the text', async () => {
    const { output } = await run({ HTTPS_PROXY: 'http://ana:abc@proxy.example:8080' }, [
      `abc ${basic('ana:abc')}`,
    ])

    expect(output).toBe('abc Proxy-Authorization: Basic [redacted]')
  })
})

describe('the secrets of the proxy addresses', () => {
  it('reads each address variable, with or without a scheme, and keeps each form once', () => {
    const encoded = (credentials: string) => Buffer.from(credentials).toString('base64')
    expect(
      proxySecrets({
        HTTPS_PROXY: ADDRESS,
        https_proxy: ADDRESS,
        HTTP_PROXY: 'bo:plain@proxy.example:8080',
        http_proxy: 'http://cy:bad%zz@proxy.example',
        NO_PROXY: 'ana:pa%20ss@corp.example',
      }),
    ).toEqual([
      'pa%20ss',
      'pa ss',
      encoded('ana:pa ss'),
      encoded('ana:pa%20ss'),
      'plain',
      encoded('bo:plain'),
      'bad%zz',
      encoded('cy:bad%zz'),
    ])
  })
})

it('passes a command without an environment straight through', async () => {
  const exec = vi.fn<BashOperations['exec']>(async () => ({ exitCode: 0 }))
  const options: ExecOptions = { onData: () => undefined }

  await withShellProxyPasswordRedaction({ exec }).exec('ls', '/workspace', options)

  expect(exec).toHaveBeenCalledWith('ls', '/workspace', options)
})
