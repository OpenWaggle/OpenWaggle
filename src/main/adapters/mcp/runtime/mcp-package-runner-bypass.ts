/**
 * Package runners (`npx`, `npm exec`, `pnpm dlx`, `bunx`) stay alive as a parent of the MCP server
 * they launch, ~80 MB each and doing nothing after launch, and `@latest` makes every launch ask
 * the registry first (D1.2). Once a server has been launched through its runner, the bin the
 * runner resolved is found with a background probe and later launches spawn it directly. The
 * configured command stays the fallback: whenever the resolution is missing, expired, or its files
 * are gone, the runner launches the server as configured and the probe runs again.
 */
import { Schema, safeDecodeUnknown } from '@shared/schema'
import { readEnvironmentValue } from '../../../environment-paths'
import { pathListDelimiter } from '../../platform/platform-info'
import { pathExists } from '../../platform-file-access'
import type { PackageBinStore } from './mcp-package-runner-bin-store'
import {
  PACKAGE_BIN_PINNED_TTL_MS,
  PACKAGE_BIN_UNPINNED_TTL_MS,
  type ResolvedPackageBin,
  readJson,
  resolveBinFromProbe,
} from './mcp-package-runner-bins'
import { folderConfigOf, runnerLaunchOf } from './mcp-package-runner-folders'
import { type PackageRunnerLaunch, probeCommand } from './mcp-package-runner-launch'
import {
  execProbe,
  PACKAGE_RUNNER_PROBE_SCRIPT,
  type PackageRunnerProbe,
} from './mcp-package-runner-probe'
import { runPlatformEffect } from '../../../platform/platform-services'

const ProbeOutputSchema = Schema.Struct({ path: Schema.String, node: Schema.String })

export interface PackageRunnerBypassOptions {
  readonly store?: PackageBinStore
  readonly probe?: PackageRunnerProbe
  /** The probe entry the runner's `node` runs; the one the main build emitted by default. */
  readonly probeScript?: string
  readonly now?: () => number
  readonly onProbeFailed?: (error: unknown, launch: PackageRunnerLaunch) => void
}

export interface StdioLaunch {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
}

/** A configured launch as last read from its files: a runner launch, and its resolution's key. */
interface ReadLaunch {
  readonly launch: PackageRunnerLaunch
  readonly key: string
}

/**
 * Resolutions of package-runner launches, shared by every Session of the Host.
 *
 * `launch` answers synchronously, as the stdio transport is opened, so it reads no file: what it
 * needs from the files (whether the command is a runner launch, the folder's configuration, the
 * saved resolutions, whether a resolved bin's files are there) was read by the `prepare` before it
 * (ADR 0089). A launch nothing prepared runs as configured and reads them for the next one.
 */
export class PackageRunnerBypass {
  private entries: Record<string, ResolvedPackageBin> | undefined
  private entriesLoad: Promise<Record<string, ResolvedPackageBin>> | undefined
  /** Each configured launch as last read, by `launchKey`; null when it is no runner launch. */
  private readonly read = new Map<string, ReadLaunch | null>()
  /** Resolutions whose files were there when last looked for. */
  private readonly present = new WeakSet<ResolvedPackageBin>()
  private readonly reading = new Set<Promise<unknown>>()
  private readonly probing = new Map<string, Promise<void>>()
  /**
   * When a launch's probe last failed or found no bin: it is not probed again (or waited for)
   * until the unpinned TTL passes or Settings checks the server, so a broken probe costs once a
   * day instead of once per spawn.
   */
  private readonly failedAt = new Map<string, number>()
  private readonly probe: PackageRunnerProbe
  private readonly now: () => number

  private readonly options: PackageRunnerBypassOptions

  constructor(options: PackageRunnerBypassOptions = {}) {
    this.options = options
    this.probe = options.probe ?? execProbe
    this.now = options.now ?? Date.now
  }

  /** What `read` answers for: everything a launch's reading depends on. */
  private launchKey(input: StdioLaunch) {
    return JSON.stringify([
      input.command,
      input.args,
      input.cwd,
      readEnvironmentValue(input.env, 'PATH') ?? '',
    ])
  }

  private async key(launch: PackageRunnerLaunch, input: StdioLaunch) {
    // The PATH picks the runner and the `node` it runs. The folder matters only through what the
    // runner reads from it: a `file:` spec's package (relative to the folder, so the same spec
    // names another package elsewhere) and the folder's registry configuration. A package
    // installed in the folder's project is left to the runner (`installedNear`).
    return JSON.stringify([
      launch.runner,
      input.command,
      launch.packageSpec,
      launch.binName ?? null,
      readEnvironmentValue(input.env, 'PATH') ?? '',
      launch.localFolder ?? null,
      await runPlatformEffect(folderConfigOf(input.cwd)),
    ])
  }

  private async cache() {
    if (this.entries) return this.entries
    this.entriesLoad ??= this.options.store?.load() ?? Promise.resolve({})
    this.entries ??= await this.entriesLoad
    return this.entries
  }

  private failedRecently(key: string) {
    const failed = this.failedAt.get(key)
    if (failed === undefined) return false
    const age = this.now() - failed
    if (age >= 0 && age < PACKAGE_BIN_UNPINNED_TTL_MS) return true
    this.failedAt.delete(key)
    return false
  }

