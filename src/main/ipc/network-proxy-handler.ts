import * as Effect from 'effect/Effect'
import { lazyModule } from '../utils/lazy-module'
import { typedHandle } from './typed-ipc'

/** Loaded on the first read or save, so the window registers nothing heavier than this. */
const loadNetworkProxy = lazyModule(() => import('../desktop-network-proxy'))

/** Settings > Connections > Network proxy (ADR 0107), answered by the desktop app itself. */
export function registerNetworkProxyHandlers() {
  typedHandle('network-proxy:get', () =>
    Effect.promise(() => loadNetworkProxy().then((proxy) => proxy.readNetworkProxyState())),
  )
  typedHandle('network-proxy:save', (_event, address: unknown) =>
    Effect.promise(() =>
      loadNetworkProxy().then((proxy) =>
        proxy.saveNetworkProxy(typeof address === 'string' ? address : ''),
      ),
    ),
  )
}
