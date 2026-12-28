import type { UserLookupResult } from '@shared/domain/stale-session-host'
import type { StaleSessionHostState } from '@shared/types/session-host-restart'
import { describe, expect, it, vi } from 'vitest'
import {
  createGuiSessionHostRestart,
  type GuiSessionHostRestartDependencies,
} from '../gui-session-host-restart'
import type { GuiSessionHostClient } from '../gui-stale-session-host-state'
import { resolveLocalSessionHostPaths } from '../local-session-paths'
import type { SessionHostRestartOutcome } from '../session-host-restart-types'

vi.mock('../../desktop-ui', () => ({ showMessageBox: vi.fn() }))

const CLIENT: GuiSessionHostClient = {
  paths: resolveLocalSessionHostPaths({ userDataRoot: '/tmp/ow-profile' }),
  clientVersion: '1.0.0',
}

const RESTARTED: SessionHostRestartOutcome = {
  state: 'restarted',
  previousHostInstanceId: 'old',
  hostInstanceId: 'new',
  killed: false,
  stoppedRuns: 2,
  hostUserLookup: 'ok',
}

function harness(
  overrides: Partial<GuiSessionHostRestartDependencies<string>> & {
    readonly own?: UserLookupResult
    readonly host?: UserLookupResult
  } = {},
) {
  const published: Partial<StaleSessionHostState>[] = []
  const dependencies = {
    client: () => CLIENT,
    lookUpOwnUser: vi.fn(async () => overrides.own ?? 'ok'),
    readHostUserLookup: vi.fn(async () => overrides.host ?? 'ok'),
    confirmRuns: vi.fn(async () => true),
    restart: vi.fn(async () => RESTARTED),
    publish: (patch: Partial<StaleSessionHostState>) => {
      published.push(patch)
    },
    logger: { info: vi.fn(), warn: vi.fn() },
    ...overrides,
  } satisfies GuiSessionHostRestartDependencies<string>
  return { dependencies, published, service: createGuiSessionHostRestart(dependencies) }
}

/** A Host lookup whose first answer is still to come, and every later one is there at once. */
function firstThen(first: Promise<UserLookupResult>, later: UserLookupResult) {
  const answers = [first]
  return async () => answers.shift() ?? later
}

