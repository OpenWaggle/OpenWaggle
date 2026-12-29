import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import {
  pipeTunnel,
  type ProxyClientSocket,
  type ProxyTunnel,
} from '../visualization-check-proxy-tunnel'

const BACKPRESSURE_ROUNDS = 15

describe('pipeTunnel backpressure cleanup', () => {
  it('unregisters drain, close, and error listeners after repeated backpressure drains', async () => {
    const emitter = new EventEmitter()
    const handler: { onData?: (chunk: Uint8Array) => void | Promise<void> } = {}
    function on(event: 'data', listener: (chunk: Uint8Array) => void): EventEmitter
    function on(event: 'end' | 'close' | 'error' | 'drain', listener: () => void): EventEmitter
    function on(event: string, listener: ((chunk: Uint8Array) => void) | (() => void)) {
      return emitter.on(event, listener)
    }
    const clientSocket: ProxyClientSocket = {
      destroyed: false,
      write: () => false,
      end: () => undefined,
      destroy: () => undefined,
      pause: () => undefined,
      resume: () => undefined,
      on,
      once: (event, listener) => emitter.once(event, listener),
      off: (event, listener) => emitter.off(event, listener),
    }
    const upstream: ProxyTunnel = {
      write: async () => undefined,
      onData: (listener) => {
        handler.onData = listener
      },
      onClose: () => undefined,
      close: async () => undefined,
    }

    pipeTunnel(clientSocket, upstream, new Uint8Array(), () => undefined)
    const baseClose = emitter.listenerCount('close')
    const baseError = emitter.listenerCount('error')

    for (let index = 0; index < BACKPRESSURE_ROUNDS; index += 1) {
      const writing = handler.onData?.(new Uint8Array([index]))
      emitter.emit('drain')
      await writing
    }

    expect(emitter.listenerCount('drain')).toBe(0)
    expect(emitter.listenerCount('close')).toBe(baseClose)
    expect(emitter.listenerCount('error')).toBe(baseError)
  })
})
