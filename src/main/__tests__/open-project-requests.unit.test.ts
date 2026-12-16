import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ broadcast: vi.fn() }))

vi.mock('../utils/broadcast', () => ({ broadcastToWindows: mocks.broadcast }))

const { claimAppInstance, requestOpenProject, takeOpenProjectRequest } =
  await import('../open-project-requests')
const { takeOpenSessionLinkRequest } = await import('../session-link-requests')
type AppInstanceHost = Parameters<typeof claimAppInstance>[0]['host']
type SecondInstanceListener = Parameters<AppInstanceHost['onSecondInstance']>[0]

const root = mkdtempSync(path.join(tmpdir(), 'openwaggle-open-project-'))
const project = path.join(root, 'project')
const file = path.join(root, 'notes.txt')
mkdirSync(project, { recursive: true })
writeFileSync(file, 'x')

/** Requests settle in order, so a refused one settles after every request before it. */
const requestsSettled = () => requestOpenProject('settle-the-earlier-requests')

function fakeHost(lockGranted: boolean) {
  const listeners: SecondInstanceListener[] = []
  const lockData: unknown[] = []
  const host: AppInstanceHost = {
    requestSingleInstanceLock: (data) => {
      lockData.push(data)
      return lockGranted
    },
    onSecondInstance: (listener) => {
      listeners.push(listener)
      return () => undefined
    },
  }
  const launchAgain = (data: unknown) => {
    for (const listener of listeners) {
      listener({ argv: [], workingDirectory: root, additionalData: data })
    }
  }
  return { host, lockData, launchAgain, listeners }
}

