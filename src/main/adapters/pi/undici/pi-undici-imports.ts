/**
 * What Pi uses of `undici`, by name, and what each is: a class Pi constructs or a function it
 * calls. Pi imports undici as a namespace in pi-coding-agent's `dist/core/http-dispatcher.js` and
 * reads these members of it; the stand-in the main build resolves Pi's import to (pi-undici.ts)
 * exports exactly these, and scripts/__tests__/pi-undici-imports.unit.test.ts fails a Pi release
 * that uses another.
 *
 * The build scripts and tests import this module, so it imports nothing.
 */
export const PI_UNDICI_IMPORTS = {
  Client: 'class',
  EnvHttpProxyAgent: 'class',
  Pool: 'class',
  install: 'function',
  setGlobalDispatcher: 'function',
} as const
