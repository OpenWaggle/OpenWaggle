import * as Effect from 'effect/Effect'
import {
  readNetworkProxyState,
  saveNetworkProxy,
} from '../adapters/network-proxy/network-proxy-module'
import { typedHandle } from './typed-ipc'

/** Settings > Connections > Network proxy (ADR 0107), answered by the desktop app itself. */
export function registerNetworkProxyHandlers() {
  typedHandle('network-proxy:get', () => Effect.promise(readNetworkProxyState))
  // An empty address removes the saved proxy, so a request without a string is refused, not saved.
  typedHandle('network-proxy:save', (_event, address: unknown) =>
    typeof address === 'string'
      ? Effect.promise(() => saveNetworkProxy(address))
      : Effect.fail(new Error('The proxy address must be a string.')),
  )
}
