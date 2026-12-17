import { ipFromString } from 'effect/net/NetAddress'
import * as Result from 'effect/Result'
import { platformPath } from '../../platform/platform-services'
import { hostName, networkAddresses } from '../platform/platform-info'
import { realPathOf } from './platform-files'
import { type GitExecResult, runGit } from './run-git'
import { isNotFound, failureCode, withFileSystem } from '../../platform/platform-file-errors'

const COMMON_AND_GIT_DIR = ['rev-parse', '--path-format=absolute', '--git-common-dir', '--git-dir']

/** Local plumbing only; a wedged Git (an index lock, fsmonitor) must not hang every read. */
const GIT_TIMEOUT_MS = 10_000
const GIT_OPTIONS = { timeoutMs: GIT_TIMEOUT_MS }

/** Whether `folder` or a parent has a `.git` entry, which Git needs to call it a checkout. */
async function insideGitCheckout(folder: string): Promise<boolean> {
  try {
    await withFileSystem((fs) => fs.lstat(platformPath().join(folder, '.git')))
    return true
  } catch (error) {
    if (!isNotFound(error)) throw error
  }
  const parent = platformPath().dirname(folder)
  return parent === folder ? false : insideGitCheckout(parent)
}

/**
 * Git that did not run says nothing about ownership. Inside a checkout that could be a linked
 * worktree, falling back to the folder would read and save its own branch copy, so the read
 * fails instead. Outside any checkout (Git not installed, a plain folder) the folder is its own.
 */
function assertRan(result: GitExecResult) {
  if (result.executionFailed || result.timedOut || result.aborted) {
    throw new Error('Git could not run to find which project owns these Project Actions.')
  }
}

async function gitRan(result: GitExecResult, folder: string) {
  if (
    result.timedOut ||
    result.aborted ||
    (result.executionFailed && (await insideGitCheckout(folder)))
  ) {
    throw new Error('Git could not run to find which project owns these Project Actions.')
  }
  return !result.executionFailed
}

/** The first `git worktree list` record is the main checkout, or the bare repository itself. */
function parseMainWorktree(stdout: string) {
  const fields = (stdout.split('\0\0')[0] ?? '').split('\0').filter(Boolean)
  const entry = fields.find((field) => field.startsWith('worktree '))
  return {
    path: entry ? entry.slice('worktree '.length) : null,
    bare: fields.includes('bare'),
  }
}

/**
 * The folder whose Project actions, Workspace setup and Workspace cleanup a project folder uses
 * (ADR 0073).
 *
 * A Git repository's main checkout and every worktree of it are one project, so a folder inside a
 * LINKED worktree maps to the main checkout plus the same relative subpath: a worktree root maps
 * to the main checkout root, and a subfolder of a worktree to the same subfolder of the main
 * checkout. Every other folder is its own project and keeps its real path: the main checkout, a
 * subfolder of the main checkout (a package opened on its own), a folder outside Git, and a
 * worktree of a bare repository, which has no main checkout.
 *
 * This is not `projectSettingsKey` (ADR 0048): that key collapses a subfolder to the repository
 * root, which would give a monorepo package the repository root's actions.
 */
export async function resolveOwningProjectPath(projectPath: string) {
  const folder = await realPathOf(projectPath)
  const dirs = await runGit(folder, COMMON_AND_GIT_DIR, GIT_OPTIONS)
  if (!(await gitRan(dirs, folder)) || dirs.code !== 0) return folder
  const [commonDir = '', gitDir = ''] = dirs.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
  // A linked worktree has a git dir of its own under the common one; a main checkout does not.
  if (!commonDir || !gitDir || commonDir === gitDir) return folder
  const [topLevel, list] = await Promise.all([
    runGit(folder, ['rev-parse', '--show-toplevel'], GIT_OPTIONS),
    runGit(folder, ['worktree', 'list', '--porcelain', '-z'], GIT_OPTIONS),
  ])
  // Git already ran in this folder, so a failure now is never "Git is missing".
  assertRan(topLevel)
  assertRan(list)
  if (topLevel.code !== 0 || list.code !== 0) return folder
  const main = parseMainWorktree(list.stdout)
  if (!main.path || main.bare) return folder
  return mapIntoMainCheckout(folder, main.path, topLevel.stdout.replace(/\r?\n$/, ''))
}

