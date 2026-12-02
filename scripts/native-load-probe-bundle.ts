import { buildNodeScript, nodeScriptBundlePath } from './node-script-bundle'
import { PTY_PROBE_CHILD_SOURCES } from './native-pty-probe-protocol'
import { isInvokedDirectly } from './support/direct-invocation'

/**
 * The native load probe runs inside Node and Electron, which load the native modules for their
 * own ABI. The native modules stay outside the bundle because the probe loads them with `require`
 * from the module root it is given.
 */
const PROBE_SOURCE = 'scripts/native-load-probe.ts'

export function nativeLoadProbeBundlePath(
  projectRoot: string,
  platform: NodeJS.Platform = process.platform,
) {
  return nodeScriptBundlePath(projectRoot, PROBE_SOURCE, platform)
}

/**
 * Bundles the probe and the child processes its PTY check starts by path, each beside it, and
 * returns the path of the module to run with Node or Electron.
 */
export async function buildNativeLoadProbe(projectRoot: string) {
  const [probe] = await Promise.all([
    buildNodeScript(projectRoot, PROBE_SOURCE),
    ...PTY_PROBE_CHILD_SOURCES.map((source) => buildNodeScript(projectRoot, source)),
  ])
  return probe
}

// `bun scripts/native-load-probe-bundle.ts` bundles the probe and prints the module path, for
// workflows that start the probe themselves.
if (isInvokedDirectly(import.meta.url)) {
  buildNativeLoadProbe(process.cwd()).then(
    (outfile) => console.log(outfile),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    },
  )
}
