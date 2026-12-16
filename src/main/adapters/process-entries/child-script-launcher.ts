import { type SpawnOptions, spawn } from 'node:child_process'
import { childScriptRuntime } from '../../desktop-shell/child-runtime'

type ChildEnvironment = Readonly<Record<string, string | undefined>>

/**
 * Starts the child script entry the main build emitted at `entryPath` through the shell's script
 * runtime (ChildScriptRuntime), with `job` as its one JSON argument
 * (src/main/child-script-job.ts reads it). The job is data: no value is ever spliced into code.
 * It lives with the entries it starts (ADR 0083): the embedding child takes an IPC channel with
 * advanced serialization, and the bound helpers a pinned working directory and descriptors, which
 * ChildProcessSpawner does not offer together.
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

/** A started child script, for the code that drives it. */
export type ChildScriptProcess = ReturnType<typeof spawnChildScript>