/** The same subpath of the main checkout, or the folder when the main checkout is gone. */
async function mapIntoMainCheckout(folder: string, mainPath: string, worktreeTop: string) {
  try {
    const [mainCheckout, worktreeRoot] = await Promise.all([
      realPathOf(mainPath),
      realPathOf(worktreeTop),
    ])
    const path = platformPath()
    const mapped = path.resolve(mainCheckout, path.relative(worktreeRoot, folder))
    // A symlinked subfolder must key the same project as the folder opened directly.
    return await realPathOf(mapped).catch(() => mapped)
  } catch {
    // A main checkout that is gone leaves nothing to map to.
    return folder
  }
}

/** The folder a repository keeps its refs, logs and `shallow` file in: its own or the common one */
export async function commonDirectory(gitDir: string) {
  const file = platformPath().join(gitDir, 'commondir')
  const named = await withFileSystem((fs) => fs.readFileString(file, 'utf8')).catch(
    (error: unknown) => {
      if (isNotFound(error) || failureCode(error) === 'ENOTDIR') return null
      throw error
    },
  )
  return named === null ? gitDir : platformPath().resolve(gitDir, named.trim())
}

/** The schemes of a URL Git reaches a remote over the network with. */
const NETWORK_SCHEMES = new Set(['ssh', 'git', 'http', 'https', 'git+ssh', 'ssh+git'])
/** `[user@]host:path` with the colon before any slash, which Git reads as SSH. */
const SCP_LIKE = /^(?:[^@/:]*@)?(\[[^\]/]*\]|[^:/[\]]+):/u
/** Loopback and unspecified addresses: 127.0.0.0/8, 0.0.0.0/8, ::1, :: and their IPv4-mapped forms. */
const LOOPBACK = /^(?:(?:::ffff:)?(?:127|0)\.|::1?$|::ffff:(?:7f|0:))/iu
/** A host with a digit, made of hex, dots and colons, which a resolver may read as an address. */
const NUMERIC_HOST = /^(?=.*\d)[\da-fx.:]*$/iu

/** The host a network URL names, or null for a local path, `file://`, a helper (`ext::`) or none. */
function networkHost(url: string) {
  if (url.includes('::') && !url.includes('://')) return null
  if (url.includes('://')) {
    try {
      const parsed = new URL(url)
      const scheme = parsed.protocol.slice(0, -1).toLowerCase()
      return NETWORK_SCHEMES.has(scheme) ? parsed.hostname : null
    } catch {
      return null
    }
  }
  const host = SCP_LIKE.exec(url)?.[1] ?? null
  // One letter is a Windows drive (`C:/repo`) where Git reads it as a path.
  return host !== null && host.length > 1 ? host : null
}

/**
 * Whether `name` is an IPv4 or IPv6 address as written. Unlike Node's `isIP` it reads no zone
 * (`fe80::1%en0`), which has a letter or `%` the numeric test below does not take either.
 */
function isIpLiteral(name: string) {
  return Result.isSuccess(ipFromString(name))
}

/** Whether a host may be this machine: a loopback name or address, its name, or its address. */
function mayBeThisMachine(host: string) {
  const name = host
    .toLowerCase()
    .replace(/^\[|\]$/gu, '')
    .replace(/\.$/u, '')
  if (name === '' || name === 'localhost' || name.endsWith('.localhost')) return true
  if (!isIpLiteral(name) && NUMERIC_HOST.test(name)) return true
  if (LOOPBACK.test(name)) return true
  const own = hostName().toLowerCase()
  const short = (one: string) => one.split('.')[0]
  if (name === own || short(name) === short(own)) return true
  return networkAddresses().some((address) => address.toLowerCase() === name)
}

/**
 * Whether a remote's URL, as Git fetches from it (`url.<base>.insteadOf` applied), reaches another
 * machine: `ssh://`, `git://`, `http(s)://` or `host:path`, whose host is not this machine
 * (`localhost`, a loopback or own address, its host name, or a number that may be one). A local
 * path, `file://`, a remote helper and anything else is not.
 */
export function isNetworkRemoteUrl(url: string) {
  const host = networkHost(url)
  return host !== null && !mayBeThisMachine(host)
}
