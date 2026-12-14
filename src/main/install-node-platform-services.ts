/**
 * The main process's platform choice (ADR 0083): Node's implementations of the Effect platform
 * services, which Electron's Node runs too. `index.ts` imports this module first, so the services
 * are installed before any other module of the bundle runs; a Bun Host would install
 * `@effect/platform-bun`'s layer here instead. The layer is built once for the life of the
 * process: its scope is never closed.
 */
import * as NodeServices from '@effect/platform-node/NodeServices'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Scope from 'effect/Scope'
import { installPlatformServices } from './platform/platform-services'

installPlatformServices(
  Effect.runSync(Layer.buildWithScope(NodeServices.layer, Scope.makeUnsafe())),
)
