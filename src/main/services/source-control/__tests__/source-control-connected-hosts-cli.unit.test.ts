import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectedChangeRequestHosts } from '../source-control-hosts-list'
import { memoryTokenStore } from './provider-credential-test-deps'
import { memoryAccess } from './source-control-settings-memory'

/*
 * The CLI checks behind the page's hosts (#743 review 2a): source-control-hosts-list.ts ran
 * `gh --version` and `glab --version` on every call, and a figure read called it twice.
 */

const spawned = vi.hoisted(() => {
  const commands: string[] = []
  /** Each check's answer in turn; a yes once these run out. */
  const answers: boolean[] = []
  return { commands, answers }
})

vi.mock('../../../adapters/git/child-process-run', () => ({
  runChildProcess: async (command: string) => {
    spawned.commands.push(command)
    return {}
  },
  exitedCleanly: () => spawned.answers.shift() ?? true,
}))

const credentialDeps = { tokens: async () => memoryTokenStore([]), environment: () => ({}) }

function hosts(github: readonly { readonly host: string }[]) {
  const { access } = memoryAccess({})
  const readCliHosts = async () => ({
    github: github.map(({ host }) => ({ host, accounts: [{ login: 'mona', active: true }] })),
    gitlab: [],
    'tanstack-source': [],
  })
  return connectedChangeRequestHosts(access, { readCliHosts }, credentialDeps)
}

afterEach(() => {
  spawned.commands = []
  spawned.answers = []
  vi.restoreAllMocks()
})

describe("the page's CLI checks", () => {
  it('runs none when no CLI config lists a host', async () => {
    await hosts([])
    await hosts([])

    expect(spawned.commands).toEqual([])
  })

  it('runs the listed CLI once a minute', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)

    await expect(hosts([{ host: 'github.com' }])).resolves.toEqual([
      { provider: 'github', host: 'github.com' },
    ])
    await hosts([{ host: 'github.com' }])
    now.mockReturnValue(1_060_001)
    await hosts([{ host: 'github.com' }])

    expect(spawned.commands).toEqual(['gh', 'gh'])
  })

  // source-control-hosts-list.ts kept a no for the minute, so a gh that timed out on a busy start
  // read as absent until the minute was over.
  it('checks again at the next call after a no', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(2_000_000)
    spawned.answers = [false, true]

    const first = await hosts([{ host: 'github.com' }])
    const second = await hosts([{ host: 'github.com' }])

    expect(first).toEqual([])
    expect(second).toEqual([{ provider: 'github', host: 'github.com' }])
    expect(spawned.commands).toEqual(['gh', 'gh'])
  })
})