beforeEach(() => {
  while (takeOpenProjectRequest() !== null) {
    // Drain requests left by an earlier test.
  }
  while (takeOpenSessionLinkRequest() !== null) {
    // Drain Session links left by an earlier test.
  }
  mocks.broadcast.mockClear()
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('command-line project requests', () => {
  it('holds one canonical request until a renderer takes it', async () => {
    await requestOpenProject(project)

    expect(mocks.broadcast).toHaveBeenCalledWith('app:open-project-requested', null)
    expect(takeOpenProjectRequest()).toBe(realpathSync.native(project))
    expect(takeOpenProjectRequest()).toBeNull()
  })

  it('hands out several waiting requests oldest first, without repeating one', async () => {
    void requestOpenProject(project)
    void requestOpenProject(project)
    await requestOpenProject(root)

    expect(takeOpenProjectRequest()).toBe(realpathSync.native(project))
    expect(takeOpenProjectRequest()).toBe(realpathSync.native(root))
    expect(takeOpenProjectRequest()).toBeNull()
  })

  it('restores the on-disk letter case where the volume ignores it', async () => {
    const respelled = path.join(root, 'PROJECT')

    await requestOpenProject(respelled)

    expect(takeOpenProjectRequest()).toBe(
      existsSync(respelled) ? realpathSync.native(project) : null,
    )
  })

  it('ignores relative paths, files, and missing paths', async () => {
    void requestOpenProject('project')
    void requestOpenProject(file)
    await requestOpenProject(path.join(root, 'missing'))

    expect(takeOpenProjectRequest()).toBeNull()
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })
})

describe('app instance claim', () => {
  it('opens the requested project in the first instance once it owns the lock', async () => {
    const { host, lockData } = fakeHost(true)

    const claim = claimAppInstance({
      host,
      openProjectPath: project,
      singleInstance: true,
      revealWindow: vi.fn(),
    })

    expect(claim).toBe('primary')
    expect(lockData).toEqual([{ openProjectPath: project }])
    await requestsSettled()
    expect(takeOpenProjectRequest()).toBe(realpathSync.native(project))
  })

  it('hands the project to the running app and opens nothing itself when the lock is taken', async () => {
    const { host, lockData, listeners } = fakeHost(false)

    const claim = claimAppInstance({
      host,
      openProjectPath: project,
      singleInstance: true,
      revealWindow: vi.fn(),
    })

    expect(claim).toBe('secondary')
    expect(lockData).toEqual([{ openProjectPath: project }])
    expect(listeners).toEqual([])
    await requestsSettled()
    expect(takeOpenProjectRequest()).toBeNull()
  })

  it('reveals a window for every later launch and accepts only a valid project', async () => {
    const { host, lockData, launchAgain } = fakeHost(true)
    const revealWindow = vi.fn()
    claimAppInstance({ host, singleInstance: true, revealWindow })
    expect(lockData).toEqual([undefined])

    launchAgain({ openProjectPath: project })
    expect(revealWindow).toHaveBeenCalledTimes(1)
    await requestsSettled()
    expect(takeOpenProjectRequest()).toBe(realpathSync.native(project))

    launchAgain({ unexpected: true })
    launchAgain({ openProjectPath: 'relative' })
    launchAgain(undefined)
    expect(revealWindow).toHaveBeenCalledTimes(4)
    await requestsSettled()
    expect(takeOpenProjectRequest()).toBeNull()
  })

  it('ignores launch data that sets a field to undefined, which a launch never sends', async () => {
    const { host, launchAgain } = fakeHost(true)
    const revealWindow = vi.fn()
    claimAppInstance({ host, singleInstance: true, revealWindow })

    launchAgain({ openProjectPath: project, openSessionLink: undefined })
    expect(revealWindow).toHaveBeenCalledTimes(1)
    await requestsSettled()
    expect(takeOpenProjectRequest()).toBeNull()
  })

  it('opens a Session link in the first instance and hands it to a running app', () => {
    const link = 'openwaggle://sessions/session-1'
    const primary = fakeHost(true)
    claimAppInstance({
      host: primary.host,
      openSessionLink: link,
      singleInstance: true,
      revealWindow: vi.fn(),
    })
    expect(primary.lockData).toEqual([{ openSessionLink: link }])
    expect(takeOpenSessionLinkRequest()).toBe('session-1')

    const secondary = fakeHost(false)
    expect(
      claimAppInstance({
        host: secondary.host,
        openSessionLink: link,
        singleInstance: true,
        revealWindow: vi.fn(),
      }),
    ).toBe('secondary')
    expect(secondary.lockData).toEqual([{ openSessionLink: link }])
    expect(takeOpenSessionLinkRequest()).toBeNull()
  })

  it('accepts a Session link forwarded by a later launch', () => {
    const { host, launchAgain } = fakeHost(true)
    const revealWindow = vi.fn()
    claimAppInstance({ host, singleInstance: true, revealWindow })

    launchAgain({ openSessionLink: 'openwaggle://sessions/session-2' })
    expect(revealWindow).toHaveBeenCalledTimes(1)
    launchAgain({ openSessionLink: 'openwaggle://app/index.html' })

    // A link that is not a Session link is refused without raising a window.
    expect(revealWindow).toHaveBeenCalledTimes(1)
    expect(takeOpenSessionLinkRequest()).toBe('session-2')
    expect(takeOpenSessionLinkRequest()).toBeNull()
    expect(takeOpenProjectRequest()).toBeNull()
  })

  it('ignores the update CLI probe instead of raising a window', () => {
    const { host, launchAgain } = fakeHost(true)
    const revealWindow = vi.fn()
    claimAppInstance({ host, singleInstance: true, revealWindow })

    launchAgain({ openwaggleInstanceProbe: 'update-cli' })

    expect(revealWindow).not.toHaveBeenCalled()
    expect(takeOpenProjectRequest()).toBeNull()
  })

  it('skips the lock when single-instance mode is disabled', async () => {
    const { host, lockData } = fakeHost(false)

    expect(
      claimAppInstance({
        host,
        openProjectPath: project,
        singleInstance: false,
        revealWindow: vi.fn(),
      }),
    ).toBe('primary')
    expect(lockData).toEqual([])
    await requestsSettled()
    expect(takeOpenProjectRequest()).toBe(realpathSync.native(project))
  })
})
