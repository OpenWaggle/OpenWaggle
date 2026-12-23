import type { BashOperations } from '@earendil-works/pi-coding-agent'
import * as Redacted from 'effect/Redacted'
import { describe, expect, it, vi } from 'vitest'
import { withShellProviderCredential } from '../shell-provider-credential'

const TOKEN = 'gho_0123456789abcdef'

/** A shell that writes `chunks` as its output and records the environment it got. */
function fakeShell(chunks: readonly string[], outcome: 'exit' | 'abort' = 'exit') {
  const seen: { env: NodeJS.ProcessEnv | null } = { env: null }
  const operations: BashOperations = {
    exec: async (_command, _cwd, options) => {
      seen.env = options.env ?? null
      for (const chunk of chunks) options.onData(Buffer.from(chunk))
      if (outcome === 'abort') throw new Error('aborted')
      return { exitCode: 0 }
    },
  }
  return { operations, seen }
}

async function run(
  chunks: readonly string[],
  options: {
    readonly variables?: readonly string[]
    readonly env?: NodeJS.ProcessEnv
    readonly outcome?: 'exit' | 'abort'
  } = {},
) {
  const shell = fakeShell(chunks, options.outcome)
  const credentialFor = vi.fn(async () =>
    (options.variables ?? ['GH_TOKEN']).map((name) => ({ name, value: Redacted.make(TOKEN) })),
  )
  const received: Buffer[] = []
  const wrapped = withShellProviderCredential(shell.operations, credentialFor)
  const env = options.env ?? { PATH: '/bin' }
  const exec = wrapped.exec('env', '/work', { env, onData: (data) => received.push(data) })
  const result = await exec.catch((error: unknown) => error)
  return {
    output: Buffer.concat(received).toString(),
    env: shell.seen.env,
    result,
    credentialFor,
  }
}

describe("a Run's shell command with the Provider credential", () => {
  it('gets the token variable on top of its own environment, which is left unchanged', async () => {
    const env = { PATH: '/bin', GH_HOST: 'github.com' }
    const ran = await run([], { env })

    expect(ran.env).toEqual({ PATH: '/bin', GH_HOST: 'github.com', GH_TOKEN: TOKEN })
    expect(env).toEqual({ PATH: '/bin', GH_HOST: 'github.com' })
    expect(ran.credentialFor).toHaveBeenCalledWith(env)
  })

  it('runs as it would without one when no variable applies', async () => {
    const ran = await run([`GH_TOKEN=${TOKEN}\n`], { variables: [], env: { PATH: '/bin' } })

    expect(ran.env).toEqual({ PATH: '/bin' })
    // Only the value OpenWaggle injected is redacted, never a token the person's shell held.
    expect(ran.output).toBe(`GH_TOKEN=${TOKEN}\n`)
  })

  it.each([
    { name: 'one chunk', chunks: [`PATH=/bin\nGH_TOKEN=${TOKEN}\nEND`] },
    {
      name: 'a token split across chunks',
      chunks: ['PATH=/bin\nGH_TOKEN=gho_0123', '456789', 'abcdef\nEND'],
    },
    { name: 'a token split byte by byte', chunks: `PATH=/bin\nGH_TOKEN=${TOKEN}\nEND`.split('') },
  ])('shows [redacted] in place of the token in $name', async ({ chunks }) => {
    const ran = await run(chunks)

    expect(ran.output).toBe('PATH=/bin\nGH_TOKEN=[redacted]\nEND')
  })

  it('redacts each time the token is printed and leaves other text alone', async () => {
    const ran = await run([`${TOKEN}${TOKEN} gho_other [redacted] gho_0123`])

    // The trailing start of the token never got its end, so it is output as it was.
    expect(ran.output).toBe('[redacted][redacted] gho_other [redacted] gho_0123')
  })

  it('sends output held back for a possible token before an aborted command settles', async () => {
    const ran = await run([`${TOKEN}\ngho_01`], { outcome: 'abort' })

    expect(ran.result).toEqual(new Error('aborted'))
    expect(ran.output).toBe('[redacted]\ngho_01')
  })
})
