/**
 * The `define` that tells the main bundle's source its lazy modules are files beside it. A loader
 * of OpenWaggle's own (web access, undici, the MCP SDKs) reads it: defined, it requires the emitted
 * file and the build drops its import of the package; undefined, as under test, it imports the
 * package.
 */
export const MAIN_LAZY_MODULE_DEFINE = { __OW_MAIN_LAZY_MODULES__: 'true' }

/**
 * Whether the bundle is the standalone build's commands (`cli-main.js`, ADR 0095): `false` in the
 * desktop app's and the Host's bundles, `true` in the commands'. A command never serves a Session
 * Host request, so the runtime leaves the Host's services out of it (`runtime-wiring.ts`)
 * and the build drops their code from `cli-main.js`. Undefined, as under test, means the Host's.
 */
export const STANDALONE_COMMANDS_DEFINE_KEY = '__OW_STANDALONE_COMMANDS__'
/**
 * Whether the bundle never runs a window (`host-main.js` and `cli-main.js`): its Session commands
 * are never relayed to another Host, so the build drops the window's relay and Host client
 * (`gui-session-command-router.ts`). `false` in the desktop app's; undefined, as under test, means
 * the desktop app's.
 */
export const WITHOUT_WINDOW_DEFINE_KEY = '__OW_WITHOUT_WINDOW__'
export const HOST_BUNDLE_DEFINE = {
  [STANDALONE_COMMANDS_DEFINE_KEY]: 'false',
  [WITHOUT_WINDOW_DEFINE_KEY]: 'false',
}
