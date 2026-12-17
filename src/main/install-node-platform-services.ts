/**
 * The main process's platform choice (ADR 0089): Node's implementations of the Effect platform
 * services, which Electron's Node runs too. `index.ts` imports this module first, so the services
 * are installed before any other module of the bundle runs; a Bun Host would install
 * `@effect/platform-bun`'s layer here instead. The layer is built once for the life of the
 * process: its scope is never closed.
 */
import * as NodePath from '@effect/platform-node/NodePath'
import * as NodeServices from '@effect/platform-node/NodeServices'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Scope from 'effect/Scope'
import { installPlatformPathFlavours, installPlatformServices } from './platform/platform-services'

const scope = Scope.makeUnsafe()
const pathService = (layer: Layer.Layer<Path.Path>) =>
  Context.get(Effect.runSync(Layer.buildWithScope(layer, scope)), Path.Path)

installPlatformServices(Effect.runSync(Layer.buildWithScope(NodeServices.layer, scope)))
installPlatformPathFlavours({
  posix: pathService(NodePath.layerPosix),
  win32: pathService(NodePath.layerWin32),
})
