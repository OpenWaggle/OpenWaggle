/**
 * The `define` that tells the main bundle's source its lazy modules are files beside it. A loader
 * of OpenWaggle's own (web access, undici, the MCP SDKs) reads it: defined, it requires the emitted
 * file and the build drops its import of the package; undefined, as under test, it imports the
 * package.
 */
export const MAIN_LAZY_MODULE_DEFINE = { __OW_MAIN_LAZY_MODULES__: 'true' }
