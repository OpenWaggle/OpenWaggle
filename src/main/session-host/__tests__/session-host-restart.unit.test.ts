import { describe, expect, it } from 'vitest'
import { restartSessionHost, SESSION_HOST_RESTART_EXIT_WAIT_MS } from '../session-host-restart'
import { fakeWorld } from './session-host-restart.fixtures'

describe('restartSessionHost (ADR 0109)', () => {
  it('stops a Host that exits cleanly and starts a fresh one', async () => {
    const world = fakeWorld({})
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'restarted',
      previousHostInstanceId: 'host-old',
      hostInstanceId: 'host-new',
      killed: false,
      stoppedRuns: 0,
      hostUserLookup: 'ok',
    })
    expect(world.calls.confirmRuns).not.toHaveBeenCalled()
    expect(world.calls.kill).not.toHaveBeenCalled()
  })

  it('asks anew when another Host answers after a yes, and stops none after a no', async () => {
    const world = fakeWorld({ activeRuns: 1 })
    world.calls.confirmRuns
      .mockImplementationOnce(async () => {
        world.replaceHost(3)
        return true
      })
      .mockResolvedValueOnce(false)
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'cancelled',
      activeRuns: 3,
    })
    expect(world.calls.confirmRuns.mock.calls).toEqual([[1], [3]])
    expect(world.calls.requestStop).not.toHaveBeenCalled()
  })

  it('ends no Host that refused the stop, and passes the refusal on', async () => {
    const world = fakeWorld({ activeRuns: 1 }, { refusesStop: true })
    await expect(restartSessionHost(world.dependencies)).rejects.toThrow('capability denied')
    expect(world.calls.kill).not.toHaveBeenCalled()
    expect(world.calls.start).not.toHaveBeenCalled()
  })

  it.each([
    ['by itself', false],
    ['as a systemd service', true],
  ])(
    'ends no Host that did not answer its status and then refuses the stop, run %s',
    async (_name, restartService) => {
      const world = fakeWorld({ answers: false }, { refusesStop: true, restartService })
      await expect(restartSessionHost(world.dependencies)).rejects.toThrow('capability denied')
      expect(world.calls.kill).not.toHaveBeenCalled()
      expect(world.calls.restartService).not.toHaveBeenCalled()
    },
  )

  it('asks about the Runs of a Host that hands over only when it could end that Host', async () => {
    const provable = fakeWorld({ activeRuns: 2 }, { upgradePending: true, confirm: false })
    await expect(restartSessionHost(provable.dependencies)).resolves.toMatchObject({
      state: 'cancelled',
      activeRuns: 2,
    })
    const unprovable = fakeWorld(
      { activeRuns: 2, exitsOnStop: false },
      { upgradePending: true, record: 'none' },
    )
    await expect(restartSessionHost(unprovable.dependencies)).resolves.toMatchObject({
      state: 'kill-refused',
    })
    expect(unprovable.calls.confirmRuns).not.toHaveBeenCalled()
  })

  it('kills a Host that has not exited 20 seconds after the stop', async () => {
    const world = fakeWorld({ exitsOnStop: false })
    await expect(restartSessionHost(world.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      killed: true,
      hostInstanceId: 'host-new',
    })
    expect(world.calls.kill).toHaveBeenCalledWith(4242)
    expect(world.elapsed()).toBeGreaterThanOrEqual(SESSION_HOST_RESTART_EXIT_WAIT_MS)
  })

  it.each([
    ['a reused process id', { record: 'reused' }, 'process-id-reused'],
    ['no process record', { record: 'none' }, 'no-record'],
  ] as const)('refuses to kill with %s', async (_label, options, reason) => {
    const world = fakeWorld({ exitsOnStop: false }, options)
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'kill-refused',
      reason,
    })
    expect(world.calls.kill).not.toHaveBeenCalled()
    expect(world.calls.start).not.toHaveBeenCalled()
  })

  it('starts without a kill when the old process stays after it gave up the profile', async () => {
    const world = fakeWorld({ exitsOnStop: false }, { lockHeld: false, record: 'none' })
    await restartSessionHost(world.dependencies)
    expect(world.calls.kill).not.toHaveBeenCalled()
    expect(world.calls.start).toHaveBeenCalledOnce()
  })

  it('asks first about active Runs and stops nothing when cancelled', async () => {
    const world = fakeWorld({ activeRuns: 2 }, { confirm: false })
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'cancelled',
      activeRuns: 2,
    })
    expect(world.calls.confirmRuns).toHaveBeenCalledWith(2)
    expect(world.calls.requestStop).not.toHaveBeenCalled()
  })

  it('reports the Runs it stopped once confirmed', async () => {
    const world = fakeWorld({ activeRuns: 2 })
    await expect(restartSessionHost(world.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      stoppedRuns: 2,
    })
  })

  it('asks about unknown Runs and kills an unresponsive Host by its record', async () => {
    const world = fakeWorld({ answers: false, exitsOnStop: false })
    await expect(restartSessionHost(world.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      previousHostInstanceId: 'host-old',
      killed: true,
      stoppedRuns: null,
    })
    expect(world.calls.confirmRuns).toHaveBeenCalledWith(null)
    expect(world.calls.kill).toHaveBeenCalledWith(4242)
  })

  it('refuses to kill an unresponsive Host without a record', async () => {
    const world = fakeWorld({ answers: false, exitsOnStop: false }, { record: 'none' })
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'kill-refused',
      reason: 'no-record',
    })
  })

  it('kills an older Host handing over only with its record', async () => {
    const recorded = fakeWorld({ exitsOnStop: false }, { upgradePending: true })
    await expect(restartSessionHost(recorded.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      killed: true,
    })
    // An older Host has no restart stop.
    expect(recorded.calls.requestStop).not.toHaveBeenCalled()

    const unrecorded = fakeWorld({ exitsOnStop: false }, { upgradePending: true, record: 'none' })
    await expect(restartSessionHost(unrecorded.dependencies)).resolves.toEqual({
      state: 'kill-refused',
      reason: 'no-record',
    })
  })

  it('attaches to the Host another client started first', async () => {
    const world = fakeWorld({}, { anotherClientStartsFirst: true })
    await expect(restartSessionHost(world.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      hostInstanceId: 'host-other-client',
    })
  })

  it('reports a Host that answers as the old instance afterwards', async () => {
    const world = fakeWorld({ exitsOnStop: false })
    // The kill "succeeds", yet starting attaches to the same old instance.
    world.dependencies = {
      ...world.dependencies,
      kill: { ...world.dependencies.kill, kill: () => undefined },
      release: { ...world.dependencies.release, processExists: () => false },
      start: async () => 'host-old',
    }
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'not-replaced',
      hostInstanceId: 'host-old',
    })
  })

  it('lets systemd restart a service Host instead of killing it', async () => {
    const world = fakeWorld({ exitsOnStop: false }, { restartService: true })
    await expect(restartSessionHost(world.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      hostInstanceId: 'host-service',
      killed: false,
    })
    expect(world.calls.restartService).toHaveBeenCalledOnce()
    expect(world.calls.kill).not.toHaveBeenCalled()
    expect(world.calls.start).not.toHaveBeenCalled()
  })

  it('starts a Host when none runs', async () => {
    const world = fakeWorld(null)
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'started',
      hostInstanceId: 'host-new',
      hostUserLookup: 'ok',
    })
    expect(world.calls.requestStop).not.toHaveBeenCalled()
  })

  it('reports a start that fails', async () => {
    const world = fakeWorld(null)
    world.dependencies = {
      ...world.dependencies,
      start: async () => {
        throw new Error('no space left')
      },
    }
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'start-failed',
      detail: 'no space left',
    })
  })

  it('does nothing from a shell of an ended login', async () => {
    const world = fakeWorld({}, { ownLookup: 'failed' })
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'own-login-ended',
    })
    expect(world.calls.requestStop).not.toHaveBeenCalled()
    expect(world.calls.start).not.toHaveBeenCalled()
  })
})
