import { EventEmitter } from 'node:events'
import { stat, symlink } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { makeNodeCommandProcess } from '../node-command-process'

const LIVE_PID = 4242

function commandProcess(stateRoot: string) {
  const target = Object.assign(new EventEmitter(), { exit: vi.fn<(code: number) => void>() })
  const process = makeNodeCommandProcess({
    stateRoot,
    platform: 'linux',
    hostname: 'build-box',
    isProcessAlive: (pid) => pid === LIVE_PID,
    target,
  })
  return { process, target }
}

describe('Node command process', () => {
  it('creates its state root before a command runs', async () => {
    const directory = await temporaryTestDirectory('node-command-process-')
    const stateRoot = path.join(directory, 'state', 'OpenWaggle')
    const { process } = commandProcess(stateRoot)

    await process.ready()

    expect((await stat(stateRoot)).isDirectory()).toBe(true)
  })

  // `openwaggle run` stops its Run on Ctrl-C, then exits its own way.
  it('lets a listener keep the process running on a quit signal, until it lets go', async () => {
    const directory = await temporaryTestDirectory('node-command-process-')
    const { process, target } = commandProcess(directory)
    const listener = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
    const release = process.onQuitRequest(listener)

    target.emit('SIGTERM')
    expect(listener).toHaveBeenCalledOnce()
    expect(target.exit).not.toHaveBeenCalled()

    release()
    expect(target.listenerCount('SIGTERM')).toBe(0)
    expect(target.listenerCount('SIGINT')).toBe(0)
    expect(target.listenerCount('SIGHUP')).toBe(0)
  })

  it('exits with the signal code when no listener keeps the process running', async () => {
    const directory = await temporaryTestDirectory('node-command-process-')
    const { process, target } = commandProcess(directory)
    process.onQuitRequest(() => undefined)

    target.emit('SIGINT')

    expect(target.exit).toHaveBeenCalledWith(130)
  })

  it('sees a desktop app running on the profile by its Chromium singleton lock', async () => {
    const directory = await temporaryTestDirectory('node-command-process-')
    const { process } = commandProcess(directory)
    expect(await process.desktopAppRunning()).toBe(false)

    await symlink(`build-box-${LIVE_PID}`, path.join(directory, 'SingletonLock'))

    expect(await process.desktopAppRunning()).toBe(true)
  })
})
