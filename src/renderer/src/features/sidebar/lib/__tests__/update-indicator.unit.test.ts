import { describe, expect, it } from 'vitest'
import { nextUpdateIndicator, updateIndicator } from '../update-indicator'

describe('updateIndicator', () => {
  it('shows nothing for states that ask nothing of the person', () => {
    expect(updateIndicator({ type: 'idle' })).toBeNull()
    expect(updateIndicator({ type: 'checking' })).toBeNull()
    expect(updateIndicator({ type: 'not-available' })).toBeNull()
    expect(updateIndicator({ type: 'error', message: 'offline' })).toBeNull()
  })

  it('reports download progress, rounded and clamped', () => {
    expect(updateIndicator({ type: 'available', version: '1.0.0' })).toMatchObject({
      kind: 'downloading',
      label: 'Downloading v1.0.0',
      percent: null,
    })
    expect(updateIndicator({ type: 'downloading', version: '1.0.0', percent: 41.6 })).toMatchObject(
      { kind: 'downloading', label: 'Downloading v1.0.0', percent: 42 },
    )
    expect(updateIndicator({ type: 'downloading', version: '1.0.0', percent: 104 })).toMatchObject({
      percent: 100,
    })
  })

  it('offers Restart to update once the update is ready', () => {
    expect(updateIndicator({ type: 'downloaded', version: '1.0.0' })).toMatchObject({
      kind: 'ready',
      label: 'Restart to update to v1.0.0',
      action: { label: 'Restart to update', install: 'install', dismissLabel: 'Later' },
    })
  })

  it('counts the runs Restart when idle waits for and offers Restart now', () => {
    expect(
      updateIndicator({ type: 'downloaded', version: '1.0.0', waitingForRuns: 1 }),
    ).toMatchObject({
      kind: 'waiting',
      runs: 1,
      label: 'v1.0.0 installs when 1 agent run finishes',
      action: {
        label: 'Restart now',
        install: 'install-now',
        note: 'Stops 1 agent run',
        dismissLabel: 'Keep waiting',
      },
    })
    expect(
      updateIndicator({ type: 'downloaded', version: '1.0.0', waitingForRuns: 3 }),
    ).toMatchObject({ runs: 3, label: 'v1.0.0 installs when 3 agent runs finish' })
  })

  it('explains an install that failed and offers to try again', () => {
    expect(
      updateIndicator({
        type: 'downloaded',
        version: '1.0.0',
        installFailure: 'Another OpenWaggle process was running.',
      }),
    ).toMatchObject({
      kind: 'failed',
      body: 'Another OpenWaggle process was running.',
      action: { label: 'Restart to update', install: 'install' },
    })
  })

  it('waiting for runs wins over an earlier install failure', () => {
    expect(
      updateIndicator({
        type: 'downloaded',
        version: '1.0.0',
        waitingForRuns: 2,
        installFailure: 'failed before',
      }),
    ).toMatchObject({ kind: 'waiting', runs: 2 })
  })

  it('shows that the install is under way', () => {
    expect(updateIndicator({ type: 'installing', version: '1.0.0' })).toMatchObject({
      kind: 'installing',
      label: 'Installing v1.0.0…',
    })
  })
})

describe('nextUpdateIndicator', () => {
  const ready = updateIndicator({ type: 'downloaded', version: '1.0.0' })
  const waiting = updateIndicator({ type: 'downloaded', version: '1.0.0', waitingForRuns: 2 })

  it('holds a downloaded update through a re-check of the same version', () => {
    for (const shown of [ready, waiting]) {
      expect(nextUpdateIndicator(shown, { type: 'checking' })).toBe(shown)
      expect(nextUpdateIndicator(shown, { type: 'available', version: '1.0.0' })).toBe(shown)
      expect(
        nextUpdateIndicator(shown, { type: 'downloading', version: '1.0.0', percent: 10 }),
      ).toBe(shown)
    }
  })

  it('moves on to a newer version, a withdrawn update or the next state', () => {
    expect(nextUpdateIndicator(ready, { type: 'available', version: '1.1.0' })).toMatchObject({
      kind: 'downloading',
      version: '1.1.0',
    })
    expect(nextUpdateIndicator(ready, { type: 'not-available' })).toBeNull()
    expect(nextUpdateIndicator(ready, { type: 'installing', version: '1.0.0' })).toMatchObject({
      kind: 'installing',
    })
  })

  it('keeps a download on screen while checking, and shows nothing new for a check', () => {
    const downloading = updateIndicator({ type: 'downloading', version: '1.0.0', percent: 5 })
    expect(nextUpdateIndicator(downloading, { type: 'checking' })).toBe(downloading)
    expect(nextUpdateIndicator(null, { type: 'checking' })).toBeNull()
  })
})