describe('the window’s stale Session Host check (ADR 0110)', () => {
  it('shows the card for a Host whose lookup fails while the window’s works', async () => {
    const { service, published, dependencies } = harness({ host: 'failed' })
    await service.check()
    expect(published).toEqual([{ stale: true }])
    // As the desktop app: `gui:local-user`.
    expect(dependencies.readHostUserLookup).toHaveBeenCalledWith(
      expect.objectContaining({ clientKind: 'gui', paths: CLIENT.paths }),
    )
  })

  it.each([
    ['off macOS, without asking the Host', { own: 'unknown' }, false],
    ['in a login that ended, without asking the Host', { own: 'failed' }, false],
    ['when the Host cannot tell', { host: 'unknown' }, true],
  ] satisfies readonly [string, { own?: UserLookupResult; host?: UserLookupResult }, boolean][])(
    'shows nothing %s',
    async (_name, lookups, asksHost) => {
      const { service, published, dependencies } = harness(lookups)
      await service.check()
      expect(published).toEqual([{ stale: false }])
      expect(dependencies.readHostUserLookup).toHaveBeenCalledTimes(asksHost ? 1 : 0)
    },
  )

  it('shows nothing when the Host does not answer its status', async () => {
    const { service, published } = harness({
      readHostUserLookup: vi.fn(async () => {
        throw new Error('The Session Host did not answer in time.')
      }),
    })
    await service.check()
    expect(published).toEqual([{ stale: false }])
  })

  it('drops a check that read the old Host while a restart ran', async () => {
    const lookup = Promise.withResolvers<UserLookupResult>()
    const { service, published } = harness({ readHostUserLookup: () => lookup.promise })
    const checking = service.check()
    await vi.waitFor(() => expect(published).toEqual([]))
    await service.restart('window')
    lookup.resolve('failed')
    await checking
    expect(published.some((patch) => patch.stale === true)).toBe(false)
  })

  it.each([
    ['cancelled', { state: 'cancelled', activeRuns: 1 }],
    ['failed', { state: 'start-failed', detail: 'no answer' }],
  ] as const)(
    'checks a Host the window attached to while a restart ran that was %s',
    async (_name, outcome) => {
      const question = Promise.withResolvers<void>()
      const { service, published } = harness({
        host: 'ok',
        restart: vi.fn(async () => {
          await question.promise
          return outcome
        }),
      })
      const restarting = service.restart('window')
      await service.check()
      expect(published).toEqual([{ restart: { state: 'restarting' } }])
      question.resolve()
      await restarting
      await vi.waitFor(() => expect(published.at(-1)).toMatchObject({ stale: false }))
    },
  )

  it('keeps what the newest check said when an older one answers later', async () => {
    const old = Promise.withResolvers<UserLookupResult>()
    const { service, published } = harness({
      readHostUserLookup: firstThen(old.promise, 'ok'),
    })
    const first = service.check()
    await service.check()
    old.resolve('failed')
    await first
    expect(published).toEqual([{ stale: false }])
  })

  it.each([
    ['cancelled', { state: 'cancelled', activeRuns: 1 }, { state: 'idle' }],
    [
      'failed',
      { state: 'kill-refused', reason: 'no-record' },
      { state: 'failed', message: expect.stringContaining('In a terminal, find it with') },
    ],
  ] as const)(
    'reads the Host anew after a restart that was %s, not from a check it overtook',
    async (_name, outcome, said) => {
      const old = Promise.withResolvers<UserLookupResult>()
      const { service, published } = harness({
        readHostUserLookup: firstThen(old.promise, 'failed'),
        restart: vi.fn(async () => outcome),
      })
      const checking = service.check()
      await service.restart('window')
      old.resolve('ok')
      await checking
      await vi.waitFor(() => expect(published.at(-1)).toEqual({ stale: true }))
      expect(published).toEqual([
        { restart: { state: 'restarting' } },
        { restart: said },
        { stale: true },
      ])
    },
  )

  it('lets no check from before a restart clear the message of the one that failed', async () => {
    const old = Promise.withResolvers<UserLookupResult>()
    const { service, published } = harness({
      readHostUserLookup: firstThen(old.promise, 'failed'),
      restart: vi.fn(async () => ({ state: 'start-failed', detail: 'no answer' }) as const),
    })
    await service.restart('window')
    const checking = service.check()
    await service.restart('window')
    old.resolve('ok')
    await checking
    await vi.waitFor(() => expect(published.at(-1)).toEqual({ stale: true }))
    expect(published).not.toContainEqual(expect.objectContaining({ restart: { state: 'idle' } }))
  })

  it('lets no check from before clear the message of a restart with no Host client', async () => {
    let client: GuiSessionHostClient | null = CLIENT
    const { service, published } = harness({
      client: () => client,
      restart: vi.fn(async () => ({ state: 'start-failed', detail: 'no answer' }) as const),
    })
    await service.restart('window')
    const checking = service.check()
    client = null
    await service.restart('window')
    await checking
    expect(published.at(-1)).toEqual({
      restart: { state: 'failed', message: expect.stringContaining("hasn't reached") },
    })
  })
})