  private current(entry: ResolvedPackageBin) {
    const ttl = entry.pinned ? PACKAGE_BIN_PINNED_TTL_MS : PACKAGE_BIN_UNPINNED_TTL_MS
    const age = this.now() - entry.resolvedAt
    return age >= 0 && age < ttl
  }

  /** Within its time to live, and its files were there when last looked for. */
  private fresh(entry: ResolvedPackageBin) {
    return this.current(entry) && this.present.has(entry)
  }

  /** Within its time to live, with its files there now. */
  private async freshNow(entry: ResolvedPackageBin | undefined) {
    if (!entry || !this.current(entry)) return false
    await this.checkFiles(entry)
    return this.present.has(entry)
  }

  /** Looks for a resolution's files again: a direct launch needs them. */
  private async checkFiles(entry: ResolvedPackageBin) {
    const files = [entry.command, ...entry.prefixArgs]
    const found = await Promise.all(files.map((file) => runPlatformEffect(pathExists(file))))
    if (found.every(Boolean)) this.present.add(entry)
    else this.present.delete(entry)
  }

  /**
   * Reads a configured launch from its files and, unless its resolution is fresh, starts a probe;
   * the key of a probe it started or found running, otherwise undefined.
   */
  private async readLaunch(input: StdioLaunch, refresh: boolean) {
    const launch = await runnerLaunchOf(input)
    const read = launch ? { launch, key: await this.key(launch, input) } : null
    this.read.set(this.launchKey(input), read)
    if (!read) return undefined
    const entry = (await this.cache())[read.key]
    if (refresh) this.failedAt.delete(read.key)
    if (!refresh && (await this.freshNow(entry))) return undefined
    if (this.failedRecently(read.key)) return undefined
    this.resolveInBackground(read.key, read.launch, input)
    return read.key
  }

  /**
   * Work nobody waits for; `settled` still does. Nothing it reads fails (a file that cannot be
   * read reads as missing) and a probe reports its own failure; whatever else goes wrong leaves
   * the launch to its runner.
   */
  private track(promise: Promise<unknown>) {
    const work = promise.catch(() => undefined).finally(() => this.reading.delete(work))
    this.reading.add(work)
  }

  /**
   * What to spawn for a configured stdio command. A runner launch with a fresh resolution spawns
   * the bin directly; otherwise the command runs as configured and, for a runner launch, a probe
   * resolves the bin for the next launch. `refresh` (Settings' check) always runs the runner and
   * probes again, so a tag such as `@latest` picks up a new version.
   */
  launch(input: StdioLaunch, options: { readonly refresh?: boolean } = {}) {
    const read = this.read.get(this.launchKey(input))
    if (read === null) return input
    const entry = read ? this.entries?.[read.key] : undefined
    if (!options.refresh && read && entry && this.fresh(entry)) {
      const PATH = [entry.binDirectory, readEnvironmentValue(input.env, 'PATH')]
        .filter(Boolean)
        .join(pathListDelimiter())
      // Looked for again for the next launch, which then knows whether they are still there.
      this.track(this.checkFiles(entry))
      return {
        ...input,
        command: entry.command,
        args: [...entry.prefixArgs, ...read.launch.serverArgs],
        env: { ...input.env, PATH },
      } satisfies StdioLaunch
    }
    this.track(this.readLaunch(input, options.refresh === true))
    return input
  }

  /**
   * Reads a launch's files and resolves its bin before its first spawn, waiting at most `waitMs`
   * for the probe: the probe costs about what the runner's own start does, and then even a cold
   * Hive's first servers start without a runner beside them. A probe that takes longer keeps
   * running for the next spawn.
   */
  async prepare(input: StdioLaunch, waitMs: number) {
    const key = await this.readLaunch(input, false)
    if (key === undefined) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      this.probing.get(key),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs)
      }),
    ])
    clearTimeout(timer)
  }

  /** Waits for every read and probe started so far (tests and measurement). */
  async settled() {
    while (this.reading.size > 0 || this.probing.size > 0) {
      await Promise.all([...this.reading, ...this.probing.values()])
    }
  }

  private resolveInBackground(key: string, launch: PackageRunnerLaunch, input: StdioLaunch) {
    if (this.probing.has(key)) return
    const probe = probeCommand(
      input.command,
      launch,
      this.options.probeScript ?? PACKAGE_RUNNER_PROBE_SCRIPT,
    )
    const work = this.probe({ ...probe, cwd: input.cwd, env: input.env })
      .then(async (stdout) => {
        const parsed = safeDecodeUnknown(
          ProbeOutputSchema,
          readJson(stdout.trim().split('\n').at(-1) ?? ''),
        )
        if (!parsed.success) throw new Error('The package runner probe printed no PATH.')
        const [resolved, entries] = await Promise.all([
          resolveBinFromProbe(parsed.data, launch, this.now()),
          this.cache(),
        ])
        if (resolved) {
          // The bin was there; the runner's `node` is looked for too.
          await this.checkFiles(resolved)
          entries[key] = resolved
          this.failedAt.delete(key)
        } else {
          delete entries[key]
          this.failedAt.set(key, this.now())
        }
        await this.options.store?.save(entries)
      })
      .catch((error: unknown) => {
        this.failedAt.set(key, this.now())
        this.options.onProbeFailed?.(error, launch)
      })
      .finally(() => this.probing.delete(key))
    this.probing.set(key, work)
  }
}
