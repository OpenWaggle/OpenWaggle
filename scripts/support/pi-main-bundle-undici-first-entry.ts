/**
 * A process whose first use of fetch or undici is the main bundle's undici loader, run by
 * pi-main-bundle-smoke.ts under Node and under Electron as Node, from a script of its own built
 * with the main build's `define` beside the emitted undici-module.js. It loads undici through the
 * loader and fails unless Node's fetch kept its own dispatcher
 * (pi-main-bundle-undici-dispatcher-smoke.ts).
 */
// Like src/main/index.ts: the platform services first (ADR 0089), since the loader finds the
// emitted file through Path. Building them loads no fetch or undici.
import '../../src/main/install-node-platform-services'
import { checkUndiciBeforeNodeFetch } from './pi-main-bundle-undici-dispatcher-smoke'

// Built as CommonJS beside the emitted file, so this is the directory of both.
checkUndiciBeforeNodeFetch(__dirname).then(
  (undici) => {
    const runtime = process.versions.electron ? 'electron' : 'node'
    process.stdout.write(`${JSON.stringify({ ok: true, runtime, undici })}\n`)
    process.exit(0)
  },
  (error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    )
    process.exit(1)
  },
)
