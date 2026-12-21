/**
 * Packs the staged standalone Host into its `.tar.gz` with the tar and gzip metadata normalised:
 * entries in name order, root-owned with numeric ids, one fixed time, normalised modes, and no
 * name or time in the gzip header. The archive's own bookkeeping then adds no difference between
 * two builds of one commit, and it extracts owned by whoever extracts it as root (`--owner=0`)
 * rather than by the CI runner's uid. That is not a byte-for-byte reproducible tarball: the native
 * addons compiled during the build are not shown to come out the same on another runner or path.
 * GNU tar only: the build runs on the Linux release runners (scripts/build-standalone-host.ts).
 */
import { execFile as execFileCallback } from 'node:child_process'
import { promisify } from 'node:util'
import { scriptEnv } from './support/env'

const execFile = promisify(execFileCallback)

const TAR_CREATE_TIMEOUT_MS = 300_000
const TAR_MAX_BUFFER_BYTES = 16 * 1024 * 1024
const GIT_TIMEOUT_MS = 30_000
const EPOCH_PATTERN = /^\d+$/u

/**
 * The time every entry carries: `SOURCE_DATE_EPOCH` when the caller sets it (the reproducible
 * builds convention), else the commit time of the checkout being built.
 */
export function sourceDateEpoch(sourceDateEpochEnv: string | undefined, commitTime: string) {
  const chosen = sourceDateEpochEnv?.trim() || commitTime.trim()
  if (!EPOCH_PATTERN.test(chosen)) {
    throw new Error(`Expected a Unix time in seconds for the tarball entries, got ${chosen}.`)
  }
  return Number(chosen)
}

/**
 * GNU tar arguments for a metadata-normalised archive of `rootName` under `stagingDirectory`:
 * entries in name order, root-owned with numeric ids, one fixed time, normalised modes, and gzip
 * without the input's name or time (`gzip -n`).
 */
export function reproducibleTarArgs(input: {
  readonly tarballPath: string
  readonly stagingDirectory: string
  readonly rootName: string
  readonly mtimeEpochSeconds: number
}) {
  return [
    '--sort=name',
    '--format=gnu',
    '--owner=0',
    '--group=0',
    '--numeric-owner',
    `--mtime=@${String(input.mtimeEpochSeconds)}`,
    '--mode=u+rwX,go+rX,go-w',
    '--use-compress-program=gzip -n -9',
    '-cf',
    input.tarballPath,
    '-C',
    input.stagingDirectory,
    input.rootName,
  ]
}

async function commitTimeOf(projectRoot: string) {
  const { stdout } = await execFile('git', ['log', '-1', '--format=%ct', 'HEAD'], {
    cwd: projectRoot,
    timeout: GIT_TIMEOUT_MS,
  })
  return stdout
}

export async function createReproducibleTarball(input: {
  readonly projectRoot: string
  readonly tarballPath: string
  readonly stagingDirectory: string
  readonly rootName: string
}) {
  const mtimeEpochSeconds = sourceDateEpoch(
    scriptEnv().SOURCE_DATE_EPOCH,
    await commitTimeOf(input.projectRoot),
  )
  await execFile('tar', reproducibleTarArgs({ ...input, mtimeEpochSeconds }), {
    timeout: TAR_CREATE_TIMEOUT_MS,
    maxBuffer: TAR_MAX_BUFFER_BYTES,
  })
}
