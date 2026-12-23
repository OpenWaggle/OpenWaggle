import {
  chmod,
  mkdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'

const JSON_INDENT_SPACES = 2
/** The permission bits of a file's mode: what a rewrite keeps. */
const PERMISSION_BITS = 0o7777
/** A new settings file is the person's alone, as Pi's own files in these folders are. */
const NEW_FILE_MODE = 0o600
/** Links followed to a missing file before the chain counts as a loop, as the OS does. */
const MAX_LINK_HOPS = 40

/** One value of a `waggle.json`, as stored: JSON that this package has not checked. */
export type PiWaggleSettingsValue = string | number | boolean | null | object | undefined

/** A `waggle.json` as stored: its top-level keys. */
export type PiWaggleSettingsFields = Readonly<Record<string, PiWaggleSettingsValue>>

export function isRecord(value: unknown): value is PiWaggleSettingsFields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The file's JSON, `{}` when it is not there or blank; a file that is not JSON fails the read. */
export async function readJsonValue(filePath: string) {
  let raw: string
  try {
    raw = await readFile(filePath, 'utf-8')
  } catch (error) {
    if (isMissing(error)) return {}
    throw error
  }
  const parsed: unknown = raw.trim().length > 0 ? JSON.parse(raw) : {}
  return parsed
}

/**
 * The file's top-level keys, empty when it is not there. A file that is not JSON, or whose top
 * level is not an object, fails the read, so a write never overwrites it.
 */
export async function readPiWaggleSettingsFields(filePath: string) {
  const parsed = await readJsonValue(filePath)
  if (!isRecord(parsed)) {
    throw new Error(`${filePath} does not hold a JSON object, so it was left as it is.`)
  }
  const fields: PiWaggleSettingsFields = parsed
  return fields
}

/**
 * One read-change-write at a time per file in this process, so two saves in a row both land. A
 * file has a queue under the path it is given, which keeps the saves in the order they were made,
 * and a second one under the real file it writes, so two links to one file do not interleave.
 */
const settingsQueues = new Map<string, Promise<unknown>>()
const realFileQueues = new Map<string, Promise<unknown>>()

function enqueue<A>(queues: Map<string, Promise<unknown>>, key: string, work: () => Promise<A>) {
  const run = (queues.get(key) ?? Promise.resolve()).then(work, work)
  queues.set(key, run)
  return run.finally(() => {
    if (queues.get(key) === run) queues.delete(key)
  })
}

/** Why a rename can fail where a write in place works: another volume, or a file held open. */
const IN_PLACE_FALLBACK_CODES: ReadonlySet<unknown> = new Set(['EXDEV', 'EPERM', 'EBUSY'])

function isMissing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/**
 * Puts the finished temporary file in place with a rename. A rename the system refuses (another
 * volume, a file held open) falls back to writing `target` in place, which keeps its mode and its
 * inode; the caller removes the temporary file either way.
 */
async function replaceFile(temporary: string, target: string, text: string, mode?: number) {
  try {
    await rename(temporary, target)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && IN_PLACE_FALLBACK_CODES.has(error.code))) {
      throw error
    }
    await writeFile(target, text, { encoding: 'utf-8', mode: mode ?? NEW_FILE_MODE })
  }
}

/**
 * Where a link that points at nothing leads, through any links between: the path a write has to
 * create so that the link keeps working. A path that is no link, or is not there, is its own end.
 */
async function danglingLinkEnd(filePath: string) {
  let current = filePath
  for (let hop = 0; hop < MAX_LINK_HOPS; hop += 1) {
    let link: string
    try {
      link = await readlink(current)
    } catch (error) {
      if (
        isMissing(error) ||
        (error instanceof Error && 'code' in error && error.code === 'EINVAL')
      ) {
        return current
      }
      throw error
    }
    current = resolve(dirname(current), link)
  }
  throw new Error(
    `${filePath} is a chain of symbolic links that does not end, so it was left as it is.`,
  )
}

/**
 * Where a write of `filePath` lands, and the permission bits it keeps. A symbolic link is followed
 * to its real file, so the rename replaces that file and leaves the link. A link that points at
 * nothing yet is followed to the path it names, resolved from the link's own folder, so the write
 * creates that file and the link is not replaced by a regular one. A file that is not there yet
 * has no mode, and is made with the new-file mode.
 */
async function writeTarget(filePath: string) {
  try {
    const target = await realpath(filePath)
    return { target, mode: (await stat(target)).mode & PERMISSION_BITS }
  } catch (error) {
    if (isMissing(error)) return { target: await danglingLinkEnd(filePath), mode: undefined }
    throw error
  }
}

/**
 * Reads the file, applies `update` to its top-level keys and writes the result through a
 * temporary file and a rename, so a reader never sees half a file. A key the update leaves alone
 * goes back as it was read, and the file keeps its mode and, if it is a symbolic link, its link.
 * `waggle.json` has one writer per scope but two sections, so every writer goes through here and
 * keeps the section it does not own.
 */
export function updatePiWaggleSettingsFields(
  filePath: string,
  update: (
    fields: PiWaggleSettingsFields,
  ) => PiWaggleSettingsFields | Promise<PiWaggleSettingsFields>,
) {
  const write = async () => {
    const [next, { target, mode }] = await Promise.all([
      readPiWaggleSettingsFields(filePath).then(update),
      writeTarget(filePath),
    ])
    const text = `${JSON.stringify(next, null, JSON_INDENT_SPACES)}\n`
    const temporary = `${target}.${randomUUID()}.tmp`
    await mkdir(dirname(target), { recursive: true })
    try {
      await writeFile(temporary, text, 'utf-8')
      // The umask never widens an existing file's mode, and a new file starts private.
      await chmod(temporary, mode ?? NEW_FILE_MODE)
      await replaceFile(temporary, target, text, mode)
    } finally {
      await rm(temporary, { force: true })
    }
  }
  return enqueue(settingsQueues, filePath, async () => {
    const { target } = await writeTarget(filePath)
    return enqueue(realFileQueues, target, write)
  })
}
