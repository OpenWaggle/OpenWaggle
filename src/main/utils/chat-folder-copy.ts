import fs from 'node:fs/promises'
import path from 'node:path'

/** How many names a copy tries, its own and then numbered ones, before it gives up. */
const MAX_COPY_NAME_ATTEMPTS = 1000
const UNNAMED_COPY = 'attachment'
/** A copy is its owner's alone, whatever the original allowed: other local users read none. */
const PRIVATE_COPY_MODE = 0o600
/** What Windows refuses in a file name, and control characters everywhere. */
const NON_PORTABLE_NAME_CHARACTERS = /[<>:"/\\|?*\p{Cc}]/gu

function copyName(name: string) {
  const portable = path.basename(name).replaceAll(NON_PORTABLE_NAME_CHARACTERS, '_').trim()
  return portable === '' || portable === '.' || portable === '..' ? UNNAMED_COPY : portable
}

/** `report.xlsx` as its `number`th copy: `report (2).xlsx`. */
function numberedName(name: string, number: number) {
  const extension = path.extname(name)
  return `${name.slice(0, name.length - extension.length)} (${String(number)})${extension}`
}

function isTaken(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST'
}

/** Creates `filePath` with `bytes`, or answers false when something is already there. */
async function createWith(filePath: string, bytes: Uint8Array) {
  let handle: fs.FileHandle
  try {
    handle = await fs.open(filePath, 'wx', PRIVATE_COPY_MODE)
  } catch (error) {
    if (isTaken(error)) return false
    throw error
  }
  try {
    await handle.writeFile(bytes)
    await handle.close()
    return true
  } catch (error) {
    await handle.close().catch(() => {})
    await fs.rm(filePath, { force: true })
    throw error
  }
}

/**
 * Writes an attachment's copy into a Chat folder (ADR 0075) under its own name, or the first free
 * numbered one, `name (2).ext` and on, and returns the name it got. It never replaces a file that
 * is there: the file is created exclusively, so a file that appears meanwhile is kept too.
 */
export async function writeChatFolderCopy(folderPath: string, name: string, bytes: Uint8Array) {
  const ownName = copyName(name)
  for (let attempt = 1; attempt <= MAX_COPY_NAME_ATTEMPTS; attempt += 1) {
    const candidate = attempt === 1 ? ownName : numberedName(ownName, attempt)
    if (await createWith(path.join(folderPath, candidate), bytes)) return candidate
  }
  throw new Error(`The Chat folder has no free name for ${ownName}.`)
}

/** Whether `filePath` is a file holding exactly `bytes`. */
export async function fileHolds(filePath: string, bytes: Uint8Array) {
  try {
    const stats = await fs.lstat(filePath)
    if (!stats.isFile() || stats.size !== bytes.byteLength) return false
    return Buffer.from(bytes).equals(await fs.readFile(filePath))
  } catch {
    return false
  }
}
