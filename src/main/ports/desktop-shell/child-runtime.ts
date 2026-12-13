import { Context } from 'effect'

type ChildEnvironment = Readonly<Record<string, string | undefined>>

/**
 * How OpenWaggle runs one of its own typed entry points as a plain script child: the Session Host's
 * helpers, CLI shim and session-export installers, the embedding process, pinned-directory creation
 * and the bound credential and agent-definition mutations. Each is a TypeScript module the main
 * build emits beside the main bundle (scripts/vite/main-worker-entries.ts), started by path with its
 * job as data; no source text is ever run.
 *
 * The shell's own executable is the script runtime, so packaged builds need no separate Node.
 * The Electron adapter sets `ELECTRON_RUN_AS_NODE=1` for that.
 */
export interface ChildScriptRuntimeShape {
  /** The executable to spawn; its arguments are `script(entryPath)`, then the entry's own. */
  readonly executable: () => string
  /**
   * The file `executable()` runs for the entry the main build emitted at `entryPath`
   * (`path.join(__dirname, fileName)`, beside the main bundle).
   */
  readonly script: (entryPath: string) => string
  /** `environment` plus whatever makes `executable()` run a script instead of the app. */
  readonly environment: (environment: ChildEnvironment) => Record<string, string | undefined>
}

export class ChildScriptRuntime extends Context.Service<
  ChildScriptRuntime,
  ChildScriptRuntimeShape
>()('@openwaggle/ChildScriptRuntime') {}