describe('Restart Session Host from the window (ADR 0110)', () => {
  it('clears the card once a fresh Host answers, and says how many Runs stopped', async () => {
    const { service, published } = harness()
    await service.restart('window')
    expect(published).toEqual([
      { restart: { state: 'restarting' } },
      {
        stale: false,
        restart: {
          state: 'restarted',
          message: 'Session Host restarted. 2 agent runs were stopped.',
        },
      },
    ])
  })

  it('drops the message of a failed restart once the window attaches to a new Host', async () => {
    const { service, published } = harness({
      restart: vi.fn(async () => ({ state: 'start-failed', detail: 'no answer' }) as const),
    })
    await service.restart('window')
    expect(published.at(-1)).toMatchObject({ restart: { state: 'failed' } })
    await service.check()
    expect(published.at(-1)).toEqual({ stale: false, restart: { state: 'idle' } })
    await service.check()
    expect(published.at(-1)).toEqual({ stale: false })
  })

  it('runs one restart at a time: a second request joins the first, its question included', async () => {
    const answer = Promise.withResolvers<boolean>()
    const { service, dependencies } = harness({
      restart: vi.fn(async ({ confirmRuns }) => {
        await confirmRuns(3)
        return RESTARTED
      }),
      confirmRuns: vi.fn(() => answer.promise),
    })
    const first = service.restart('settings')
    const second = service.restart('menu')
    await vi.waitFor(() => expect(dependencies.confirmRuns).toHaveBeenCalledWith(3, 'settings'))
    answer.resolve(true)
    await Promise.all([first, second])
    expect(dependencies.restart).toHaveBeenCalledOnce()
    expect(dependencies.confirmRuns).toHaveBeenCalledOnce()
  })

  it('passes the window’s own lookup to the restart, which refuses an ended login itself', async () => {
    const { service, dependencies } = harness({ own: 'failed' })
    await service.restart('window')
    expect(dependencies.restart).toHaveBeenCalledWith(expect.objectContaining({ own: 'failed' }))
  })

  it.each([
    [{ state: 'cancelled', activeRuns: 2 }, { state: 'idle' }],
    [
      { state: 'kill-refused', reason: 'no-record' },
      {
        state: 'failed',
        message: expect.stringMatching(
          /left no process record.*`pgrep -fl host-boot\.js`.*choose Restart Session Host again\.$/u,
        ),
      },
    ],
    [
      { state: 'still-running', processId: 4242 },
      {
        state: 'failed',
        message: expect.stringMatching(/process 4242.*`ps -p 4242`.*Restart Session Host again/u),
      },
    ],
    [
      { state: 'not-replaced', hostInstanceId: 'old' },
      { state: 'failed', message: expect.stringMatching(/still the old one.*again/u) },
    ],
    [
      { state: 'start-failed', detail: 'spawn EACCES' },
      {
        state: 'failed',
        message: expect.stringMatching(/did not start: spawn EACCES.*keeps trying/u),
      },
    ],
    [
      { state: 'own-login-ended' },
      { state: 'failed', message: expect.stringMatching(/login that has ended.*Quit OpenWaggle/u) },
    ],
    [
      { state: 'started', hostInstanceId: 'new', hostUserLookup: 'ok' },
      { state: 'restarted', message: 'No Session Host was running; a new one started.' },
    ],
  ] satisfies readonly [SessionHostRestartOutcome, unknown][])(
    'says what the %o outcome means',
    async (outcome, progress) => {
      const { service, published } = harness({ restart: vi.fn(async () => outcome) })
      await service.restart('window')
      expect(published.at(-1)?.restart).toEqual(progress)
    },
  )

  it('says a refused restart in plain words, and a later one runs again', async () => {
    const { service, published, dependencies } = harness({
      restart: vi.fn(async () => {
        throw new Error('The Session Host refused the desktop app’s credential.')
      }),
    })
    await service.restart('window')
    expect(published.at(-1)).toEqual({
      restart: {
        state: 'failed',
        message:
          'The Session Host could not be restarted: The Session Host refused the desktop app’s credential.',
      },
    })
    await service.restart('window')
    expect(dependencies.restart).toHaveBeenCalledTimes(2)
  })

  it('says it cannot restart before the window has a Host client', async () => {
    const { service, published, dependencies } = harness({ client: () => null })
    await service.restart('menu')
    expect(dependencies.restart).not.toHaveBeenCalled()
    expect(published).toEqual([
      { restart: { state: 'failed', message: expect.stringContaining("hasn't reached") } },
    ])
  })
})
