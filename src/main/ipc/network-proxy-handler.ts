import * as Effect from 'effect/Effect'
import {
  readNetworkProxyState,
  saveNetworkProxy,
} from '../adapters/network-proxy/network-proxy-module'
import { typedHandle } from './typed-ipc'

/** Settings > Connections > Network proxy (ADR 0107), answered by the desktop app itself. */
export function registerNetworkProxyHandlers() {
  typedHandle('network-proxy:get', () => Effect.promise(readNetworkProxyState))
  typedHandle('network-proxy:save', (_event, address: unknown) =>
    Effect.promise(() => saveNetworkProxy(typeof address === 'string' ? address : '')),
  )
}
