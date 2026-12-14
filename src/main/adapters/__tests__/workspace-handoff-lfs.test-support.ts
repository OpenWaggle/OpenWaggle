import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { vi } from 'vitest'
import { git, gitAsTester } from './workspace-handoff-git.test-support'

/*
 * Real Git LFS in a test repository, set in that repository alone: the four settings
 * `git lfs install` writes, with `git config` in the repository, and none of its hooks. Nothing
 * here touches a person's own Git configuration, and there is no LFS server.
 */

const CONTENT_BYTES = 4096
const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']

/** What Git stores for a file kept with LFS begins with this line. */
export const POINTER_FIRST_LINE = 'version https://git-lfs.github.com/spec/v1'

/** Sets up the LFS filter in the repository at `repository`, as required as LFS sets it. */
export async function setUpLfsIn(repository: string) {
  await git(repository, ['config', 'filter.lfs.clean', 'git-lfs clean -- %f'])
  await git(repository, ['config', 'filter.lfs.smudge', 'git-lfs smudge -- %f'])
  await git(repository, ['config', 'filter.lfs.process', 'git-lfs filter-process'])
  await git(repository, ['config', 'filter.lfs.required', 'true'])
}

/** Bytes no text filter would leave alone, different on every call. */
export function largeContent() {
  return randomBytes(CONTENT_BYTES)
}

/** The name LFS keeps `content` under. */
export function lfsObjectId(content: Buffer) {
  return createHash('sha256').update(content).digest('hex')
}

/** Where the repository with the Git directory `gitDir` keeps the LFS object `id`. */
export function lfsObjectFile(gitDir: string, id: string) {
  return path.join(gitDir, 'lfs', 'objects', id.slice(0, 2), id.slice(2, 4), id)
}

/** Commits `*.bin` as LFS files in `repository`, with `committed.bin` and `edited.bin`. */
export async function commitLfsFiles(repository: string) {
  await setUpLfsIn(repository)
  const committed = largeContent()
  await fs.writeFile(path.join(repository, '.gitattributes'), '*.bin filter=lfs -text\n')
  await fs.writeFile(path.join(repository, 'committed.bin'), committed)
  const edited = largeContent()
  await fs.writeFile(path.join(repository, 'edited.bin'), edited)
  await git(repository, ['add', '.'])
  await gitAsTester(repository, ['commit', '-m', 'files kept with Git LFS'])
  return { committed, edited }
}

/** Edits `edited.bin` and adds `new.bin` in a checkout, and answers what they hold. */
export async function changeLfsFiles(checkout: string) {
  const edited = largeContent()
  const added = largeContent()
  await fs.writeFile(path.join(checkout, 'edited.bin'), edited)
  await fs.writeFile(path.join(checkout, 'new.bin'), added)
  return { edited, added }
}

/** The three LFS files of a checkout, as they are on disk. */
export async function lfsFilesIn(checkout: string) {
  const read = (name: string) => fs.readFile(path.join(checkout, name))
  return {
    committed: await read('committed.bin'),
    edited: await read('edited.bin'),
    added: await read('new.bin'),
  }
}

/** Whether what Git stores for a path of a checkout is an LFS pointer, not the file's bytes. */
export async function storedAsPointer(checkout: string, revision: string, name: string) {
  const stored = await git(checkout, ['cat-file', 'blob', `${revision}:${name}`])
  return stored.startsWith(POINTER_FIRST_LINE)
}

/** `git submodule update --init` for a test's own setup, which may clone from a folder. */
export function checkOutSubmodules(checkout: string) {
  return git(checkout, [...FROM_A_FOLDER, 'submodule', 'update', '--init'])
}

const LFS_FILTER_SETTINGS = [
  '[filter "lfs"]',
  '\tclean = git-lfs clean -- %f',
  '\tsmudge = git-lfs smudge -- %f',
  '\tprocess = git-lfs filter-process',
  '\trequired = true',
  '',
].join('\n')

/**
 * LFS as a person who ran `git lfs install` has it: for every repository of theirs, also one a
 * handoff creates for a submodule, which no setting of the source's repository reaches. The
 * settings are in a file of the test's own that stands in for the person's `~/.gitconfig` while
 * the test runs, so that file is neither read nor written. Undo with `vi.unstubAllEnvs()`.
 */
export async function setUpLfsEverywhere(temporaryRoot: string) {
  const settings = path.join(temporaryRoot, 'gitconfig-of-the-test')
  await fs.writeFile(settings, LFS_FILTER_SETTINGS)
  vi.stubEnv('GIT_CONFIG_GLOBAL', settings)
  return {
    /** Points every repository at an LFS server. */
    serveLfsFrom: (url: string) => fs.appendFile(settings, `[lfs]\n\turl = ${url}\n`),
  }
}

/**
 * Stands in for the network: an LFS server that serves nothing and counts what asks it. A
 * repository whose `lfs.url` is its `url` sends every download LFS starts here, where it ends at
 * once instead of leaving the machine, and the test reads how many were started.
 */
export async function countLfsDownloads() {
  let requests = 0
  const server = createServer((_request, response) => {
    requests += 1
    response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    url: `http://127.0.0.1:${String(port)}/lfs`,
    started: () => requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
      }),
  }
}

/** The pointer Git stores for a file LFS keeps as `content`. */
export function lfsPointerOf(content: Buffer) {
  return `${POINTER_FIRST_LINE}\noid sha256:${lfsObjectId(content)}\nsize ${String(content.length)}\n`
}

/**
 * Leaves `name` in `checkout` as it is where its bytes were never downloaded: the file holds the
 * pointer, and the repository's LFS folder does not have the bytes `content`.
 */
export async function neverDownloaded(checkout: string, name: string, content: Buffer) {
  const gitDir = await git(checkout, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  await fs.rm(lfsObjectFile(gitDir, lfsObjectId(content)), { force: true })
  await fs.writeFile(path.join(checkout, name), lfsPointerOf(content))
  // Git stores the same pointer for it; this makes the index know the file as it is now.
  await git(checkout, ['add', name])
}
