import { type SpawnOptions, spawn } from 'node:child_process'
import { childScriptRuntime } from '../desktop-shell/child-runtime'

type ChildEnvironment = Readonly<Record<string, string | undefined>>

/**
 * Starts the child script entry the main build emitted at `entryPath` through the shell's script
 * runtime (ChildScriptRuntime), with `job` as its one JSON argument
 * (src/main/child-script-job.ts reads it). The job is data: no value is ever spliced into code.
 */
export function spawnChildScript(
  entryPath: string,
  job: object,
  options: Omit<SpawnOptions, 'env'> & { readonly env: ChildEnvironment },
) {
  return spawn(
    childScriptRuntime.executable(),
    [childScriptRuntime.script(entryPath), JSON.stringify(job)],
    { ...options, env: childScriptRuntime.environment(options.env) },
  )
}
