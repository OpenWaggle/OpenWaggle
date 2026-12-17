import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

type NativeListener = (event: string, name: string | null) => void

interface NativeCall {
  readonly path: string
  readonly options: unknown
  readonly listener: NativeListener
  readonly watcher: EventEmitter
}

const native = vi.hoisted(() => ({ calls: new Array<NativeCall>() }))

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  watch: (path: string, options: unknown, listener: NativeListener) => {
    const watcher = Object.assign(new EventEmitter(), { close: () => undefined })
    native.calls.push({ path, options, listener, watcher })
    return watcher
  },
}))

const { watchPathNatively } = await import('../native-file-watch')

describe('native file watch', () => {
  it('does not hold the process open and passes the recursion it was asked for', () => {
    watchPathNatively('/tree', { recursive: true }, () => undefined)

    expect(native.calls.at(-1)).toMatchObject({
      path: '/tree',
      options: { recursive: true, persistent: false },
    })
  })

  // Regression (review R5 P3-3): libuv reports a Windows buffer overflow as an event with no
  // name; FileSystem.watch drops it, and a caller must hear it to read everything again.
  it('passes an event without a file name on as null', () => {
    const events: (string | null)[] = []
    watchPathNatively('/tree', { recursive: true }, (name) => events.push(name))
    const listener = native.calls.at(-1)?.listener

    listener?.('change', 'src/a.ts')
    listener?.('rename', null)

    expect(events).toEqual(['src/a.ts', null])
  })

  it('stops calling an error listener once it is removed', () => {
    const errors: Error[] = []
    const watch = watchPathNatively('/tree', { recursive: false }, () => undefined)
    const stop = watch.onError((error) => errors.push(error))
    const watcher = native.calls.at(-1)?.watcher

    watcher?.emit('error', new Error('first'))
    stop()

    expect(errors.map((error) => error.message)).toEqual(['first'])
    expect(watcher?.listenerCount('error')).toBe(0)
  })
})
